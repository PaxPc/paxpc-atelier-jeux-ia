"""Rastérisation en espace UV en PyTorch pur (remplace nvdiffrast dans o_voxel.postprocess.to_glb).

nvdiffrast est sous « NVIDIA Source Code License » (recherche/évaluation seulement) : non redistribuable dans
l'atelier. Ici, chaque triangle UV est parcouru sur les texels de sa boîte englobante ; un texel (ligne r,
colonne c) a pour centre (u, v) = ((c + 0.5) / T, (r + 0.5) / T), même convention que nvdiffrast avec
uv * 2 - 1 en coordonnées de découpe. Licence : MIT (code écrit pour l'atelier).
"""
import torch


@torch.no_grad()
def rasteriser_uv(uvs: torch.Tensor, faces: torch.Tensor, taille: int, lot_texels: int = 1 << 24):
    """uvs (V,2) dans [0,1], faces (F,3) -> (id_face (T,T) int64, -1 si vide ; bary (T,T,3) float32)."""
    dev = uvs.device
    T = taille
    p = uvs.float() * T - 0.5                      # centre de texel = coordonnée entière
    tri = p[faces.long()]                          # (F,3,2)
    mn = tri.min(1).values.ceil().clamp(0, T - 1).long()
    mx = tri.max(1).values.floor().clamp(0, T - 1).long()
    larg = (mx[:, 0] - mn[:, 0] + 1).clamp(min=0)
    haut = (mx[:, 1] - mn[:, 1] + 1).clamp(min=0)
    n = larg * haut                                # texels candidats par face
    id_face = torch.full((T * T,), -1, dtype=torch.int64, device=dev)
    bary = torch.zeros((T * T, 3), dtype=torch.float32, device=dev)
    cum = torch.cumsum(n, 0)
    debut = 0
    F = faces.shape[0]
    while debut < F:
        base = cum[debut - 1].item() if debut > 0 else 0
        fin = int(torch.searchsorted(cum, torch.tensor(base + lot_texels, device=dev)).item())
        fin = max(fin, debut + 1)
        fin = min(fin, F)
        nf = n[debut:fin]
        tot = int(nf.sum().item())
        if tot:
            f = torch.repeat_interleave(torch.arange(debut, fin, device=dev), nf)
            dec = torch.arange(tot, device=dev) - torch.repeat_interleave(torch.cumsum(nf, 0) - nf, nf)
            c = mn[f, 0] + dec % larg[f]
            r = mn[f, 1] + dec // larg[f]
            a, b, d = tri[f, 0], tri[f, 1], tri[f, 2]
            x, y = c.float(), r.float()
            den = (b[:, 1] - d[:, 1]) * (a[:, 0] - d[:, 0]) + (d[:, 0] - b[:, 0]) * (a[:, 1] - d[:, 1])
            ok = den.abs() > 1e-12
            den = torch.where(ok, den, torch.ones_like(den))
            w0 = ((b[:, 1] - d[:, 1]) * (x - d[:, 0]) + (d[:, 0] - b[:, 0]) * (y - d[:, 1])) / den
            w1 = ((d[:, 1] - a[:, 1]) * (x - d[:, 0]) + (a[:, 0] - d[:, 0]) * (y - d[:, 1])) / den
            w2 = 1 - w0 - w1
            eps = -1e-6
            dedans = ok & (w0 >= eps) & (w1 >= eps) & (w2 >= eps)
            idx = (r * T + c)[dedans]
            id_face[idx] = f[dedans]
            bary[idx] = torch.stack([w0, w1, w2], 1)[dedans]
        debut = fin
    return id_face.view(T, T), bary.view(T, T, 3)


def positions_texels(sommets, faces, uvs, taille):
    """Masque (T,T) des texels couverts + positions 3D (N,3) de ces texels, comme nvdiffrast + interpolate."""
    id_face, bary = rasteriser_uv(uvs, faces, taille)
    masque = id_face >= 0
    f = faces.long()[id_face[masque]]
    pos = (sommets.float()[f] * bary[masque].unsqueeze(-1)).sum(1)
    return masque, pos

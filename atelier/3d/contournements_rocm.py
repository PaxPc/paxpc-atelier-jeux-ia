"""Contournement global du bug ROCm gfx1201 (ROCm/ROCm#6595) : un produit matriciel fp32 de plus de 2^19 lignes
renvoie des résultats faux SANS erreur (rocBLAS comme hipBLASLt ; fp16/bf16 non touchés). Vérifié ici sur ROCm 7.1 :
dès M > 2^19, des lignes de TOUT le résultat sont fausses. On découpe donc toute opération fp32 sur la carte en
tranches de 262 144 lignes (F.linear, matmul, mm, addmm, bmm/baddbmm non concernés : lots indépendants)."""
import torch
import torch.nn.functional as F

TRANCHE = 1 << 18
_linear, _matmul, _mm, _addmm = F.linear, torch.matmul, torch.mm, torch.addmm


def _grand(x):
    return isinstance(x, torch.Tensor) and x.is_cuda and x.dtype in (torch.float16, torch.bfloat16, torch.float32, torch.float64) and x.dim() >= 2 and \
        x.numel() // x.shape[-1] > TRANCHE


def linear(x, w, b=None):
    if not _grand(x):
        return _linear(x, w, b)
    lignes = x.reshape(-1, x.shape[-1])
    sortie = torch.cat([_linear(lignes[i:i + TRANCHE], w, b) for i in range(0, lignes.shape[0], TRANCHE)])
    return sortie.reshape(*x.shape[:-1], sortie.shape[-1])


def matmul(a, b, **k):
    if k or not _grand(a) or not isinstance(b, torch.Tensor) or b.dim() != 2:
        return _matmul(a, b, **k)
    lignes = a.reshape(-1, a.shape[-1])
    sortie = torch.cat([_mm(lignes[i:i + TRANCHE], b) for i in range(0, lignes.shape[0], TRANCHE)])
    return sortie.reshape(*a.shape[:-1], b.shape[-1])


def mm(a, b, **k):
    if k or not _grand(a) or a.dim() != 2:
        return _mm(a, b, **k)
    return torch.cat([_mm(a[i:i + TRANCHE], b) for i in range(0, a.shape[0], TRANCHE)])


def addmm(c, a, b, beta=1, alpha=1, **k):
    if k or not _grand(a) or a.dim() != 2:
        return _addmm(c, a, b, beta=beta, alpha=alpha, **k)
    cs = c.expand(a.shape[0], b.shape[1]) if c.dim() < 2 or c.shape[0] == 1 else c
    return torch.cat([_addmm(cs[i:i + TRANCHE], a[i:i + TRANCHE], b, beta=beta, alpha=alpha)
                      for i in range(0, a.shape[0], TRANCHE)])


def installer():
    if getattr(torch.version, "hip", None):
        F.linear = linear
        torch.matmul, torch.mm, torch.addmm = matmul, mm, addmm
        torch.Tensor.__matmul__ = lambda s, o: matmul(s, o)


if __name__ == "__main__":
    installer()
    torch.manual_seed(0)
    for M in (600000, 1676291):
        a = torch.randn(M, 64, device="cuda") * 0.1; w = torch.randn(7, 64, device="cuda") * 0.05; b = torch.randn(7, device="cuda")
        idx = torch.randint(0, M, (100000,), device="cuda")
        for nom, c in (("linear", F.linear(a, w, b)), ("matmul", a @ w.t()), ("addmm", torch.addmm(b, a, w.t()))):
            ref = a[idx].double() @ w.double().t() + (b.double() if nom != "matmul" else 0)
            print(nom, M, "lignes fausses", int(((c[idx].double() - ref).abs().max(1).values > 1e-3).sum()))

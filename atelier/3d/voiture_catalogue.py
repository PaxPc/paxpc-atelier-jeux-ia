"""Voiture générée (GLB TRELLIS.2 : un seul maillage, avant +Z, haut +Y) -> voiture du catalogue de la simulation.

Le format attendu par lib/ressources/ressources.js (chargerVoiture) : nœuds « carrosserie », « roue_av_g »,
« roue_av_d », « roue_ar_g », « roue_ar_d » (origine de chaque roue au moyeu, elle tourne autour de X), en mètres,
pied des pneus à y=0, centrée en x/z, avant +Z, gauche du pilote +X.
Les roues sont découpées dans le maillage généré : centre et rayon trouvés par le profil bas de chaque coin, puis
les faces du pneu (cylindre autour du moyeu, côté extérieur) deviennent la roue, qui peut alors tourner.

    python voiture_catalogue.py ENTREE.glb SORTIE.glb NOM [--longueur 4.5] [--description "..."]
Écrit SORTIE.glb et SORTIE.json (entrée de catalogue, sans le champ « nom » des variantes)."""
import argparse
import json
import os
import sys

import numpy as np
import trimesh

ROUES = {"roue_av_g": (1, 1), "roue_av_d": (-1, 1), "roue_ar_g": (1, -1), "roue_ar_d": (-1, -1)}   # (côté x, avant z)


class VoitureRefusee(Exception):
    pass


def maillage_unique(chemin):
    s = trimesh.load(chemin, force="scene")
    if len(s.geometry) != 1:
        raise VoitureRefusee(f"{len(s.geometry)} maillages (1 attendu)")
    nom = s.graph.nodes_geometry[0]
    t, g = s.graph[nom]
    m = s.geometry[g].copy()
    _ = m.vertex_normals   # normales lissées d'origine gardées (sinon facettes à l'export)
    m.apply_transform(t)
    return m


def trouver_roue(v, cote, avant, L, W, ymin):
    """Moyeu (x, y, z) et rayon d'une roue, d'après le profil bas du coin (cote, avant)."""
    demi = v[(np.sign(v[:, 0]) == cote) & (np.sign(v[:, 2]) == avant) & (np.abs(v[:, 0]) > W * 0.22)]
    if len(demi) < 200:
        raise VoitureRefusee("coin vide")
    z = demi[:, 2]
    bins = np.linspace(z.min(), z.max(), 81)
    idx = np.digitize(z, bins)
    prof = []
    for i in range(1, len(bins)):
        sel = demi[idx == i]
        if len(sel):
            prof.append(((bins[i - 1] + bins[i]) / 2, sel[:, 1].min()))
    prof = np.array(prof)
    sol = prof[prof[:, 1] < ymin + 0.012 * L]
    if not len(sol):
        raise VoitureRefusee("aucun point au sol")
    zc = float(np.median(sol[:, 0]))
    # rayon : la bande de roulement est une surface de rayon r autour du moyeu (posé à r du sol) ; juste au-delà,
    # le vide (passage de roue). On garde le r où la densité de sommets chute le plus nettement.
    cote_ext = np.abs(demi[:, 0]) > np.abs(demi[:, 0]).max() - 0.18 * W
    p = demi[cote_ext]
    meilleur, r = -1.0, 0.075 * L
    for rc in np.linspace(0.05 * L, 0.13 * L, 81):
        d = np.hypot(p[:, 1] - (ymin + rc), p[:, 2] - zc)
        dedans = np.count_nonzero((d > 0.9 * rc) & (d <= rc))
        dehors = np.count_nonzero((d > rc) & (d <= 1.1 * rc))
        note = (dedans - 2 * dehors) / max(rc, 1e-6)
        if note > meilleur:
            meilleur, r = note, float(rc)
    yc = ymin + r
    pres = demi[(np.hypot(demi[:, 1] - yc, demi[:, 2] - zc) < r)]
    x_ext = float(np.abs(pres[:, 0]).max()) if len(pres) else W / 2
    return np.array([cote * x_ext, yc, zc]), r


def convertir(entree, sortie, nom, longueur=4.5, description=""):
    m = maillage_unique(entree)
    v = m.vertices
    taille = v.max(0) - v.min(0)
    if taille[2] < taille[0] * 1.3:
        raise VoitureRefusee(f"pas une voiture allongée vers l'avant (taille {taille.round(3).tolist()})")
    k = longueur / taille[2]                       # en mètres
    m.apply_scale(k)
    v = m.vertices
    centre = (v.max(0) + v.min(0)) / 2
    m.apply_translation([-centre[0], -v[:, 1].min(), -centre[2]])
    v = m.vertices
    L, W, H = (v.max(0) - v.min(0))[[2, 0, 1]]
    roues, faces_roues = {}, {}
    pris = np.zeros(len(m.faces), bool)
    centres_f = m.triangles_center
    for n, (cote, avant) in ROUES.items():
        moyeu, r = trouver_roue(v, cote, avant, L, W, 0.0)
        largeur_pneu = max(0.16 * W, 0.2)
        dans = ((np.hypot(centres_f[:, 1] - moyeu[1], centres_f[:, 2] - moyeu[2]) < r * 0.99)
                & (np.sign(centres_f[:, 0]) == cote) & (np.abs(centres_f[:, 0]) > abs(moyeu[0]) - largeur_pneu) & ~pris)
        if dans.sum() < 300:
            raise VoitureRefusee(f"{n} : {int(dans.sum())} faces seulement")
        pris |= dans
        roues[n] = {"centre": [round(float(x), 3) for x in moyeu], "rayon": round(float(r), 3)}
        faces_roues[n] = np.nonzero(dans)[0]
    # côtés : les deux roues d'un même essieu doivent se ressembler (sinon la détection s'est trompée)
    for a, b in (("roue_av_g", "roue_av_d"), ("roue_ar_g", "roue_ar_d")):
        ra, rb = roues[a]["rayon"], roues[b]["rayon"]
        if abs(ra - rb) > 0.2 * max(ra, rb) or abs(roues[a]["centre"][2] - roues[b]["centre"][2]) > 0.1 * L:
            raise VoitureRefusee(f"roues {a}/{b} incohérentes : {roues[a]} {roues[b]}")
    scene = trimesh.Scene()
    mat = m.visual.material
    mat.name = "peinture_generee"   # pas « carrosserie » : la couleur vient de la texture générée, pas d'une teinte
    corps = m.submesh([np.nonzero(~pris)[0]], append=True)
    corps.visual.material = mat
    scene.add_geometry(corps, node_name="carrosserie", geom_name="carrosserie")
    tri = {"carrosserie": int(len(corps.faces))}
    for n, f in faces_roues.items():
        roue = m.submesh([f], append=True)
        roue.visual.material = mat
        c = np.array(roues[n]["centre"])
        roue.apply_translation(-c)
        T = np.eye(4); T[:3, 3] = c
        scene.add_geometry(roue, node_name=n, geom_name=n, transform=T)
        tri[n] = int(len(roue.faces))
    scene.export(sortie, include_normals=True)
    octets = os.path.getsize(sortie)
    entree_cat = {
        "type": "voiture", "genre": description,
        "fichiers": [{"fichier": "modeles/" + os.path.basename(sortie), "octets": octets}], "octets": octets,
        "triangles": int(sum(tri.values())), "triangles_par_noeud": tri,
        "dimensions_m": {"largeur": round(float(W), 3), "hauteur": round(float(H), 3), "longueur": round(float(L), 3)},
        "roues": roues, "noeuds": ["carrosserie", *ROUES],
        "convention": "avant +z, haut +y, gauche du pilote +x, pied des pneus y=0, centré x/z ; chaque roue a son "
                      "origine au moyeu, elle tourne autour de x (roulement) et les roues avant braquent autour de y.",
        "usage": "Voiture générée sur cet ordinateur : sa couleur vient de sa texture (pas de teinte de carrosserie).",
        "source": {"titre": description, "auteur": "généré localement (FLUX.2 klein + TRELLIS.2)",
                   "licence": "création de l'utilisateur", "credit_video": ""},
    }
    with open(os.path.splitext(sortie)[0] + ".json", "w") as f:
        json.dump(entree_cat, f, ensure_ascii=False, indent=1)
    return entree_cat


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("entree"); p.add_argument("sortie"); p.add_argument("nom")
    p.add_argument("--longueur", type=float, default=4.5); p.add_argument("--description", default="")
    a = p.parse_args()
    try:
        e = convertir(a.entree, a.sortie, a.nom, a.longueur, a.description)
    except VoitureRefusee as x:
        print(json.dumps({"refus": str(x)}, ensure_ascii=False)); sys.exit(2)
    print(json.dumps({k: e[k] for k in ("triangles_par_noeud", "dimensions_m", "roues")}, ensure_ascii=False))

"""Génération locale d'objets 3D (GLB) à partir de descriptions, sur la R9700 (ROCm). Lancé par l'atelier pendant
que le modèle de langage est déchargé (les deux ne tiennent pas ensemble dans les 32 Go de la carte).

  1. FLUX.2 [klein] 4B (Apache-2.0)  : description anglaise -> image 1024² de l'objet seul sur fond blanc
  2. BiRefNet (MIT)                  : détourage
  3. TRELLIS.2-4B (MIT)              : image -> maillage + matériaux (DINOv3 pour l'analyse d'image, licence DINOv3)
  4. o_voxel.to_glb (+ trame_uv.py)  : maillage allégé + texture -> .glb pour three.js (avant +Z, haut +Y)
  5. voitures seulement : voiture_catalogue.py découpe les quatre roues (format de la simulation)

Usage : python generer_objets.py TRAVAUX.json
  TRAVAUX.json : [{"id": "...", "description": "a red rally car", "sortie": "/chemin/sans/extension",
                   "genre": "objet" | "voiture", "graine": 1}, ...]
Sortie standard : une ligne JSON par événement ({"etape": ...}), la dernière est {"fin": [...résultats...]}.
"""
import gc
import json
import os
import sys
import time
from pathlib import Path

os.environ.setdefault("ATTN_BACKEND", "sdpa")
os.environ.setdefault("SPARSE_ATTN_BACKEND", "sdpa")
os.environ.setdefault("SPARSE_CONV_BACKEND", "flex_gemm")
os.environ.setdefault("TORCH_BLAS_PREFER_HIPBLASLT", "0")
os.environ.pop("PYTORCH_CUDA_ALLOC_CONF", None)   # expandable_segments : NaN silencieux sur gfx1201
os.environ["HF_HUB_OFFLINE"] = "1"                 # tout est local : aucun accès réseau pendant la génération
os.environ["TRANSFORMERS_OFFLINE"] = "1"
# caches de noyaux dans le dossier de l'atelier (et non ~/.triton, ~/.flex_gemm) : la désinstallation les emporte
os.environ.setdefault("TRITON_CACHE_DIR", str(Path(__file__).resolve().parent / ".cache" / "triton"))
os.environ.setdefault("FLEX_GEMM_AUTOTUNE_CACHE_PATH", str(Path(__file__).resolve().parent / ".cache" / "flex_gemm" / "autotune_cache.json"))
os.environ.setdefault("TRITON_DEFAULT_FP_FUSION", "1")  # comportement actuel de Triton, explicite (plus d'avertissement)
import warnings  # noqa: E402
warnings.filterwarnings("ignore", category=SyntaxWarning)            # docstrings de TRELLIS.2 (« \m »), sans effet
warnings.filterwarnings("ignore", message="Using torch.cross without specifying the dim")  # CuMesh, sans effet

ICI = Path(__file__).resolve().parent
MODELES = Path(os.environ.get("ATELIER_3D_MODELES", ICI / "modeles"))
sys.path.insert(0, str(ICI))
sys.path.insert(0, str(Path(os.environ.get("TRELLIS2_SRC", ICI / "src" / "TRELLIS.2"))))

import torch  # noqa: E402
from PIL import Image  # noqa: E402

import contournements_rocm  # noqa: E402
contournements_rocm.installer()   # bug GEMM > 2^19 lignes (gfx1201)

GABARIT = ("{obj}. A single isolated object, fully visible and centered, three-quarter front view, "
           "plain pure white background, soft even studio lighting, clean stylized 3D game asset, "
           "no text, no logo, no brand, no shadow on the background")
GABARIT_VOITURE = ("{obj}. An original fictional car design that does not resemble any real car brand or model, "
                   "generic smooth front with a plain simple grille and no emblem, no badges, no logos, no lettering, "
                   "no license plate. A single car with four clearly visible round wheels, fully visible and centered, "
                   "three-quarter front view, plain pure white background, soft even studio lighting, clean stylized "
                   "3D game asset, no shadow on the background")
ESSAIS_VOITURE = 2   # roues introuvables (image sans roues visibles…) : deuxième image, autre graine


def dire(**ev):
    print(json.dumps(ev, ensure_ascii=False), flush=True)


def charger_flux():
    from diffusers import Flux2KleinPipeline
    return Flux2KleinPipeline.from_pretrained(str(MODELES / "FLUX.2-klein-4B"), torch_dtype=torch.bfloat16).to("cuda")


def image(pipe, description, genre, graine):
    g = GABARIT_VOITURE if genre == "voiture" else GABARIT
    return pipe(prompt=g.format(obj=description.strip().rstrip(".")), height=1024, width=1024, num_inference_steps=4,
                guidance_scale=1.0, generator=torch.Generator("cuda").manual_seed(graine)).images[0]


def config_trellis():
    """pipeline.json de TRELLIS.2 réécrit pour n'utiliser que des fichiers locaux (aucun modèle non commercial)."""
    src = MODELES / "TRELLIS.2-4B"
    cfg = json.loads((src / "pipeline.json").read_text())
    a = cfg["args"]
    a["models"]["sparse_structure_decoder"] = str(MODELES / "TRELLIS-image-large" / "ckpts" / "ss_dec_conv3d_16l8_fp16")
    a["image_cond_model"]["args"]["model_name"] = str(MODELES / "dinov3")
    a["rembg_model"]["args"]["model_name"] = str(MODELES / "BiRefNet")   # MIT (au lieu de RMBG-2.0, non commercial)
    # mode « 512 » seulement : les modèles 1024 ne sont ni téléchargés ni chargés (5,2 Go de moins)
    a["models"] = {k: v for k, v in a["models"].items() if "1024" not in k}
    (src / "pipeline-atelier.json").write_text(json.dumps(cfg, indent=1))
    return src


def charger_trellis():
    from trellis2.pipelines import Trellis2ImageTo3DPipeline
    pipe = Trellis2ImageTo3DPipeline.from_pretrained(str(config_trellis()), config_file="pipeline-atelier.json")
    pipe.low_vram = False
    pipe.cuda()
    return pipe


def objet(pipe, img, graine, sortie, faces=60000, texture=1024):
    import o_voxel
    detoure = pipe.preprocess_image(img)
    mesh = pipe.run(detoure, seed=graine, preprocess_image=False, pipeline_type="512")[0]
    glb = o_voxel.postprocess.to_glb(
        vertices=mesh.vertices, faces=mesh.faces, attr_volume=mesh.attrs, coords=mesh.coords,
        attr_layout=mesh.layout, voxel_size=mesh.voxel_size, aabb=[[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]],
        decimation_target=faces, texture_size=texture, remesh=True, remesh_band=1, remesh_project=0)
    import recaler_couleurs   # teintes de la texture recalées sur l'image (or rendu orange par TRELLIS.2 sinon)
    texture, gains = recaler_couleurs.recaler(glb.visual.material.baseColorTexture, detoure)
    if gains: glb.visual.material.baseColorTexture = texture
    dire(etape="couleurs", gains=gains)
    glb.export(f"{sortie}.glb", extension_webp=False)
    del mesh
    return len(glb.faces)


def main():
    travaux = json.loads(Path(sys.argv[1]).read_text())
    t0 = time.time()
    res = {t["id"]: {"id": t["id"], "ok": False} for t in travaux}
    for t in travaux:
        Path(t["sortie"]).parent.mkdir(parents=True, exist_ok=True)
    # 1. toutes les images (FLUX chargé une fois), 2. tous les objets (TRELLIS.2 chargé une fois) : jamais les deux
    # ensemble. Voiture : ESSAIS_VOITURE images d'avance (3 s chacune), la suivante sert si les roues sont introuvables.
    dire(etape="chargement_image")
    flux = charger_flux()
    images = {}
    for i, t in enumerate(travaux):
        dire(etape="image", id=t["id"], n=i + 1, total=len(travaux))
        g = t.get("graine", 1)
        images[t["id"]] = [(g + 1000 * k, image(flux, t["description"], t.get("genre"), g + 1000 * k))
                           for k in range(ESSAIS_VOITURE if t.get("genre") == "voiture" else 1)]
        images[t["id"]][0][1].save(f"{t['sortie']}.png")
    del flux
    gc.collect(); torch.cuda.empty_cache()
    dire(etape="chargement_objet")
    trellis = charger_trellis()
    for i, t in enumerate(travaux):
        dire(etape="objet", id=t["id"], n=i + 1, total=len(travaux))
        r = res[t["id"]]
        for essai, (graine, img) in enumerate(images[t["id"]]):
            ts = time.time()
            r["faces"] = objet(trellis, img, graine, t["sortie"])
            r["secondes_objet"] = round(time.time() - ts, 1)
            if t.get("genre") != "voiture":
                r["ok"] = True
                break
            import voiture_catalogue as vc
            try:
                r["catalogue"] = vc.convertir(f"{t['sortie']}.glb", f"{t['sortie']}-simu.glb", t["id"],
                                              t.get("longueur", 4.5), t["description"])
                r["ok"] = True
                img.save(f"{t['sortie']}.png")
                break
            except vc.VoitureRefusee as e:
                r["refus"] = r.get("refus", []) + [str(e)]
                dire(etape="voiture_refusee", id=t["id"], raison=str(e), essai=essai + 1)
        r["glb"] = f"{t['sortie']}.glb"
        dire(etape="objet_fini", **r)
    dire(fin=list(res.values()), secondes=round(time.time() - t0, 1),
         vram_max_gio=round(torch.cuda.max_memory_allocated() / 2**30, 2))


if __name__ == "__main__":
    main()

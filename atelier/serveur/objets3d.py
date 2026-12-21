"""Objets 3D générés sur la R9700 pendant que le modèle de langage est déchargé (bascule automatique et invisible).

Le modèle de langage (≈ 25 Gio avec son contexte) et le générateur 3D (pic ≈ 21 Gio) ne tiennent pas ensemble dans
les 32 Gio de la carte : pour fabriquer des objets, l'atelier arrête llama-server, lance 3d/generer_objets.py
(processus séparé : toute sa mémoire est rendue à sa sortie), puis relance llama-server en arrière-plan. Toute demande
au modèle attend qu'il soit de nouveau prêt (attendre_llm). Whisper reste chargé (≈ 1,6 Gio).
"""
import asyncio
import json
import os
import re
import signal
import subprocess
import time
from pathlib import Path

import httpx

JEU = Path(__file__).resolve().parents[1]
DOSSIER_3D = JEU / "3d"
PYTHON_3D = DOSSIER_3D / ".venv" / "bin" / "python"
SCRIPT = DOSSIER_3D / "generer_objets.py"
OBJETS = JEU / "jeux" / "objets"
PORT_MODELE = 8180
SANTE = f"http://127.0.0.1:{PORT_MODELE}/health"
BESOIN_MIO = 22 * 1024          # mémoire vidéo libre nécessaire au générateur (pic mesuré : 20,8 Gio + marge)
DELAI_GENERATION_S = 1200
DELAI_RELANCE_S = 300

_pret = asyncio.Event()
_pret.set()
etat = {"llm": "pret", "relance_s": None, "erreur": None, "derniere": None}


def disponible():
    """Générateur installé (environnement Python et modèles) ?"""
    return (PYTHON_3D.exists() and SCRIPT.exists()
            and (DOSSIER_3D / "modeles" / "TRELLIS.2-4B" / "pipeline.json").exists()
            and os.environ.get("ATELIER_SANS_3D") != "1")


def _carte():
    for c in Path("/sys/class/drm").glob("card*/device/mem_info_vram_total"):
        if int(c.read_text()) > 30e9:
            return c.parent
    return None


def vram_libre_mio():
    c = _carte()
    if not c:
        return 0
    return (int((c / "mem_info_vram_total").read_text()) - int((c / "mem_info_vram_used").read_text())) // 1048576


def vram_utilisee_mio():
    c = _carte()
    return int((c / "mem_info_vram_used").read_text()) // 1048576 if c else 0


def _pids_llm():
    r = subprocess.run(["pgrep", "-f", f"[l]lama-server .*--port {PORT_MODELE}"], capture_output=True, text=True)
    return [int(x) for x in r.stdout.split()]


async def attendre_llm():
    """À appeler avant toute requête au modèle de langage : attend la fin d'une relance en cours."""
    await _pret.wait()


async def liberer_llm():
    """Arrête llama-server et attend que sa mémoire vidéo soit rendue."""
    await _pret.wait()            # jamais pendant une relance
    _pret.clear()
    etat["llm"] = "decharge"
    for p in _pids_llm():
        try:
            os.kill(p, signal.SIGTERM)
        except ProcessLookupError:
            pass
    t0 = time.time()
    while _pids_llm() and time.time() - t0 < 15:
        await asyncio.sleep(0.25)
    for p in _pids_llm():
        try:
            os.kill(p, signal.SIGKILL)
        except ProcessLookupError:
            pass
    while vram_libre_mio() < BESOIN_MIO and time.time() - t0 < 20:   # le pilote rend la mémoire juste après
        await asyncio.sleep(0.25)


def relancer_llm():
    """Relance llama-server (détaché, comme le lanceur) ; _pret est remis quand il répond."""
    if _pids_llm():
        _pret.set()
        etat["llm"] = "pret"
        return None
    etat["llm"] = "chargement"
    log = open(JEU / "logs" / "modele.log", "a")
    subprocess.Popen([str(JEU / "bin" / "serveur-modele.sh")], stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                     start_new_session=True)
    return asyncio.create_task(_attendre_sante(time.time()))


async def _attendre_sante(t0):
    try:
        async with httpx.AsyncClient(timeout=2) as c:
            while time.time() - t0 < DELAI_RELANCE_S:
                try:
                    if (await c.get(SANTE)).status_code == 200:
                        etat.update(llm="pret", relance_s=round(time.time() - t0, 1), erreur=None)
                        return
                except httpx.HTTPError:
                    pass
                await asyncio.sleep(0.5)
        etat.update(llm="erreur", erreur="le modèle de langage ne redémarre pas (logs/modele.log)")
    finally:
        _pret.set()


def nouvel_id(base):
    base = re.sub(r"[^a-z0-9-]+", "-", base.lower()).strip("-")[:40] or "objet"
    n = 1
    while (OBJETS / f"{base}-{n}.glb").exists():
        n += 1
    return f"{base}-{n}"


async def fabriquer(travaux, emit=None):
    """travaux : [{"id", "description", "genre": "objet"|"voiture", "sortie"?}] -> {"ok", "objets": {id: résultat}, ...}.
    Sortie par défaut : jeux/objets/<id>.glb (servi à /jeux/objets/<id>.glb)."""
    async def dire(ev):
        if emit:
            await emit({"type": "objet3d", **ev})

    if not disponible():
        return {"ok": False, "raison": "générateur 3D non installé", "objets": {}}
    OBJETS.mkdir(parents=True, exist_ok=True)
    for t in travaux:
        t.setdefault("sortie", str(OBJETS / t["id"]))
        t.setdefault("graine", 1)
    t0 = time.time()
    await dire({"etape": "bascule", "total": len(travaux)})
    await liberer_llm()
    res = {"ok": False, "objets": {}, "liberation_s": round(time.time() - t0, 1)}
    base_mio = vram_utilisee_mio()   # carte sans modèle de langage : niveau à retrouver avant de le relancer
    try:
        libre = vram_libre_mio()
        res["vram_libre_mio"] = libre
        if libre < BESOIN_MIO:
            res["raison"] = (f"mémoire vidéo insuffisante pour le générateur 3D : {libre} Mio libres, {BESOIN_MIO} "
                             "nécessaires (un jeu ou un autre programme utilise la carte)")
            return res
        fichier = OBJETS / f".travaux-{os.getpid()}.json"
        fichier.write_text(json.dumps(travaux, ensure_ascii=False))
        log = open(JEU / "logs" / "objets3d.log", "a")
        log.write(f"=== {time.strftime('%F %T')} {json.dumps(travaux, ensure_ascii=False)}\n"); log.flush()
        env = {**os.environ, "HIP_VISIBLE_DEVICES": os.environ.get("HIP_R9700", "0")}
        proc = await asyncio.create_subprocess_exec(str(PYTHON_3D), str(SCRIPT), str(fichier), cwd=str(DOSSIER_3D),
                                                    stdout=asyncio.subprocess.PIPE, stderr=log, env=env,
                                                    start_new_session=True, limit=1 << 22)
        try:
            async def lire():
                while True:
                    ligne = await proc.stdout.readline()
                    if not ligne:
                        break
                    try:
                        ev = json.loads(ligne)
                    except ValueError:
                        continue
                    if "fin" in ev:
                        res["objets"] = {o["id"]: o for o in ev["fin"]}
                        res.update(secondes_generateur=ev.get("secondes"), vram_max_gio=ev.get("vram_max_gio"))
                    else:
                        await dire(ev)
                await proc.wait()
            await asyncio.wait_for(lire(), DELAI_GENERATION_S)
        except asyncio.TimeoutError:
            os.killpg(proc.pid, signal.SIGKILL)
            res["raison"] = f"générateur 3D arrêté après {DELAI_GENERATION_S} s"
        finally:
            fichier.unlink(missing_ok=True)
            log.close()
        if proc.returncode not in (0, None) and not res.get("raison"):
            res["raison"] = f"générateur 3D en erreur (code {proc.returncode}, logs/objets3d.log)"
        res["ok"] = bool(res["objets"]) and all(o.get("ok") for o in res["objets"].values())
        return res
    finally:
        # le pilote rend la mémoire du générateur un peu après sa sortie : relancer avant, c'est laisser --fit
        # mesurer une carte encore pleine (modèle placé en partie sur le processeur, beaucoup plus lent)
        t1 = time.time()
        while vram_utilisee_mio() > base_mio + 768 and time.time() - t1 < 60:
            await asyncio.sleep(0.25)
        res["retour_memoire_s"] = round(time.time() - t1, 1)
        res["duree_s"] = round(time.time() - t0, 1)
        relancer_llm()
        etat["derniere"] = {k: v for k, v in res.items() if k != "objets"}
        await dire({"etape": "fini", "ok": res["ok"], "duree_s": res["duree_s"]})

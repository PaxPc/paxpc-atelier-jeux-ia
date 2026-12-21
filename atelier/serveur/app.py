"""Atelier de jeux vidéo IA (PAXPC) : serveur de l'interface sur 127.0.0.1:8190.

Parler (bouton ou Espace) -> micro Elgato -> Whisper -> le modèle local écrit le jeu en direct -> vérification dans
un navigateur sans écran (auto-correction des erreurs) -> le jeu s'ouvre. Voix de l'IA : Piper, jouée par PipeWire.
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
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

import atelier as at
import objets3d
import studio_projet as sp
import voix
from lecteur import Lecteur

JEU = at.JEU
app = FastAPI()
clients: dict[WebSocket, asyncio.Queue] = {}  # une file d'envoi par page : jamais deux envois simultanés
boucle: asyncio.AbstractEventLoop | None = None
atelier = at.Atelier()
studio = sp.Studio(atelier)
etat = {"occupe": False, "actuel": None, "phase": "pret", "debut": None, "jetons": 0, "jetons_s": 0.0,
        "modele": ""}


async def diffuser(ev):
    # default : types numpy (float32, bool_) -> types Python
    texte = json.dumps(ev, ensure_ascii=False, default=lambda o: o.item() if hasattr(o, "item") else str(o))
    for f in list(clients.values()):
        f.put_nowait(texte)


def emit(ev):
    """Utilisable depuis n'importe quel thread."""
    if boucle:
        asyncio.run_coroutine_threadsafe(diffuser(ev), boucle)


lecteur = Lecteur(emit=emit, audio_dir=voix.AUDIO_DIR)
enregistreur = voix.Enregistreur(emit, ia_parle=lambda: lecteur.lecture_en_cours or not lecteur.file.empty())


async def dire(texte):
    if not texte:
        return
    url, duree = await asyncio.to_thread(voix.synthetiser, texte)
    lecteur.ajouter(url, texte, duree)
    await diffuser({"type": "ia_dit", "texte": texte})


NOUVEAU = re.compile(r"\b(nouveau|nouvelle|autre)\s+(jeu|partie)|\b(cr[ée]e|cr[ée]er|fais|fait|g[ée]n[èe]re|invente|"
                     r"programme|code)[-\s]*(moi\s+)?(un|une)\s+(jeu|petit jeu|course|shoot|casse|plateforme)|"
                     r"\bje (veux|voudrais) (un|une)\s+(jeu|course)|\bun jeu (de|du|d')", re.I)


def est_nouveau(texte):
    return etat["actuel"] is None or bool(NOUVEAU.search(texte))


def vram():
    for c in Path("/sys/class/drm").glob("card*/device/mem_info_vram_total"):
        tot = int(c.read_text())
        if tot > 30e9:
            return int((c.parent / "mem_info_vram_used").read_text()) // 1048576, tot // 1048576
    return 0, 0


async def traiter(texte):
    if etat["occupe"]:
        await dire("Une seconde, je termine le jeu en cours.")
        return
    texte = texte.strip()
    if len(texte) < 3:
        await dire("Je n'ai pas compris, tu peux répéter ?")
        return
    etat["occupe"] = True
    try:
        if sp.est_gros_projet(texte):
            await gros_projet(texte)
            return
        nouveau = est_nouveau(texte)
        actuel = None if nouveau else etat["actuel"]
        etat.update(phase="ecriture", debut=time.time(), jetons=0, jetons_s=0.0)
        await diffuser({"type": "debut", "demande": texte, "mode": "creation" if nouveau else "modification",
                        "base": (actuel or {}).get("titre")})
        t_jetons = []

        async def ev(e):
            if e["type"] == "jeton":
                etat["jetons"] += 1
                t_jetons.append(time.time())
                while t_jetons and t_jetons[0] < time.time() - 2:
                    t_jetons.pop(0)
                if len(t_jetons) > 5:
                    etat["jetons_s"] = (len(t_jetons) - 1) / max(t_jetons[-1] - t_jetons[0], 1e-3)
            elif e["type"] == "annonce":
                asyncio.create_task(dire(e["texte"]))
            elif e["type"] == "verification":
                etat["phase"] = "verification"
            elif e["type"] == "objet3d":
                etat["phase"] = "objet3d"
                if e.get("etape") == "debut":
                    asyncio.create_task(dire("Le jeu marche. Je fabrique maintenant son modèle en 3D, environ une minute."))
            elif e["type"] == "correction":
                etat["phase"] = "correction"
                asyncio.create_task(dire("Le jeu a une erreur au lancement. Je lis la console et je corrige."))
            elif e["type"] == "debut_code":
                etat["phase"] = "ecriture"
            elif e["type"] == "mesures":
                etat["jetons_s"] = e.get("jetons_s") or etat["jetons_s"]
            await diffuser(e)

        cr = await atelier.produire(texte, actuel, emit=ev)
        etat["phase"] = "pret"
        duree = cr["duree_s"]
        cr_ui = {k: v for k, v in cr.items() if k != "html"}
        if cr.get("fichier") and cr.get("html"):
            etat["actuel"] = {"fichier": cr["fichier"], "html": cr["html"], "titre": cr.get("titre")}
            await diffuser({**cr_ui, "mode": cr["type"], "type": "pret", "url": f"/jeux/{cr['fichier']}", "historique": at.historique()})
            o = cr.get("objet") or {}
            if cr["sans_erreur"] and o and not o.get("charge"):
                await dire(f"{cr.get('titre') or 'Ton jeu'} est prêt, mais le modèle 3D n'a pas pu être fabriqué : le joueur "
                           "garde ses formes simples. À toi de jouer !")
            elif cr["sans_erreur"]:
                await dire(f"C'est prêt ! {cr.get('titre') or 'Ton jeu'}, écrit en {round(duree)} secondes"
                           + (", avec son modèle 3D" if o.get("charge") else "") + ". À toi de jouer !")
            else:
                await dire("Le jeu est ouvert, mais il reste une erreur. Dis-moi ce qui ne va pas et je corrige.")
        else:
            await diffuser({**cr_ui, "mode": cr["type"], "type": "echec"})
            await dire("Je n'ai pas réussi à écrire ce jeu. Tu peux reformuler ?")
        with open(JEU / "logs/sessions.jsonl", "a") as f:
            f.write(json.dumps({"t": time.strftime("%F %T"), **cr_ui}, ensure_ascii=False) + "\n")
    except Exception as e:  # noqa: BLE001
        etat["phase"] = "pret"
        await diffuser({"type": "echec", "erreur": str(e)})
        await dire("Oups, le modèle ne répond pas. Vérifie que l'atelier est bien lancé.")
    finally:
        etat["occupe"] = False


async def gros_projet(texte):
    """Mode studio (≈ 30 min) : plan, puis modules un par un, chaque version validée jouable tout de suite."""
    etat.update(phase="plan", debut=time.time(), jetons=0, jetons_s=0.0)
    etat["studio"] = st = {"plan": None, "etapes": [], "etats": {}, "version": None}   # repris par une page qui se (re)connecte
    await diffuser({"type": "debut", "demande": texte, "mode": "gros-projet"})
    await dire("Gros projet ! J'écris d'abord le plan, puis je construis le jeu étape par étape.")
    t_jetons = []

    async def ev(e):
        if e["type"] in ("jeton", "pensee"):
            etat["jetons"] += 1
            t_jetons.append(time.time())
            while t_jetons and t_jetons[0] < time.time() - 2:
                t_jetons.pop(0)
            if len(t_jetons) > 5:
                etat["jetons_s"] = (len(t_jetons) - 1) / max(t_jetons[-1] - t_jetons[0], 1e-3)
        elif e["type"] == "annonce":
            asyncio.create_task(dire(e["texte"]))
        elif e["type"] == "plan":
            st.update(plan=e["plan"], etapes=e["etapes"])
        elif e["type"] == "etape":
            st["etats"][e["id"]] = {k: v for k, v in e.items() if k in ("etat", "duree_s")}
            etat["phase"] = {"test": "verification", "correction": "correction"}.get(e["etat"], "ecriture")
        elif e["type"] == "version":
            st["version"] = e
            etat["actuel"] = {"fichier": e["fichier"], "html": (JEU / "jeux" / e["fichier"]).read_text(), "titre": None}
        elif e["type"] == "mesures":
            etat["jetons_s"] = e.get("jetons_s") or etat["jetons_s"]
        elif e["type"] == "objet3d":
            etat["phase"] = "objet3d" if e.get("etape") != "fini" else "plan"
            if e.get("etape") == "debut":
                asyncio.create_task(dire("Je fabrique les voitures en 3D, environ trois minutes."))
        await diffuser(e)

    try:
        cr = await studio.produire(texte, emit=ev)
    finally:
        etat["studio"] = None
    etat["phase"] = "pret"
    cr_ui = {k: v for k, v in cr.items() if k != "html"}
    if cr.get("fichier"):
        etat["actuel"] = {"fichier": cr["fichier"], "html": cr["html"], "titre": cr.get("titre")}
        await diffuser({**cr_ui, "mode": "gros-projet", "type": "pret", "url": f"/jeux/{cr['fichier']}",
                        "historique": at.historique()})
        minutes = round(cr["duree_s"] / 60)
        await dire(f"{cr['titre']} est terminé : {len(cr['modules_valides'])} étapes sur {len(cr['etapes'])}, "
                   f"construit en {minutes} minutes. À toi de piloter !")
    else:
        await diffuser({**cr_ui, "mode": "gros-projet", "type": "echec"})
        await dire("Je n'ai pas réussi à construire ce projet.")
    with open(JEU / "logs/sessions.jsonl", "a") as f:
        f.write(json.dumps({"t": time.strftime("%F %T"), **cr_ui}, ensure_ascii=False, default=str) + "\n")


def fin_enregistrement(wav, duree):
    asyncio.run_coroutine_threadsafe(apres_micro(wav, duree), boucle)


async def apres_micro(wav, duree):
    if wav is None:
        await diffuser({"type": "transcription", "texte": "", "vide": True})
        return
    await diffuser({"type": "transcription_en_cours"})
    texte, t = await asyncio.to_thread(voix.transcrire, wav)
    await diffuser({"type": "transcription", "texte": texte, "whisper_s": round(t, 2), "parole_s": round(duree, 1)})
    await traiter(texte)


# --- API -----------------------------------------------------------------------------------
@app.post("/api/parler")
async def parler():
    if etat["occupe"]:
        return {"ok": False, "raison": "occupé"}
    lecteur.arreter("PAX parle")
    return {"ok": True, "actif": enregistreur.demarrer(fin_enregistrement)}


@app.post("/api/texte")
async def api_texte(d: dict):
    await diffuser({"type": "transcription", "texte": d.get("texte", ""), "clavier": True})
    asyncio.create_task(traiter(d.get("texte", "")))
    return {"ok": True}


@app.get("/api/historique")
async def api_historique():
    return at.historique()


@app.post("/api/ouvrir")
async def api_ouvrir(d: dict):
    f = JEU / "jeux" / Path(d["fichier"]).name
    if not f.exists():
        return JSONResponse({"ok": False}, 404)
    h = next((e for e in at.historique() if e["fichier"] == f.name), {})
    etat["actuel"] = {"fichier": f.name, "html": f.read_text(), "titre": h.get("titre")}
    await diffuser({"type": "ouvert", "url": f"/jeux/{f.name}", "titre": h.get("titre"), "fichier": f.name})
    return {"ok": True}


@app.post("/api/nouveau")
async def api_nouveau():
    etat["actuel"] = None
    await diffuser({"type": "ferme"})
    return {"ok": True}


@app.get("/api/etat")
async def api_etat():
    u, t = vram()
    return {"vram_mio": u, "vram_totale_mio": t, "phase": etat["phase"], "modele": etat["modele"],
            "modele_langage": objets3d.etat["llm"], "generateur_3d": objets3d.disponible(),
            "micro": enregistreur.nom_micro, "actuel": (etat["actuel"] or {}).get("fichier")}


@app.post("/api/arreter")
async def api_arreter():
    lecteur.arreter("arrêt")
    enregistreur.arreter()
    asyncio.get_running_loop().call_later(0.3, lambda: os.kill(os.getpid(), signal.SIGTERM))
    return {"ok": True}


@app.post("/api/fermer")
async def api_fermer():
    """Bouton « Fermer » : tout l'atelier s'arrête (comme l'icône « Arrêter l'atelier »), Firefox compris.
    arreter-atelier est détaché (setsid) : il survit à l'arrêt de ce serveur, qu'il termine lui-même."""
    subprocess.Popen([str(JEU / "bin" / "arreter-atelier"), "--silencieux"], start_new_session=True,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return {"ok": True}


@app.websocket("/ws")
async def ws(w: WebSocket):
    await w.accept()
    file = clients[w] = asyncio.Queue()

    async def envoyer():
        while True:
            await w.send_text(await file.get())

    expediteur = asyncio.create_task(envoyer())
    file.put_nowait(json.dumps({"type": "bonjour", "historique": at.historique(), "micro": enregistreur.nom_micro,
                                  "modele": etat["modele"], "occupe": etat["occupe"], "phase": etat["phase"],
                                  "actuel": (etat["actuel"] or {}).get("fichier"),
                                  "studio": etat.get("studio")}, ensure_ascii=False, default=str))
    try:
        while True:
            await w.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        clients.pop(w, None)
        expediteur.cancel()


async def tableau_de_bord():
    while True:
        u, t = vram()
        chrono = time.time() - etat["debut"] if etat["debut"] and etat["phase"] != "pret" else None
        await diffuser({"type": "stats", "vram_mio": u, "vram_totale_mio": t, "phase": etat["phase"],
                        "jetons": etat["jetons"], "jetons_s": round(etat["jetons_s"], 1),
                        "chrono": round(chrono, 1) if chrono is not None else None,
                        "micro_niveau": round(float(enregistreur.niveau), 3), "voix": round(float(lecteur.niveau_sortie()), 3)})
        await asyncio.sleep(0.25)


@app.on_event("startup")
async def demarrage():
    global boucle
    boucle = asyncio.get_running_loop()
    try:
        async with httpx.AsyncClient(timeout=3) as c:
            r = await c.get("http://127.0.0.1:8180/props")
            etat["modele"] = Path(r.json().get("model_path", "")).name.replace(".gguf", "")
    except Exception:  # noqa: BLE001
        pass
    asyncio.create_task(tableau_de_bord())
    await asyncio.to_thread(voix.piper)  # charge la voix d'avance


# Chaque jeu servi recense ses AudioContext (window.__contextes) : l'interface coupe le son du jeu pendant l'écoute,
# sinon la musique du jeu serait captée par le micro avec la voix.
SONS = ("<script>(()=>{const C=window.AudioContext||window.webkitAudioContext;if(!C)return;window.__contextes=[];"
        "const W=function(...a){const c=new C(...a);window.__contextes.push(c);return c};W.prototype=C.prototype;"
        "window.AudioContext=W;window.webkitAudioContext=W;})();</script>")


@app.get("/jeux/objets/{nom}")
async def objet_genere(nom: str):
    f = objets3d.OBJETS / Path(nom).name
    if f.suffix != ".glb" or not f.exists():
        return JSONResponse({"erreur": "introuvable"}, 404)
    return FileResponse(f, media_type="model/gltf-binary")


@app.get("/jeux/{nom}")
async def jeu(nom: str):
    f = JEU / "jeux" / Path(nom).name
    if not f.exists():
        return JSONResponse({"erreur": "introuvable"}, 404)
    if f.suffix != ".html":
        return FileResponse(f)
    html = f.read_text()
    i = html.lower().find("<head")
    i = html.find(">", i) + 1 if i >= 0 else 0
    return HTMLResponse(html[:i] + SONS + html[i:], headers={"Cache-Control": "no-store"})
@app.middleware("http")
async def sans_cache(requete, suite):
    """Interface et jeux toujours revalidés : sans cela, Firefox garde l'ancien atelier.js après une mise à jour."""
    reponse = await suite(requete)
    chemin = requete.url.path
    # médias lourds en cache, code toujours revalidé ; voitures générées : même nom, contenu nouveau à chaque simulation
    if not chemin.startswith("/lib/") or chemin.endswith((".js", ".json")) or "/modeles/voiture_" in chemin:
        reponse.headers["Cache-Control"] = "no-cache"
    return reponse


app.mount("/lib", StaticFiles(directory=JEU / "lib"), name="lib")
app.mount("/audio", StaticFiles(directory=voix.AUDIO_DIR), name="audio")
app.mount("/static", StaticFiles(directory=JEU / "serveur/static"), name="static")


@app.get("/")
async def index():
    """atelier.css / atelier.js suffixés par leur date de modification : une copie en cache n'est jamais réutilisée."""
    statique = JEU / "serveur/static"
    html = (statique / "index.html").read_text()
    for f in ("atelier.css", "atelier.js"):
        html = html.replace(f"/static/{f}", f"/static/{f}?v={int((statique / f).stat().st_mtime)}")
    return HTMLResponse(html, headers={"Cache-Control": "no-store"})

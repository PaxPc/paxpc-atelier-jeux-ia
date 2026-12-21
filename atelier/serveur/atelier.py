"""Cœur de l'atelier : demande -> jeu (génération, enregistrement, validation, auto-correction), historique."""
import json
import os
import re
import time
import unicodedata
from datetime import datetime
from pathlib import Path

import generateur as g
import objets3d
import io

import numpy as np
from PIL import Image

from validation import Validateur, ajuster_rayons, syntaxe, verifier_piste

JEU = Path(__file__).resolve().parents[1]
JEUX = JEU / "jeux"
HISTORIQUE = JEUX / "historique.json"
CORRECTIONS_MAX = 3
RAPIDE = re.compile(r"rapide|vite|accél|turbo", re.I)
SEUIL_VISIBLE = 0.005
ESSENTIELLES = {"boucle", "recommencer", "avancer", "afficher", "tirer", "lancer", "engager", "reapparaitre",
                "perdreVie", "placerFruit", "poserBriques", "ruban", "ajouterPlateforme", "nouvelEnnemi", "retirer"}  # part minimale de pixels changés (zone centrale) pour qu'une modification « se voie »
URL_BASE = "http://127.0.0.1:8190"


def _slug(t):
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", t).strip("-")[:40] or "jeu"


def historique(chemin=HISTORIQUE):
    try:
        return json.loads(chemin.read_text())
    except (OSError, ValueError):
        return []


def _ajouter_historique(entree, chemin=HISTORIQUE):
    h = [e for e in historique(chemin) if e["fichier"] != entree["fichier"]]
    h.insert(0, entree)
    chemin.write_text(json.dumps(h, ensure_ascii=False, indent=1))


def titre(html, defaut):
    m = re.search(r"<title>(.*?)</title>", html or "", re.S | re.I)
    return (m.group(1).strip() if m else "") or defaut


def contexte(erreur, html):
    """Ajoute la ligne de code fautive à une erreur du navigateur (« … (http://…/jeu.html:123:45) »)."""
    m = re.search(r"\.html:(\d+):\d+", erreur)
    lignes = html.splitlines()
    if m and 0 < int(m.group(1)) <= len(lignes):
        return f"{erreur} -> ligne {m.group(1)} : {lignes[int(m.group(1)) - 1].strip()[:160]}"
    return erreur


def genre_html(html):
    """Genre d'un jeu existant d'après sa ligne window.etatJeu (recettes de référence)."""
    m = re.search(r"window\.etatJeu\s*=\s*\{([^}]*)\}", html or "")
    champs = m.group(1) if m else ""
    for cle, genre in (("horsPiste", "course"), ("teteX", "serpent"), ("tirs", "tir"), ("auSol", "plateforme"),
                       ("raquetteX", "casse-briques")):
        if cle in champs:
            return genre
    return None


def part_changee(jpg_a, jpg_b):
    """Part des pixels nettement différents entre deux captures (image entière : une pluie peut n'apparaître que dans
    le ciel ; le HUD est identique d'une version à l'autre au même instant)."""
    a, b = (np.asarray(Image.open(io.BytesIO(x)).convert("RGB"), dtype=np.int16) for x in (jpg_a, jpg_b))
    if a.shape != b.shape:
        return 1.0
    return float(np.mean(np.abs(a - b).max(axis=2) > 40))


async def _rien(*_a, **_k):
    pass


class Atelier:
    def __init__(self, url_base=URL_BASE, dossier=JEUX):
        self.validateur = Validateur()
        self.url_base, self.dossier = url_base, dossier
        self.dossier.mkdir(parents=True, exist_ok=True)

    async def produire(self, demande, actuel=None, emit=_rien, pensee=False, remplacements=None):
        """Crée (actuel=None) ou modifie (actuel = {fichier, html, titre}) un jeu. emit(dict) : événements pour
        l'interface. remplacements : modifications/corrections par blocs AVANT/APRES (repli : fichier complet).
        Renvoie le compte rendu complet (mesures comprises)."""
        t0 = time.time()
        if remplacements is None:
            remplacements = os.environ.get("ATELIER_REMPLACEMENTS", "1") == "1"
        patch = bool(actuel) and remplacements   # la réponse attendue est-elle une liste de remplacements ?
        genre = genre_html(actuel["html"]) if actuel else g.genre(demande)
        objets = objets3d.disponible()   # générateur 3D installé : le modèle peut demander l'apparence 3D du joueur
        if actuel:
            msgs = [{"role": "system", "content": g.SYSTEME},
                    {"role": "user", "content": (g.message_modification_remplacements if patch else g.message_modification)(
                        actuel["html"], demande, genre, objets)}]
        else:
            msgs = [{"role": "system", "content": g.SYSTEME},
                    {"role": "user", "content": g.message_creation(demande, objets)}]
        msgs_depart = list(msgs)
        cr = {"demande": demande, "type": "modification" if actuel else "creation", "essais": [], "pensee": pensee,
              "genre": genre,
              "remplacements": remplacements}
        annonce_dite = False
        html, etape, fichier = (actuel or {}).get("html"), 0, None
        base_html, derniers_erreurs = html, []
        while True:
            tampon = []

            async def jeton(m):
                nonlocal annonce_dite
                tampon.append(m)
                await emit({"type": "jeton", "texte": m})
                if not annonce_dite:
                    t = "".join(tampon)
                    a = re.search(r"ANNONCE\s*:\s*(.+?)\n", t)
                    if a:
                        annonce_dite = True
                        await emit({"type": "annonce", "texte": a.group(1).strip().strip("*").strip()})

            await emit({"type": "debut_code", "etape": etape})
            texte, mesures = await g.generer(msgs, jeton, max_tokens=32000 if pensee else 16000, pensee=pensee)
            annonce, nouveau = g.extraire(texte)
            essai = {"etape": etape, **mesures, "annonce": annonce, "mode": "remplacements" if patch else "complet"}
            desc = g.couleur_imposee(demande, g.objet_demande(texte)) if objets else None
            if desc and not cr.get("objet"):
                cr["objet"] = {"description": desc}
                essai["objet"] = desc
            if patch:
                complet = nouveau   # le modèle a peut-être renvoyé le fichier complet au lieu de blocs
                nouveau, nb, echecs = g.appliquer(base_html, texte)
                essai.update(blocs=nb, blocs_introuvables=echecs)
                if nouveau is None and nb == 0 and complet is not None:
                    nouveau = complet
                    essai["fichier_complet_au_lieu_de_blocs"] = True
                if nouveau is None and nb == 0 and desc:   # seule l'apparence 3D change : le code reste tel quel
                    nouveau = base_html
                    essai["objet_seul"] = True
            essai["html_ok"] = nouveau is not None
            cr["essais"].append(essai)
            await emit({"type": "mesures", **mesures})
            if nouveau is None and patch:  # remplacements inapplicables : repli sur le fichier complet
                (self.dossier / "reponses").mkdir(exist_ok=True)   # gardée pour diagnostic
                (self.dossier / "reponses" / f"{datetime.now():%Y%m%d-%H%M%S}-blocs-etape{etape}.txt").write_text(texte)
                essai["erreurs"] = ["Remplacements inapplicables : " + "; ".join(essai["blocs_introuvables"])[:300]]
                if etape >= CORRECTIONS_MAX:
                    break
                patch = False
                msgs = [{"role": "system", "content": g.SYSTEME}, {"role": "user", "content": (
                    g.message_correction(base_html, derniers_erreurs) if derniers_erreurs
                    else g.message_modification(base_html, demande, genre))}]
                etape += 1
                continue
            if nouveau is None:
                essai["erreurs"] = ["Réponse sans fichier HTML exploitable"]
                (self.dossier / "reponses").mkdir(exist_ok=True)   # gardée pour diagnostic
                (self.dossier / "reponses" / f"{datetime.now():%Y%m%d-%H%M%S}-etape{etape}.txt").write_text(texte)
                if etape >= CORRECTIONS_MAX:
                    break
                msgs = msgs_depart   # on refait la demande de zéro (une relance « continue » ne marche pas)
                etape += 1
                continue
            html, reparations = g.reparer(nouveau)
            html, rep_objet = g.preparer_objet(html)
            reparations += rep_objet
            if genre and "window.etatJeu" not in html:   # ligne de test oubliée : recopiée du jeu d'origine ou de la recette
                ligne = re.search(r"window\.etatJeu\s*=\s*\{[^}]*\};?", actuel["html"] if actuel else
                                  (Path(__file__).parent / "recettes" / f"{genre}.js").read_text())
                rendus = [m.start() for m in re.finditer(r"renderer\.render\(", html)]
                if ligne and rendus:
                    i = html.rfind("\n", 0, rendus[-1]) + 1
                    html = html[:i] + "  " + ligne.group(0) + "   // remis par l'atelier (tests automatiques)\n" + html[i:]
                    reparations.append("ligne window.etatJeu remise avant le rendu")
            if reparations:
                essai["reparations"] = reparations
            if fichier:  # correction : même fichier, réécrit
                (self.dossier / fichier).write_text(html)
            else:
                fichier = self._enregistrer(html, demande, actuel)
            await emit({"type": "verification", "fichier": fichier})
            err_syntaxe = syntaxe(html)
            if not err_syntaxe and genre == "course" and not actuel:   # tracé choisi par le modèle : vérifié ici
                html, avant_r, apres_r = ajuster_rayons(html)
                if avant_r:
                    essai["rayons_ajustes"] = {"modele": avant_r, "code": apres_r}
                    (self.dossier / fichier).write_text(html)
                err_syntaxe = [f"Tracé de la piste refusé : {x}" for x in verifier_piste(html)]
            if not err_syntaxe and cr.get("objet") and not ("habiller(" in html and re.search(r"\b(?:const|let|var)\s+OBJET_JOUEUR\b", html)):
                err_syntaxe = ["Le modèle 3D du joueur (ligne OBJET) ne sera pas affiché : le code doit contenir "
                               "« const OBJET_JOUEUR = null; », import { habiller } from '/lib/objets.js'; et l'appel "
                               "habiller(groupeDuJoueur, OBJET_JOUEUR, { avant: '+z' }) juste après l'ajout du joueur à la scène."]
            if err_syntaxe:  # inutile d'ouvrir le navigateur : le script ne se chargera pas
                v = {"erreurs": err_syntaxe, "sans_erreur": False, "jouable": False, "rendu": False, "syntaxe": False}
            else:
                v = await self.validateur.valider(f"{self.url_base}/{self.dossier.relative_to(JEU)}/{fichier}", genre)
                v["erreurs"] = [contexte(e, html) for e in v["erreurs"]]
            capture = v.pop("capture", None)
            if capture:
                (self.dossier / (fichier[:-5] + ".jpg")).write_bytes(capture)
            essai.update(fichier=fichier, validation=v)
            for e in v.get("erreurs", []):
                # « let x = f(x) » dans la boucle (x utilisé dans sa propre déclaration) : on garde la variable
                # existante -> « x = f(x) » ; réparé par le code puis revérifié
                m = re.search(r"can't access lexical declaration '([\w$]+)' before initialization.*?ligne (\d+) :", e)
                if m and not essai.get("tdz_corrige"):
                    nom, no = m.group(1), int(m.group(2))
                    lignes = html.split("\n")
                    if 0 < no <= len(lignes) and re.search(rf"\b(?:let|const)\s+{re.escape(nom)}\s*=.*\b{re.escape(nom)}\b",
                                                           lignes[no - 1]):
                        lignes[no - 1] = re.sub(rf"\b(?:let|const)\s+({re.escape(nom)})\s*=", r"\1 =", lignes[no - 1], count=1)
                        html = re.sub(rf"\bconst\s+{re.escape(nom)}\s*=", f"let {nom} =", "\n".join(lignes))
                        essai["tdz_corrige"] = f"ligne {no} : let {nom} = … {nom} … -> {nom} = …"
                        (self.dossier / fichier).write_text(html)
                        v = await self.validateur.valider(f"{self.url_base}/{self.dossier.relative_to(JEU)}/{fichier}", genre)
                        v["erreurs"] = [contexte(x, html) for x in v["erreurs"]]
                        capture = v.pop("capture", None) or capture
                        if capture:
                            (self.dossier / (fichier[:-5] + ".jpg")).write_bytes(capture)
                        essai["validation"] = v
                    break
            noms = [m.group(1) for e in v.get("erreurs", []) for m in [re.search(r"ReferenceError: ([\w$]+) is not defined", e)] if m]
            if noms and not essai.get("noms_corriges"):
                # faute de frappe sur un nom (courve -> courbe) : réparée par le code puis revérifiée, sans le modèle
                corriges = []
                for nom in dict.fromkeys(noms):
                    html, juste = g.corriger_nom(html, nom)
                    if juste:
                        corriges.append(f"{nom} -> {juste}")
                        continue
                    html, remis = g.reinserer_recette(html, genre, nom)
                    corriges += [f"déclaration remise : {x.strip()}" for x in remis]
                if corriges:
                    essai["noms_corriges"] = corriges
                    (self.dossier / fichier).write_text(html)
                    v = await self.validateur.valider(f"{self.url_base}/{self.dossier.relative_to(JEU)}/{fichier}", genre)
                    v["erreurs"] = [contexte(e, html) for e in v["erreurs"]]
                    capture = v.pop("capture", None) or capture
                    if capture:
                        (self.dossier / (fichier[:-5] + ".jpg")).write_bytes(capture)
                    essai["validation"] = v
            if v.get("pannes"):
                # aucune erreur console, mais le jeu n'est pas jouable : c'est aussi un plantage pour le joueur
                v["erreurs"] = ["Aucune erreur dans la console, mais pendant le test automatique : " + x for x in v["pannes"]]
                v["sans_erreur"] = False
            if v["jouable"] and actuel and capture and not RAPIDE.search(demande) and not cr.get("objet"):
                # (vitesse : mesurée plus bas ; nouvelle apparence 3D : visible seulement après sa fabrication)
                # modification : elle doit se voir à l'écran dès les premières secondes (même instant, même scénario)
                ref, v_ref = await self._reference(actuel, genre)
                if ref:
                    v["part_changee"] = round(part_changee(ref, capture), 4)
                    if v["part_changee"] < SEUIL_VISIBLE:
                        v["erreurs"] = [f"Aucune erreur, mais la modification demandée (« {demande} ») ne se voit pas à "
                                        "l'écran pendant les 5 premières secondes de jeu : l'image est quasi identique à "
                                        "l'ancienne version. Rends-la bien visible tout de suite, devant la caméra dès le "
                                        "départ (et pendant toute la partie)."]
                        v["sans_erreur"] = v["jouable"] = False
            if v["jouable"] and actuel and RAPIDE.search(demande):
                _, v_ref = await self._reference(actuel, genre)
                vmax, vmax_ref = ((x or {}).get("sondes", {}).get("vitesse_max") for x in (v, v_ref))
                if v["jouable"] and RAPIDE.search(demande) and vmax is not None and vmax_ref:
                    v["vitesse_max_avant"] = vmax_ref
                    if vmax < vmax_ref * 1.15:  # « plus rapide » : la voiture doit vraiment aller plus vite
                        v["erreurs"] = [f"Aucune erreur, mais la voiture ne va pas plus vite qu'avant : vitesse atteinte "
                                        f"{vmax:.0f} contre {vmax_ref:.0f} avant, après le même temps d'accélération. "
                                        "Augmente la vitesse maximale ET l'accélération."]
                        v["sans_erreur"] = v["jouable"] = False
            if v["sans_erreur"] or etape >= CORRECTIONS_MAX:
                break
            # même erreur deux fois de suite dans une fonction secondaire (décor, effet) : on la fait supprimer
            fonction = lambda errs: next((m.group(1) for e in errs for m in [re.search(r"\(at ([A-Za-z_$][\w$]*) \(", e)] if m), None)  # noqa: E731
            precedentes = [x.get("validation", {}).get("erreurs", []) for x in cr["essais"][:-1]]
            f_cour = fonction(v["erreurs"])
            if (f_cour and f_cour not in ESSENTIELLES and precedentes and fonction(precedentes[-1]) == f_cour):
                v["erreurs"] = v["erreurs"] + [f"Cette erreur résiste dans la fonction {f_cour} : c'est un élément secondaire. "
                                               f"SUPPRIME la fonction {f_cour} et tous ses appels, sans rien changer d'autre."]
            await emit({"type": "correction", "erreurs": v["erreurs"]})
            # 1re correction par remplacements (rapide) ; si l'erreur résiste, fichier complet réécrit
            derniers_erreurs, base_html = v["erreurs"], html
            patch = remplacements and not any(x.get("mode") == "remplacements" and x.get("validation") for x in cr["essais"])
            msgs = [{"role": "system", "content": g.SYSTEME},
                    {"role": "user", "content": (g.message_correction_remplacements if patch else g.message_correction)(
                        html, v["erreurs"])}]
            etape += 1
        dernier = cr["essais"][-1]
        v = dernier.get("validation") or {}
        if cr.get("objet") and v.get("sans_erreur") and dernier.get("fichier"):
            html, v = await self._habiller(cr, dernier, html, genre, emit, demande)
        cr.update(duree_s=round(time.time() - t0, 1), fichier=dernier.get("fichier"),
                  sans_erreur=bool(v.get("sans_erreur")), jouable=bool(v.get("jouable")),
                  corrections=len(cr["essais"]) - 1, html=html)
        if cr["fichier"]:
            entree = {"fichier": cr["fichier"], "titre": titre(html, demande), "demande": demande,
                      "date": datetime.now().isoformat(timespec="seconds"), "parent": (actuel or {}).get("fichier"),
                      "sans_erreur": cr["sans_erreur"], "jouable": cr["jouable"], "duree_s": cr["duree_s"]}
            _ajouter_historique(entree, self.dossier / "historique.json")
            cr["titre"] = entree["titre"]
        return cr

    async def _habiller(self, cr, essai, html, genre, emit, demande):
        """Jeu validé avec ses formes simples : fabrique l'apparence 3D demandée (modèle de langage déchargé pendant ce
        temps), la pose dans OBJET_JOUEUR, puis revalide. Échec : le jeu garde ses formes simples (rien n'est perdu)."""
        o = cr["objet"]
        fichier = essai["fichier"]
        await emit({"type": "objet3d", "etape": "debut", "description": o["description"]})
        oid = objets3d.nouvel_id(_slug(fichier[:-5].split("-", 2)[-1] if fichier[:8].isdigit() else fichier[:-5]))
        r = await objets3d.fabriquer([{"id": oid, "description": o["description"], "genre": "objet"}], emit)
        o.update({k: r.get(k) for k in ("ok", "raison", "duree_s", "liberation_s", "secondes_generateur", "vram_max_gio",
                                         "vram_libre_mio")})
        res = r.get("objets", {}).get(oid) or {}
        o.update(faces=res.get("faces"), secondes_objet=res.get("secondes_objet"))
        v = essai["validation"]
        if not r["ok"]:
            o["charge"] = False
            return html, v
        url = f"/jeux/objets/{oid}.glb"
        html2 = g.poser_objet(html, url)
        (self.dossier / fichier).write_text(html2)
        await emit({"type": "verification", "fichier": fichier})
        v2 = await self.validateur.valider(f"{self.url_base}/{self.dossier.relative_to(JEU)}/{fichier}", genre)
        v2["erreurs"] = [contexte(e, html2) for e in v2["erreurs"]]
        etat3d = ((v2.get("objets3d") or {}).get(url) or {})
        o["etat_navigateur"] = etat3d
        capture = v2.pop("capture", None)
        if v2.get("sans_erreur") and etat3d.get("etat") == "charge":
            o.update(charge=True, url=url)
            if capture:
                (self.dossier / (fichier[:-5] + ".jpg")).write_bytes(capture)
            essai["validation_3d"] = v2
            return html2, v2
        (self.dossier / fichier).write_text(html)   # formes simples gardées
        o.update(charge=False, raison=o.get("raison") or f"modèle 3D refusé au test : {etat3d or v2.get('erreurs', [])[:2]}")
        return html, v

    async def _reference(self, actuel, genre):
        """Capture et mesures (même scénario de touches) de la version avant modification ; validée une fois si besoin."""
        jpg = self.dossier / (actuel["fichier"][:-5] + ".jpg")
        mes = self.dossier / (actuel["fichier"][:-5] + ".mesures.json")
        if not (jpg.exists() and mes.exists()) and (self.dossier / actuel["fichier"]).exists():
            v = await self.validateur.valider(f"{self.url_base}/{self.dossier.relative_to(JEU)}/{actuel['fichier']}", genre)
            if v.get("capture"):
                jpg.write_bytes(v.pop("capture"))
            mes.write_text(json.dumps(v, ensure_ascii=False, default=str))
        return (jpg.read_bytes() if jpg.exists() else None), (json.loads(mes.read_text()) if mes.exists() else None)

    def _enregistrer(self, html, demande, actuel):
        base = (actuel["fichier"].rsplit("-v", 1)[0] if actuel and re.search(r"-v\d+\.html$", actuel["fichier"])
                else (actuel["fichier"][:-5] if actuel else f"{datetime.now():%Y%m%d-%H%M%S}-{_slug(demande)}"))
        if actuel:
            n = 2
            while (self.dossier / f"{base}-v{n}.html").exists():
                n += 1
            nom = f"{base}-v{n}.html"
        else:
            nom = f"{base}.html"
            k = 2
            while (self.dossier / nom).exists():
                nom = f"{base}-{k}.html"
                k += 1
        (self.dossier / nom).write_text(html)
        return nom

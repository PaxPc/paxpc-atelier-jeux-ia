"""Mode « gros projet » : le modèle local construit un grand jeu comme un studio, étape par étape.

1. Plan : le modèle écrit le plan du jeu (titre, idée, fonctionnalités, ce que chaque module apporte), affiché.
2. Construction : un module à la fois, à partir du module de référence testé (serveur/studio/simu), adapté au plan.
   Après chaque module, le jeu assemblé (modules validés + nouveau module) est testé dans Firefox sans écran par les
   sondes de tous les modules présents (serveur/sondes_simu.py) ; erreurs -> correction par le modèle (au plus
   CORRECTIONS_MAX fois). Un module qui résiste est retiré (et ceux qui en dépendent) : on garde la dernière version
   qui marche. Chaque version validée est jouable tout de suite (événement « version »).
3. Essai final : une course complète en pilotage automatique (la course doit se terminer, classement compris).
"""
import json
import random
import re
import time
from datetime import datetime
from pathlib import Path

import atelier as at
import generateur as g
import objets3d
import sondes_simu
from studio.assembler import assembler
from studio.circuit import ajuster_circuit, verifier_circuit, verifier_construction
from validation import syntaxe

JEU = Path(__file__).resolve().parents[1]
SIMU = Path(__file__).parent / "studio" / "simu"
CORRECTIONS_MAX = 3
GROS_PROJET = re.compile(r"gros projet|grand projet|vraie simulation|"
                         r"simulation (de |d'une |d')?(voiture|course|conduite|auto|rallye|pilotage)|simu(lation)? auto", re.I)
# « prends ton temps » seul peut accompagner une simple modification : il faut aussi parler de voiture.
TEMPS = re.compile(r"prends? (bien |tout )?ton temps", re.I)
VOITURE = re.compile(r"voiture|simulation|\bauto|rallye", re.I)

SYSTEME = """Tu es le développeur principal d'un petit studio de jeux vidéo, expert en JavaScript et Three.js (r160). \
Tu construis un grand jeu MODULE PAR MODULE : à chaque étape, on te donne le plan du jeu, le code déjà validé des \
modules précédents et un MODULE DE RÉFÉRENCE testé. Tu écris UNIQUEMENT le module demandé.

RÈGLES (obligatoires) :
- Pars du module de référence : garde sa logique (lignes « À GARDER »), ses noms, les id des éléments HTML, les champs
  de J.etat et les crochets J.debug qu'il définit, et ses réglages de physique ; adapte au plan les lignes « PERSONNALISABLE » (thème, couleurs, noms, formes, décor) et
  enrichis le rendu si c'est sûr.
- Le module s'ajoute À LA SUITE du code déjà validé, dans le même <script type="module"> : n'y redéclare AUCUN nom déjà
  déclaré, n'importe rien (THREE et RESSOURCES sont déjà importés), utilise uniquement les ressources de /lib/ via
  RESSOURCES, sans CDN ni URL externe, pas de touche Entrée (réservée à l'atelier).
- Le jeu doit rester fluide : au plus 1500 particules (pluie, neige, fumée), pas de boucle JS sur des milliers
  d'éléments à chaque image, pas de nouvelle lumière qui projette des ombres (le socle en a une, qui suit la voiture).
- Réalisme obligatoire : ciel HDRI jour/coucher/nuit, matériaux PBR couleur/normale/ORM, post-traitement AO+bloom+ACES+FXAA.
  Appelle RESSOURCES.chargerVoiture pour le joueur et quatre modèles différents pour les adversaires. Ne remplace
  jamais les voitures ou la végétation par des primitives. Garde les roues, feux et livrées glTF.
- Décor : creerForet avec au moins 7 500 arbres d'au moins 12 m et 52 000 petites plantes/rochers du catalogue, tapis
  dense près de la piste, lisière sur plusieurs rangs jusqu'aux pentes boisées (distances et échelles de la référence),
  LOD et imposteurs ; les arbres couvrent au moins 22 % de chaque vue de piste. Espèces selon le lieu du plan.
- Route : garde RESSOURCES.creerMateriauRoute (asphalte 2K, vibreurs, peinture, accotements) et rubanPiste avec aRoute ;
  traces : garde RESSOURCES.creerTracesPneus et son actualiser(...) pour le joueur et les adversaires (lignes À GARDER).
- Rendu : garde creerPostTraitement {cinema:true}, creerCascadesSoleil, ciels 4K du socle, voitures « _hd », creerPluie (lignes À GARDER) : ne les retire pas.
- Son : OGG réels uniquement via chargerSon/creerMoteur, fondu charge/levée selon régime, micros capot/échappement,
  adversaires HRTF, compresseur final. Ni createOscillator, ni createBuffer de bruit généré.
- Adversaires (07) : choisis les noms et couleurs, pas les profils de conduite. Garde toutes les valeurs de
  PROFILS_PILOTES et l'appel RESSOURCES.creerPilotesIA : quatre caractères, erreurs bornées et dépassements.
  Ne réécris pas la bibliothèque et n'uniformise ni vitesses, ni accélérations, ni freinages, ni trajectoires.
- Garde preparer(), les await des chargements, J.demarrerRendu appelé par l'assembleur, les pauses visibilité/
  postMessage et J.pauseSon. Un seul module (05-hud) écrit hud-tour, toujours « 1 / 3 » au départ.
- Garde TOUT le détail de la référence ; personnalise les noms du catalogue, densités au-dessus des planchers,
  couleurs, textes et heure marqués PERSONNALISABLE. Modules <= 300 lignes (03 et 09 <= 340), total <= 2 900.
- API Three.js r160 uniquement (BufferGeometry, pas de THREE.Geometry ni .vertices).
- Code complet, sans « TODO » ni « … ».

FORMAT DE RÉPONSE :
ANNONCE: <une phrase orale en français, 12 mots maximum, qui dit ce que tu construis>
```js
// ===== MODULE <id> =====
(le code du module)
```
Rien après le bloc."""

def resume_catalogue():
    """Noms stables et usages, sans encombrer le contexte avec les métadonnées techniques."""
    c = json.loads((JEU / "lib/ressources/catalogue.json").read_text())
    usages = {"texture": "PBR couleur/normale/ORM", "ciel": "fond HDRI + PMREM",
              "arbre": "forêt instanciée, LOD/imposteur", "buisson": "lisières et bas-côtés",
              "herbe": "tapis dense près de piste", "rocher": "talus et rocailles"}
    lignes = ["CATALOGUE LOCAL (API RESSOURCES, fichiers servis dans /lib/ressources/) :"]
    for section in ("textures", "ciels", "modeles", "voitures"):
        lignes.append(section + " : " + "; ".join(
            f"{nom} ({e.get('genre') or usages.get(e.get('type'), section)})"
            for nom, e in c[section].items()))
    lignes.append("Alpin : sapin, pin, herbes, fougere, roche/neige ; tropical : arbre_ile, jacaranda, buissons.")
    lignes.append("Sons : creerMoteur(ctx,{micro:'echap'|'capot'|'loin',spatial,destination}) ; effets "
                  + ", ".join(n for n in c["sons"] if not n.startswith("moteur_charge_") and not n.startswith("moteur_levee_")))
    return "\n".join(lignes)


LIEUX = ["col de montagne enneigé", "côte méditerranéenne au coucher du soleil", "désert de canyons rouges",
         "forêt d'automne", "campagne toscane", "circuit urbain de nuit", "île tropicale", "plaine écossaise sous la pluie",
         "volcan islandais", "lac alpin au printemps"]
# Demande qui fixe déjà le lieu ou l'heure : aucun lieu imposé au hasard (le 31/10, « circuit urbain de nuit » tiré au
# sort a remplacé « une course de jour, en fin d'après-midi, dans une vallée boisée »).
LIEU_DEMANDE = re.compile(r"vall[ée]e|for[êe]t|\bbois|montagne|\bcol\b|c[ôo]te|\bmer\b|d[ée]sert|plage|\b[îi]le\b|\blac\b|campagne"
                          r"|ville|urbain|volcan|canyon|neige|jungle|plaine|colline", re.I)
JOUR = re.compile(r"\bjour\b|journ[ée]e|apr[èe]s-midi|matin|\bmidi\b|coucher|cr[ée]puscule", re.I)
NUIT = re.compile(r"\bnuit|nocturne", re.I)
FIN_APRES_MIDI = re.compile(r"fin d.apr[èe]s-midi|coucher|cr[ée]puscule", re.I)


def verifier_demande(mid, code, demande):
    """L'heure demandée par le joueur prime sur le plan : jour = pas de départ de nuit ; fin d'après-midi = coucher doré."""
    demande = demande or ""
    if not re.search(r"neige|enneig|hiver|glacier", demande, re.I):
        neige = re.search(r"(?:ALTITUDE_NEIGE\s*=\s*|altitudeNeige\s*:\s*)(\d+)", code)
        if neige and int(neige.group(1)) < 250:
            return [f"Neige à {neige.group(1)} m : garde au moins 250 m (ALTITUDE_NEIGE et altitudeNeige), sinon le fond de vallée se couvre de neige ; la demande n'en parle pas."]
    if not JOUR.search(demande) or NUIT.search(demande):
        return []
    if mid == "01-socle" and re.search(r"NUIT_AU_DEPART\s*=\s*true", code):
        return ["La demande est une course de jour : garde NUIT_AU_DEPART = false (la nuit n'est pas demandée)."]
    h = re.search(r"HEURE_DEPART\s*=\s*([\d.]+)", code) if mid == "09-ambiance" else None
    if h:
        lo, hi = (17.0, 17.5) if FIN_APRES_MIDI.search(demande) else (8.0, 17.5)
        if not lo <= float(h.group(1)) <= hi:
            return [f"La demande fixe l'heure : HEURE_DEPART = {h.group(1)} ne convient pas, choisis entre {lo} et {hi} "
                    "(fin d'après-midi : 17,3 donne le coucher de soleil doré pendant toute la course)."]
    return []


FORMES = ["haricot", "goutte d'eau", "triangle aux coins très arrondis", "rein", "trapèze arrondi", "lettre D",
          "ovale cabossé", "poire", "boomerang épais", "cœur très arrondi"]


ROOT_LIB = Path(__file__).resolve().parents[1] / "lib"
# Noms des voitures générées (repris par les modules de référence 03-voiture et 07-adversaires)
NOMS_VOITURES = ["voiture_joueur", "voiture_adversaire_1", "voiture_adversaire_2", "voiture_adversaire_3",
                 "voiture_adversaire_4"]
VOITURES_DEFAUT = ["a green GT3 race car with a big rear wing", "a white and blue endurance prototype race car",
                   "an orange 1980s rally car with roof lights", "a black and yellow American stock car",
                   "a sleek red sports car"]


def est_gros_projet(texte):
    """Seule la simulation de voiture existe en gros projet : un autre genre nommé (serpent, tir…) reste un jeu rapide."""
    texte = texte or ""
    if not objets3d.disponible():
        return False   # voitures fabriquées par le générateur 3D local : sans lui, pas de simulation
    demande = GROS_PROJET.search(texte) or (TEMPS.search(texte) and VOITURE.search(texte))
    return bool(demande) and g.genre(texte) in (None, "course")


def modules():
    return json.loads((SIMU / "modules.json").read_text())


def reference(mid):
    return (SIMU / f"{mid}.js").read_text()


def _json(texte):
    texte = re.sub(r"<think>.*?</think>", "", texte, flags=re.S)
    m = re.search(r"```(?:json)?\s*\n(.*?)```", texte, re.S) or re.search(r"(\{.*\})", texte, re.S)
    try:
        return json.loads(m.group(1)) if m else None
    except ValueError:
        return None


def extraire_module(texte, mid):
    """(annonce, code) du module dans la réponse ; code = None si pas de bloc exploitable."""
    texte = re.sub(r"<think>.*?</think>", "", texte, flags=re.S)
    m = re.search(r"ANNONCE\s*:\s*(.+)", texte)
    annonce = m.group(1).strip().strip("*").strip() if m else ""
    blocs = re.findall(r"```(?:js|javascript)?\s*\n(.*?)(?:```|$)", texte, re.S)
    code = max(blocs, key=len).strip() if blocs else None
    if code:
        code = re.sub(r"^\s*import\s+\*\s+as\s+THREE\s+from\s+['\"]three['\"];?\s*$", "", code, flags=re.M)
        code = re.sub(r"^// ===== MODULE [^\n]*\n?", "", code.lstrip()).strip() + "\n"   # en-tête remis par l'assembleur
    return annonce, code


def message_plan(demande, mods, lieu, forme):
    etapes = "\n".join(f"- {m['id']} ({m['titre']}) : {m['resume']} — à décider : {m['personnaliser']}" for m in mods)
    return f"""{resume_catalogue()}

Demande du joueur : « {demande} »

Écris le PLAN de ce jeu (une simulation de voiture complète, construite module par module). Idée imposée pour varier :
{f"lieu « {lieu} », " if lieu else ""}circuit en forme de « {forme} » (sauf si la demande précise autre chose).
{"" if lieu else "Le lieu et l'heure sont ceux de la demande : respecte-les exactement (titre, ambiance, décor)."}

Modules (ordre fixe) :
{etapes}

Réponds par une ligne ANNONCE: <phrase orale de 12 mots maximum> puis un bloc ```json``` :
{{"titre": "nom du jeu (2 à 4 mots)", "idee": "le jeu en une phrase", "lieu": "…", "ambiance": "heure, météo, lumière",
 "palette": "couleurs dominantes", "voiture": "description de la voiture du joueur",
 "voitures_3d": {{"joueur": "la voiture du joueur EN ANGLAIS (6 à 15 mots : type, couleurs, style ; sans marque ni texte)",
   "adversaires": ["4 voitures EN ANGLAIS, toutes différentes de forme et de couleur, même format"]}},
 "adversaires": ["4 noms de pilotes"], "fonctionnalites": ["6 à 10 fonctionnalités clés, courtes"],
 "etapes": {{"<id du module>": "ce que ce module apportera DANS CE JEU (une phrase concrète)", …}}}}"""


BUDGET_VALIDE = 42000  # caractères (≈ 13 k jetons) de code déjà validé dans le message, contexte du modèle : 49 k


def interface(mid, code):
    """En-tête et déclarations de premier niveau d'un module : les noms qu'un module suivant peut utiliser."""
    garde = [l if len(l) <= 150 else l[:147] + "…" for i, l in enumerate(code.splitlines())
             if (i < 10 and l.startswith("//"))
             or re.match(r"(export )?(async )?(const|let|var|function|class)\b|J\.[\w.]+ *=|window\.\w+ *=", l)]
    return f"// ===== MODULE {mid} (interface seule : en-tête et déclarations, corps omis) =====\n" + "\n".join(garde) + "\n"


def vue_valide(valides, mod):
    """Code déjà validé pour le message : complet s'il tient dans le budget ; sinon les dépendances directes en entier
    et les autres modules par leur interface ; sinon tout par l'interface."""
    complet = "".join(f"// ===== MODULE {x} =====\n{c}" for x, c in valides)
    if len(complet) <= BUDGET_VALIDE:
        return complet
    deps = set(mod.get("depend_de", []))
    mixte = "".join(f"// ===== MODULE {x} =====\n{c}" if x in deps else interface(x, c) for x, c in valides)
    if len(mixte) <= BUDGET_VALIDE:
        return mixte
    return "".join(interface(x, c) for x, c in valides)


def verifier_taille_module(mid, code, valides):
    """Budget du contexte Qwen : refuse une réécriture trop longue avant sa validation navigateur."""
    lignes = len(code.splitlines())
    limite = 340 if mid in ('03-voiture', '09-ambiance') else 300
    total = lignes + sum(len(c.splitlines()) for _, c in valides)
    if lignes > limite or total > 2900:
        return [f"Module trop long : {lignes} lignes (maximum {limite}), total {total} (maximum 2900). "
                "Garde les appels courts à RESSOURCES ; personnalise le catalogue et conserve la logique À GARDER."]
    return []


def message_module(plan, code_valide, mod, ids_valides, erreurs=None, code_essai=None):
    ref = reference(mod["id"])
    tete = (f"{resume_catalogue()}\n\nPLAN DU JEU :\n```json\n{json.dumps(plan, ensure_ascii=False, indent=1)}\n```\n\n"
            f"CODE DÉJÀ VALIDÉ (modules {', '.join(ids_valides) or 'aucun'}) — ne le réécris pas :\n```js\n{code_valide}\n```\n\n")
    if erreurs:
        liste = "\n".join(f"- {e}" for e in erreurs[:8])
        return (tete + f"Ton module {mod['id']} a été testé dans le navigateur et ne passe pas :\n{liste}\n\n"
                f"Ton module :\n```js\n{code_essai}\n```\n\nMODULE DE RÉFÉRENCE (testé, il marche) :\n```js\n{ref}\n```\n\n"
                f"Corrige la cause (compare avec la référence) et renvoie le module {mod['id']} COMPLET corrigé, "
                "au format demandé (ANNONCE puis le bloc ```js```).")
    return (tete + f"ÉTAPE : écris le module {mod['id']} — {mod['titre']}.\nDans ce jeu : "
            f"{plan.get('etapes', {}).get(mod['id']) or mod['resume']}\nÀ adapter au plan : {mod['personnaliser']}\n\n"
            f"MODULE DE RÉFÉRENCE (testé, il marche) :\n```js\n{ref}\n```")


async def _rien(*_a, **_k):
    pass


class Studio:
    def __init__(self, atelier):
        self.at = atelier                    # validateur (navigateur partagé), dossier des jeux, URL de base
        self.dossier = atelier.dossier

    async def _tester(self, html, nom, ids, complete=False):
        """Écrit la version et la passe aux sondes des modules présents. Renvoie (rapport, capture jpg)."""
        (self.dossier / nom).write_text(html)
        url = f"{self.at.url_base}/{self.dossier.relative_to(JEU)}/{nom}"
        err = syntaxe(html)
        if not err and len(re.findall(r"^\s*(?:await\s+)?J\.demarrerRendu\(\)", html, re.M)) != 1:
            err = ["J.demarrerRendu() doit être appelé une seule fois, par l'assembleur, après tous les modules."]
        if err:
            return {"erreurs": err, "pannes": [], "jouable": False}, None
        v = self.at.validateur
        async with v._verrou:
            nav = await v._navigateur()
            ctx = await nav.new_context(viewport={"width": 960, "height": 540})
            try:
                s = await sondes_simu.sonder(ctx, url, ids)
                capture = s.pop("capture", None)
                if complete and not s.get("erreurs") and "08-course" in ids:
                    s["course_complete"] = await sondes_simu.course_complete(ctx, url)
            finally:
                await ctx.close()
        s["pannes"] = [] if s.get("erreurs") else sondes_simu.pannes(s, ids)
        cc = s.get("course_complete")
        if cc and not s["pannes"] and not (cc.get("terminee") and cc.get("classement_valide") and not cc.get("erreurs")):
            s["pannes"].append("course complète en pilotage automatique (1 tour) : " + (
                "; ".join(cc.get("erreurs") or []) or f"phase {cc.get('phase')}, classement valide : {cc.get('classement_valide')}"))
        s["jouable"] = not s.get("erreurs") and not s["pannes"]
        return s, capture

    async def _voitures(self, plan, cr, emit):
        """Fabrique les voitures du plan (joueur + 4 adversaires) au format du catalogue (roues séparées) et les inscrit
        dans lib/ressources/catalogue.json sous des noms fixes (ceux des modules de référence). Une voiture ratée garde
        le modèle de la simulation précédente s'il existe ; sinon un second essai. Renvoie les noms encore manquants."""
        v3 = plan.get("voitures_3d") if isinstance(plan.get("voitures_3d"), dict) else {}
        adv = [x for x in (v3.get("adversaires") or []) if isinstance(x, str) and len(x) > 3][:4]
        adv += VOITURES_DEFAUT[len(adv):]
        joueur = v3.get("joueur") if isinstance(v3.get("joueur"), str) and len(v3.get("joueur")) > 3 else VOITURES_DEFAUT[4]
        voulu = dict(zip(NOMS_VOITURES, [joueur] + adv))
        dossier = objets3d.OBJETS / "voitures"
        modeles = ROOT_LIB / "ressources" / "modeles"
        cr["voitures_3d"] = {"descriptions": voulu, "essais": []}
        restant = dict(voulu)
        for essai in range(2):
            travaux = [{"id": n, "description": d, "genre": "voiture", "graine": 11 + 7 * essai + i,
                        "sortie": str(dossier / n), "longueur": 4.6}
                       for i, (n, d) in enumerate(restant.items())]
            r = await objets3d.fabriquer(travaux, emit)
            cr["voitures_3d"]["essais"].append({k: r.get(k) for k in ("ok", "raison", "duree_s", "secondes_generateur",
                                                                       "vram_max_gio")})
            cat_f = ROOT_LIB / "ressources" / "catalogue.json"
            cat = json.loads(cat_f.read_text())
            for n, o in (r.get("objets") or {}).items():
                if not o.get("ok"):
                    continue
                modeles.mkdir(parents=True, exist_ok=True)
                (modeles / f"{n}.glb").write_bytes((dossier / f"{n}-simu.glb").read_bytes())
                e = dict(o["catalogue"])
                e["fichiers"] = [{"fichier": f"modeles/{n}.glb", "octets": e["octets"]}]
                e["role_conseille"] = "joueur" if n == NOMS_VOITURES[0] else "adversaire"
                for nom in (n, f"{n}_hd"):
                    cat["voitures"][nom] = {"nom": nom, **e}
                restant.pop(n, None)
            cat_f.write_text(json.dumps(cat, ensure_ascii=False, indent=1))
            if not restant:
                return []
            if essai == 0 and all((modeles / f"{n}.glb").exists() and f"{n}_hd" in cat["voitures"] for n in restant):
                cr["voitures_3d"]["anciennes_gardees"] = list(restant)
                return []
        return [n for n in restant if not ((modeles / f"{n}.glb").exists())]

    async def produire(self, demande, emit=_rien):
        t0 = time.time()
        mods = modules()
        cr = {"demande": demande, "type": "gros-projet", "etapes": [], "plan": None}
        base = f"{datetime.now():%Y%m%d-%H%M%S}-simu"
        fichier, essai_f = f"{base}.html", f"{base}.essai.html"

        # --- 1. plan ---
        await emit({"type": "studio_phase", "phase": "plan"})
        await emit({"type": "debut_code", "etape": 0, "titre": "Plan du jeu"})
        plan, mesures_plan = None, []
        for _ in range(2):
            texte, mes = await g.generer([{"role": "system", "content": SYSTEME}, {"role": "user", "content": message_plan(
                demande, mods, None if LIEU_DEMANDE.search(demande) or JOUR.search(demande) or NUIT.search(demande)
                else random.choice(LIEUX), random.choice(FORMES))}],
                lambda m: emit({"type": "jeton", "texte": m}), max_tokens=6000)
            mesures_plan.append(mes)
            await emit({"type": "mesures", **mes})
            plan = _json(texte)
            if isinstance(plan, dict) and plan.get("titre"):
                a = re.search(r"ANNONCE\s*:\s*(.+)", texte)
                if a:
                    await emit({"type": "annonce", "texte": a.group(1).strip().strip("*")})
                break
        if not isinstance(plan, dict) or not plan.get("titre"):
            plan = {"titre": "Simulation de course", "idee": demande, "etapes": {}}
            cr["plan_par_defaut"] = True
        plan.setdefault("etapes", {})
        cr["plan"], cr["plan_mesures"] = plan, mesures_plan
        await emit({"type": "plan", "plan": plan, "etapes": [
            {"id": m["id"], "titre": m["titre"], "detail": plan["etapes"].get(m["id"]) or m["resume"]} for m in mods]})

        # --- 1 bis. les cinq voitures, fabriquées en 3D sur la carte (modèle de langage en pause pendant ce temps) ---
        manque = await self._voitures(plan, cr, emit)
        if manque:
            cr.update(duree_s=round(time.time() - t0, 1), fichier=None, html=None, modules_valides=[],
                      echec=f"voitures 3D non fabriquées : {', '.join(manque)}")
            return cr

        # --- 2. construction module par module ---
        valides, retires, html_valide = [], [], None
        for k, mod in enumerate(mods):
            mid = mod["id"]
            et = {"id": mid, "essais": []}
            cr["etapes"].append(et)
            manquantes = [d for d in mod.get("depend_de", []) if d not in [x for x, _ in valides]]
            if manquantes:
                et.update(resultat="saute", raison=f"dépend de {', '.join(manquantes)} (retiré)")
                retires.append(mid)
                await emit({"type": "etape", "id": mid, "etat": "saute", "raison": et["raison"]})
                continue
            code_valide = vue_valide(valides, mod)
            ids = [x for x, _ in valides] + [mid]
            erreurs, code = None, None
            t_et = time.time()
            for essai in range(CORRECTIONS_MAX + 1):
                await emit({"type": "etape", "id": mid, "etat": "ecriture" if essai == 0 else "correction", "essai": essai,
                            "erreurs": (erreurs or [])[:3]})
                await emit({"type": "debut_code", "etape": essai, "titre": f"{mod['titre']}"})
                msg = message_module(plan, code_valide, mod, [x for x, _ in valides], erreurs, code)
                # le modèle réfléchit d'abord (mode pensée) : comment adapter la référence au plan, ou la cause d'une
                # erreur ; plafond 18 k (14 k coupait 1 réponse sur 4 en correction) : invite ≤ 21 k + 18 k < contexte 49 k
                texte, mes = await g.generer([{"role": "system", "content": SYSTEME}, {"role": "user", "content": msg}],
                                             lambda m: emit({"type": "jeton", "texte": m}), max_tokens=18000, pensee=True,
                                             sur_pensee=lambda m: emit({"type": "pensee", "texte": m}))
                (self.dossier / "reponses").mkdir(exist_ok=True)   # chaque tentative gardée pour diagnostic
                (self.dossier / "reponses" / f"{base}-{mid}-essai{essai}.txt").write_text(texte)
                await emit({"type": "mesures", **mes})
                annonce, nouveau = extraire_module(texte, mid)
                e = {"essai": essai, **mes}
                et["essais"].append(e)
                if annonce and essai == 0:
                    await emit({"type": "annonce", "texte": annonce})
                if not nouveau:
                    erreurs = ["ta réponse ne contient pas de bloc ```js``` avec le module (réponse coupée ?)"]
                    e["erreurs"] = erreurs
                    continue
                code = sans_demarrage(nouveau)
                if mid.endswith("circuit"):   # tracé choisi par le modèle : vérifié et ajusté par le code
                    code, avant_c, apres_c = ajuster_circuit(code)
                    if avant_c:
                        e["circuit_ajuste"] = {"modele": avant_c, "code": apres_c}
                    refus = verifier_construction(code) + verifier_circuit(code)
                    if refus:
                        erreurs = [f"Tracé refusé : {x}" for x in refus]
                        e["erreurs"] = erreurs
                        continue
                refus = verifier_demande(mid, code, demande)
                if refus:
                    erreurs = refus; e["erreurs"] = erreurs
                    continue
                html = assembler(valides + [(mid, code)], plan["titre"])
                html, reparations = g.reparer(html, hud=False)
                if reparations:
                    e["reparations"] = reparations
                    code = _module_de(html, mid) or code
                refus_taille = verifier_taille_module(mid, code, valides)
                if refus_taille:
                    erreurs = refus_taille; e["erreurs"] = erreurs
                    continue
                await emit({"type": "etape", "id": mid, "etat": "test", "essai": essai})
                s, capture = await self._tester(html, essai_f, ids)
                e["sondes"] = {x: y for x, y in s.items() if x not in ("erreurs", "pannes")}
                erreurs = s.get("erreurs") or [f"Aucune erreur dans la console, mais pendant le test : {p}" for p in s["pannes"]]
                e["erreurs"] = erreurs
                if s["jouable"]:
                    valides.append((mid, code))
                    html_valide = html
                    (self.dossier / fichier).write_text(html)
                    if capture:
                        (self.dossier / f"{base}.jpg").write_bytes(capture)
                    break
            et["duree_s"] = round(time.time() - t_et, 1)
            et["corrections"] = len(et["essais"]) - 1
            if valides and valides[-1][0] == mid:
                et["resultat"] = "ok"
                await emit({"type": "etape", "id": mid, "etat": "ok", "duree_s": et["duree_s"],
                            "corrections": et["corrections"]})
                await emit({"type": "version", "url": f"/jeux/{fichier}", "fichier": fichier, "etape": mid,
                            "faites": len(valides), "total": len(mods)})
            else:
                et["resultat"] = "retire"
                retires.append(mid)
                await emit({"type": "etape", "id": mid, "etat": "echec", "erreurs": (erreurs or [])[:3]})
        (self.dossier / essai_f).unlink(missing_ok=True)

        # --- 3. essai final : une course complète ---
        if html_valide:
            await emit({"type": "studio_phase", "phase": "essai_final"})
            s, capture = await self._tester(html_valide, fichier, [x for x, _ in valides], complete=True)
            cr["essai_final"] = {x: y for x, y in s.items()}
            if capture:
                (self.dossier / f"{base}.jpg").write_bytes(capture)
        v_final = cr.get("essai_final") or {}
        cr.update(duree_s=round(time.time() - t0, 1), fichier=fichier if html_valide else None, html=html_valide,
                  modules_valides=[x for x, _ in valides], modules_retires=retires,
                  sans_erreur=bool(html_valide) and not v_final.get("erreurs"),
                  jouable=bool(v_final.get("jouable")), corrections=sum(et.get("corrections", 0) for et in cr["etapes"]),
                  titre=plan["titre"], lignes=(html_valide or "").count("\n"))
        if html_valide:
            at._ajouter_historique({"fichier": fichier, "titre": plan["titre"], "demande": demande,
                                    "date": datetime.now().isoformat(timespec="seconds"), "parent": None,
                                    "sans_erreur": cr["sans_erreur"], "jouable": cr["jouable"], "duree_s": cr["duree_s"],
                                    "gros_projet": True}, self.dossier / "historique.json")
        return cr


def _module_de(html, mid):
    """Code du module mid tel qu'il est dans le HTML assemblé (après réparations)."""
    m = re.search(rf"// ===== MODULE {re.escape(mid)} =====\n(.*?)(?=// ===== MODULE |\n</script>)", html, re.S)
    return sans_demarrage(m.group(1)) if m else None


def sans_demarrage(code):
    """Retire l'appel final à J.demarrerRendu() : l'assembleur le met une seule fois, après TOUS les modules.
    Resté dans un module validé, il lançait le rendu avant les suivants (menu et forêt absents de l'état initial)."""
    return re.sub(r"^\s*(?:await\s+)?J\.demarrerRendu\(\)\s*;?\s*$\n?", "", code, flags=re.M)

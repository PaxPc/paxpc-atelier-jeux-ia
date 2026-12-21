"""Génération de jeux par le modèle local (llama.cpp, API OpenAI en flux) : création, modification, correction."""
import json
import random
import re
import time
from pathlib import Path

import httpx

LLAMA = "http://127.0.0.1:8180/v1/chat/completions"
IMPORTMAP = '<script type="importmap">{"imports":{"three":"/lib/three.module.js"}}</script>'

SYSTEME = """Tu es un développeur de jeux vidéo expert en JavaScript et Three.js (r160). Tu écris des jeux complets, beaux \
et immédiatement jouables, dans UN SEUL fichier HTML.

FORMAT DE RÉPONSE (obligatoire) :
1. Première ligne : ANNONCE: <une phrase orale en français, 12 mots maximum, qui dit ce que tu vas faire>
2. Seulement si la demande te le dit : OBJET: <description en anglais du modèle 3D du joueur>
3. Puis le fichier complet dans un bloc ```html ... ```. Rien après le bloc.

RÈGLES TECHNIQUES (toutes obligatoires) :
- Hors ligne : aucune ressource externe (pas de CDN, pas d'image, pas de police, pas de fichier son). Textures et sons
  sont générés par le code (CanvasTexture, couleurs, WebAudio).
- Three.js est disponible localement. Dans <head>, mets exactement :
  """ + IMPORTMAP + """
  et dans le jeu : <script type="module"> import * as THREE from 'three'; ... </script>
  Le seul autre import permis : import { habiller } from '/lib/objets.js'; (apparence 3D générée du joueur, voir
  OBJET_JOUEUR). N'importe RIEN d'autre (pas de 'three/addons', pas d'OrbitControls, pas d'EffectComposer, pas de GLTFLoader).
  Pour un jeu 2D (casse-briques, Pong, Snake…), tu peux utiliser un <canvas> 2D sans Three.js.
- Le jeu démarre tout seul au chargement : PAS d'écran titre, PAS de bouton « Démarrer », pas de clic nécessaire.
  Seul un écran « Game over » (R pour rejouer) est permis.
- <head> commence par <meta charset="utf-8"> (accents et flèches ← → affichés correctement).
- Plein écran : canvas à la taille de la fenêtre, body { margin:0; overflow:hidden; background:#000 }, gestion de resize.
- Commandes au clavier : flèches ET ZQSD/WASD (utilise e.code : 'ArrowUp', 'KeyW', 'KeyZ'…), Espace pour tirer ou sauter.
  Appelle e.preventDefault() pour les flèches et Espace.
- Affiche un HUD en HTML/CSS par-dessus (score, vies, chrono…) et une ligne d'aide des commandes, en français.
- Boucle : requestAnimationFrame avec un pas de temps dt = min(0.05, (maintenant - avant)/1000).
- Sons facultatifs : WebAudio créé seulement après la première touche, dans un try/catch.
- API Three.js r160 uniquement : pas de THREE.Geometry ni de .vertices, utilise BufferGeometry ;
  THREE.CapsuleGeometry existe ; CatmullRomCurve3, TubeGeometry, ExtrudeGeometry, GridHelper, Fog existent.
  Les couleurs émissives s'appliquent à MeshStandardMaterial ou MeshPhongMaterial (pas MeshBasicMaterial).
- Déclare chaque variable une seule fois (pas deux « const » du même nom), et avant de l'utiliser.
- Code soigné, complet, sans « TODO » ni partie à compléter, environ 300 à 600 lignes.

QUALITÉ :
- Gameplay arcade simple et amusant tout de suite : la caméra montre l'action, le joueur voit ce qu'il contrôle.
- Style visuel fort (couleurs, lumières, ciel, effets) adapté au thème demandé.
- Physique simple et robuste (pas de moteur physique) : positions, vitesses, collisions par distance ou boîtes.

MODIFICATIONS : quand on te donne un jeu existant et une demande, renvoie le fichier COMPLET mis à jour, en gardant \
tout ce qui marche et en ajoutant la demande de façon bien visible."""

RECETTES = Path(__file__).parent / "recettes"
MOTS = {  # genre reconnu dans la demande -> recette de référence testée
    "serpent": ("serpent", "snake"),
    "course": ("course", "voiture", "pilote", "circuit", "rallye", "karting", "f1"),
    "tir": ("tir", "shoot", "vaisseau", "spatial", "astéroïde", "asteroide", "invaders"),
    "plateforme": ("plateforme", "platform", "sauter", "saute"),
    "casse-briques": ("casse-brique", "casse brique", "breakout", "arkanoid", "brique"),
}
COMMUN = """- RECOPIE les blocs du CODE DE RÉFÉRENCE ci-dessous (testé, il marche), à mettre dans <script type="module"> :
  socle (renderer, scene, camera, resize), structure, état de la partie, commandes,
  boucle complète (dt, UNE seule variable « avant »), HUD et la ligne window.etatJeu = { … } (propriété de window,
  mise à jour à chaque image : elle sert aux tests automatiques). Garde ses noms de variables et n'en redéclare aucun.
- Les tableaux déclarés en const se vident avec .length = 0, jamais par réaffectation.
- Garde ce qui protège le joueur au départ (pas d'ennemi ni d'obstacle sur le départ, délai ou invincibilité).
- Adapte le thème demandé et ENRICHIS : modèles 3D plus beaux (groupes de formes), couleurs, effets, décor, variété
  d'ennemis, sons simples (bips WebAudio). Mets un beau style CSS au HUD. Pas de son continu (oscillateur permanent)."""
CONSIGNES = {
    "course": """- Ne change ni la largeur de la piste, ni la logique de conduite, de caméra ou de tour. Garde « chronoTour += dt ».
- TRACÉ À INVENTER : garde la construction du tracé du code de référence et choisis seulement les 9 RAYONS pour
  dessiner une piste en forme de {forme} (rayons entiers entre 180 et 380, deux voisins diffèrent d'au plus 120 ;
  grands rayons = la piste s'éloigne, petits = elle se rapproche du centre). Pas les rayons de l'exemple.
- AMBIANCE À CHANGER : palette {palette} (ciel, soleil, bordures néon, voiture) et décor : {decor}, posés hors de la route
  (à plus de 20 de la piste). Ligne d'arrivée en damier.""",
    "tir": """- Garde l'invincibilité de départ et l'apparition des ennemis loin devant (jamais sur le vaisseau).""",
    "serpent": """- Garde le départ au centre et les 2 secondes d'attente avant le premier pas.""",
    "casse-briques": """- Garde le lancement de la balle (seule après 2 s, ou avec Espace) et une seule brique cassée par image.""",
    "plateforme": """- Garde la plateforme de départ large et sans ennemi, le DEPART calculé depuis la 1re plateforme, et le parcours
  calculé (pas de Math.random pour les plateformes) avec des sauts faisables (écart 3, marche 2 au plus).""",
}
FORMES = ["haricot", "goutte d'eau", "triangle aux coins très arrondis", "rein", "trapèze arrondi",
          "lettre D", "fer à cheval refermé par une longue courbe", "ovale cabossé", "poire", "cœur très arrondi",
          "lettre L arrondie", "boomerang épais"]
PALETTES = ["cyan / magenta / violet", "orange / rose / jaune", "vert acide / bleu électrique", "rouge / or",
            "turquoise / corail", "blanc / bleu glacier", "violet / vert menthe", "rose fluo / bleu nuit"]
DECORS = ["palmiers néon", "pylônes et arches lumineuses", "pyramides filaires", "gratte-ciel néon lointains",
          "montagnes en fil de fer", "cristaux géants", "anneaux flottants", "cactus néon", "tours radio clignotantes"]


def genre(demande: str):
    d = demande.lower()
    for g, mots in MOTS.items():
        if any(re.search(rf"\b{re.escape(m)}", d) for m in mots):
            return g
    return None


def astuces(demande: str) -> str:
    g = genre(demande)
    if not g:
        return ""
    consignes = CONSIGNES[g]
    if g == "course":  # tracé, palette et décor différents à chaque génération
        consignes = consignes.format(forme=random.choice(FORMES), palette=random.choice(PALETTES),
                                     decor=random.choice(DECORS))
    code = (RECETTES / "_base.js").read_text() + (RECETTES / f"{g}.js").read_text()   # socle + recette
    return f"Consignes pour ce jeu (à suivre) :\n{COMMUN}\n{consignes}\nCODE DE RÉFÉRENCE :\n```js\n{code}```"


GENRES_3D = {"course": "la voiture du joueur", "tir": "le vaisseau du joueur", "plateforme": "le personnage du joueur"}
DEUX_D = {"serpent", "casse-briques"}
OBJET_LIGNE = re.compile(r"^\s*\**OBJET\**\s*:\s*(.+?)\s*$", re.M)


def consigne_objet(genre_jeu, modification=False):
    """Demande au modèle la ligne OBJET: (description anglaise) : l'atelier fabrique ce modèle 3D (generer_objets.py)."""
    if genre_jeu in DEUX_D:
        return ""
    quoi = GENRES_3D.get(genre_jeu, "ce que le joueur contrôle (véhicule, animal, personnage)")
    if modification:
        return ("\nMODÈLE 3D : si la demande change l'apparence de " + quoi + " (autre véhicule, autre personnage, autres "
                "couleurs…), écris juste après la ligne ANNONCE une ligne\nOBJET: <nouvelle description en anglais, 6 à 15 "
                "mots, couleurs et style, sans marque ni texte>\nL'atelier fabrique ce modèle en 3D et remplit OBJET_JOUEUR. "
                "Si le jeu n'a pas encore « const OBJET_JOUEUR = null; » ni l'appel habiller(…), ajoute-les (import { habiller } "
                "from '/lib/objets.js'; puis habiller(groupeDuJoueur, OBJET_JOUEUR, { avant: '+z' }) juste après l'avoir "
                "ajouté à la scène ; avant = '+z', '-z', '+x' ou '-x', la direction vers laquelle il avance). "
                "Sinon, pas de ligne OBJET.")
    if genre_jeu in GENRES_3D:
        return ("\nMODÈLE 3D DU JOUEUR : l'atelier fabrique en 3D " + quoi + ". Juste après la ligne ANNONCE, écris une ligne\n"
                "OBJET: <description en anglais de " + quoi + " adaptée au thème : 6 à 15 mots, couleurs et style, sans "
                "marque ni texte, par exemple « a red rally car with white stripes »>\nGarde dans le code la ligne "
                "« const OBJET_JOUEUR = null; » et l'appel habiller(…) du code de référence : l'atelier remplit le chemin.")
    return ("\nMODÈLE 3D : si ton jeu est en 3D et que le joueur contrôle un véhicule, un animal ou un personnage, l'atelier "
            "peut le fabriquer en 3D. Alors écris juste après la ligne ANNONCE une ligne\nOBJET: <description en anglais, 6 à "
            "15 mots, couleurs et style, sans marque ni texte>\net dans le code : import { habiller } from '/lib/objets.js'; "
            "const OBJET_JOUEUR = null; (l'atelier remplit le chemin), construis le joueur en formes simples dans un groupe, "
            "puis juste après l'avoir ajouté à la scène : habiller(groupeDuJoueur, OBJET_JOUEUR, { avant: '+z' }) "
            "(avant = '+z', '-z', '+x' ou '-x' : la direction vers laquelle il avance). Jeu 2D : pas de ligne OBJET.")


# couleurs dites par le joueur (français) -> anglais. Le modèle « adapte au thème » et peut changer la couleur demandée
# (« voiture de sport rouge » -> « purple neon sports car ») : c'est le code qui garantit la couleur demandée.
COULEURS = [(r"rouges?", "red"), (r"bleue?s?", "blue"), (r"verte?s?", "green"), (r"jaunes?", "yellow"),
            (r"oranges?", "orange"), (r"violet(?:te)?s?", "purple"), (r"roses?", "pink"), (r"noire?s?", "black"),
            (r"blanc(?:he)?s?", "white"), (r"grise?s?", "gray"), (r"dorée?s?|en or", "golden"),
            (r"argentée?s?|en argent", "silver"), (r"marron", "brown"), (r"turquoises?", "turquoise")]
COULEURS_EN = r"red|blue|green|yellow|orange|purple|violet|pink|black|white|gr[ae]y|golden|gold|silver|brown|turquoise|cyan|magenta|teal|crimson|scarlet|navy"
JOUEUR_FR = r"voiture|vaisseau|moto|avion|bateau|camion|kart|tank|char|robot|dragon|personnage|héros|chevalier|ninja|oiseau|poisson|cheval|chevaux|chat|chien|fusée|hélicoptère|sous-marin|bolide|monstre"


def couleur_demandee(demande):
    """Couleur (anglais) demandée pour l'objet du joueur : seulement une couleur qui suit de près son nom
    (« voiture de sport rouge », « un vaisseau doré ») ; « des arbres verts » ne colore pas la voiture. None sinon."""
    d = (demande or "").lower()
    for j in re.finditer(r"\b(?:" + JOUEUR_FR + r")(?:s|x)?\b", d):
        suite = " ".join(re.findall(r"[\w'-]+", d[j.end():])[:4])   # 4 mots après le nom
        best = None
        for fr, en in COULEURS:
            m = re.search(r"\b(?:" + fr + r")\b", suite)
            if m and (best is None or m.start() < best[0]):
                best = (m.start(), en)
        if best:
            return best[1]
    return None


def couleur_imposee(demande, desc):
    """Description 3D avec la couleur dite par le joueur : la 1re couleur de la description est remplacée, ou la
    couleur est ajoutée après l'article. Inchangée si le joueur n'a pas dit de couleur ou si elle y est déjà."""
    c = couleur_demandee(demande)
    if not desc or not c or re.search(r"\b" + c + r"\b", desc, re.I):
        return desc
    m = re.search(r"\b(?:light |dark |bright |deep |neon |metallic )?(?:" + COULEURS_EN + r")\b", desc, re.I)
    if m:
        return desc[:m.start()] + c + desc[m.end():]
    a = re.match(r"\s*(an?|the)\s+", desc, re.I)
    art = "an" if c[0] in "aeiou" else "a"
    return (f"{art} {c} " + desc[a.end():]) if a else f"{c} {desc}"


def objet_demande(texte):
    """Description anglaise du modèle 3D demandée par la ligne OBJET: (None s'il n'y en a pas)."""
    texte = re.sub(r"<think>.*?</think>", "", texte or "", flags=re.S)
    avant_code = texte.split("```", 1)[0]
    m = OBJET_LIGNE.search(avant_code) or OBJET_LIGNE.search(texte)
    if not m:
        return None
    d = m.group(1).strip().strip("*«»\"' ").strip()
    return d[:200] if len(d) >= 4 and d.lower() not in ("none", "aucun", "rien", "-") else None


def preparer_objet(html):
    """Réparations sûres autour d'OBJET_JOUEUR : déclaration ou import oubliés. Renvoie (html, réparations)."""
    faites = []
    if not html or "OBJET_JOUEUR" not in html and "habiller(" not in html:
        return html, faites
    m = re.search(r"(<script[^>]*type=[\"']module[\"'][^>]*>)", html, re.I)
    if not m:
        return html, faites
    ajout = []
    if "habiller(" in html and not re.search(r"import\s*\{[^}]*\bhabiller\b[^}]*\}\s*from", html):
        ajout.append("import { habiller } from '/lib/objets.js';")
        faites.append("import de habiller ajouté")
    if "OBJET_JOUEUR" in html and not re.search(r"\b(?:const|let|var)\s+OBJET_JOUEUR\b", html):
        ajout.append("const OBJET_JOUEUR = null;")
        faites.append("déclaration de OBJET_JOUEUR ajoutée")
    r = _valeur_objet(html)
    if r and not re.fullmatch(r"\s*(null|'[^'\n]*'|\"[^\"\n]*\")\s*;?\s*", html[r[0]:r[1]]):
        # le modèle y a mis autre chose qu'un chemin (objet de description…) : c'est l'atelier qui remplit le chemin
        html = html[:r[0]] + "null;" + html[r[1]:]
        faites.append("OBJET_JOUEUR remis à null (l'atelier y met le chemin du modèle 3D)")
    if ajout:
        # après les import du module (une déclaration ne peut pas précéder un import utilisé plus haut, sans effet ici)
        debut = m.end()
        fin = html.find("</script>", debut)
        corps = html[debut:fin]
        dernier = None
        for i in re.finditer(r"^\s*import\b[^;]*;[^\n]*$", corps, re.M):
            dernier = i
        k = debut + (dernier.end() if dernier else 0)
        html = html[:k] + "\n" + "\n".join(ajout) + html[k:]
    return html, faites


def _fin_expression(html, i):
    """Indice de fin (« ; » compris) de l'expression JavaScript qui commence en i : s'arrête au « ; » ou au saut de
    ligne de premier niveau (hors chaînes, accolades, crochets, parenthèses) ou avant </script>."""
    prof, chaine = 0, None
    while i < len(html):
        c = html[i]
        if chaine:
            if c == "\\":
                i += 1
            elif c == chaine:
                chaine = None
        elif c in "'\"`":
            chaine = c
        elif c in "{[(":
            prof += 1
        elif c in "}])":
            prof -= 1
        elif prof <= 0 and (c in ";\n" or html.startswith("</script", i)):
            break
        i += 1
    return i + 1 if i < len(html) and html[i] == ";" else i


def _valeur_objet(html):
    """(début, fin) de la valeur de « const OBJET_JOUEUR = … ; », sur plusieurs lignes si elle est entre accolades,
    crochets ou parenthèses (chaînes comprises) ; None si la déclaration est absente."""
    m = re.search(r"\b(?:const|let|var)\s+OBJET_JOUEUR\s*=\s*", html)
    if not m:
        return None
    return m.end(), _fin_expression(html, m.end())


def poser_objet(html, url):
    """Remplit OBJET_JOUEUR avec le chemin du modèle généré (ou null), quelle que soit la valeur écrite par le modèle."""
    r = _valeur_objet(html)
    if not r:
        return html
    valeur = f"'{url}'" if url else "null"
    return html[:r[0]] + valeur + ";" + html[r[1]:]


def message_creation(demande, objets=False):
    a = astuces(demande)
    o = consigne_objet(genre(demande)) if objets else ""
    return f"Crée ce jeu : {demande}" + (f"\n\n{a}" if a else "") + o


CONSEILS_MODIF = {  # où placer ce qu'on ajoute, selon le genre du jeu modifié
    "course": "Course : ce qui est ajouté sur la piste (ennemis, obstacles, bonus) doit se voir dès le départ : place les "
              "premiers devant la voiture sur la ligne droite (entre 80 et 250 devant elle, jamais à moins de 60), "
              "puis d'autres plus loin sur la piste ; les ennemis roulent dans le même sens, moins vite que la voiture. "
              "Une collision ralentit la voiture ou lui fait perdre des points, elle ne termine pas la partie.",
    "tir": "Tir : les nouveaux ennemis apparaissent loin devant (z < -200), jamais sur le vaisseau, et l'invincibilité de "
           "départ est gardée.",
    "serpent": "Serpent : rien de nouveau sur la ligne centrale de départ du serpent ni juste devant lui.",
    "plateforme": "Plateforme : rien de nouveau sur la plateforme de départ.",
    "casse-briques": "Casse-briques : rien qui fasse perdre la balle dans les premières secondes.",
}


RAPIDE = re.compile(r"rapide|vite|accél|turbo", re.I)


def conseil_modif(genre, demande=""):
    c = f"\n{CONSEILS_MODIF[genre]}" if genre in CONSEILS_MODIF else ""
    if genre == "course" and RAPIDE.search(demande):
        c += ("\n« Plus rapide » = la VOITURE va plus vite : augmente sa vitesse maximale sur la piste (le 90 de "
              "Math.min(vitesse, horsPiste ? 25 : 90)) et son accélération (le 40 de vitesse += 40 * dt), "
              "et rends la vitesse visible (lignes de vitesse, caméra un peu plus loin).")
    return c


def message_modification(html, demande, genre=None, objets=False):
    return (f"Voici le jeu actuel :\n```html\n{html}\n```\n\nModifie-le : {demande}{conseil_modif(genre, demande)}\n"
            + (consigne_objet(genre, True) + "\n" if objets else "") +
            "Le changement doit se voir à l'écran dès les premières secondes de jeu. Garde la ligne window.etatJeu = { … } "
            "avec tous ses champs, la boucle et les noms existants ; rien de nouveau sur la position de départ du joueur.\n"
            "Renvoie le fichier complet.")


CONSIGNE_REMPLACEMENTS = """Réponds UNIQUEMENT par des blocs de remplacement (pas le fichier complet) :
ANNONCE: <ce que tu fais, en une phrase orale de 12 mots maximum>
<<<<<<< AVANT
(lignes EXACTES copiées du fichier actuel, assez pour être uniques, 1 à 15 lignes)
=======
(les nouvelles lignes qui les remplacent)
>>>>>>> APRES
Autant de blocs que nécessaire. Pour AJOUTER du code, prends comme AVANT une ligne existante et remets-la dans le
nouveau texte avec le code ajouté avant ou après. Chaque variable ajoutée doit être déclarée une seule fois. Le jeu
modifié doit rester complet et sans erreur.""" + """
""" + """Garde la ligne window.etatJeu = { … } avec tous ses champs, la boucle (dt, « avant ») et les noms existants.
Rien de nouveau ne doit bloquer ou toucher le joueur à sa position de départ pendant les premières secondes."""


def message_modification_remplacements(html, demande, genre=None, objets=False):
    return (f"Voici le jeu actuel :\n```html\n{html}\n```\n\nModifie-le : {demande}{conseil_modif(genre, demande)}\n"
            + (consigne_objet(genre, True) + "\n" if objets else "") +
            f"Le changement doit se voir à l'écran tout de suite, dès les premières secondes de jeu, devant la caméra.\n\n"
            f"{CONSIGNE_REMPLACEMENTS}")


def message_correction_remplacements(html, erreurs):
    liste = "\n".join(f"- {e}" for e in erreurs[:8])
    return (f"Ce jeu plante au lancement. Erreurs de la console du navigateur :\n{liste}\n\n"
            f"Code :\n```html\n{html}\n```\n\nCorrige la cause de ces erreurs. Si l'erreur vient d'une fonction secondaire "
            f"(son, particules, effet), tu peux la simplifier ou la supprimer.\n\n{CONSIGNE_REMPLACEMENTS}")


BLOC = re.compile(r"<{5,}\s*AVANT[^\n]*\n(.*?)\n?={5,}[^\n]*\n(.*?)\n?>{5,}\s*APR[EÈ]S", re.S)


def appliquer(html, texte):
    """Applique les blocs AVANT/APRES. Renvoie (html modifié | None, nb de blocs, liste des blocs introuvables)."""
    blocs = BLOC.findall(re.sub(r"<think>.*?</think>", "", texte, flags=re.S))
    if not blocs:
        return None, 0, ["aucun bloc"]
    echecs = []
    for avant, apres in blocs:
        if avant.strip() and avant in html:
            html = html.replace(avant, apres, 1)
            continue
        # même texte aux espaces de début/fin de ligne près
        lignes, cherche = html.split("\n"), [x.strip() for x in avant.strip("\n").split("\n")]
        n, trouve = len(cherche), False
        for i in range(len(lignes) - n + 1):
            if cherche and [x.strip() for x in lignes[i:i + n]] == cherche:
                retrait = re.match(r"\s*", lignes[i]).group(0)
                nouv = [ (retrait + x.lstrip()) if not x.startswith(retrait) else x for x in apres.split("\n")]
                lignes[i:i + n] = nouv
                html, trouve = "\n".join(lignes), True
                break
        if not trouve:   # extrait presque identique (espaces, commentaire, ponctuation) : le plus proche, s'il est net
            import difflib
            cible = "\n".join(cherche)
            notes = sorted(((difflib.SequenceMatcher(None, cible, "\n".join(x.strip() for x in lignes[i:i + m])).ratio(), i, m)
                            for m in {max(1, n - 1), n, n + 1}            # une ligne de plus ou de moins tolérée
                            for i in range(max(0, len(lignes) - m + 1))), reverse=True)[:12]
            meilleure = notes[0] if notes else None
            rivale = next((x for x in notes[1:] if meilleure and (x[1] >= meilleure[1] + meilleure[2]
                                                                  or x[1] + x[2] <= meilleure[1])), None)
            if n and meilleure and meilleure[0] >= 0.92 and (rivale is None or rivale[0] < meilleure[0] - 0.03):
                _, i, m = notes[0]
                retrait = re.match(r"\s*", lignes[i]).group(0)
                lignes[i:i + m] = [(retrait + x.lstrip()) if not x.startswith(retrait) else x for x in apres.split("\n")]
                html, trouve = "\n".join(lignes), True
        if not trouve:
            echecs.append(avant.strip()[:120])
    return (None if echecs else nettoyer(html)), len(blocs), echecs


def message_correction(html, erreurs):
    liste = "\n".join(f"- {e}" for e in erreurs[:8])
    return (f"Ce jeu plante au lancement. Erreurs de la console du navigateur :\n{liste}\n\n"
            f"Code :\n```html\n{html}\n```\n\nCorrige ces erreurs (cherche la cause, pas seulement la ligne ; une fonction "
            f"secondaire fautive comme le son ou un effet peut être simplifiée ou supprimée) et renvoie le fichier complet. Première ligne : ANNONCE: <ce que tu corriges, en une phrase>.")


def extraire(texte):
    """(annonce, html) depuis la réponse du modèle ; html = None si pas de fichier exploitable.
    Tolérant : fichier sans </html> final (complété s'il contient au moins un script terminé)."""
    texte = re.sub(r"<think>.*?</think>", "", texte, flags=re.S)
    m = re.search(r"ANNONCE\s*:\s*(.+)", texte)
    annonce = m.group(1).strip().strip("*").strip() if m else ""
    bas = texte.lower()
    i = bas.find("<!doctype")
    if i < 0:
        i = bas.find("<html")
    if i < 0:
        # document sans <!DOCTYPE>/<html> (meta, style, script, div… : valide pour le navigateur) -> enveloppé
        m = re.search(r"```(?:html)?\s*\n(.*?)(?:```|$)", texte, re.S)
        bloc = m.group(1) if m else ""
        if re.search(r"<script[^>]*>.*?</script>", bloc, re.S | re.I):
            tete = "".join(re.findall(r"<(?:meta|title)[^>]*>(?:[^<]*</title>)?|<style[^>]*>.*?</style>", bloc, re.S | re.I))
            corps = re.sub(r"<(?:meta|title)[^>]*>(?:[^<]*</title>)?|<style[^>]*>.*?</style>", "", bloc, flags=re.S | re.I)
            return annonce, nettoyer(f"<!DOCTYPE html>\n<html lang=\"fr\">\n<head>\n{tete}\n</head>\n<body>\n{corps}\n</body>\n</html>")
        return annonce, None
    j = bas.rfind("</html>")
    if j > i:
        return annonce, nettoyer(texte[i:j + 7])
    fin = texte.find("```", i)
    html = texte[i:fin if fin > 0 else len(texte)].rstrip()
    if "</script>" not in html.lower():
        return annonce, None   # réponse coupée au milieu du code
    return annonce, nettoyer(html + ("\n</html>" if "</body>" in html.lower() else "\n</body>\n</html>"))


def reparer(html, hud=True):
    """Réparations sûres faites par le code (pas par le modèle), avant tout test. Renvoie (html, liste des réparations).
    1. const réassignée plus loin -> let (sinon « invalid assignment to const » au lancement) ;
    2. getElementById('x') sans élément id="x" dans la page -> <div id="x"> ajouté au HUD (sinon « x is null »)."""
    faites = []
    scripts = "\n".join(m.group(1) for m in re.finditer(r"<script[^>]*>(.*?)</script>", html, re.S | re.I))
    for nom in dict.fromkeys(re.findall(r"\bconst\s+([A-Za-z_$][\w$]*)\s*=", scripts)):
        motif = rf"(?<![\w$.])(?:{re.escape(nom)}\s*(?:[-+*/%]?=(?!=)|\+\+|--)|(?:\+\+|--){re.escape(nom)}\b)"
        decl = rf"\bconst\s+{re.escape(nom)}\s*="
        if len(re.findall(motif, re.sub(decl, "", scripts))) > 0:
            html = re.sub(decl, f"let {nom} =", html)
            faites.append(f"const {nom} réassignée -> let")
    # 2a. document.body.innerHTML += … réécrit toute la page : le canvas du jeu est remplacé par une copie morte (écran
    #     noir) et les éléments déjà trouvés par getElementById sont détachés -> insertAdjacentHTML (ajoute sans réécrire)
    while (m := re.search(r"\bdocument\.body\.innerHTML\s*\+=\s*", html)):
        fin = _fin_expression(html, m.end())
        expr = html[m.end():fin].rstrip().rstrip(";")
        html = html[:m.start()] + f"document.body.insertAdjacentHTML('beforeend', {expr});" + html[fin:]
        if "document.body.innerHTML += -> insertAdjacentHTML" not in faites:
            faites.append("document.body.innerHTML += -> insertAdjacentHTML")
    scripts = "\n".join(m.group(1) for m in re.finditer(r"<script[^>]*>(.*?)</script>", html, re.S | re.I))
    corps = re.sub(r"<script[^>]*>.*?</script>", "", html, flags=re.S | re.I)
    manquants = [i for i in dict.fromkeys(re.findall(r"getElementById\(\s*['\"]([\w-]+)['\"]\s*\)", scripts))
                 if not re.search(rf"\bid\s*=\s*['\"]?{re.escape(i)}\b", corps)]
    if manquants and hud:   # hud=False : interface créée par le JS (gros projet), rien à ajouter au HTML
        divs = "".join(f'<div id="{i}"></div>' for i in manquants)
        if re.search(r'id\s*=\s*["\']hud["\'][^>]*>', html):
            html = re.sub(r'(id\s*=\s*["\']hud["\'][^>]*>)', lambda m: m.group(1) + divs, html, count=1)
        else:
            html = re.sub(r"(<body[^>]*>)", lambda m: m.group(1) + f'<div id="hud" style="position:fixed;top:10px;left:10px;'
                          f'color:#fff;font:18px monospace;z-index:10">{divs}</div>', html, count=1)
        faites.append("éléments du HUD ajoutés : " + ", ".join(manquants))
    # 3. même nom déclaré deux fois dans la même portée (SyntaxError) -> la 2e déclaration devient une affectation
    from validation import syntaxe
    for _ in range(8):
        m = next((re.search(r"Identifier '([\w$]+)' has already been declared \(ligne (\d+)", e) for e in syntaxe(html)
                  if "already been declared" in e), None)
        if not m:
            break
        nom, no = m.group(1), int(m.group(2))
        lignes = html.split("\n")
        nouvelle = re.sub(rf"\b(?:let|const|var)\s+{re.escape(nom)}\b", nom, lignes[no - 1], count=1)
        if nouvelle == lignes[no - 1]:
            break
        lignes[no - 1] = nouvelle
        html = re.sub(rf"\bconst\s+{re.escape(nom)}\s*=", f"let {nom} =", "\n".join(lignes))
        faites.append(f"{nom} déclaré deux fois -> 2e déclaration (ligne {no}) changée en affectation")
    return html, faites


def _distance(a, b):
    """Distance d'édition (Levenshtein)."""
    prec = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cour = [i]
        for j, cb in enumerate(b, 1):
            cour.append(min(prec[j] + 1, cour[j - 1] + 1, prec[j - 1] + (ca != cb)))
        prec = cour
    return prec[-1]


def corriger_nom(html, nom):
    """« nom is not defined » : si UN SEUL identifiant déclaré ne diffère que d'une lettre (courve/courbe), on remplace
    nom par celui-ci partout. Renvoie (html, nom_correct) ou (html, None)."""
    scripts = "\n".join(m.group(1) for m in re.finditer(r"<script[^>]*>(.*?)</script>", html, re.S | re.I))
    declares = set(re.findall(r"\b(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)", scripts))
    proches = [d for d in declares if d != nom and len(nom) >= 4 and _distance(d, nom) == 1]
    if len(proches) != 1:
        return html, None
    return re.sub(rf"(?<![\w$.]){re.escape(nom)}(?![\w$])", proches[0], html), proches[0]


def reinserer_recette(html, genre, nom):
    """« nom is not defined » alors que le code de référence du genre le déclare (bloc oublié par le modèle) : on
    réinsère la ligne de déclaration de la recette, et celles dont elle dépend, juste avant la boucle.
    Renvoie (html, lignes insérées) ; [] si rien à faire."""
    if genre not in CONSIGNES:
        return html, []
    recette = (RECETTES / "_base.js").read_text() + (RECETTES / f"{genre}.js").read_text()
    decl = {}
    for ligne in recette.split("\n"):   # déclarations d'une ligne, au niveau principal
        m = re.match(r"(?:const|let|var)\s+(.*?)=", ligne)
        if m and not ligne.startswith((" ", "\t")) and ligne.split("//")[0].rstrip().endswith(";"):
            for n in re.findall(r"(?:^|,)\s*([A-Za-z_$][\w$]*)\s*(?==)", re.sub(r"^(?:const|let|var)\s+", "", ligne.split("//")[0])):
                decl.setdefault(n, ligne.split("//")[0].rstrip())
    scripts = "\n".join(m.group(1) for m in re.finditer(r"<script[^>]*>(.*?)</script>", html, re.S | re.I))
    def present(n):   # déclaré quelque part : « let n », « const a = 1, n = 2 », « function n »
        if re.search(rf"\b(?:const|let|var|function|class)\s+{re.escape(n)}\b", scripts):
            return True
        return any(re.search(rf"(?:^|,)\s*{re.escape(n)}\s*=(?!=)", re.sub(r"\([^()]*\)", "", m.group(1)))
                   for m in re.finditer(r"\b(?:const|let|var)\s+([^;]*);", scripts))
    a_inserer = []

    def ajouter(n, pile=()):
        if n not in decl or present(n) or decl[n] in a_inserer or n in pile:
            return
        for dep in re.findall(r"[A-Za-z_$][\w$]*", decl[n].split("=", 1)[1]):
            if dep != n:
                ajouter(dep, pile + (n,))
        a_inserer.append(decl[n])

    ajouter(nom)
    if not a_inserer:
        return html, []
    # avant la 1re ligne du niveau principal du script (indentation minimale) qui utilise un des noms remis
    noms = [re.findall(r"(?:^|,)\s*([A-Za-z_$][\w$]*)\s*(?==)", re.sub(r"^(?:const|let|var)\s+", "", x)) for x in a_inserer]
    noms = {n for ns in noms for n in ns}
    lignes = html.split("\n")
    modules = [i for i, x in enumerate(lignes) if re.search(r"<script[^>]*type=[\"']module", x)]
    if not modules:
        return html, []
    debut = modules[-1] + 1
    fin = next((i for i in range(debut, len(lignes)) if "</script>" in lignes[i]), len(lignes))
    retraits = [len(x) - len(x.lstrip()) for x in lignes[debut:fin] if x.strip()]
    niveau = min(retraits) if retraits else 0
    cible = next((i for i in range(debut, fin) if len(lignes[i]) - len(lignes[i].lstrip()) == niveau
                  and any(re.search(rf"(?<![\w$.]){re.escape(n)}\b", lignes[i]) for n in noms)
                  and not re.match(r"\s*(?:import|//)", lignes[i])), None)
    if cible is None:
        cible = next((i for i in range(debut, fin) if re.match(r"\s*(?:let avant\b|function boucle\b)", lignes[i])), None)
    if cible is None:
        return html, []
    lignes[cible:cible] = [" " * niveau + x + "   // remis depuis le code de référence" for x in a_inserer]
    return "\n".join(lignes), a_inserer


def nettoyer(html):
    """Garantit Three.js local : URLs de CDN -> 'three', importmap ajoutée ou remplacée."""
    html = re.sub(r"""(['"])(?:https?:)?//[^'"]*three(?:\.module)?(?:\.min)?\.js\1""", "'three'", html)
    html = re.sub(r"""(['"])(?:https?:)?//[^'"]*/three@[^'"]*\1""", "'three'", html)
    html = re.sub(r"""(from\s*['"])\.{0,2}/?(?:lib/)?three\.module\.js(['"])""", r"\1three\2", html)
    html = re.sub(r'<script\s+type=["\']importmap["\']>.*?</script>', "", html, flags=re.S | re.I)
    if not re.search(r"<meta[^>]+charset", html, re.I):
        html = re.sub(r"(<head[^>]*>)", r'\1\n<meta charset="utf-8">', html, count=1, flags=re.I)
    if "</head>" in html.lower():
        k = html.lower().find("<head")
        k = html.find(">", k) + 1
        return html[:k] + "\n" + IMPORTMAP + html[k:]
    return html.replace("<body", IMPORTMAP + "\n<body", 1)


async def generer(messages, sur_jeton=None, max_tokens=16000, pensee=False, sur_pensee=None):
    """Appel en flux. sur_jeton(texte) à chaque morceau (réflexion comprise, sauf si sur_pensee la reçoit à part).
    Renvoie (texte, mesures)."""
    corps = {"model": "local", "messages": messages, "stream": True, "max_tokens": max_tokens,
             "temperature": 0.6, "top_p": 0.95, "top_k": 20, "min_p": 0.0,
             "chat_template_kwargs": {"enable_thinking": pensee}, "timings_per_token": False}
    import objets3d
    await objets3d.attendre_llm()   # modèle déchargé pendant une génération 3D : on attend sa relance
    texte, t0, t1, n, timings = [], time.time(), None, 0, {}
    async with httpx.AsyncClient(timeout=httpx.Timeout(900, connect=10)) as c:
        async with c.stream("POST", LLAMA, json=corps) as r:
            r.raise_for_status()
            async for ligne in r.aiter_lines():
                if not ligne.startswith("data: ") or ligne == "data: [DONE]":
                    continue
                d = json.loads(ligne[6:])
                timings = d.get("timings") or timings
                for ch in d.get("choices", []):
                    delta = ch.get("delta", {})
                    reflexion = delta.get("reasoning_content") or ""
                    morceau = (delta.get("content") or "") + ("" if sur_pensee else reflexion)
                    if reflexion and sur_pensee:
                        t1 = t1 or time.time()
                        n += 1
                        await sur_pensee(reflexion)
                    if morceau:
                        t1 = t1 or time.time()
                        n += 1
                        texte.append(morceau)
                        if sur_jeton:
                            await sur_jeton(morceau)
    fin = time.time()
    return "".join(texte), {
        "duree_s": round(fin - t0, 1), "premier_jeton_s": round((t1 or fin) - t0, 2),
        "jetons": timings.get("predicted_n", n), "jetons_s": round(timings.get("predicted_per_second", 0), 1),
        "prompt_jetons": timings.get("prompt_n"), "prompt_s": round(timings.get("prompt_per_second", 0), 1)}

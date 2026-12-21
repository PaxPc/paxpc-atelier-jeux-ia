"""Contrôle et réparation des deux tableaux personnalisables du circuit."""
import math
import re
from pathlib import Path

try:
    from .. import validation
except ImportError:  # import studio.circuit depuis le répertoire serveur
    import validation

TABLEAUX = ("RAYONS", "HAUTEURS")


def _sans_commentaires(code):
    # Conserve les offsets pour ne jamais remplacer une déclaration dans un commentaire.
    return re.sub(r"/\*.*?\*/|//[^\n]*", lambda m: re.sub(r"[^\n]", " ", m[0]), code, flags=re.S)


def _lire(code, nom):
    m = re.search(rf"\bconst\s+{nom}\s*=\s*\[([^\]]*)\]", _sans_commentaires(code))
    if not m:
        return None
    try:
        nombres = [float(x.strip()) for x in m[1].split(",") if x.strip()]
        return nombres if all(math.isfinite(x) for x in nombres) else None
    except ValueError:
        return None


def lire_trace(code):
    """Renvoie (rayons, hauteurs), None pour un tableau absent ou non numérique."""
    return tuple(_lire(code, nom) for nom in TABLEAUX)


def bloc_trace(code):
    """Construction du tracé (À GARDER) : de « const pts = » au « pts.push(...) » de la ligne droite, sans espaces ni
    commentaires. La géométrie n'est vérifiée que sur RAYONS : un tracé écrit à la main échapperait au contrôle."""
    m = re.search(r"const\s+pts\s*=.*?\}\s*\)\s*;\s*pts\.push\([^;]*\);", _sans_commentaires(code), re.S)
    return re.sub(r"\s+", "", m[0]) if m else None


REFERENCE_TRACE = bloc_trace((Path(__file__).with_name("simu") / "02-circuit.js").read_text(encoding="utf-8"))


def verifier_construction(code) -> list[str]:
    """Module complet : la construction du tracé doit être celle de la référence (voir bloc_trace)."""
    if bloc_trace(code) == REFERENCE_TRACE:
        return []
    return ["Garde telle quelle la construction du tracé (const pts = … ; RAYONS.forEach … ; pts.push(...) de la "
            "ligne droite, marquée À GARDER) : la forme se personnalise uniquement par RAYONS et HAUTEURS."]


def verifier_circuit(code) -> list[str]:
    rayons, hauteurs = lire_trace(code)
    erreurs = []
    for nom, valeurs, borne, minimum, ecart in [
            ("RAYONS", rayons, 380, 180, 120), ("HAUTEURS", hauteurs, 20, 0, 8)]:
        if valeurs is None or len(valeurs) != 9:
            erreurs.append(f"Déclare const {nom} = [9 nombres entiers] ; le tableau est absent ou sa taille est incorrecte.")
            continue
        if any(x != round(x) for x in valeurs):
            erreurs.append(f"{nom} doit contenir uniquement des entiers ; arrondis les valeurs décimales.")
        if any(not minimum <= x <= borne for x in valeurs):
            erreurs.append(f"Ramène chaque valeur de {nom} entre {minimum} et {borne}.")
        if any(abs(a - b) > ecart for a, b in zip(valeurs, valeurs[1:])):
            erreurs.append(f"Deux valeurs voisines de {nom} diffèrent de plus de {ecart} ; rapproche-les.")
    if hauteurs and len(hauteurs) == 9 and max(hauteurs) <= 4:
        erreurs.append("Le relief est trop plat : prévois une hauteur supérieure à 4 mètres, la ligne droite restant à zéro.")
    if rayons and len(rayons) == 9 and all(180 <= x <= 380 for x in rayons):
        erreurs.extend(validation.verifier_geometrie(validation.pts_de_rayons(rayons)))
    return erreurs


def _borner(valeurs, minimum, maximum, ecart):
    nombres = [min(maximum, max(minimum, round(x))) for x in valeurs]
    # Projections successives sur les contraintes voisines ; l'arrondi conserve les bornes.
    for _ in range(40):
        for i in range(8):
            delta = nombres[i + 1] - nombres[i]
            if abs(delta) > ecart:
                exces = (abs(delta) - ecart) / 2 * (1 if delta > 0 else -1)
                nombres[i] = round(nombres[i] + exces)
                nombres[i + 1] = round(nombres[i + 1] - exces)
        if all(abs(a - b) <= ecart for a, b in zip(nombres, nombres[1:])):
            break
    return nombres


def ajuster_circuit(code):
    """(code, avant, apres), dictionnaires des tableaux modifiés ; None si inchangé.

    Un tableau absent, non numérique ou de mauvaise taille n'est pas inventé :
    verifier_circuit donne au modèle la correction structurelle à effectuer.
    """
    rayons, hauteurs = lire_trace(code)
    avant, apres = {}, {}
    if rayons is not None and len(rayons) == 9:
        nouveaux = _borner(rayons, 180, 380, 120)
        for _ in range(16):
            if not validation.verifier_geometrie(validation.pts_de_rayons(nouveaux)):
                break
            nouveaux = _borner([nouveaux[0]] + [
                (nouveaux[i - 1] + 2 * nouveaux[i] + nouveaux[i + 1]) / 4 for i in range(1, 8)
            ] + [nouveaux[8]], 180, 380, 120)
        if validation.verifier_geometrie(validation.pts_de_rayons(nouveaux)):
            # Cas pathologique : rapprochement progressif d'une forme praticable.
            modele = [310, 300, 275, 265, 300, 335, 330, 290, 250]
            for _ in range(20):
                nouveaux = _borner([(a + b) / 2 for a, b in zip(nouveaux, modele)], 180, 380, 120)
                if not validation.verifier_geometrie(validation.pts_de_rayons(nouveaux)):
                    break
        if nouveaux != rayons:
            avant["RAYONS"], apres["RAYONS"] = rayons, nouveaux
    if hauteurs is not None and len(hauteurs) == 9:
        nouvelles = _borner(hauteurs, 0, 20, 8)
        if max(nouvelles) <= 4:
            nouvelles[4] = 6
        if nouvelles != hauteurs:
            avant["HAUTEURS"], apres["HAUTEURS"] = hauteurs, nouvelles
    for nom, valeurs in apres.items():
        m = re.search(rf"\bconst\s+{nom}\s*=\s*(\[[^\]]*\])", _sans_commentaires(code))
        code = code[:m.start(1)] + "[" + ", ".join(map(str, valeurs)) + "]" + code[m.end(1):]
    return code, avant or None, apres or None

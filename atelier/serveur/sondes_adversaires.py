"""Sonde courte du 07/08 : contrat des caractères ET déplacement observé, sans rallonger la course.

Réutilise les deux états espacés de 0,5 s de jeu déjà lus par sondes_simu.
Une déclaration de vitesses différentes ne remplace pas un déplacement différent.
"""
import math

PARAMETRES = ('vitessePointe', 'acceleration', 'deceleration', 'pointFreinage',
              'vitesseVirage', 'corde', 'regularite', 'agressivite', 'tauxErreurs', 'rythme', 'alternance')


def nombre(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def mesurer_adversaires(avant, apres):
    autos = apres.get('adversaires', [])
    profils = [a.get('profil') for a in autos]
    complets = 3 <= len(profils) <= 5 and all(isinstance(p, dict) and p.get('caractere')
        and all(nombre(p.get(k)) for k in PARAMETRES) for p in profils)
    distincts = complets and len({tuple(p[k] for k in PARAMETRES) for p in profils}) == len(profils)
    varies = complets and all(len({p[k] for p in profils}) >= 2 for k in PARAMETRES)
    limites = complets and all(35 <= p['vitessePointe'] <= 80 and 2 <= p['acceleration'] <= 12
        and 4 <= p['deceleration'] <= 16 and 20 <= p['pointFreinage'] <= 110
        and .7 <= p['vitesseVirage'] <= 1.3 and 0 <= p['corde'] <= 6
        and 0 <= p['regularite'] <= 1 and 0 <= p['agressivite'] <= 1
        and 0 < p['tauxErreurs'] <= 6 and .7 <= p['rythme'] <= 1.2
        and 0 <= p['alternance'] <= .04 for p in profils)
    dt = apres.get('temps', 0) - avant.get('temps', 0)
    vitesses = []
    for a, b in zip(avant.get('adversaires', []), autos):
        if dt > 0 and all(nombre(x.get('s')) for x in (a, b)):
            delta = (b['s'] - a['s'] + .5) % 1 - .5
            vitesses.append(delta * apres.get('longueurPiste', 0) / dt * 3.6)
    dispersion = max(vitesses) - min(vitesses) if vitesses else 0
    publies = all(nombre(a.get('voie')) and isinstance(a.get('tempsTours'), list)
        and nombre(a.get('vitesseMax')) for a in autos) and len(autos) >= 3
    return {'profils_complets': bool(complets and limites), 'profils_distincts': bool(distincts and varies),
            'conduite_publiee': publies, 'vitesses_mesurees': [round(v, 2) for v in vitesses],
            'dispersion_kmh': round(dispersion, 2),
            'vitesses_distinctes': len(vitesses) == len(autos) and len(vitesses) >= 3
                and min(vitesses) > 1 and dispersion >= .8}


def pannes_adversaires(mesures):
    p = []
    if not mesures.get('profils_complets') or not mesures.get('profils_distincts'):
        p.append('Profils identiques ou incomplets : garde les quatre profils et les valeurs de PROFILS_PILOTES de la référence '
                 '(pointe, accélération, décélération, freinage, virage, corde, régularité, agressivité, erreurs et rythme). '
                 'Personnalise seulement noms et couleurs ; appelle RESSOURCES.creerPilotesIA, sans uniformiser la conduite.')
    if not mesures.get('conduite_publiee'):
        p.append('Publie pour chaque adversaire profil, voie, tempsTours[] et vitesseMax dans J.etat.adversaires.')
    if not mesures.get('vitesses_distinctes'):
        p.append('Vitesses adverses uniformes ou nulles : les déplacements mesurés sur 0,5 s doivent différer '
                 'entre pilotes. Garde creerPilotesIA et son actualiser(dt) ; ne remplace pas la conduite par une vitesse commune.')
    return p

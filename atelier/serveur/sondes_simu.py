"""Sondes cumulatives de simulation : Firefox fourni par l'appelant, conduite au clavier.

Les attentes utilisent le temps simulé exposé, avec une limite murale de sécurité.
Les comparaisons portent sur des états, pas sur une accélération supposée en temps réel.
"""
import re
import asyncio
import math
import time
import numpy as np
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

try:
    from .validation import INIT, IGNORER, ETAT, _img, _diff, _ou
    from .sondes_adversaires import mesurer_adversaires, pannes_adversaires
except ImportError:
    from validation import INIT, IGNORER, ETAT, _img, _diff, _ou
    from sondes_adversaires import mesurer_adversaires, pannes_adversaires


# Coût de calcul de chaque image (ms) : indépendant de la cadence d'affichage du navigateur sans écran.
COUT = """window.__sondeSansEcran = true; window.__coutMs = 0; window.__coutN = 0;
{ const r = window.requestAnimationFrame;
  window.requestAnimationFrame = cb => r(t => { const d = performance.now(); try { cb(t); }
    finally { window.__coutMs += performance.now() - d; window.__coutN++; } }); }"""
# Observation du graphe WebAudio : aucun succès par simple déclaration dans etatJeu.
AUDIO_REEL = r"""(() => {
  const decoded=new WeakSet(), sources=[],panners=[],contextes=[];
  window.AudioContext=new Proxy(window.AudioContext,{construct(C,args){const ctx=new C(...args);contextes.push(ctx);return ctx;}});
  window.__audioReel={oscillateurs:0,buffersGeneres:0,decodees:0,compresseurs:0,sources,panners,contextes,fondus:0};
  const a=window.__audioReel,p=BaseAudioContext.prototype;
  for(const [nom,cle] of [['createOscillator','oscillateurs'],['createBuffer','buffersGeneres'],['createDynamicsCompressor','compresseurs']]){
    const f=p[nom];p[nom]=function(...args){a[cle]++;return f.apply(this,args);};
  }
  const decode=p.decodeAudioData;p.decodeAudioData=function(...args){
    return decode.apply(this,args).then(b=>{decoded.add(b);a.decodees++;return b;});
  };
  const start=AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start=function(...args){sources.push({noeud:this,reel:decoded.has(this.buffer)});return start.apply(this,args);};
  const pan=p.createPanner;p.createPanner=function(...args){const n=pan.apply(this,args);panners.push(n);return n;};
  const target=AudioParam.prototype.setTargetAtTime;AudioParam.prototype.setTargetAtTime=function(...args){a.fondus++;return target.apply(this,args);};
})();"""

COUT_MAX_MS = 12
LUMINOSITE_MIN = 25
# Planchers proches de 60 % de la référence, cumulés selon les modules présents.
# triangles = compteur renderer.info de la dernière image ; trianglesVoiture = géométrie du groupe.
SEUILS_GRAPHISME = {
    '01-socle': {'triangles': 1200, 'textures': 2, 'materiauxPhysiques': 0},
    '02-circuit': {'triangles': 30000, 'textures': 6},
    '03-voiture': {'triangles': 70000, 'textures': 8, 'trianglesVoiture': 30000, 'materiauxPhysiques': 1},  # voiture générée : 1 matériau (peinture vernie)
    '07-adversaires': {'triangles': 53000, 'materiauxPhysiques': 4},
    '09-ambiance': {'triangles': 145000, 'textures': 19, 'materiauxPhysiques': 4},
    '11-finition': {'textures': 20},
}


async def _image_scene(page):
    """Pixels 3D seuls : menu, cadrans et toute surimpression DOM masqués le temps de la capture.

    Le style Playwright est retiré automatiquement, sans modifier le HUD du jeu.
    Une mesure sur une capture ordinaire laisserait un menu clair valider une scène noire.
    """
    return _img(await page.screenshot(style='body * { visibility: hidden !important; } '
                                     '#scene-simu { visibility: visible !important; }'))


def _luminosite(image):
    """Moyenne RGB 0..255 du centre à 60 % (960x540 : x192..768, y108..432)."""
    h, w = image.shape[:2]
    return round(float(image[h // 5:4 * h // 5, w // 5:4 * w // 5].mean()), 2)


def _deplacement_camera(avant, apres):
    """Un état absent/non numérique n'est jamais une preuve de mouvement."""
    a, b = avant.get('cameraPos'), apres.get('cameraPos')
    if not isinstance(a, dict) or not isinstance(b, dict):
        return 0
    valeurs = [p.get(k) for p in (a, b) for k in ('x', 'y', 'z')]
    if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in valeurs):
        return 0
    return round(math.dist(valeurs[:3], valeurs[3:]), 3)


async def _ouvrir(ctx, url, erreurs, viewport=None):
    page = await ctx.new_page()
    page.set_default_timeout(60000)
    await page.set_viewport_size(viewport or {"width": 960, "height": 540})
    await page.add_init_script(INIT)
    await page.add_init_script(COUT)
    await page.add_init_script(AUDIO_REEL)
    page._reseau_externe = []
    page._hors_lib = []
    async def filtrer(route):
        url_requete = route.request.url
        if urlsplit(url_requete).scheme in ("http", "https") and urlsplit(url_requete).hostname != "127.0.0.1":
            page._reseau_externe.append(url_requete)
            await route.fulfill(status=200, body="", headers={"Access-Control-Allow-Origin": "*"})
        else:
            if urlsplit(url_requete).scheme in ('http','https') and route.request.resource_type != 'document' and not urlsplit(url_requete).path.startswith('/lib/'):
                page._hors_lib.append(url_requete)
            await route.continue_()
    await page.route("**/*", filtrer)
    page.on("pageerror", lambda e: erreurs.append(f"Uncaught {e.name}: {e.message}{_ou(e.stack)}"))
    page.on("console", lambda m: m.type == "error" and erreurs.append(f"console.error : {m.text}"))
    page.on("requestfailed", lambda r: erreurs.append(f"Ressource introuvable : {r.url}"))
    page.on("response", lambda r: r.status >= 400 and erreurs.append(f"Ressource introuvable ({r.status}) : {r.url}"))
    try:
        await page.goto(url, wait_until="load", timeout=60000)
        await page.wait_for_function("window.etatJeu && etatJeu.images >= 3", timeout=60000)
        page._simu_chargement_s = round(await page.evaluate('performance.now()/1000'), 3)
        # La compilation initiale appartient au chargement ; le coût par image mesure le jeu prêt.
        await page.evaluate('window.__coutMs = 0; window.__coutN = 0')
        return page
    except Exception:
        await page.close()
        raise


async def _attendre(page, secondes):
    t = await page.evaluate("etatJeu.temps")
    await page.wait_for_function("t => etatJeu.temps >= t", arg=t + secondes, polling=100)


async def _maintenir(page, codes, secondes):
    for code in codes:
        await page.keyboard.down(code)
    try:
        await _attendre(page, secondes)
        return await page.evaluate(ETAT)
    finally:
        for code in codes:
            await page.keyboard.up(code)


async def _maintenir_jusqua(page, codes, condition, secondes_max):
    """Touches tenues jusqu'à ce que la condition JS soit vraie (ou secondes_max de temps de jeu) ; puis 0,3 s."""
    for code in codes:
        await page.keyboard.down(code)
    try:
        t = await page.evaluate("etatJeu.temps")
        await page.wait_for_function(f"t => ({condition}) || etatJeu.temps >= t", arg=t + secondes_max, polling=50)
        await _attendre(page, 0.3)
        return await page.evaluate(ETAT)
    finally:
        for code in codes:
            await page.keyboard.up(code)


async def _placer(page, s, vitesse):
    await page.evaluate("([s,v]) => debugJeu.placer(s,v)", [s, vitesse])


# Trois vues fixes depuis la piste (poursuite, voiture arrêtée) pour la densité de forêt réellement vue.
VUES_FORET = (0.2, 0.45, 0.7)
TROIS_IMAGES = 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))'


# tracé échantillonné par le placement de la voiture (debug public), pour classer les arbres par distance à la piste
TRACE = '(() => { const t = []; for (let i = 0; i < 240; i++) { debugJeu.placer(i / 240, 0); t.push([etatJeu.x, etatJeu.z]); } return t; })()'
DENSITE = '''trace => { const r = {lisiere: 0, bois: 0, pentes: 0, herbeProche: 0};
  for (const g of globalThis.__forets || []) if (g.parent && g.visible) { const d = g.userData.densiteVue(trace); for (const k in r) r[k] += d[k]; }
  return r; }'''


async def mesurer_foret(page, captures=False):
    await page.evaluate('debugJeu.demarrer()')
    await page.evaluate('debugJeu.reglerHeure?.(15)')   # même lumière pour toutes les mesures (calibrage à 15 h)
    if (await page.evaluate('etatJeu.vue')) == 'capot':   # mesures en vue poursuite (une sonde précédente a pu changer)
        await page.keyboard.press('KeyC')
    trace = await page.evaluate(TRACE)
    vues = []
    for s in VUES_FORET:
        await _placer(page, s, 0)
        await _attendre(page, 1.5)   # caméra de poursuite amortie : posée derrière la voiture
        d = await page.evaluate(DENSITE, trace)
        # part de l'image couverte par les arbres : rendu avec puis sans les arbres (mêmes images sinon)
        if captures:
            d['capture'] = await page.screenshot(type='jpeg', quality=80)
            d['capture_sans'] = None
        avec = await _image_scene(page)
        await page.evaluate('(globalThis.__forets || []).forEach(g => g.userData.afficherArbres(false))')
        await page.evaluate(TROIS_IMAGES)
        sans = await _image_scene(page)
        if captures:
            d['capture_sans'] = await page.screenshot(type='jpeg', quality=80)
        await page.evaluate('(globalThis.__forets || []).forEach(g => g.userData.afficherArbres(true))')
        await page.evaluate(TROIS_IMAGES)
        ecart = np.abs(avec.astype(np.int16) - sans.astype(np.int16)).max(axis=2)
        d['couverture'] = round(float((ecart > 14).mean()), 3)
        vues.append(d)
    await page.evaluate('debugJeu.reglerHeure?.(null)')
    return vues


# textes visibles qui se chevauchent (HUD en double, panneaux posés l'un sur l'autre) : rectangles des glyphes
CHEVAUCHEMENTS = r"""(() => {
  const vis = el => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
    const c = getComputedStyle(e); if (c.display === 'none' || c.visibility === 'hidden' || parseFloat(c.opacity) < 0.2) return false; }
    return true; };
  const blocs = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const n = w.currentNode, t = n.textContent.trim();
    if (!t || !vis(n.parentElement)) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    for (const b of r.getClientRects()) if (b.width > 2 && b.height > 2) blocs.push({ t: t.slice(0, 24), b, e: n.parentElement }); }
  const out = [];
  for (let i = 0; i < blocs.length; i++) for (let j = i + 1; j < blocs.length; j++) {
    const a = blocs[i], c = blocs[j]; if (a.e === c.e) continue;
    const x = Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left), y = Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top);
    if (x > 3 && y > 3) out.push(`« ${a.t} » / « ${c.t} »`); }
  return [...new Set(out)].slice(0, 4); })()"""


def _erreurs(erreurs):
    return [e for e in dict.fromkeys(erreurs) if not any(i in e for i in IGNORER)]


async def sonder(ctx, url, ids: list[str]) -> dict:
    erreurs, mesures, page = [], {}, None
    debut = time.monotonic()
    try:
        page = await _ouvrir(ctx, url, erreurs)
        # INIT compte aussi les callbacks RAF des outils : seules les images du jeu font foi.
        repere = await page.evaluate("[performance.now(), etatJeu.images]")
        initial = await page.evaluate(ETAT)
        mesures['chargement_s'] = page._simu_chargement_s
        await page.evaluate('window.__etatInitial = etatJeu; window.__graphismeInitial = etatJeu.graphisme')
        mesures['audio_initial'] = initial.get('son')
        mesures['audio_contextes_initiaux'] = await page.evaluate('__audioReel.contextes.length')
        mesures['realisme_initial'] = await page.evaluate('debugJeu.inspecterRealisme?.() || null')
        image = await _image_scene(page)
        centre = image[108:432, 192:768]
        mesures.update(rendu=bool(centre.std() > 3), plein_ecran=False, luminosite_debut=_luminosite(image))
        await page.set_viewport_size({"width": 1100, "height": 620})
        await _attendre(page, 0.15)
        mesures["plein_ecran"] = await page.locator('#scene-simu').evaluate(
            "c => Math.abs(c.clientWidth-innerWidth)<2 && Math.abs(c.clientHeight-innerHeight)<2")
        await page.set_viewport_size({"width": 960, "height": 540})
        if '02-circuit' in ids:
            mesures.update(longueur=initial.get('longueurPiste', 0), denivele=initial.get('denivele', 0))
        if '08-course' in ids:
            mesures['menu'] = initial.get('phase') == 'menu' and await page.locator('#ecran-course').is_visible()
            await page.keyboard.press('Space')
            await page.wait_for_function("etatJeu.phase === 'decompte'")
            mesures['decompte'] = True
            mesures['tour_decompte'] = await page.locator('#hud-tour').text_content()
            mesures['position_decompte'] = await page.locator('#hud-position').text_content()
            mesures['tours_cible'] = (await page.evaluate(ETAT)).get('toursCible')
            await page.wait_for_function("etatJeu.phase === 'course'")
            mesures['decompte_termine'] = True
            await page.evaluate('debugJeu.demarrer()')
            await _attendre(page, 0.1)
            mesures['demarre'] = (await page.evaluate(ETAT)).get('phase') == 'course'
        else:
            mesures['libre'] = initial.get('phase') == 'libre'
        if '03-voiture' in ids:
            await _placer(page, 0, 0)
            depart = await page.evaluate(ETAT)
            audio_avant = await page.evaluate('__audioReel.sources.filter(s=>s.reel&&s.noeud.loop).slice(0,12).map(s=>s.noeud.playbackRate.value)')
            accel = await _maintenir(page, ['ArrowUp'], 6.8)
            audio_apres = await page.evaluate('__audioReel.sources.filter(s=>s.reel&&s.noeud.loop).slice(0,12).map(s=>s.noeud.playbackRate.value)')
            mesures['audio_variation_regime'] = max((abs(a-b) for a,b in zip(audio_avant,audio_apres)), default=0)
            mesures['capture'] = await page.screenshot(type='jpeg', quality=70)   # vignette : en pleine conduite
            mesures['textes_superposes'] = await page.evaluate(CHEVAUCHEMENTS)
            mesures.update(vitesse_max=accel['vitesse'], rapport_max=accel['rapport'], regime=accel['regime'],
                           deplacement=((accel['x']-depart['x'])**2+(accel['z']-depart['z'])**2)**0.5,
                           ligne_droite=not accel['horsPiste'])
            # Inertie et freinage mesurés au même endroit et à la même vitesse initiale.
            await _placer(page, 0.01, 30)
            coast0 = await page.evaluate(ETAT)
            coast = await _maintenir(page, [], 0.9)
            mesures['inertie'] = coast['vitesse'] / coast0['vitesse']
            await _placer(page, 0.01, 30)
            frein0 = await page.evaluate(ETAT)
            frein = await _maintenir(page, ['ArrowDown'], 0.9)
            mesures['freinage'] = (frein0['vitesse'] - frein['vitesse']) / 3.6 / (frein['temps'] - frein0['temps'])
            mesures['gain_frein'] = coast['vitesse'] - frein['vitesse']
            await _placer(page, 0.01, 60)
            pointe = await _maintenir(page, ['ArrowUp'], 0.5)
            mesures['vitesse_pointe'] = pointe['vitesse']
            mesures['sixieme'] = pointe['rapport'] == 6
            # relief inventé par le modèle : la hauteur de la voiture doit suivre le dénivelé de SON circuit
            hauteurs, pentes = [], []
            for f in (0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8):
                await _placer(page, f, 0)
                r = await page.evaluate(ETAT)
                hauteurs.append(r['y']); pentes.append(abs(r.get('pente') or 0))
            mesures['relief_voiture'] = round(max(hauteurs) - min(hauteurs), 2)
            mesures['suit_relief'] = (mesures['relief_voiture'] > 0.5 * max(initial.get('denivele', 0), 2)
                                      and max(pentes) > 0.001)
            await _placer(page, 0.998, 20); await _attendre(page, 0.35)   # ligne franchie : mi-course désarmée
            await _placer(page, 0, 0)
            await _placer(page, 0.015, 30)
            glisse = await _maintenir(page, ['ArrowUp', 'ArrowLeft', 'Space'], 0.85)
            mesures['glisse_max'] = abs(glisse['glisse'])
            mesures['traces'] = glisse.get('traces', 0)
            if '11-finition' in ids:   # traces de la bibliothèque : bandes au sol, opaques, sous les pneus
                mesures['traces_bilan'] = await page.evaluate('debugJeu.inspecterRealisme?.()?.traces || null')
            await _placer(page, 0.01, 30)
            herbe = await _maintenir_jusqua(page, ['ArrowLeft'], 'etatJeu.horsPiste', 6)   # piste large : plus long
            mesures['herbe'] = herbe['horsPiste']
            mesures['herbe_ralentit'] = herbe['vitesse'] < 90
            if '11-finition' in ids:
                await _attendre(page, 0.25)
                effets = await page.evaluate(ETAT)
                mesures['poussiere'] = effets.get('poussiere', 0)
                mesures['gravillons'] = effets.get('gravillons', 0)
                mesures['salete'] = (await page.evaluate('debugJeu.inspecterRealisme?.()?.voitures?.[0]?.salete')) or 0
            # Les raccourcis de clavier doivent passer par entrees() eux aussi.
            await _placer(page, 0, 0)
            wasd = await _maintenir(page, ['KeyW'], 0.45)
            mesures['wasd'] = wasd['vitesse'] > 5
        if '04-cameras' in ids:
            await _placer(page, 0, 0)
            await _attendre(page, 0.4)
            camera0 = await page.evaluate(ETAT)
            a = _img(await page.screenshot())
            await page.keyboard.press('KeyC'); await _attendre(page, 0.15)
            camera1 = await page.evaluate(ETAT)
            mesures['vue_change'] = camera1.get('vue') != camera0.get('vue')
            mesures['camera_deplacement'] = _deplacement_camera(camera0, camera1)
            mesures['image_vue'] = _diff(a, _img(await page.screenshot()))
            await page.keyboard.press('KeyC')
        if '05-hud' in ids:
            mesures['tour_hud_initial'] = await page.locator('#hud-tour').text_content()
            mesures['cadrans'] = await page.locator('#cadrans-simu').is_visible()
            pixels_hud = _img(await page.locator('#cadrans-simu').screenshot())
            mesures['cadrans_dessines'] = bool(pixels_hud.std() > 8)
            hud0 = await page.evaluate('etatJeu.hud')
            await _maintenir(page, ['ArrowUp'], 0.45)
            etat_hud = await page.evaluate(ETAT)
            mesures['hud_suit'] = abs(etat_hud['hud']['vitesse'] - etat_hud['vitesse']) < 1 and etat_hud['hud']['vitesse'] > hud0['vitesse']
        if '06-tours' in ids:
            # Un retour au départ sans mi-course doit être ignoré.
            tour0 = (await page.evaluate(ETAT))['tour']
            await _placer(page, 0.998, 20); await _attendre(page, 0.35)
            mesures['anti_triche'] = (await page.evaluate(ETAT))['tour'] == tour0
            await _placer(page, 0.5, 0); await _attendre(page, 0.15)
            await _placer(page, 0.998, 20); await _attendre(page, 0.35)
            tour1 = await page.evaluate(ETAT)
            mesures.update(tour_compte=tour1['tour'] == tour0 + 1, meilleur=tour1.get('meilleurTour'),
                           chrono=tour1.get('chrono'), progression=tour1.get('progression'))
        if '07-adversaires' in ids:
            etat_a = await page.evaluate(ETAT)
            await _attendre(page, 0.5)
            etat_b = await page.evaluate(ETAT)
            mesures['conduites_adversaires'] = mesurer_adversaires(etat_a, etat_b)
            mesures['nb_adversaires'] = len(etat_b.get('adversaires', []))
            mesures['adversaires_avancent'] = all(
                a['s'] != b['s'] and b['vitesse'] > 1 for a, b in zip(etat_a['adversaires'], etat_b['adversaires']))
            await _placer(page, 0.20, 15)
            await page.evaluate('debugJeu.pilotageAuto(true)')
            auto0 = await page.evaluate(ETAT); await _attendre(page, 1)
            auto1 = await page.evaluate(ETAT)
            mesures['pilote_avance'] = auto1['s'] > auto0['s'] and not auto1['horsPiste']
            await page.evaluate('debugJeu.pilotageAuto(false)')
        if '08-course' in ids:
            # Fin déterministe : garder le pilote au volant, armer sa mi-course puis la ligne.
            # Les adversaires doivent finir naturellement pour remplir tout le classement.
            await page.evaluate('debugJeu.demarrer()')
            await _placer(page, 0.5, 0); await _attendre(page, 0.1)
            await _placer(page, 0.998, 20); await _attendre(page, 0.4)
            mesures['position'] = (await page.evaluate(ETAT)).get('position')
            mesures['classement_live'] = len((await page.evaluate(ETAT)).get('classement', []))
            # La course complète séparée vérifie l'arrivée, ici R doit restaurer le menu.
            await page.keyboard.press('KeyR'); await _attendre(page, 0.1)
            mesures['rejoue'] = (await page.evaluate(ETAT))['phase'] == 'menu'
        if '09-ambiance' in ids:
            h0 = (await page.evaluate(ETAT)).get('heure')
            await _attendre(page, 0.3)
            h1 = (await page.evaluate(ETAT)).get('heure')
            mesures['heure_evolue'] = h0 is not None and h1 is not None and h1 != h0
            e1 = await page.evaluate(ETAT); await _attendre(page, 2)
            e2 = await page.evaluate(ETAT)
            if e1.get('heure') is not None and e2.get('heure') is not None:
                mesures['heures_par_minute'] = round(60 * ((e2['heure'] - e1['heure']) % 24) / max(0.1, e2['temps'] - e1['temps']), 3)
            mesures['foret_vues'] = await mesurer_foret(page)
            mesures['pluie_disponible'] = await page.evaluate("typeof debugJeu.reglerPluie === 'function' && etatJeu.meteo !== undefined")
        if '10-sons' in ids:
            await page.keyboard.press('KeyA'); await _attendre(page, 0.15)
            mesures['son'] = (await page.evaluate(ETAT)).get('son')
        if '11-finition' in ids:
            mesures['minimap'] = await page.locator('#minimap-simu').is_visible()
            mesures['carte_dessinee'] = bool(_img(await page.locator('#minimap-simu').screenshot()).std() > 5)
        if 'capture' not in mesures:
            mesures['capture'] = await page.screenshot(type='jpeg', quality=70)
        mesures['luminosite_fin'] = _luminosite(await _image_scene(page))
        mesures['luminosite'] = min(mesures['luminosite_debut'], mesures['luminosite_fin'])
        fin = await page.evaluate('[performance.now(), etatJeu.images]')
        mesures['anime'] = fin[1] > repere[1] + 2
        mesures['etat_en_place'] = await page.evaluate('window.__etatInitial === etatJeu')
        mesures['fps'] = round((fin[1] - repere[1]) / ((fin[0] - repere[0]) / 1000), 1)
        mesures['ms_image'] = await page.evaluate('Math.round(100 * __coutMs / Math.max(1, __coutN)) / 100')
        mesures['pause'] = await verifier_pause(page)
        mesures['realisme'] = await page.evaluate('debugJeu.inspecterRealisme?.() || null')
        mesures['reseau_externe'] = list(page._reseau_externe)
        mesures['ressources_hors_lib'] = list(page._hors_lib)
        mesures['poids_charge_octets'] = await page.evaluate('performance.getEntriesByType("resource").reduce((n,r)=>n+r.encodedBodySize,0)')
        mesures['audio_observe'] = await page.evaluate('''(() => { const a=__audioReel; return {oscillateurs:a.oscillateurs,buffersGeneres:a.buffersGeneres,decodees:a.decodees,compresseurs:a.compresseurs,fondus:a.fondus,
          bouclesReelles:a.sources.filter(s=>s.reel&&s.noeud.loop).length,faussesSources:a.sources.filter(s=>!s.reel).length,
          hrtf:a.panners.filter(p=>p.panningModel==='HRTF').length,regimes:a.sources.filter(s=>s.reel&&s.noeud.loop).map(s=>s.noeud.playbackRate.value)}; })()''')
        mesures['etat'] = await page.evaluate(ETAT)
        mesures['graphisme'] = mesures['etat'].get('graphisme', {})
        mesures['graphisme_en_place'] = await page.evaluate('!!etatJeu.graphisme && window.__graphismeInitial === etatJeu.graphisme')
    except Exception as e:  # chaque échec de sonde est visible et fait échouer le préfixe
        erreurs.append(f"Sonde interrompue : {type(e).__name__} : {e}")
    finally:
        if page and not page.is_closed():
            await page.close()
    mesures.update(erreurs=_erreurs(erreurs), duree_s=round(time.monotonic() - debut, 2))
    return mesures


async def verifier_pause(page):
    """Vérifie l'arrêt réel des images, du temps et des contextes, puis la reprise."""
    await page.evaluate("window.postMessage({type:'pause-rendu',pause:true},location.origin)")
    await page.wait_for_function('etatJeu.pauseRendu===true')
    avant = await page.evaluate('[etatJeu.images,etatJeu.temps]')
    await page.wait_for_timeout(250)
    apres = await page.evaluate('[etatJeu.images,etatJeu.temps]')
    son = await page.evaluate("__audioReel.contextes.every(c=>c.state==='suspended')")
    await page.evaluate("window.postMessage({type:'pause-rendu',pause:false},location.origin)")
    await page.wait_for_function('n=>etatJeu.images>n',arg=avant[0])
    return avant == apres and son


def pannes(sondes: dict, ids: list[str]) -> list[str]:
    """Diagnostics français, y compris champs manquants : aucun succès par défaut."""
    s, p = sondes, []
    def exiger(condition, message):
        if not condition:
            p.append(message)
    exiger(not s.get('erreurs'), 'Corrige les erreurs JavaScript ou les ressources manquantes : ' + '; '.join(s.get('erreurs', [])))
    exiger(s.get('rendu'), "La caméra ne montre pas de scène : place-la face à des objets éclairés et rends chaque image.")
    for moment in ('debut', 'fin'):
        luminosite = s.get('luminosite_' + moment)
        nombre = isinstance(luminosite, (int, float)) and math.isfinite(luminosite)
        valeur = f'{luminosite:g}' if nombre else 'inconnue'
        exiger(nombre and luminosite >= LUMINOSITE_MIN,
               f"La scène est trop sombre (luminosité {valeur}, il en faut {LUMINOSITE_MIN}, "
               f"{'première image' if moment == 'debut' else 'capture de fin'}) : même de nuit, garde la lumière de lune, "
               "l'ambiante et l'exposition du module de référence ; ciel bleu nuit, pas noir.")
    exiger(s.get('pause'), "La pause doit arrêter le rendu, figer la physique et suspendre les sons ; reprends sans rattraper le temps.")
    exiger(s.get('anime'), "La boucle ne tourne pas : appelle requestAnimationFrame et les fonctions chaqueImage.")
    exiger(not s.get('textes_superposes'), 'Des textes de l’interface se chevauchent à l’écran pendant la conduite : '
           + ', '.join(s.get('textes_superposes') or []) + '. Ne crée pas un deuxième affichage : mets à jour les éléments '
           'du HUD existants, ou place les nouveaux ailleurs (coin libre).')
    exiger(s.get('plein_ecran'), "Le canvas doit suivre innerWidth et innerHeight au redimensionnement.")
    exiger(s.get('ms_image') is None or s['ms_image'] <= COUT_MAX_MS, f"Le jeu est trop lent : {s.get('ms_image')} ms de "
           f"calcul par image (au plus {COUT_MAX_MS}) : "
           "allège ce module (au plus 1500 particules ou gouttes, pas de boucle JS sur des milliers d'éléments à chaque "
           "image, pas de lumière ou d'ombre en plus, moins d'objets séparés : InstancedMesh).")
    exiger(s.get('etat_en_place'), 'Mets à jour J.etat en place : window.etatJeu doit garder le même objet partagé.')
    g = s.get('graphisme') or {}
    seuils = {}
    for ident in ids:
        for cle, minimum in SEUILS_GRAPHISME.get(ident, {}).items():
            seuils[cle] = max(seuils.get(cle, 0), minimum)
    exiger(s.get('graphisme_en_place'), 'Expose J.etat.graphisme dès le socle et mets ses champs à jour en place après renderer.render().')
    exiger(g.get('ombres') is True, 'Active renderer.shadowMap.enabled et PCFSoftShadowMap ; garde le soleil avec sa caméra d’ombre qui suit la voiture.')
    for cle, minimum in seuils.items():
        valeur = g.get(cle, 0)
        valeur = valeur if isinstance(valeur, (int, float)) else 0
        if cle == 'trianglesVoiture':
            message = (f"La voiture est trop simple ({valeur:,.0f} triangles, il en faut {minimum:,.0f}) : "
                       'charge une voiture glTF du catalogue (30 000 à 60 000 triangles), garde ses quatre roues séparées.')
        elif cle == 'textures':
            message = (f"Le rendu manque de textures ({valeur}, il en faut {minimum}) : garde les textures canvas d’asphalte, "
                       'PBR photographiques locales, les livrées glTF et les HDRI avec PMREM du socle.')
        elif cle == 'materiauxPhysiques':
            message = (f"Il manque des matériaux physiques ({valeur}, il en faut {minimum}) : conserve MeshPhysicalMaterial "
                       'pour les peintures et le verre avec clearcoat et les reflets de scene.environment.')
        else:
            message = (f"La scène est trop simplifiée ({valeur:,.0f} triangles, il en faut {minimum:,.0f}) : "
                       'garde les rubans de circuit, le terrain ondulé, les voitures détaillées et le décor instancié du module de référence.')
        exiger(isinstance(valeur, (int, float)) and valeur >= minimum, message.replace(',', ' '))
    r = s.get('realisme') or {}
    exiger(not s.get('ressources_hors_lib'), "Les ressources doivent provenir de /lib/ : remplace les chemins de textures, modèles et sons hors bibliothèque.")
    exiger(not s.get('reseau_externe'), "Réseau externe interdit : remplace les URL par les fichiers de /lib/ (127.0.0.1 uniquement).")
    exiger(r.get('hdri'), "Charge un ciel HDRI local avec chargerCiel et garde scene.background ET scene.environment.")
    exiger(r.get('postTraitement'), "Rétablis le post-traitement de référence : AO, bloom léger, ACES et antialiasing FXAA.")
    ci = r.get('cinema') or {}
    exiger(all(ci.get(k) for k in ('cinema', 'ssr', 'rayons', 'aerien', 'nuages', 'flare', 'flou', 'dof', 'lut', 'grain', 'vignette')) and ci.get('tonemapping') in ('aces', 'agx'),
           f"Rendu caméra absent ({ci or 'aucune chaîne cinéma'}) : garde creerPostTraitement(renderer,scene,camera,{{cinema:true,apercu:APERCU}}) du socle (ligne À GARDER).")
    ombres = r.get('ombres') or {}
    exiger(ombres.get('cascades') == 3, f"Ombres sans cascades ({ombres}) : garde RESSOURCES.creerCascadesSoleil et cascadesSoleil.suivre du socle (lignes À GARDER).")
    if '02-circuit' in ids:
        exiger(r.get('pistePBR') and r.get('terrainPBR'), "Rétablis les textures PBR du catalogue : asphalte_piste (couleur/normale/ORM), terrain herbe/terre/roche/neige.")
        ro = r.get('route') or {}
        exiger(ro.get('continue'), 'Route trouée : la géométrie du ruban d’asphalte est incomplète. Garde RESSOURCES.creerRubansPiste et le ruban rubanPiste(0, LARGEUR / 2, 0.02) sans le réécrire.')
        exiger(set(ro.get('types') or []) >= {'asphalte', 'vibreur', 'peinture', 'accotement'} and ro.get('attributs')
               and ro.get('anisotropie', 0) >= max(1, ro.get('anisotropieMax', 1)) and ro.get('resolution', 0) >= 2048,
               f"Route plate ({ro}) : garde les matériaux RESSOURCES.creerMateriauRoute (asphalte, vibreur, peinture, accotement), "
               "l'asphalte photo en pleineResolution et les rubans rubanPiste avec leurs attributs aRoute (lignes À GARDER du module 02).")
    if '03-voiture' in ids:
        autos = r.get('voitures') or []
        exiger(bool(autos) and all(a.get('nom') and not a.get('primitives') and a.get('authentiques',0)>=30000 and a.get('roues')==4 for a in autos),
               "Voiture procédurale interdite : chargerVoiture(nom du catalogue), quatre roues glTF, aucune caisse Box/Cylinder de remplacement.")
    if '07-adversaires' in ids:
        autos = r.get('voitures') or []
        noms = [a.get('nom') for a in autos]
        exiger(len(noms)>=4 and len(set(noms))==len(noms) and None not in noms,
               "Adversaires identiques : choisis un modèle glTF différent pour chaque pilote et pour le joueur.")
    if '03-voiture' in ids:
        exiger(all(str(a.get('nom') or '').endswith('_hd') for a in (r.get('voitures') or [])),
               "Voitures de qualité insuffisante : utilise les modèles « _hd » du catalogue (voiture_joueur_hd, voiture_adversaire_1_hd…), jamais les variantes réduites.")
    if '09-ambiance' in ids:
        exiger(s.get('pluie_disponible'), "Météo absente : garde RESSOURCES.creerPluie, reglerPluieMonde et J.debug.reglerPluie du module 09 (lignes À GARDER).")
        exiger(r.get('primitivesDecor',0)==0, "Décor en primitives : remplace les arbres/rochers en cônes, sphères ou boîtes par creerForet et les modèles du catalogue.")
        hm = s.get('heures_par_minute')
        exiger(hm is None or hm <= 0.11,
               f"Le cycle du jour est trop rapide ({hm} h de jeu par minute) : une course de 5 min passerait du coucher "
               "de soleil à la nuit ; garde DUREE_JOUR >= 14 400 s (1 min de jeu toutes les 10 s).")
        q = r.get('densiteDemandee') or {}
        exiger(q.get('arbres', 0) >= 7500 and q.get('petiteVegetation', 0) >= 52000 and (q.get('hauteurMinArbre') or 0) >= 12,
               f"Décor clairsemé : ESPECES_FORET demande {q.get('arbres', 0)} arbres et {q.get('petiteVegetation', 0)} petites "
               f"plantes, arbre le plus petit {q.get('hauteurMinArbre')} m ; il faut au moins 7 500 arbres d'au moins 12 m "
               "(hauteur du modèle × echelle) et 52 000 petites plantes/rochers.")
        vues = s.get('foret_vues') or []
        if vues:
            couv = [v.get('couverture', 0) for v in vues]
            exiger(min(couv) >= 0.22 and sum(couv) / len(couv) >= 0.26,
                   f"Forêt trop peu présente depuis la piste : les arbres couvrent {', '.join(f'{c:.0%}' for c in couv)} de "
                   "l'image dans les trois vues fixes (il faut au moins 22 % par vue et 26 % en moyenne) : arbres hauts "
                   "(échelle du module de référence), lisière dense des deux côtés, bois et pentes boisées.")
            exiger(min(v.get('bois', 0) for v in vues) >= 40 and min(v.get('pentes', 0) for v in vues) >= 250,
                   f"Lisière trop mince : entre 60 et 150 m de la piste on voit {[v.get('bois', 0) for v in vues]} arbres et "
                   f"au-delà {[v.get('pentes', 0) for v in vues]} (il en faut au moins 40 et 250 par vue) : garde la "
                   "distance des arbres de placerVegetation (29 + alea()^1,8 × 380 m), plusieurs rangs jusqu'aux pentes.")
            exiger(min(v.get('lisiere', 0) for v in vues) >= 60 and min(v.get('herbeProche', 0) for v in vues) >= 150,
                   f"Bord de piste trop nu : {[v.get('lisiere', 0) for v in vues]} arbres à moins de 60 m de la piste et "
                   f"{[v.get('herbeProche', 0) for v in vues]} herbes/buissons à moins de 40 m de la caméra (il en faut "
                   "60 et 150 par vue) : herbe dense au bord de la piste et lisière proche.")
        exiger((s.get('realisme_initial') or {}).get('arbresVisibles',0)>=40,
               "Trop peu d'arbres visibles depuis la piste : rapproche les lisières et conserve les imposteurs lointains (au moins 40 instances visibles).")
    if '10-sons' in ids:
        a=s.get('audio_observe') or {}
        exiger(a.get('oscillateurs')==0 and a.get('buffersGeneres')==0 and a.get('faussesSources')==0,
               "Son synthétisé interdit : moteur, pneus, vent et chocs utilisent uniquement chargerSon/creerMoteur et les OGG enregistrés.")
        exiger(a.get('bouclesReelles',0)>=15 and a.get('fondus',0)>50 and s.get('audio_variation_regime',0)>.15 and len(set(round(v,2) for v in a.get('regimes',[])))>=3,
               "Le moteur doit jouer des boucles réelles en charge/levée avec fondu selon le régime et les micros échappement/capot.")
        exiger(a.get('compresseurs',0)>=1 and a.get('hrtf',0)>=4, "Garde le limiteur final, la foule et les adversaires spatialisés HRTF.")
    if '08-course' not in ids:
        exiger(s.get('libre'), "Sans module course, initialise J.phase à 'libre' pour conduire immédiatement.")
    if '02-circuit' in ids:
        exiger(1500 <= s.get('longueur', 0) <= 2500, 'La piste doit mesurer environ 1,5 à 2,5 km : garde la construction et ajuste RAYONS.')
        exiger(s.get('denivele', 0) > 4, 'Ajoute un relief supérieur à 4 m avec les neuf HAUTEURS.')
    if '03-voiture' in ids:
        exiger(s.get('vitesse_max', 0) > 100 and s.get('deplacement', 0) > 60, 'Flèche Haut : la voiture doit accélérer et se déplacer ; utilise entrees().accel dans la physique.')
        exiger(s.get('rapport_max', 0) >= 2 and 900 <= s.get('regime', 0) <= 7500, 'La boîte automatique doit passer un rapport vers 6800 tr/min et publier rapport/regime.')
        exiger(s.get('ligne_droite'), 'Sans braquer, la voiture doit rester sur la ligne droite de départ.')
        exiger(0.75 < s.get('inertie', 0) < 1, 'En roue libre, garde une inertie qui ralentit doucement sans couper la vitesse.')
        exiger(7.5 <= s.get('freinage', 0) <= 13 and s.get('gain_frein', 0) > 20, 'Flèche Bas : applique environ 9 m/s² de freinage, nettement plus que la roue libre.')
        exiger(s.get('glisse_max', 0) > 10, 'Braquage + Espace à 30 m/s : réduis l’adhérence arrière pour obtenir un dérapage mesurable.')
        exiger(s.get('wasd'), 'W/Z et les flèches doivent accélérer via la même fonction entrees().')
        exiger(210 <= s.get('vitesse_pointe', 0) <= 225 and s.get('sixieme'), 'À haute vitesse, engage la sixième et borne la vitesse vers 220 km/h.')
        exiger(s.get('suit_relief'), f"La hauteur (y) et le tangage (pente) de la voiture doivent suivre le relief de la piste : "
               f"sur 8 points du tour, sa hauteur ne varie que de {s.get('relief_voiture')} m alors que la piste a "
               f"{s.get('denivele')} m de dénivelé. Place la voiture à la hauteur de pointPiste et publie y et pente dans J.etat.")
        exiger(s.get('herbe') and s.get('herbe_ralentit'), 'En sortie de route, publie horsPiste et réduis la vitesse sur l’herbe.')
    if '04-cameras' in ids:
        exiger(s.get('vue_change') and (s.get('image_vue', 0) > 2 or s.get('camera_deplacement', 0) > 1),
               'C doit changer etat.vue et réellement déplacer la caméra entre poursuite et capot : '
               'publie cameraPos {x,y,z} depuis J.camera.position après la mise à jour de la caméra, même de nuit.')
    if '05-hud' in ids:
        exiger(s.get('cadrans') and s.get('cadrans_dessines') and s.get('hud_suit'), 'Dessine les deux cadrans visibles et actualise leurs valeurs avec la vitesse et le régime.')
    if '06-tours' in ids:
        exiger(s.get('tour_compte') and (s.get('meilleur') or 0) > 0, 'Après mi-course puis franchissement avant du départ, incrémente tour et enregistre meilleurTour.')
        exiger(s.get('anti_triche'), 'Un passage sur la ligne sans mi-course ne doit pas compter de tour.')
    if '07-adversaires' in ids:
        exiger(3 <= s.get('nb_adversaires', 0) <= 5 and s.get('adversaires_avancent'), 'Les 3 à 5 adversaires doivent avancer : actualise leur progression s et leur vitesse à chaque image.')
        p.extend(pannes_adversaires(s.get('conduites_adversaires', {})))
        exiger(s.get('pilote_avance'), 'pilotageAuto(true) doit installer J.pilote et conduire le joueur sur la piste avec la vraie physique.')
    if '08-course' in ids:
        exiger(s.get('tour_decompte') == f"1 / {s.get('tours_cible')}",
               'Pendant le décompte, affiche le tour au même format que pendant la course : 1 / nombreTours.')
        exiger(all(s.get(c) for c in ['menu', 'decompte', 'decompte_termine', 'demarre', 'rejoue']), 'Le menu doit accepter Espace, terminer le décompte, demarrer() doit ouvrir la course et R restaurer le menu.')
        exiger(re.fullmatch(r'\s*\d+ / \d+\s*', s.get('position_decompte') or '') is not None,
               f"Pendant le décompte, la position doit afficher la place sur la grille (ex. « 5 / 5 »), pas « {s.get('position_decompte')} ».")
        exiger(s.get('classement_live', 0) >= 4 and (s.get('position') or 0) >= 1, 'Publie un classement en direct comprenant le joueur et chaque adversaire.')
    if '09-ambiance' in ids:
        exiger(s.get('heure_evolue'), 'Le cycle solaire doit faire évoluer etat.heure à chaque image.')
    if '10-sons' in ids:
        exiger(s.get('audio_initial') == 'attente' and s.get('audio_contextes_initiaux') == 0, 'Ne crée pas AudioContext au chargement : attends la première touche.')
        exiger(s.get('son') == 'running', 'Après une touche, crée/reprends AudioContext dans un try/catch et publie son état running.')
    if '11-finition' in ids:
        exiger(s.get('minimap') and s.get('carte_dessinee'), 'Crée une mini-carte canvas visible avec le tracé et les voitures.')
        exiger((s.get('salete') or 0) > 0, 'La carrosserie doit se salir hors piste : garde la ligne voiture.userData.salete du module 11 (À GARDER).')
        exiger(s.get('traces', 0) >= 2, 'Le dérapage doit déposer des traces de pneus visibles ; incrémente etat.traces.')
        tb = s.get('traces_bilan') or {}
        exiger(tb.get('segments', 0) >= 30 and tb.get('alphaMoyen', 0) >= .3 and tb.get('ecartSol', 1) <= .05,
               f"Glissade forte sans traces visibles ({tb or 'aucune trace de la bibliothèque'}) : garde RESSOURCES.creerTracesPneus "
               "et son actualiser(dt, voitures, solTraces) à chaque image pour le joueur et les adversaires (lignes À GARDER du module 11).")
        exiger(s.get('poussiere', 0) > 0 and s.get('gravillons', 0) > 0,
               'Une sortie de piste en mouvement doit soulever de la poussière et des gravillons à budgets fixes.')
    return p


async def course_complete(ctx, url, delai_s=240) -> dict:
    """Un vrai tour sans téléportation, puis attente de toutes les arrivées."""
    morceaux = urlsplit(url)
    query = dict(parse_qsl(morceaux.query)); query['tours'] = '1'
    url = urlunsplit(morceaux._replace(query=urlencode(query)))
    erreurs, page, debut = [], None, time.monotonic()
    res = {'erreurs': erreurs, 'terminee': False, 'vitesse_max': 0, 'glisse_max': 0}
    try:
        page = await _ouvrir(ctx, url, erreurs)
        res['chargement_s'] = page._simu_chargement_s
        await page.evaluate('debugJeu.demarrer(); debugJeu.pilotageAuto(true)')
        repere = await page.evaluate('[performance.now(), etatJeu.images]')
        while time.monotonic() - debut < delai_s:
            e = await asyncio.wait_for(page.evaluate(ETAT), timeout=min(15, delai_s))
            res['vitesse_max'] = max(res['vitesse_max'], e.get('vitesse', 0))
            res['glisse_max'] = max(res['glisse_max'], abs(e.get('glisse', 0)))
            res.update(tours=e.get('tour'), temps_simule=e.get('tempsCourse'), classement=e.get('classement', []),
                       phase=e.get('phase'), hors_piste=res.get('hors_piste', 0) + int(e.get('horsPiste', False)))
            if e.get('phase') == 'fin':
                res['terminee'] = True
                break
            await page.wait_for_timeout(250)
        fin = await page.evaluate('[performance.now(), etatJeu.images]')
        res['fps'] = round((fin[1] - repere[1]) / max(0.001, (fin[0] - repere[0]) / 1000), 1)
        res['nb_classes'] = sum(a.get('temps') is not None for a in res.get('classement', []))
        res['nb_voitures'] = len((await page.evaluate(ETAT)).get('adversaires', [])) + 1
        lignes = res.get('classement', [])
        temps = [a.get('temps') for a in lignes]
        res['classement_valide'] = (len(lignes) == res['nb_voitures']
            and all(isinstance(t, (int, float)) and t > 0 for t in temps)
            and temps == sorted(temps) and len({a.get('nom') for a in lignes}) == len(lignes)
            and [a.get('position') for a in lignes] == list(range(1, len(lignes) + 1)))
        res['ms_image'] = round(await page.evaluate('__coutMs/Math.max(1,__coutN)'), 2)
        res['graphisme'] = (await page.evaluate(ETAT)).get('graphisme', {})
        if res['terminee']:
            res['fin_affichee'] = await page.locator('#ecran-course').is_visible()
            res['lignes_affichees'] = await page.locator('#ecran-course tr').count()
            await page.keyboard.press('KeyR'); await _attendre(page, 0.15)
            res['rejouer_apres_fin'] = (await page.evaluate(ETAT)).get('phase') == 'menu'
        if not res['terminee']:
            erreurs.append(f"La course n'atteint pas la phase fin en {delai_s} s : vérifier pilote, tours et arrivées.")
    except Exception as e:
        erreurs.append(f"Course complète interrompue : {type(e).__name__} : {e}")
    finally:
        if page and not page.is_closed():
            await page.close()
    res.update(duree_s=round(time.monotonic() - debut, 2), erreurs=_erreurs(erreurs))
    return res

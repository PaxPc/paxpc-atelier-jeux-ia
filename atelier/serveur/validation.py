"""Validation automatique d'un jeu : chargé dans un navigateur sans écran (Firefox).

Mesures communes : erreurs console / exceptions / ressources manquantes, image rendue (centre non vide), animation,
réaction aux touches (image avec touches ≠ image sans touches), plein écran (le canvas suit la fenêtre), partie perdue
sans avoir joué. Jeux à recette (course, tir, serpent, plateforme) : ils exposent window.etatJeu et des sondes
vérifient précisément que les commandes agissent (le vaisseau bouge et tire, le serpent tourne, le personnage
saute…). verdict() renvoie les « pannes » en clair : elles servent à la fois au banc d'essai et à l'auto-correction.
« Jouable » = aucune erreur console et aucune panne.
"""
import asyncio
import io
import re
import subprocess
import tempfile
import time
from pathlib import Path

import numpy as np
from PIL import Image
from playwright.async_api import async_playwright

INIT = """
(() => { let s = 12345; Math.random = () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; })();
window.__raf = 0;
const _raf = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = cb => _raf(t => { window.__raf++; cb(t); });
window.__serie = [];   // relevés de window.etatJeu toutes les 100 ms
setInterval(() => { try { if (window.etatJeu && window.__serie.length < 400)
  window.__serie.push(Object.assign({ t: performance.now() / 1000 }, JSON.parse(JSON.stringify(window.etatJeu)))); } catch (e) {} }, 100);
"""
IGNORER = ("favicon.ico", "AudioContext", "GPU stall", "GL Driver Message", "WebGL: CONTEXT_LOST",
           "Automatic fallback to software WebGL", "texImage", "GroupMarkerNotSet")
FIN_TEXTE = r"""(() => {
  const re = /game ?over|perdu|écrasé|crash|échec|fin de partie/i;
  const vis = el => { for (let e = el; e && e !== document.body; e = e.parentElement) {
    const c = getComputedStyle(e);
    if (c.display === 'none' || c.visibility === 'hidden' || parseFloat(c.opacity) < 0.2) return false; }
    const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  return [...document.body.querySelectorAll('*')].some(el => [...el.childNodes].some(
    n => n.nodeType === 3 && re.test(n.textContent)) && vis(el));
})()"""
ETAT = "(() => { try { return window.etatJeu ? JSON.parse(JSON.stringify(window.etatJeu)) : null } catch (e) { return null } })()"
GENRES = {"horsPiste": "course", "teteX": "serpent", "tirs": "tir", "auSol": "plateforme", "raquetteX": "casse-briques"}
DELAI_MAX_S = 90  # au-delà, le jeu a figé le navigateur
MSG_FIGE = ("Le jeu fige le navigateur : la page ne répond plus pendant {} s (boucle infinie probable : un while/for "
            "dont la condition ne change jamais, ou une fonction qui s'appelle elle-même)")
LIGNE_DROITE_Z = (5, 280)  # course : ligne droite de départ (0,0) -> (0,300)


def _img(png):
    return np.asarray(Image.open(io.BytesIO(png)).convert("RGB"), dtype=np.float32)


def _diff(a, b):
    return float(np.mean(np.abs(a - b)))


def _ou(pile):
    """Où l'erreur s'est produite : 1re ligne de la pile dans le jeu (pas dans three.module.js), avec celle de Three.js."""
    lignes = [x.strip() for x in (pile or "").splitlines() if x.strip()]
    jeu = next((x for x in lignes if ".html:" in x), None)
    lib = next((x for x in lignes if "three.module.js" in x), None)
    if jeu and lib:
        return f" (dans Three.js : {lib.split('@')[0] or lib} ; appelé depuis le jeu : {jeu})"
    return f" ({jeu or (lignes[0] if lignes else '')})" if lignes else ""


def genre_de(etat):
    for cle, g in GENRES.items():
        if isinstance(etat, dict) and cle in etat:
            return g
    return None


def syntaxe(html):
    """Vérifie la syntaxe JavaScript de chaque <script> avec node --check : message avec la ligne et l'extrait fautif
    (le navigateur ne donne qu'« Identifier 'x' has already been declared », sans ligne)."""
    erreurs = []
    for m in re.finditer(r"<script(?![^>]*importmap)([^>]*)>(.*?)</script>", html, re.S | re.I):
        if "src=" in m.group(1) or not m.group(2).strip():
            continue
        decal = html[:m.start(2)].count("\n")  # numéro de ligne dans le fichier HTML
        module = "module" in m.group(1)
        with tempfile.NamedTemporaryFile("w", suffix=".mjs" if module else ".js", delete=False) as f:
            f.write(m.group(2))
        r = subprocess.run(["node", "--check", f.name], capture_output=True, text=True, timeout=20)
        Path(f.name).unlink(missing_ok=True)
        if r.returncode:
            lignes = r.stderr.strip().splitlines()
            no = next((int(x.rsplit(":", 1)[1]) for x in lignes[:1] if re.search(r":\d+$", x)), None)
            msg = next((x for x in lignes if re.match(r"\w*Error", x)), lignes[-1] if lignes else "erreur")
            code = lignes[1].strip() if len(lignes) > 1 else ""
            erreurs.append(f"Uncaught {msg}" + (f" (ligne {no + decal} : {code})" if no else ""))
    return erreurs


def ligne_etat(genre):
    """Ligne window.etatJeu = {…} de la recette du genre (pour les messages de correction)."""
    try:
        r = (Path(__file__).parent / "recettes" / f"{genre}.js").read_text()
        return re.search(r"window\.etatJeu = \{[^}]*\};", r).group(0)
    except (OSError, AttributeError):
        return "window.etatJeu = { … };"


def verdict(res, genre_attendu=None):
    """Pannes (phrases claires pour le modèle) d'un jeu qui se lance sans erreur console."""
    p = []
    if not res.get("rendu"):
        p.append("l'écran du jeu reste noir/vide : la scène n'est pas rendue ou la caméra ne voit rien (renderer.render "
                 "appelé à chaque image ? caméra placée et orientée vers la scène ? objets et lumières ajoutés ?)")
    if not res.get("anime"):
        p.append("l'image ne bouge pas : la boucle requestAnimationFrame ne tourne pas")
    if 0 < res.get("canvas_part", 1) < 0.8:
        p.append(f"le jeu n'occupe que {round(100 * res['canvas_part'])} % de la fenêtre : le canvas doit faire toute la "
                 "fenêtre (innerWidth x innerHeight, renderer.setSize et camera.aspect mis à jour sur 'resize')")
    if res.get("attend_touche"):
        p.append("le jeu attend qu'on appuie sur une touche pour démarrer (variable du genre jeuDemarre) : il doit "
                 "démarrer tout seul au chargement, sans écran ni touche de départ")
    if res.get("fin_immediate"):
        p.append("la partie est déjà perdue (« Game over ») 2 secondes après le chargement, sans qu'on ait touché au "
                 "clavier : le joueur meurt tout seul au départ (position de départ, ennemi ou obstacle sur le départ ?)")
    g = res.get("genre") or genre_attendu
    if genre_attendu and not res.get("genre"):
        p.append("window.etatJeu est absent (ou incomplet) : remets, à la fin de chaque image de la boucle, exactement "
                 f"cette ligne (propriété de window, pas une variable locale) : {ligne_etat(genre_attendu)}")
    s = res.get("sondes") or {}
    if res.get("sondes_incompletes"):
        p.append(f"window.etatJeu est incomplet ({res['sondes_incompletes']}) : garde exactement les champs de la ligne "
                 "window.etatJeu = { … } du code de référence")
        return p
    if g == "course" and res.get("genre"):
        if s.get("vitesse_max", 0) < 15:
            p.append("la voiture n'avance pas quand on maintient la flèche Haut")
        elif s.get("vitesse_max", 0) < 60:
            p.append(f"la voiture plafonne à {s['vitesse_max']:.0f} après 3 s d'accélération sur la ligne droite : "
                     "le frottement la freine pendant qu'on accélère (applique-le seulement quand on n'accélère pas), "
                     "ou l'accélération est trop faible")
        if s.get("chrono_fin", 0) <= 0.5:
            p.append("le chrono du tour reste à 0 (il manque chronoTour += dt dans la boucle ?)")
        if s.get("depart_ailleurs"):
            p.append(f"la voiture ne démarre pas sur la ligne de départ : elle est en x={s['depart_ailleurs']['x']:.0f}, "
                     f"z={s['depart_ailleurs']['z']:.0f} au début de l'accélération (attendu : x=0, z=0, face à +z, "
                     "comme dans le code de référence : voiture.position.copy(echant[0]))")
        if s.get("hors_piste_ligne_droite"):
            p.append("la voiture est déclarée hors piste sur la ligne droite de départ, sans avoir braqué "
                     f"(x={s['hors_piste_ligne_droite']['x']:.1f}, z={s['hors_piste_ligne_droite']['z']:.1f}) : "
                     "départ ou piste mal placés")
    elif g == "tir" and res.get("genre"):
        if s.get("gauche", 0) > -0.5:
            p.append("flèche Gauche maintenue 0,5 s : le vaisseau ne va pas à gauche (joueurX ne diminue pas)")
        if s.get("droite", 0) < 0.5:
            p.append("flèche Droite maintenue 1 s : le vaisseau ne va pas à droite (joueurX n'augmente pas)")
        if s.get("tirs", 0) < 1:
            p.append("Espace maintenu : aucun tir (tirs n'augmente pas)")
        if s.get("fin_sans_jouer"):
            p.append("sans toucher au clavier, la partie est perdue en moins de 5 s : trop d'ennemis ou ennemis qui "
                     "apparaissent sur le vaisseau ; laisse une invincibilité de départ et des ennemis qui viennent de loin")
    elif g == "serpent" and res.get("genre"):
        if s.get("mort_au_depart"):
            p.append("le serpent est déjà mort 2,5 s après le chargement sans qu'on ait joué : attends 2 s avant le "
                     "premier pas et pars du centre de la grille")
        if not s.get("tourne"):
            p.append("une flèche perpendiculaire à la direction du serpent ne le fait pas tourner (dirX/dirZ inchangés)")
        if not s.get("avance"):
            p.append("le serpent n'avance pas (pas n'augmente pas) une fois le jeu démarré")
    elif g == "plateforme" and res.get("genre"):
        if s.get("droite", 0) < 0.5:
            p.append("flèche Droite maintenue 0,4 s : le personnage ne se déplace pas (joueurX n'augmente pas)")
        if s.get("saut", 0) < 0.5:
            p.append("Espace : le personnage ne saute pas (joueurY ne monte pas)")
        if s.get("fin_sans_jouer"):
            p.append("sans toucher au clavier, le personnage perd une vie ou la partie en moins de 5 s (il tombe ou un "
                     "ennemi est sur la plateforme de départ)")
    elif g == "casse-briques" and res.get("genre"):
        if s.get("gauche", 0) > -0.5:
            p.append("flèche Gauche maintenue 0,4 s : la raquette ne va pas à gauche (raquetteX ne diminue pas)")
        if s.get("droite", 0) < 0.5:
            p.append("flèche Droite maintenue 0,8 s : la raquette ne va pas à droite (raquetteX n'augmente pas)")
        if not s.get("balle_bouge"):
            p.append("la balle ne bouge pas après Espace (balleX/balleY inchangés)")
        if s.get("fin_sans_jouer"):
            p.append("sans toucher au clavier, la partie est perdue en moins de 5 s")
    elif res.get("reagit") is False:
        p.append("les touches n'ont aucun effet visible à l'écran (flèches, ZQSD, Espace)")
    return p


class Validateur:
    def __init__(self):
        self._pw = self._nav = None
        self._verrou = asyncio.Lock()

    async def _navigateur(self):
        if self._nav is None or not self._nav.is_connected():
            self._pw = self._pw or await async_playwright().start()
            # Firefox (le navigateur du tournage) : son WebGL sans écran rend tout, contrairement à SwiftShader
            # (Chromium) qui perd les lignes traversant le plan de la caméra (GridHelper invisible).
            self._nav = await self._pw.firefox.launch(firefox_user_prefs={
                "webgl.force-enabled": True, "media.autoplay.default": 0, "media.autoplay.blocking_policy": 0})
        return self._nav

    async def valider(self, url, genre=None):
        async with self._verrou:
            try:
                return await asyncio.wait_for(self._valider(url, genre), DELAI_MAX_S)
            except asyncio.TimeoutError:
                # le jeu fige le navigateur (boucle infinie…) : on jette ce navigateur, le prochain test en relance un
                await self._abandonner()
                return {"erreurs": [MSG_FIGE.format(DELAI_MAX_S)], "sans_erreur": False, "jouable": False, "pannes": [], "fige": True,
                        "duree_s": DELAI_MAX_S}

    async def _abandonner(self):
        try:
            await asyncio.wait_for(self._nav.close(), 5)
        except Exception:  # noqa: BLE001
            pass
        subprocess.run(["pkill", "-9", "-f", "[p]laywright_firefoxdev_profile"], check=False)
        self._nav = None

    async def _ouvrir(self, ctx, url, erreurs=None):
        page = await ctx.new_page()
        await page.add_init_script(INIT)
        if erreurs is not None:
            page.on("pageerror", lambda e: erreurs.append(f"Uncaught {e.name}: {e.message}{_ou(e.stack)}"))
            page.on("console", lambda m: m.type == "error" and erreurs.append(f"console.error: {m.text}"))
            page.on("requestfailed", lambda r: erreurs.append(f"Ressource introuvable : {r.url}"))
            page.on("response", lambda r: r.status >= 400 and erreurs.append(f"Ressource introuvable ({r.status}) : {r.url}"))
        await page.goto(url, wait_until="load", timeout=15000)
        return page

    async def _valider(self, url, genre_attendu):
        t0 = time.time()
        nav = await self._navigateur()
        ctx = await nav.new_context(viewport={"width": 960, "height": 540})
        erreurs = []
        res = {"erreurs": erreurs}
        try:
            # --- page A : animation, puis séquence de touches commune ---
            page = await self._ouvrir(ctx, url, erreurs)
            await page.wait_for_timeout(1500)
            a = _img(await page.screenshot())
            await page.wait_for_timeout(700)
            b = _img(await page.screenshot())  # sans touche : l'animation seule
            res["raf"] = await page.evaluate("window.__raf")
            etat0 = await page.evaluate(ETAT)
            res["genre"] = genre_de(etat0)
            # partie déjà perdue avant la moindre touche (serpent qui meurt seul, ennemi sur le départ…)
            res["fin_immediate"] = bool(await page.evaluate(FIN_TEXTE)) or bool((etat0 or {}).get("finPartie"))
            res["ecart_type"] = float(a.std())
            h, w = b.shape[:2]
            centre = b[int(h * .2):int(h * .8), int(w * .2):int(w * .8)]  # hors HUD (coins, bords)
            res["centre_ecart_type"] = float(centre.std())
            res["centre_eclaire"] = float(np.mean(centre.max(axis=2) > 40))
            res["anime"] = _diff(a, b) > 0.05 or res["raf"] > 20
            await page.mouse.click(480, 270)
            n0 = await page.evaluate("window.__serie.length")
            # Haut maintenu (conduite, avance), petits coups à gauche puis à droite (cap inchangé), puis tir / saut
            await page.keyboard.down("ArrowUp")
            await page.keyboard.down("KeyW")
            await page.wait_for_timeout(1200)
            for k, ms in (("ArrowLeft", 120), ("ArrowRight", 240), ("ArrowLeft", 120)):
                await page.keyboard.down(k)
                await page.wait_for_timeout(ms)
                await page.keyboard.up(k)
            await page.keyboard.press("Space")
            await page.wait_for_timeout(900)
            c = _img(await page.screenshot())
            res["etat_jeu"] = await page.evaluate(ETAT)
            if not res["genre"] and genre_de(res["etat_jeu"]):
                # l'état n'apparaît qu'après une touche : le jeu attendait qu'on appuie pour démarrer
                res["genre"] = genre_de(res["etat_jeu"])
                res["attend_touche"] = True
            serie = (await page.evaluate("window.__serie"))[n0:]
            await page.keyboard.up("ArrowUp")
            await page.keyboard.up("KeyW")
            # apparence 3D générée (lib/objets.js) : chargée avant la capture (au plus 8 s de plus)
            for _ in range(32):
                res["objets3d"] = await page.evaluate("window.__objets3d ? JSON.parse(JSON.stringify(window.__objets3d)) : null")
                if not res["objets3d"] or all(x.get("etat") != "chargement" for x in res["objets3d"].values()):
                    break
                await page.wait_for_timeout(250)
            res["capture"] = await page.screenshot(type="jpeg", quality=70)
            # plein écran : agrandir la fenêtre, le jeu doit suivre (taille fixe 800x600 = refusé)
            await page.set_viewport_size({"width": 1600, "height": 900})
            await page.wait_for_timeout(400)
            res["canvas_part"] = await page.evaluate("""(() => { let m = 0; for (const c of document.querySelectorAll('canvas')) {
              const r = c.getBoundingClientRect(); m = Math.max(m, Math.min(r.width / innerWidth, r.height / innerHeight)); }
              return m; })()""")
            await page.close()
            # --- page témoin : même durée sans toucher (image de référence, partie perdue sans jouer ?) ---
            ref = await self._ouvrir(ctx, url)
            await ref.wait_for_timeout(1500 + 700 + 1200 + 600 + 900 + 300)
            d = _img(await ref.screenshot())
            serie_ref = await ref.evaluate("window.__serie")
            await ref.close()
            res["ecart_touches"] = _diff(c, d)
            # part des pixels nettement changés : un petit vaisseau sur fond noir change peu la moyenne
            res["pixels_changes"] = float(np.mean(np.abs(c - d).max(axis=2) > 40))
            res["reagit"] = res["ecart_touches"] > 1.0 or res["pixels_changes"] > 0.003
            # --- sondes du genre ---
            g = res["genre"]
            if g:
                try:
                    res["sondes"] = await self._sondes(ctx, url, g, serie, serie_ref)
                except (KeyError, TypeError, ValueError) as e:
                    res["sondes_incompletes"] = f"{type(e).__name__}: {e}"
        except Exception as e:  # noqa: BLE001 - tout échec de chargement compte comme une erreur
            if "Timeout" in str(e):   # capture ou chargement qui n'aboutit pas : page figée
                erreurs.append(MSG_FIGE.format(30))
                res["fige"] = True
            else:
                erreurs.append(f"Chargement impossible : {e}")
        finally:
            await ctx.close()
        res["erreurs"] = [e for e in dict.fromkeys(erreurs) if not any(i in e for i in IGNORER)]
        res["rendu"] = res.get("centre_ecart_type", 0) > 2 or res.get("centre_eclaire", 0) > 0.01
        res["sans_erreur"] = not res["erreurs"]
        res["pannes"] = verdict(res, genre_attendu) if res["sans_erreur"] else []
        res["jouable"] = res["sans_erreur"] and not res["pannes"]
        res["duree_s"] = round(time.time() - t0, 1)
        return res

    async def _sondes(self, ctx, url, g, serie, serie_ref):
        s = {}
        fin_ref = any(e.get("finPartie") for e in serie_ref)
        if g == "course":
            s["vitesse_max"] = max((abs(float(e.get("vitesse") or 0)) for e in serie), default=0)
            s["chrono_fin"] = float(serie[-1].get("chrono") or 0) if serie else 0
            for e in serie:  # hors piste sur la ligne droite = vrai défaut ; après le 1er virage sans braquer = le test
                x, z = e.get("x"), e.get("z")
                if e.get("horsPiste") and z is not None and LIGNE_DROITE_Z[0] < z < LIGNE_DROITE_Z[1] and abs(float(x or 0)) < 30:
                    s["hors_piste_ligne_droite"] = {"x": float(x or 0), "z": float(z)}
                    break
            if serie and abs(float(serie[0].get("x") or 0)) > 30 or serie and float(serie[0].get("z") or 0) > 60:
                s["depart_ailleurs"] = {"x": float(serie[0].get("x") or 0), "z": float(serie[0].get("z") or 0)}
            s["hors_piste_apres_virage"] = any(e.get("horsPiste") for e in serie) and not s.get("hors_piste_ligne_droite")
            return s
        page = await self._ouvrir(ctx, url)
        lire = lambda: page.evaluate(ETAT)  # noqa: E731

        async def maintenir(touche, ms):
            await page.keyboard.down(touche)
            await page.wait_for_timeout(ms)
            await page.keyboard.up(touche)

        await page.mouse.click(480, 270)
        if g == "tir":
            await page.wait_for_timeout(1500)
            e0 = await lire(); await maintenir("ArrowLeft", 500)
            e1 = await lire(); await maintenir("ArrowRight", 1000)
            e2 = await lire(); await maintenir("Space", 500)
            e3 = await lire()
            s["gauche"] = float(e1["joueurX"]) - float(e0["joueurX"])
            s["droite"] = float(e2["joueurX"]) - float(e1["joueurX"])
            s["tirs"] = float(e3["tirs"]) - float(e2["tirs"])
            s["fin_sans_jouer"] = fin_ref
        elif g == "serpent":
            await page.wait_for_timeout(2500)
            e0 = await lire()
            s["mort_au_depart"] = bool(e0.get("finPartie"))
            # flèche perpendiculaire à la direction actuelle
            touche = "ArrowUp" if abs(float(e0.get("dirX") or 0)) > 0 else "ArrowRight"
            await maintenir(touche, 150)
            await page.wait_for_timeout(450)
            e1 = await lire()
            s["tourne"] = (e1.get("dirX"), e1.get("dirZ")) != (e0.get("dirX"), e0.get("dirZ"))
            s["avance"] = float(e1.get("pas") or 0) > float(e0.get("pas") or 0)
        elif g == "plateforme":
            # saut d'abord, à l'arrêt sur la plateforme de départ ; puis déplacement (un personnage rapide pourrait
            # sinon dépasser le bord pendant la sonde et sauter en pleine chute)
            await page.wait_for_timeout(1500)
            y0 = float((await lire())["joueurY"])
            await page.keyboard.down("Space")
            ymax = y0
            for _ in range(8):
                await page.wait_for_timeout(80)
                ymax = max(ymax, float((await lire())["joueurY"]))
            await page.keyboard.up("Space")
            s["saut"] = ymax - y0
            await page.wait_for_timeout(900)            # retombé
            e0 = await lire(); await maintenir("ArrowRight", 400)
            e1 = await lire()
            s["droite"] = float(e1["joueurX"]) - float(e0["joueurX"])
            vies0 = serie_ref[0].get("vies") if serie_ref else None
            s["fin_sans_jouer"] = fin_ref or any(e.get("vies") is not None and vies0 is not None and e["vies"] < vies0
                                                 for e in serie_ref)
        elif g == "casse-briques":
            await page.wait_for_timeout(1000)
            e0 = await lire(); await maintenir("ArrowLeft", 400)
            e1 = await lire(); await maintenir("ArrowRight", 800)
            e2 = await lire(); await maintenir("Space", 100)
            await page.wait_for_timeout(600)
            e3 = await lire()
            s["gauche"] = float(e1["raquetteX"]) - float(e0["raquetteX"])
            s["droite"] = float(e2["raquetteX"]) - float(e1["raquetteX"])
            s["balle_bouge"] = abs(float(e3["balleY"]) - float(e2["balleY"])) + abs(float(e3["balleX"]) - float(e2["balleX"])) > 0.5
            s["fin_sans_jouer"] = fin_ref
        await page.close()
        return s

    async def fermer(self):
        if self._nav:
            await self._nav.close()
        if self._pw:
            await self._pw.stop()


# --- course : vérification du tracé choisi par le modèle (const RAYONS = [9 rayons]) ---------------------------------
RAYONS_EXEMPLE = [260] * 9
RAYON_MIN, RAYON_MAX, ECART_MAX = 180, 380, 120


def pts_de_rayons(rayons):
    """Même construction que la recette : ligne droite (0,0)->(0,420), tour du centre (250,250), retour par (0,-110)."""
    n = len(rayons)
    pts = [(0, 0), (0, 150), (0, 300), (0, 420)]
    for i, r in enumerate(rayons):
        a = np.radians(110 - 210 * i / (n - 1))
        pts.append((250 + r * np.cos(a), 250 + r * np.sin(a)))
    return pts + [(110, -190), (0, -110)]


def _catmull_centripete(pts, n_par_seg=50):
    """Échantillonne la CatmullRomCurve3 fermée de Three.js (type 'centripetal' par défaut)."""
    P = np.array(pts, float)
    k = len(P)
    out = []
    for i in range(k):
        p0, p1, p2, p3 = P[(i - 1) % k], P[i], P[(i + 1) % k], P[(i + 2) % k]
        t = [0.0]
        for a, b in ((p0, p1), (p1, p2), (p2, p3)):
            t.append(t[-1] + max(np.linalg.norm(b - a), 1e-4) ** 0.5)
        t0, t1, t2, t3 = t
        for u in np.linspace(t1, t2, n_par_seg, endpoint=False):
            a1 = (t1 - u) / (t1 - t0) * p0 + (u - t0) / (t1 - t0) * p1
            a2 = (t2 - u) / (t2 - t1) * p1 + (u - t1) / (t2 - t1) * p2
            a3 = (t3 - u) / (t3 - t2) * p2 + (u - t2) / (t3 - t2) * p3
            b1 = (t2 - u) / (t2 - t0) * a1 + (u - t0) / (t2 - t0) * a2
            b2 = (t3 - u) / (t3 - t1) * a2 + (u - t1) / (t3 - t1) * a3
            out.append((t2 - u) / (t2 - t1) * b1 + (u - t1) / (t2 - t1) * b2)
    return np.array(out)


def ajuster_rayons(html):
    """Ramène les RAYONS choisis par le modèle dans les règles en gardant leur forme (le code fait les calculs
    numériques, comme pour les montants de la démo). Renvoie (html, anciens, nouveaux) ; anciens = None si rien à faire."""
    r = lire_rayons(html)
    if r is None or len(r) != 9:
        return html, None, None
    n = [min(RAYON_MAX, max(RAYON_MIN, x)) for x in r]
    for _ in range(20):                                   # écarts entre voisins <= ECART_MAX
        for i in range(8):
            d = n[i + 1] - n[i]
            if abs(d) > ECART_MAX:
                exces = (abs(d) - ECART_MAX) / 2 * (1 if d > 0 else -1)
                n[i] += exces
                n[i + 1] -= exces
    for _ in range(10):                                   # lissage léger si un virage reste trop serré
        if not verifier_geometrie(pts_de_rayons(n)):
            break
        n = [n[0]] + [(n[i - 1] + 2 * n[i] + n[i + 1]) / 4 for i in range(1, 8)] + [n[8]]
    n = [int(round(x)) for x in n]
    if n == [int(x) for x in r]:
        return html, None, None
    html = re.sub(r"(const|let|var)(\s+RAYONS\s*=\s*)\[[^\]]*\]", lambda m: m.group(1) + m.group(2) + "[" + ", ".join(map(str, n)) + "]", html, count=1)
    return html, r, n


def lire_rayons(html):
    m = re.search(r"(?:const|let|var)\s+RAYONS\s*=\s*\[([^\]]*)\]", html)
    if not m:
        return None
    try:
        contenu = re.sub(r"/\*.*?\*/|//[^\n]*", "", m.group(1), flags=re.S)   # commentaires ignorés
        return [float(x) for x in contenu.split(",") if x.strip()]
    except ValueError:
        return None


def construction_trace():
    """Lignes de la recette qui construisent le tracé (de « const RAYONS » à « const ptsPiste »)."""
    r = (Path(__file__).parent / "recettes/course.js").read_text().split("\n")
    i = next(k for k, x in enumerate(r) if x.startswith("const RAYONS"))
    j = next(k for k, x in enumerate(r) if x.startswith("const ptsPiste"))
    return "\n".join(r[i:j + 1])


def verifier_piste(html, largeur=24):
    """Erreurs (phrases claires) du tracé de la course ; [] si le tracé est bon."""
    r = lire_rayons(html)
    if r is None or not r:
        return ["le tracé doit être construit EXACTEMENT par ces lignes du code de référence (à remettre telles quelles à "
                "la place de ton tracé), en remplaçant seulement le contenu de RAYONS par 9 nombres entiers de 180 à 380 "
                "qui dessinent la forme demandée ; ne change rien d'autre :\n" + construction_trace()]
    e = []
    if len(r) != 9:
        e.append(f"RAYONS contient {len(r)} nombres : il en faut exactement 9")
    if any(not RAYON_MIN <= x <= RAYON_MAX for x in r):
        e.append(f"chaque rayon doit être entre {RAYON_MIN} et {RAYON_MAX} (reçu : {r})")
    if any(abs(a - b) > ECART_MAX for a, b in zip(r, r[1:])):
        e.append(f"deux rayons voisins diffèrent de plus de {ECART_MAX} (reçu : {r})")
    if r == RAYONS_EXEMPLE or r == [340, 300, 220, 200, 260, 340, 360, 300, 240]:
        e.append("les rayons sont ceux de l'exemple : remplace seulement les 9 nombres de la ligne const RAYONS = [ … ] "
                 "(ne change pas la construction du tracé) pour dessiner la forme demandée")
    if not re.search(r"CatmullRomCurve3\(\s*ptsPiste", html):
        e.append("la courbe doit être construite à partir de ptsPiste (construction du tracé du code de référence)")
    if e:
        return e
    return verifier_geometrie(pts_de_rayons(r), largeur)


def verifier_geometrie(pts, largeur=24):
    """La route ne se recouvre pas elle-même et les virages restent praticables."""
    e = []
    c = _catmull_centripete(pts)
    n = len(c)
    proche = None
    for i in range(0, n, 3):  # la route ne doit jamais se recouvrir elle-même
        j = np.arange(n)
        sep = np.minimum(abs(j - i), n - abs(j - i))
        dist = np.hypot(*(c - c[i]).T)
        masque = sep > 60
        if masque.any() and dist[masque].min() < largeur + 12:
            proche = (c[i], dist[masque].min())
            break
    if proche is not None:
        e.append(f"la piste se croise ou se frôle elle-même près de ({proche[0][0]:.0f}, {proche[0][1]:.0f}) : "
                 f"écart {proche[1]:.0f} < {largeur + 12} ; écarte les parties de la boucle")
    rayons = []
    for i in range(n):  # virages praticables : rayon de courbure >= 18
        a, b, cc = c[i - 4], c[i], c[(i + 4) % n]
        ab, bc, ca = np.linalg.norm(b - a), np.linalg.norm(cc - b), np.linalg.norm(a - cc)
        aire = abs((b[0] - a[0]) * (cc[1] - a[1]) - (b[1] - a[1]) * (cc[0] - a[0])) / 2
        if aire > 1e-6:
            rayons.append(ab * bc * ca / (4 * aire))
    if rayons and min(rayons) < 14:   # la voiture braque en 14 à vitesse réduite (cap 1,8 rad/s)
        e.append(f"un virage est trop serré (rayon {min(rayons):.0f}, minimum 14) : adoucis le tracé")
    return e

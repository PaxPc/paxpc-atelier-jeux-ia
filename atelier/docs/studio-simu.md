# Mode « gros projet » : simulation de voiture — contrat des modules

Le modèle local (Qwen 35B-A3B, contexte 49 k jetons) se perd sur un gros fichier écrit d'un coup. En mode « gros
projet », le jeu est construit **module par module** : chaque module est une section de JavaScript, écrite par le
modèle à partir d'un **module de référence testé** (ce dossier), adaptée au plan du jeu (thème, circuit, couleurs,
adversaires…). Après chaque module, le jeu assemblé (modules 1..k) est chargé dans Firefox sans écran et des
**sondes** vérifient ce que le module apporte. Un module qui échoue après les corrections est retiré : on garde la
dernière version qui marche.

## Assemblage

Le squelette HTML est écrit par le code (pas par le modèle) :

```html
<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>TITRE</title>
<script type="importmap">{"imports":{"three":"/lib/three.module.js","three/addons/":"/lib/addons/"}}</script>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#000}</style></head><body>
<script type="module">
import * as THREE from 'three';
import * as RESSOURCES from '/lib/ressources/ressources.js';
// ===== MODULE 01-socle =====
...
// ===== MODULE 02-circuit =====
...
await J.demarrerRendu();
</script></body></html>
```

Tous les modules sont dans le MÊME script module, dans l'ordre : un module voit les déclarations des précédents.
Le préfixe 1..k doit TOUJOURS donner un jeu qui marche (k = 1, 2, … 11). Un module ne référence que des noms des
modules qui le précèdent (ou les teste avec `typeof x !== 'undefined'` s'ils sont facultatifs).

## Socle commun (module 01)

- `J` : objet partagé. `J.etat` (= `window.etatJeu`, mis à jour en place, sondes), `J.debug` (= `window.debugJeu`,
  crochets de test), `J.phase` (`'libre'` par défaut ; le module course la fait passer par `'menu'`, `'decompte'`,
  `'course'`, `'fin'`), `J.camera` (caméra active rendue), `J.temps`.
- `chaqueImage(fn, ordre)` : enregistre `fn(dt, maintenant)` appelée à chaque image, triée par `ordre`
  (10 entrées, 20 physique, 30 adversaires, 40 tours/course, 50 caméra, 60 ambiance, 70 effets, 80 HUD, 90 sons).
- `touches` (par `e.code`), `toucheAppuyee(code, fn)` : abonnement aux appuis (pas de répétition clavier).
- `entrees()` : commandes du joueur `{ accel, frein, direction (-1..1, + = gauche), freinMain }` depuis le clavier
  (flèches, ZQSD/WASD, Espace = frein à main) ; `J.pilote` (fonction) les remplace si défini (pilotage automatique).
- Boucle : `dt = Math.min(0.05, …)`, une seule variable `avant`, appelle les fonctions enregistrées puis
  `postTraitement.rendre(J.camera)`.
- `renderer`, `scene`, `camera` (caméra par défaut), resize, lumières de base.

## Modules (fichiers `serveur/studio/simu/NN-id.js`, liste dans `modules.json`)

| # | id | Apporte | Sondes (cumulatives) |
|---|----|---------|-----------------------|
| 01 | socle | moteur, boucle, clavier, HDRI, chargement et post-traitement | rendu, animation, plein écran, aucune erreur |
| 02 | circuit | tracé avec relief (RAYONS + HAUTEURS), route, bordures rouge/blanc, barrières, damier | `etat.longueurPiste` > 800 ; dénivelé > 4 |
| 03 | voiture | modèle 3D, physique : inertie, adhérence, dérapage, freinage, boîte 6 rapports, régime | accélère, passe les rapports, freine, dérape, inertie |
| 04 | cameras | vue poursuite + vue capot (touche C) | `etat.vue` change, image différente |
| 05 | hud | compteur et compte-tours (cadrans), rapport, vitesse | cadrans visibles, valeurs qui suivent la vitesse |
| 06 | tours | progression, chrono, tours, meilleur tour | un tour franchi compte, meilleur tour noté |
| 07 | adversaires | quatre caractères, erreurs et dépassements via `creerPilotesIA` ; pilotage physique du joueur | profils distincts et déplacements de vitesses différentes |
| 08 | course | menu de départ, décompte, N tours, classement en direct, écran de fin avec classement | menu → course → fin avec classement |
| 09 | ambiance | cycle jour/nuit et/ou météo (pluie, brouillard), décor (arbres, tribunes, montagnes) | heure/météo qui évoluent |
| 10 | sons | moteur (régime), crissement, vent, chocs et foule réels (WebAudio, après le 1er geste) | contexte audio actif |
| 11 | finition | traces de pneus, fumée, mini-carte, effets de vitesse | mini-carte visible, traces après dérapage |

Les champs exacts de `etatJeu` et les crochets `debugJeu` sont décrits en tête de chaque fichier de module.

### Conduite des adversaires

Le module 07 définit `PROFILS_PILOTES` : noms et couleurs personnalisables, valeurs de conduite À GARDER.
`lib/ressources/pilotes.js` porte les décisions : pointe, accélération/décélération, anticipation du freinage,
vitesse de virage, corde, régularité, agressivité et erreurs bornées. Les tours ont un rythme propre à chaque
pilote ; l'irrégulier alterne les bons et mauvais tours. `?graine=9700` reproduit les tirages pour un même ordre
de remises sur la grille ; R fait avancer la graine. Sans paramètre, chaque chargement choisit une nouvelle
graine. `etatJeu.graineAdversaires` publie la graine effectivement utilisée.

Les positions de piste sont mises en cache au chargement (2 049 échantillons). Les décisions utilisent un
instantané commun des cinq voitures, un côté libre et un déplacement latéral lissé, une défense anticipée
et une distance de suivi. La défense est limitée à 1,6 s, suivie de 8 s sans nouveau changement défensif.
L'enveloppe de contact tient compte de l'orientation du joueur et ralentit celui qui rattrape un adversaire ;
`commandesPilote` garde son pilotage physique original. La pose réelle, les roues et les traces restent
observables par les autres modules. Les voitures classées libèrent la ligne en roulant vers le bord,
sans modifier leur temps d'arrivée ni ajouter un chrono. Elles restent des obstacles, comme le joueur arrivé.
`etatJeu.adversaires` conserve les anciens champs et publie aussi
`profil`, `voie` (m), `tempsTours` (s), `vitesseMax` (km/h), position, cap et dimensions.

`serveur/sondes_adversaires.py` réutilise l'observation existante de 0,5 s de jeu : paramètres distincts et
bornés, publication du contrat et vitesses calculées depuis les déplacements. Elle ne lance aucune course
supplémentaire. Les trois mutations du 07 restent jouables mais sont refusées : modèles identiques,
adversaires immobiles, profils identiques.

```sh
TMPDIR="$PWD/ressources-brutes/preparation/tmp" .venv/bin/python -B tests/simu/test-recette.py \
  --prefixes 7,8 --sans-course --sans-nuits \
  --negatifs profils-identiques,adversaires-identiques,adversaires-immobiles
TMPDIR="$PWD/ressources-brutes/preparation/tmp" .venv/bin/python -B tests/simu/mesure-adversaires.py \
  tests/simu/prefixe-08.html 3 --port 8199
```

Le second banc passe par le menu, Espace et le décompte, puis conduit le joueur automatique pendant
trois tours sans téléportation. Il mesure chaque image : temps au tour, pointes, inversions de paires
confirmées à 1,5 m, distances entre centres et carrosseries (rectangles au sol), contacts et arrêts.
Les allures sont comparées sur les deux tours lancés ; le premier comprend le départ arrêté et l'avance
des adversaires sur la grille. Un arrêt est mesuré depuis le déplacement réel, sous 1 km/h, après les
six premières secondes et avant l'arrivée. Les distances incluent les voitures déjà arrivées.
Le banc utilise un viewport de 480×270 et un facteur de pixels de 0,5 pour borner le coût du raster
logiciel, sans changer la physique ni le temps. `--sans-rendu` suspend seulement le compositeur après
chargement et trois images réelles : le menu, Espace, le décompte, l'horloge et la physique restent actifs.
Ce mode mesure la conduite, sans constituer une mesure de performances graphiques ; le mode est noté dans
le JSON. Le JSON `tests/resultats/adversaires-*.json` conserve les chiffres,
les événements et chaque critère ; le code de sortie vaut 1 si un critère échoue. Les ports autorisés sont
8197–8199 et tous les profils/caches temporaires restent dans le dépôt. Ces mesures sans écran ne prouvent
pas les 60 images/s sur la carte réelle.

## Réalisme local (tâche B)

L'importmap inclut aussi `"three/addons/":"/lib/addons/"`. L'assembleur importe
`* as RESSOURCES from '/lib/ressources/ressources.js'` et termine par
`await J.demarrerRendu()`. Chaque chargement passe par `await preparer(...)` : la
surimpression de progression reste visible et `J.etat.images` ne commence qu'après
les chargements de **tous les modules présents**. Un préfixe reste autonome.

Le socle charge trois HDRI RGBE locaux, fond et PMREM séparés, puis choisit jour,
coucher ou nuit. Les dérivés 2K sont calculés en lumière linéaire ; les 4K originaux
restent disponibles dans le catalogue. Une seule lumière projette des ombres
PCF douces autour du joueur, alignées sur la zone la plus lumineuse de chaque HDRI (direction stockée au catalogue). L'ambiante nocturne reste à 1,1, la lune directionnelle
à 1,25 et l'exposition nocturne à 1,28 (plancher historique 1,08). La chaîne stable de la bibliothèque contient
RenderPass, GTAO à demi-résolution, bloom léger, OutputPass ACES et FXAA. L'AO
exclut le feuillage découpé pour éviter ses silhouettes rectangulaires.

Le jeu sélectionne les dérivés PBR 1K avec `RESSOURCES.configurerQualite({textures:1024})` avant les chargements ; les originaux 2K restent disponibles. Le circuit emploie `asphalte_piste`, `herbe`, `terre`, `gravier` (couleur, normale,
ORM). Le terrain et les montagnes mélangent herbe, terre, roche et neige, avec roche en projection triplanaire et normales locales, par
altitude et pente en coordonnées mondiales. Le portique utilise deux plans orientés,
avec des marges autour du texte ; les UV d'une boîte et la barre dessinée collée au
texte sont supprimés. **05-hud est l'unique écrivain de `hud-tour`** : tour courant
borné, puis ` / ` et `toursCible || 3`, donc `1 / 3` dans les préfixes et au décompte.

`creerVoiture(nom,couleur)` est asynchrone et appelle `RESSOURCES.chargerVoiture`.
Joueur : `voiture_joueur`. Adversaires : `voiture_adversaire_1` à `voiture_adversaire_4`.
Ces cinq voitures sont fabriquées sur l'ordinateur au début de chaque simulation
(générateur 3D local, descriptions `voitures_3d` du plan), roues découpées par
`3d/voiture_catalogue.py`. La référence utilise quatre adversaires. Les matériaux sont
clonés par instance ; la couleur vient de la texture générée (matériau `peinture_generee`). `userData.roues` conserve quatre nœuds,
chacun avec `pivot`, `avant`, `rayon` ; roulement autour de x et braquage autour de y.
`userData.dimensions` vient du catalogue et dimensionne les collisions. Les feux
peints des prototypes reçoivent des surfaces émissives supplémentaires ; les feux
stop suivent le frein. Les vitres teintées utilisent des reflets sans transmission
réfractive, ce qui évite de rendre une seconde fois toute la scène.

Le décor compte 6 000 arbres et 62 160 herbes, buissons, fougères et rochers.
`creerForet` emploie les GLB, des instances par espèce/LOD, des cellules et des
imposteurs orientés à huit vues. Les conifères ont deux nappes de rameaux tournées,
et leurs atlas ont été régénérés depuis les GLB densifiés. Les espèces, densités,
échelles et teintes restent personnalisables. Le tapis de petites plantes se
concentre près des bordures ; des arbres poussent aussi sur les pentes des montagnes.

Le son est exclusivement enregistré : boucles moteur charge/levée avec fondu de
régime, micros échappement et capot interpolés au changement de vue, micro loin et
PannerNode HRTF pour chaque adversaire, pneus liés au glissement, vent lié à la
vitesse, choc lié à l'impact, foule spatialisée aux tribunes, démarrage. Le PCM est
préchargé mais l'AudioContext n'est créé qu'au premier geste. Le gain général et un
compresseur final protègent l'équilibre. Aucun oscillateur ni bruit PCM généré.

### Pause du rendu et de l'audio

`postMessage({type:'pause-rendu',pause:true|false},location.origin)` est accepté
uniquement depuis la même origine et le parent (ou la fenêtre elle-même).
`visibilitychange` ajoute une seconde cause de pause. La pause annule le RAF,
fige le temps et la physique, coupe le mixage et suspend l'AudioContext. La reprise
repart avec une horloge neuve, sans simuler le temps passé en pause. L'atelier met
l'aperçu en pause s'il est caché, si un jeu est ouvert, ou si l'onglet est masqué.
L'iframe du jeu est elle aussi suspendue quand elle est cachée.

### Sondes contre les simplifications

Les contrôles usuels (physique, course, caméra, luminosité, interface, effets)
restent cumulatifs. S'y ajoutent :

- HDRI avec fond et environnement, PBR piste et terrain, cinq passes actives.
- Géométries automobiles réellement issues du chargeur, attestées par WeakMap,
  quatre roues et au moins 30 000 triangles par voiture ; aucun remplacement par
  primitives. Chaque pilote possède un modèle distinct.
- Décor : pas d'arbres/rochers instanciés en primitives, au moins 3 600 arbres et
  37 296 petites plantes/rochers (60 %), au moins 40 instances d'arbres dans le
  cadrage initial depuis la piste.
- WebAudio observé avant le jeu : zéro oscillateur, zéro tampon créé par
  `createBuffer`, toutes les sources issues de `decodeAudioData`, au moins
  15 boucles enregistrées, changements de taux effectivement observés pendant une accélération (> 0,15), fondus, compresseur et HRTF.
- Requêtes externes interceptées **avant sortie réseau** et signalées en français.
- Arrêt effectif des images, du temps et des sons pendant la pause, puis reprise.

`tests/simu/test-recette.py` sert sur `127.0.0.1:8197` (option `--port 8197..8199`) et ferme son
serveur dans `finally`. Il vérifie les 11 préfixes, les 17 mutations négatives, les
préfixes nocturnes, le classement complet et les captures. Budget de référence :
CPU `ms_image <= 6`, chargement froid visé `<= 6 s`, 4 M triangles et 400 appels,
passes incluses. Le temps CPU observé comprend les attentes du pilote logiciel ;
les 60 images/s sur R9700 doivent être mesurées sur le matériel réel.

Les captures avant/après sont dans `tests/simu/avant-apres/`. Les cinq cadrages
1280×720 sont conservés. Les preuves du portique, HUD et grille sont à 1920×1080,
prises par le vrai chemin menu → Espace → décompte pour 08..11 ; 05..07 vérifient
l'affichage partiel `1 / 3`. Les crédits CC-BY à intégrer à la vidéo sont dans
`catalogue.json → voitures → source.credit_video` et `LICENCES.md`.

### Mesures sur le matériel réel (30/10, Claude)

L'écran est branché sur la puce intégrée (Granite Ridge) : sans réglage, Firefox
rend le WebGL dessus, la R9700 reste à 7 W. `bin/lancer-atelier` lance donc le
Firefox de l'atelier avec `DRI_PRIME=1`. Mesure : `tests/simu/mesure-reelle.html`
(chargement navigation → rendu prêt, puis images/s en pilotage automatique 20 s),
Firefox système 1920×1080, profil neuf à chaque lancement, référence `prefixe-11`.

| Conditions (3 lancements à froid) | Images/s | Pire image | Chargement | GPU max |
|---|---:|---:|---:|---:|
| Puce intégrée, atelier fermé | 26,6–26,8 | 125 ms | 2,0–2,1 s | — |
| `DRI_PRIME=1`, atelier fermé | 60,4–60,5 | 39 ms | 2,0 s | 45 W |
| `DRI_PRIME=1`, atelier ouvert (modèle chargé) | 60,5–60,7 | 34 ms | 2,1 s | 105 W |

Simulation de validation (une seule, atelier lancé par l'icône) : 36 min,
« Tropicale D-Race », 8 modules validés, 08-course et 09-ambiance retirés après
3 corrections (décompte du menu ; moins de 40 arbres visibles), 10-sons sauté ;
course complète non rejouable sans 08. Pendant la génération : 47 relevés sur
1 084 au-dessus de 260 W (moyenne glissante du capteur, pic 284 W), jonction 78 °C.

### Suite du réalisme (31/10, Claude) : 08/09/10, simulations dans l'atelier réel

Causes des échecs du 30/10 (rejouées par `tests/simu/rejouer-essai.py BASE MODULE N|ref`) :
- 08-course et 09-ambiance : défaut du **studio**, pas du jeu. `_module_de` gardait l'appel final
  `await J.demarrerRendu();` dans chaque module réparé ; le rendu démarrait après 01-socle et les sondes
  lisaient l'état initial avant le menu (08) et la forêt (09 : 0 arbre). Les modules de référence échouaient
  de la même façon sur ce préfixe ; une fois corrigé, le premier essai du modèle passait (6 000 arbres,
  3 245 visibles). 10-sons était sauté parce qu'il dépend de 08.
- Simulation 2 du 31/10 : 02-circuit a remplacé la construction `pts` (À GARDER) par un cœur écrit à la
  main, refermé à 10 m de la ligne droite ; le contrôle ne lisait que RAYONS. 03-voiture (même de référence)
  sortait de la piste, d'où 03 retiré et tout le reste sauté. `verifier_construction` refuse désormais tout
  tracé réécrit.

Autres corrections : feuillage en rugosité 1 dans `creerForet` (taches blanches de Fresnel sur les cartes de
feuilles, vues sur la R9700) ; « 5 / 5 » au lieu de « LIBRE » pendant le décompte (sonde associée) ;
`HEURE_DEPART` documentée (coucher du soleil doré 17,2–17,8 ; nuit dès 18,2) ; réponses jusqu'à 18 k jetons.

Simulations (atelier lancé par l'icône, `tests/simu/valider-atelier.py`, Firefox kiosque sur la R9700) :

| n° | Jeu | Modules | Durée | Course complète |
|---|---|---|---:|---|
| 1 | Côte Sunset GP `20261031-005114` | 11/11, 0 correction | 23 min 44 | 5/5 |
| 2 | Nuit au Cœur `20261031-014039` | 01, 02 (03 retiré, reste sauté) | 26 min 04 | — |
| 3 | Volcan Drift `20261031-022201` | 11/11, 0 correction | 21 min 58 | 5/5 |

Jeu ouvert par l'atelier (vue poursuite, pilote automatique, 20 s) : 60 i/s, pire image 32 ms. Pendant la
génération : page et aperçu à 60 i/s, sauf au chargement de chaque nouvelle version dans l'aperçu (iframe de
même origine : une image de 200 à 700 ms). Son (pw-record sur la sortie, `tests/simu/analyser-son.py`) : ni
clic, ni écrêtage, ni trou ; écart maximal 2,4–2,9 dB entre fenêtres de 50 ms ; harmoniques du moteur
alignées sur le régime (spectrogramme ; corrélation de rang 0,58–0,72 sur la sortie, 0,82–0,88 sur le flux).
Captures du jeu généré : `tests/simu/genere/` (`capturer-jeu.py`).

### Forêt dense, aperçu sans à-coups, version à filmer (31/10 après-midi, Claude)

**Forêt** : `creerForet` impose des planchers (`PLANCHER_FORET` : 7 500 arbres d'au moins 12 m, 52 000 petites
plantes) et remonte toute demande plus faible ; la demande réelle reste notée (`densiteDemandee`) pour la sonde.
Référence 09 : arbres de 19 à 29 m (niveau de la Côte Sunset GP). Sonde `mesurer_foret` (`sondes_simu.py`) :
trois vues fixes de poursuite (s = 0,2 / 0,45 / 0,7, lumière fixée à 15 h), part de l'image couverte par les
arbres (rendu avec puis sans arbres, `afficherArbres`), arbres dans le champ classés par distance au tracé
(lisière < 60 m, bois 60–150 m, pentes au-delà), herbe à moins de 40 m. Seuils : couverture ≥ 22 % par vue
et 26 % en moyenne, lisière ≥ 60, bois ≥ 40, pentes ≥ 250, herbe ≥ 150. Calibrage (`tests/simu/densite-foret.py`) :
Côte Sunset GP 35–41 %, référence 32–34 %, Volcan Drift (lisière d'une rangée) 13–15 %, cas négatif
« lisière une seule rangée » : 0 arbre entre 60 et 150 m. Les seuils de lisière/bois ne dépendent pas de la
forme du tracé (un circuit en cœur n'a que 105 arbres à moins de 60 m dans une vue en virage).

**Cycle du jour** : `DUREE_JOUR` 480 s faisait passer le coucher doré en 10 s (au menu) puis la course de nuit ;
désormais ≥ 14 400 s (1 min de jeu toutes les 10 s), sondé (`heures_par_minute` ≤ 0,11) et cas négatif
« cycle rapide ». Le studio n'impose plus un lieu tiré au sort quand la demande fixe lieu ou heure, et
`verifier_demande` refuse un socle de nuit ou un départ hors 17,0–17,5 pour « fin d'après-midi ».

**Aperçu pendant la génération** : `serveur/servir.py` sert l'atelier sur 127.0.0.1, 127.0.0.2 et 127.0.0.3 (même
port) ; deux aperçus alternés sur .2/.3 = deux processus Firefox distincts de celui de l'atelier ; la version
suivante chauffe derrière la visible (`serveur/static/apercu.html`) puis bascule. Le socle étale son
préchauffage (liaisons des shaders, envois de textures synchronisés un par un, premier rendu en deux temps) :
Firefox n'a pas `KHR_parallel_shader_compile` et un seul appel synchrone attendait toutes les liaisons
(à-coups de 170–220 ms sur l'aperçu visible). Mesure R9700 (`tests/simu/mesure-apercu-reel.py`, Firefox
système) : 0 image > 50 ms sur la page et sur l'aperçu visible (4 à 6 bascules, aussi pendant une génération et
une lecture d'invite de 21 000 jetons du modèle). Dans l'atelier : 0 image > 50 ms de la page autour des
31 bascules des trois simulations ; aperçu visible 0 (n° 2), 2 (n° 1, en pleine course) et 15 de 51–100 ms
(n° 3, deux bascules, non reproduit hors atelier). Reste : l'ouverture du jeu final dans `#jeu` (même origine
que l'atelier) fige la page 550–850 ms.

Simulations (« une simulation de course de jour, en fin d'après-midi, dans une vallée boisée ») :

| n° | Jeu | Modules | Durée | Pourquoi non retenue |
|---|---|---|---:|---|
| 1 | Vallée des Ombres `20261031-111158` | 11/11, 1 correction | 22 min 42 | coucher 10 s puis nuit (cycle 480 s) |
| 2 | Col des Cœurs `20261031-115505` | 10/11 (09 retiré) | 35 min 29 | sonde de lisière trop stricte (la référence échouait pareil) |
| 3 | Night Circuit `20261031-124405` | 11/11, 1 correction | 27 min 44 | nuit : lieu « circuit urbain de nuit » tiré au sort |

Version à filmer : `jeux/20261031-115505-simu-complet.html` = modules de la n° 2 et l'essai 3 du module 09 écrit
par le modèle pendant cette simulation (refusé à tort), revalidé en entier (`valider-jeu.py` : 0 panne,
course 5/5). Lanceur : `bin/ecouter-simu` (icône « Écouter la simu », version dans `config/version-filmee`).
Mesuré par l'icône (`tests/simu/mesurer-ecoute.py`, 3440×1440) : prêt en 4,6 s, « 5 / 5 » au décompte,
60 i/s (pire 30 ms) en poursuite ; son de la sortie (Firefox seul à jouer) : 0 clic, 0 trou, 0 écrêtage,
saut maximal 3,3 dB, harmoniques alignées sur le régime (corrélation 0,65).

### Route réaliste, traces de pneus, ouverture sans gel (31/10 soir, Claude)

**Route** (`creerMateriauRoute`, module 02 À GARDER) : asphalte photo 2K en coordonnées monde, deux échelles mélangées par
un bruit lent et teinte à grande échelle (aucune répétition visible), trajectoire gommée au point de corde (calculée
depuis la courbure signée), stries d'usure, taches, raccords tous les 61 m, joint central et fissures discrets, bords
poussiéreux ; vibreurs bombés avec marches de relief, peinture épaisse ; accotements gravier → terre → herbe bruités et
fondus ; anisotropie maximale (16). Rugosité 0,92 (sinon la route la nuit perd les reflets des phares). Sonde « Route
plate » et cas négatif `route-sans-texture-pbr`. La voiture se pose sur la surface réelle (route, vibreur, accotement)
et la bande d'herbe est juste sous l'accotement : elle ne flotte plus hors piste.

**Traces** (`creerTracesPneus`, module 11 À GARDER) : bandes continues de 27 cm sous chaque roue des 5 voitures, déposées
d'après le glissement observé (dérive > 5°, décélération au-delà de 10,5 m/s², adhérence latérale au-delà de 10,5 m/s²,
frein à main, patinage au départ), opacité selon le glissement, décalage de profondeur, estompées de 20 à 90 s, tampon
de 3 600 segments, fumée émise aux mêmes points. Les téléportations (placer, retour sur la grille) coupent les bandes.
L'AO ne voit plus les sprites ni les objets transparents (carrés sombres autour de la fumée). Sonde « Glissade forte
sans traces visibles » et cas négatif `sans-traces`.

**Fluidité** : cause des à-coups de l'aperçu de la n° 3 (rejouée à l'identique : versions 8→9 de « Night Circuit »,
lecture d'invite de 21 000 jetons, jetons à 80/s, `tests/simu/rejouer-apercu.py`) = premier rendu complet du jeu caché
(géométries de 7 500 jacarandas et carte d'ombres d'un bloc, 220 ms) ; `prechaufferRendu` (bibliothèque, socle À GARDER)
rend géométries et ombres par lots dans une image 64×64 : 0 à-coup sur 4 chargements (4–5 avant). Jeu ouvert : enveloppe
`serveur/static/jeu.html` sur 127.0.0.4/.5 (Codex), préchargé après la dernière version, bascule à « pret ». Piper
limité à 2 fils (il saturait le processeur à chaque phrase : aperçu 105 ms, page 57 ms). Banc rapide : 14/15 (une
course plafonnée à 48 km/h, défaut du modèle) puis 5/5 courses ; les 20 jeux s'ouvrent par l'interface en 0,3 s,
60 i/s, touches reçues, 0 image > 50 ms (`tests/simu/ouvrir-jeux-rapides.py`).

| n° | Jeu | Modules | Durée | Retenu |
|---|---|---|---:|---|
| 1 | Vallée Course `20261031-160723` | 11/11, 1 correction | 24 min 37 | non : voiture flottante hors piste (corrigé ensuite) |
| 2 | Vallée Dorée `20261031-165631` | 11/11, 3 corrections | 30 min 15 | **oui** |

Version filmée : `jeux/20261031-165631-simu.html` (`config/version-filmee`, icône « Écouter la simu »). Génération n° 2 :
0 image > 50 ms sur la page (110 222 images), 0 sur l'aperçu visible (11 versions), 0 à l'ouverture du jeu final.

### Photoréalisme et pilotes à profils (1er novembre, Claude ; ressources et pilotes : Codex)

**Bibliothèque** : `cinema.js` (composition HDR : SSR via alpha de la cible, perspective aérienne, nuages mobiles, rayons, reflets de lentille ;
flou de mouvement et profondeur de champ ; LUT 3D, grain, vignette ; trois cascades d'ombres via `ShaderChunk`, sans toucher aux matériaux ; qualité
adaptative : plus de 8 % d'images > 24 ms sur 2 s = un cran de moins), `pilotes.js`, `creerRubansPiste`, `creerPluie`, `reglerLueursPhares`, peinture à salissure,
freins, ombre de contact, vent. Les anciens jeux gardent l'ancienne chaîne (`cinema:false` par défaut). `window.__sondeSansEcran` (sondes) coupe les effets
coûteux mais l'audit vérifie leur présence (« Rendu caméra absent »).

**Pièges trouvés** : (1) le modèle a oublié un indice en recopiant `rubanPiste` : bandes d'herbe sur la route, invisibles des sondes ; rubans dans la bibliothèque,
sonde et cas négatif `route-trouee`. (2) `ALTITUDE_NEIGE = 0` : neige dans la vallée ; `verifier_demande` impose 250 m sauf demande. (3) Au préchargement du jeu final,
VRAM > 30,7 Go avec Whisper et modèle : évictions (`svm_range_restore`), gel du GPU de 0,9 à 3 s, non reproduit sans Whisper. D'où `vram=partagee` (ciels 2K, sans MSAA) dans
l'atelier, aperçu allégé (voitures réduites, textures ÷ 2), `resize` sans réallocation. Rejeu : `ATELIER=1 CHARGE_MODELE=1 FIN=jeu.html tests/simu/rejouer-apercu.py v10.html`.
(4) `/lib/*.js` restait en cache dans le profil : code périmé en silence ; revalidation dans `app.py`. (5) Limiteur de vitesse du joueur dans les pilotes : réservé au pilote automatique.

Simulations (« une simulation de course de jour, en fin d'après-midi, dans une vallée boisée ») :

| Jeu | Modules | Durée | Corrections auto | Retenu |
|---|---|---:|---:|---|
| Crépuscule en Vallée `20261101-205745` | 11/11 | 23 min 05 | 0 | non : route trouée |
| Vallée Dorée `20261101-221052` | 11/11 | 23 min 57 | 0 | non : gels au préchargement, corrigés ensuite |
| Vallée Boomerang `20261101-224356` | 11/11 | 27 min 09 | 2 | non : neige dans la vallée, halos vus de dos |
| Vallée Dorée `20261101-234511` | 11/11 | 24 min 11 | 0 | **oui** |


// Socle autonome : rendu, commandes remplaçables et boucle ordonnée.
// Expose J, renderer, scene, camera, chaqueImage, touches, toucheAppuyee, entrees.
// État : phase, temps, images, cameraPos {x,y,z}, graphisme (objets stables).
// Expose preparer, postTraitement, suivreOmbre, reglerCiel, textureCanvas, NUIT_AU_DEPART, cielUniformes, environnementJour/Nuit,
// lumiereCiel/Soleil, directionLune, lune, haloLune, haloCanvas ; J.demarrerRendu démarre après les chargements.
// Pause postMessage et visibilité : RAF arrêté, physique figée, audio suspendu ; reprise sans rattrapage.
RESSOURCES.configurerQualite({textures:1024}); // À GARDER : PBR 1K du jeu, originaux 2K conservés.
const J = { etat: {}, debug: {}, phase: 'libre', temps: 0, pilote: null };
window.etatJeu = J.etat;
window.debugJeu = J.debug;
const EXPOSITION = 1.08, EXPOSITION_NUIT_MIN = 1.5; // À GARDER : jour inchangé, nuit visible en vidéo
const INTENSITE_CIEL_NUIT_MIN = 1.1, INTENSITE_LUNE_MIN = 1.25; // À GARDER : planchers, même sans le module 09
const NUIT_AU_DEPART = false; // PERSONNALISABLE : true si le plan demande une course nocturne dès le socle
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = EXPOSITION;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.domElement.id = 'scene-simu'; renderer.domElement.style.display = 'block';
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x93b2c0, 480, 5800);
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 4200);
camera.position.set(14, 10, -20); camera.lookAt(0, 0, 20); J.camera = camera;
function textureCanvas(w, h, dessiner) { // À GARDER : toutes les textures sont locales
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  dessiner(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); return t;
}
function haloCanvas() {
  return textureCanvas(128, 128, g => {
    const d = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    d.addColorStop(0, '#ffffffff'); d.addColorStop(0.22, '#ffffffa0'); d.addColorStop(1, '#ffffff00');
    g.fillStyle = d; g.fillRect(0, 0, 128, 128);
  });
}
const cielUniformes = { zenith: { value: new THREE.Color(0x326baf) },
  horizon: { value: new THREE.Color(0xc4d6dd) }, sol: { value: new THREE.Color(0x414c34) },
  soleil: { value: new THREE.Vector3(-0.65, 0.55, 0.3).normalize() }, jour: { value: 1 }, crepuscule: { value: 0 } };
// PERSONNALISABLE : noms stables jour / coucher / nuit ; À GARDER : HDRI locaux + PMREM.
const chargement = document.createElement('div'); chargement.id = 'chargement-simu';
chargement.setAttribute('role','status');
Object.assign(chargement.style,{position:'fixed',inset:0,zIndex:100,display:'grid',placeContent:'center',
  background:'#101b23',color:'#f4eedb',font:'20px system-ui',textAlign:'center'});
chargement.innerHTML = 'CLUB / 220<p>Préparation du circuit… <span>0</span> %</p><progress max="100" value="0"></progress>';
document.body.append(chargement);
let ressourcesPreparees = 0;
async function preparer(promesse) {
  const valeur = await promesse; ressourcesPreparees++;
  const progression = Math.min(95, 100 * ressourcesPreparees / (ressourcesPreparees + 3));
  chargement.querySelector('span').textContent = Math.round(progression);
  chargement.querySelector('progress').value = progression; return valeur;
}
const APERCU = new URLSearchParams(location.search).has('apercu');
const cielsCharges = await preparer(Promise.all(['jour','coucher_dore','nuit','couvert'].map(n => RESSOURCES.chargerCiel(n,renderer,new THREE.Scene(),{haute:!APERCU&&!window.__sondeSansEcran})))); // À GARDER : HDRI 4K
const environnementJour = {texture:cielsCharges[0].environment}, environnementNuit = {texture:cielsCharges[2].environment};
const postTraitement = RESSOURCES.creerPostTraitement(renderer,scene,camera,{cinema:true,apercu:APERCU}); // À GARDER : chaîne cinéma de la bibliothèque (SSR, rayons, aérien, nuages, flou, LUT, grain), AO, bloom, FXAA
const lumiereCiel = new THREE.HemisphereLight(0xc6e3ff, 0x68644b, 1.35);
const lumiereSoleil = new THREE.DirectionalLight(0xffe2b5, 3.2);
scene.add(lumiereCiel, lumiereSoleil, lumiereSoleil.target);
const cascadesSoleil = RESSOURCES.creerCascadesSoleil(scene, lumiereSoleil); // À GARDER : trois cascades d'ombres (nettes de près, douces au loin)
postTraitement.cin?.surNiveau(n => cascadesSoleil.ralentirLoin(n > 3 ? 2 : 1));
if (window.__sondeSansEcran) cascadesSoleil.ralentirLoin(8);
const directionLune = cielsCharges[2].directionLumiere.clone(); // À GARDER : lune au-dessus de l'horizon
const directionOmbre = new THREE.Vector3();
const textureLune = textureCanvas(128, 128, g => { // À GARDER : disque et mers lunaires procédurales
  g.beginPath(); g.arc(64, 64, 57, 0, Math.PI * 2); g.clip();
  const d = g.createRadialGradient(43, 40, 3, 64, 64, 66);
  d.addColorStop(0, '#f1f6ff'); d.addColorStop(.7, '#cbd9ed'); d.addColorStop(1, '#7891b6');
  g.fillStyle = d; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 44; i++) {
    const x = 64 + Math.sin(i * 12.7) * 50, y = 64 + Math.cos(i * 8.3) * 49, r = 2 + (i % 7) * 1.7;
    g.fillStyle = i % 3 ? '#657d9c32' : '#ffffff28'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
});
const lune = new THREE.Sprite(new THREE.SpriteMaterial({ map: textureLune, transparent: true,
  depthWrite: false, fog: false, opacity: 0 }));
const haloLune = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloCanvas(), color: 0x8fb9ff,
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0 }));
lune.scale.set(44, 44, 1); haloLune.scale.set(220, 220, 1); scene.add(lune, haloLune);
const avantOmbre = new THREE.Vector3();
function suivreOmbre(position) { // À GARDER : précision des ombres autour du joueur
  cascadesSoleil.suivre(position, directionOmbre, J.camera.getWorldDirection(avantOmbre).setY(0).normalize());
}
const cielNuitHaut = new THREE.Color(0x1c3154), cielJourHaut = new THREE.Color(0x326baf); // PERSONNALISABLE : bleu nuit, jamais noir
const cielNuitBas = new THREE.Color(0x3d587a), cielJourBas = new THREE.Color(0xa5c6d6); // PERSONNALISABLE
const cielSoir = new THREE.Color(0xe7985d), soleilJour = new THREE.Color(0xffe5bc), soleilSoir = new THREE.Color(0xff7736);
const luneCouleur = new THREE.Color(0x91b8ed), cielLunaire = new THREE.Color(0xbad5ff), solLunaire = new THREE.Color(0x8794b3); // PERSONNALISABLE : teintes
const chaleurSoir = new THREE.Color(0xe6c4a0);
const cielDiurne = lumiereCiel.color.clone(), solDiurne = lumiereCiel.groundColor.clone();
function reglerCiel(jour, direction) { // À GARDER : toutes les lumières de base et leurs minima vivent dans le socle
  jour = THREE.MathUtils.clamp(jour, 0, 1);
  const nuit = 1 - jour;
  const crepuscule=THREE.MathUtils.smoothstep(direction.y,-.13,.04)*(1-THREE.MathUtils.smoothstep(direction.y,.08,.45));
  const eclairage = Math.max(jour, crepuscule * .98); // À GARDER : conserver le relief au coucher du soleil
  cielUniformes.zenith.value.copy(cielNuitHaut).lerp(cielJourHaut, jour);
  cielUniformes.horizon.value.copy(cielNuitBas).lerp(cielJourBas, jour);
  cielUniformes.horizon.value.lerp(cielSoir,crepuscule*.72);cielUniformes.crepuscule.value=crepuscule;
  cielUniformes.soleil.value.copy(direction); cielUniformes.jour.value = jour;
  scene.fog.color.copy(cielUniformes.horizon.value);
  lumiereCiel.color.copy(cielLunaire).lerp(cielDiurne, eclairage);
  lumiereCiel.groundColor.copy(solLunaire).lerp(solDiurne, eclairage);
  lumiereCiel.intensity = THREE.MathUtils.lerp(INTENSITE_CIEL_NUIT_MIN, 1.35, eclairage); // À GARDER
  const pluieCiel = J.pluie || 0;
  lumiereSoleil.intensity = THREE.MathUtils.lerp(INTENSITE_LUNE_MIN, 3.2 * (1 - .25 * crepuscule), eclairage) * (1 - .82 * pluieCiel); // À GARDER
  lumiereSoleil.color.copy(soleilJour).lerp(soleilSoir, crepuscule).lerp(luneCouleur, nuit * (1 - crepuscule));
  const index = pluieCiel > .5 ? 3 : jour < .3 ? 2 : crepuscule > .5 ? 1 : 0;
  directionOmbre.copy(cielsCharges[index].directionLumiere); // À GARDER : source lumineuse alignée sur la zone lumineuse du HDRI.
  directionOmbre.y = Math.max(.18, directionOmbre.y); directionOmbre.normalize(); // À GARDER : ombres soleil/lune stables
  renderer.toneMappingExposure = (THREE.MathUtils.lerp(EXPOSITION_NUIT_MIN, EXPOSITION, eclairage) + crepuscule * .06) * (1 - .42 * pluieCiel); // À GARDER
  scene.environment = cielsCharges[index].environment; scene.background = cielsCharges[index].fond;
  scene.backgroundIntensity = index === 2 ? .18 : 1;
  lumiereCiel.color.lerp(chaleurSoir, crepuscule * .55);
  lune.material.opacity = nuit; haloLune.material.opacity = nuit * .18;
  postTraitement.regler({ soleil: cielsCharges[index].directionLumiere, couleur: lumiereSoleil.color, horizon: cielUniformes.horizon.value, jour, crepuscule }); // À GARDER
}
reglerCiel(NUIT_AU_DEPART ? 0 : 1, cielUniformes.soleil.value); // À GARDER : préfixe 01 déjà éclairé
const solSocle = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000),
  new THREE.MeshStandardMaterial({ color: 0x63734d, roughness: 1 })); // PERSONNALISABLE
solSocle.rotation.x = -Math.PI / 2; solSocle.position.y = -0.2;
solSocle.receiveShadow = true; scene.add(solSocle);
const repereSocle = new THREE.GridHelper(300, 30, 0xd3d8b5, 0x74866d); scene.add(repereSocle);
const baliseSocle = new THREE.Mesh(new THREE.TorusKnotGeometry(1.7, 0.5, 64, 8),
  new THREE.MeshPhysicalMaterial({ color: 0xf2b544, metalness: 0.7, roughness: 0.24, clearcoat: 1 }));
baliseSocle.position.set(0, 3, 22); baliseSocle.castShadow = true; scene.add(baliseSocle);
J.etat.graphisme = { triangles: 0, textures: 0, ombres: true, trianglesVoiture: 0, materiauxPhysiques: 0 };
J.debug.inspecterRealisme = () => RESSOURCES.auditerScene(scene,J.voiture,J.autosAdverses || []);
J.etat.cameraPos = { x: 0, y: 0, z: 0 }; // À GARDER : caméra active, mesurée même dans le noir
function compterTriangles(groupe) {
  let n = 0;
  groupe?.traverse(o => { if (o.isMesh) n += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1); });
  return n;
}
function mesurerGraphisme() {
  const g = J.etat.graphisme;
  g.appels = renderer.info.render.calls; g.triangles = renderer.info.render.triangles; g.textures = renderer.info.memory.textures;
  g.ombres = renderer.shadowMap.enabled;
  if (J.etat.images % 30 === 1) {
    const physiques = new Set();
    scene.traverse(o => { for (const m of (Array.isArray(o.material) ? o.material : [o.material])) if (m?.isMeshPhysicalMaterial) physiques.add(m); });
    g.materiauxPhysiques = physiques.size; g.trianglesVoiture = compterTriangles(J.voiture);
  }
}
const touches = Object.create(null), abonnementsTouches = new Map(), fonctionsImages = [];
function toucheAppuyee(code, fn) {
  if (!abonnementsTouches.has(code)) abonnementsTouches.set(code, []);
  abonnementsTouches.get(code).push(fn);
}
addEventListener('keydown', e => {
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  if (!touches[e.code] && !e.repeat) for (const fn of abonnementsTouches.get(e.code) || []) fn();
  touches[e.code] = true;
});
addEventListener('keyup', e => { touches[e.code] = false; });
addEventListener('blur', () => { for (const code of Object.keys(touches)) touches[code] = false; });
function entrees() { // À GARDER : toute conduite passe par cette fonction
  if (typeof J.pilote === 'function') return J.pilote();
  const c = { accel: +(touches.ArrowUp || touches.KeyW || touches.KeyZ || false),
    frein: +(touches.ArrowDown || touches.KeyS || false),
    direction: +(touches.ArrowLeft || touches.KeyA || touches.KeyQ || false)
      - +(touches.ArrowRight || touches.KeyD || false), freinMain: !!touches.Space };
  const p = typeof manetteBranchee === 'function' && manetteBranchee(); if (!p) return c; // À GARDER : clavier + manette additionnés
  const m = lireManette(p);
  return { accel: Math.max(c.accel, m.accel), frein: Math.max(c.frein, m.frein),
    direction: Math.max(-1, Math.min(1, c.direction + m.direction)), freinMain: c.freinMain || m.freinMain };
}

// À GARDER : manette (API Gamepad), en plus du clavier, jamais à sa place. Gâchette droite = accélérer,
// gâchette gauche = freiner puis reculer, stick gauche = direction (zone morte au centre), A = frein à main,
// Y = changer de vue (comme C), Start = départ / pause / rejouer, View (deux carrés) = recommencer.
// Un navigateur ne montre une manette qu'après l'appui d'un bouton : elle est relue à chaque image,
// branchée avant ou après le lancement. Disposition « standard » (Chrome, Firefox reconnu) ou brute Linux
// (pilote xpad : gâchettes = axes 2 et 5 de -1 au repos à +1, Start = bouton 7, View = bouton 6).
const MANETTE = { zoneMorte: 0.15, active: null, repos: Object.create(null), avant: {}, annoncee: false };
function manetteBranchee() {
  const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(p => p && p.connected) : [];
  for (const p of pads) {
    const brute = p.mapping !== 'standard';
    if (p.buttons.some(b => b.pressed) || p.axes.some((a, i) => !(brute && (i === 2 || i === 5)) && Math.abs(a) > 0.5)) MANETTE.active = p.index;
  }
  return pads.find(p => p.index === MANETTE.active) || null;
}
function lireManette(p) {
  const std = p.mapping === 'standard', appui = i => !!p.buttons[i]?.pressed;
  const gachette = i => { // brute : l'axe vaut 0 tant que la gâchette n'a pas bougé ; on attend de la voir au repos (-1)
    if (std) return p.buttons[i === 2 ? 6 : 7]?.value || 0;
    const a = p.axes[i] ?? -1, k = p.index + ':' + i; if (a < -0.5) MANETTE.repos[k] = true;
    return MANETTE.repos[k] ? (a + 1) / 2 : 0;
  };
  const progressif = v => v < 0.04 ? 0 : Math.min(1, (v - 0.04) / 0.94);
  const x = p.axes[0] || 0, hors = Math.max(0, Math.abs(x) - MANETTE.zoneMorte) / (1 - MANETTE.zoneMorte);
  return { accel: progressif(gachette(5)), frein: progressif(gachette(2)), direction: -Math.sign(x) * Math.min(1, hors) ** 1.4,
    freinMain: appui(0), vue: appui(3), start: appui(std ? 9 : 7), recommencer: appui(std ? 8 : 6) };
}
function declencherTouche(code) { for (const fn of abonnementsTouches.get(code) || []) fn(); }
let pauseJoueur = false;
const ecranPause = document.createElement('div'); ecranPause.id = 'ecran-pause';
ecranPause.innerHTML = '<div style="font:700 54px system-ui;letter-spacing:10px">PAUSE</div><div style="font:15px system-ui;letter-spacing:2px;margin-top:14px;opacity:.85">Start ou P : reprendre · View ou R : recommencer</div>';
Object.assign(ecranPause.style, { position: 'fixed', inset: '0', display: 'none', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,.45)', color: '#f3eedc', zIndex: 50, pointerEvents: 'none' });
const annonceManette = document.createElement('div'); annonceManette.id = 'annonce-manette';
Object.assign(annonceManette.style, { position: 'fixed', top: '18px', left: '50%', transform: 'translateX(-50%)', padding: '10px 18px', borderRadius: '8px', background: 'rgba(0,0,0,.6)', color: '#f3eedc', font: '14px system-ui', letterSpacing: '1px', zIndex: 51, pointerEvents: 'none', display: 'none' });
addEventListener('DOMContentLoaded', () => document.body.append(ecranPause, annonceManette)); if (document.body) document.body.append(ecranPause, annonceManette);
function basculerPause(force) {
  const p = force ?? !pauseJoueur; if (p && !['course', 'decompte'].includes(J.phase)) return;
  pauseJoueur = p; ecranPause.style.display = p ? 'flex' : 'none'; J.etat.pauseJoueur = p; synchroniserPause();
}
function recommencerCourse() { basculerPause(false); declencherTouche('KeyR'); declencherTouche('Space'); }
toucheAppuyee('KeyP', () => basculerPause());
toucheAppuyee('KeyR', () => basculerPause(false));
function sonderManette() { // boutons (fronts) : tourne aussi pendant la pause, quand l'image est figée
  const p = manetteBranchee(); J.etat.manette = p ? { id: p.id, disposition: p.mapping || 'brute' } : null;
  if (!p) { MANETTE.avant = {}; return; }
  const e = lireManette(p), av = MANETTE.avant; MANETTE.avant = e;
  if (!MANETTE.annoncee) {
    MANETTE.annoncee = true; annonceManette.textContent = '🎮 Manette prête · RT accélérer · LT freiner / reculer · A frein à main · Y vue · Start pause';
    annonceManette.style.display = 'block'; setTimeout(() => { annonceManette.style.display = 'none'; }, 5000);
  }
  if (e.start && !av.start) { if (J.phase === 'menu') declencherTouche('Space'); else if (J.phase === 'fin') recommencerCourse(); else basculerPause(); }
  if (e.recommencer && !av.recommencer && J.phase !== 'menu') recommencerCourse();
  if (e.vue && !av.vue && !pauseJoueur) declencherTouche('KeyC');
}
setInterval(sonderManette, 16);
addEventListener('gamepadconnected', sonderManette);
J.debug.entrees = entrees; J.debug.basculerPause = basculerPause; // tests
function chaqueImage(fn, ordre = 50) {
  fonctionsImages.push({ fn, ordre });
  fonctionsImages.sort((a, b) => a.ordre - b.ordre);
}
addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight); postTraitement.redimensionner(innerWidth,innerHeight);
  J.camera.aspect = innerWidth / innerHeight;
  J.camera.updateProjectionMatrix();
});
chaqueImage(dt => {
  baliseSocle.rotation.y += dt;
  if (!J.voiture) {
    const c = entrees();
    camera.position.x += c.direction * dt * 15;
    camera.position.z += (c.accel - c.frein) * dt * 20;
  }
}, 20);
let pauseDemandee = new URLSearchParams(location.search).has('apercu'), raf = null, pret = false;
function synchroniserPause() {
  let pause = pauseDemandee || pauseJoueur || document.hidden; // À GARDER : pauseJoueur = Start / P
  J.etat.pauseRendu = pause;
  if (pause) { if (raf !== null) cancelAnimationFrame(raf); raf = null; }
  else if (pret && raf === null) { avant = performance.now(); raf = requestAnimationFrame(boucle); }
  J.pauseSon?.(pause);
}
addEventListener('message', e => {
  if (e.origin !== location.origin || (e.source !== parent && e.source !== window)) return;
  if (e.data?.type === 'pause-rendu' && typeof e.data.pause === 'boolean') { pauseDemandee = e.data.pause; synchroniserPause(); }
});
addEventListener('visibilitychange', synchroniserPause);
J.demarrerRendu = async () => { // À GARDER : appelé UNE fois par l’assembleur, après tous les await des modules.
  // Préparation de l'affichage par morceaux (bibliothèque) : aucun bloc GPU long pendant un préchargement.
  await RESSOURCES.prechaufferRendu(renderer,scene,J.camera,postTraitement); // À GARDER
  pret = true; J.etat.pret = true;
  chargement.querySelector('progress').value = 100; chargement.remove();
  J.etat.chargementMs = performance.now(); synchroniserPause();
  if(parent!==window)parent.postMessage({type:'rendu-pret'},location.origin);
};
let avant = performance.now(); // À GARDER : une seule horloge, même pour les préfixes
function boucle(maintenant) {
  raf = null;
  if (J.etat.pauseRendu) return;
  raf = requestAnimationFrame(boucle);
  const dt = Math.min(0.05, Math.max(0, (maintenant - avant) / 1000));
  avant = maintenant;
  J.temps += dt;
  for (const { fn } of fonctionsImages) fn(dt, maintenant);
  Object.assign(J.etat, { phase: J.phase, temps: J.temps, images: (J.etat.images || 0) + 1 });
  lune.position.copy(J.camera.position).addScaledVector(directionLune, 1700); haloLune.position.copy(lune.position);
  Object.assign(J.etat.cameraPos, { x: J.camera.position.x, y: J.camera.position.y, z: J.camera.position.z });
  suivreOmbre(J.voiture ? J.voiture.position : camera.position);
  renderer.info.reset();
  postTraitement.rendre(J.camera);
  mesurerGraphisme();
}

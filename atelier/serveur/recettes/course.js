// Extraits de référence donnés au modèle pour la course (testés dans tests/recette-course.html).
// --- ciel coucher de soleil + soleil rétro + grille ---
const ciel = document.createElement('canvas'); ciel.width = 2; ciel.height = 512;
const cg = ciel.getContext('2d'), dg = cg.createLinearGradient(0, 0, 0, 512);
dg.addColorStop(0, '#0b0221'); dg.addColorStop(0.45, '#5a1a7a'); dg.addColorStop(0.7, '#ff3d81'); dg.addColorStop(1, '#ff9a3c');
cg.fillStyle = dg; cg.fillRect(0, 0, 2, 512);
scene.background = new THREE.CanvasTexture(ciel);
scene.fog = new THREE.Fog(0x2a0845, 150, 900);
const sc = document.createElement('canvas'); sc.width = sc.height = 256;
const s2 = sc.getContext('2d'), ds = s2.createLinearGradient(0, 0, 0, 256);
ds.addColorStop(0, '#ffe76a'); ds.addColorStop(1, '#ff2f92'); s2.fillStyle = ds;
s2.beginPath(); s2.arc(128, 128, 126, 0, Math.PI * 2); s2.fill();
s2.globalCompositeOperation = 'destination-out';
for (let i = 0; i < 7; i++) s2.fillRect(0, 150 + i * 15, 256, 3 + i * 1.5);
const soleil = new THREE.Mesh(new THREE.PlaneGeometry(500, 500),
  new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, fog: false, depthWrite: false }));
scene.add(soleil);                       // à replacer chaque image : soleil.position.set(voiture.x + 0, 120, voiture.z - 1400) etc.
const sol = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshBasicMaterial({ color: 0x0a0014 }));
sol.rotation.x = -Math.PI / 2; sol.position.y = -0.1; scene.add(sol);        // sol sombre SOUS la grille
const grille = new THREE.GridHelper(4000, 200, 0xff2fd0, 0xb04cff);
grille.position.y = 0; scene.add(grille);
scene.add(new THREE.HemisphereLight(0xff88cc, 0x220033, 1.2));
// --- piste fermée : courbe + ruban ---
// TRACÉ : vraie ligne droite de départ de (0,0) à (0,300) (le point (0,420) la garde droite) ; la piste fait ensuite
// le tour du centre (250, 250) par la droite et revient par (110,-190) puis (0,-110). RAYONS = distance au centre dans
// 9 directions, de « en haut à gauche » à « en bas à gauche » en passant par la droite : c'est la FORME de la piste.
// Règles : 9 nombres entiers, chacun entre 180 et 380, deux voisins diffèrent d'au plus 120.
const RAYONS = [/* TES 9 rayons, ex. haricot : 340, 300, 220, 200, 260, 340, 360, 300, 240 */];   // À REMPLIR (sinon pas de piste)
const pts = [[0, 0], [0, 150], [0, 300], [0, 420]];
RAYONS.forEach((r, i) => {
  const a = THREE.MathUtils.degToRad(110 - 210 * i / (RAYONS.length - 1));   // de 110° à -100°
  pts.push([250 + r * Math.cos(a), 250 + r * Math.sin(a)]);
});
pts.push([110, -190], [0, -110]);              // retour en douceur vers la ligne droite
const ptsPiste = pts.map(([x, z]) => new THREE.Vector3(x, 0, z));
const courbe = new THREE.CatmullRomCurve3(ptsPiste, true);
const N = 600, LARGEUR = 24, echant = courbe.getSpacedPoints(N); // echant[N] == echant[0]
function ruban(decalage, demiLargeur, y) {   // bande parallèle à la courbe
  const pos = [], idx = [];
  for (let i = 0; i <= N; i++) {
    const p = echant[i], t = courbe.getTangentAt(i / N), n = new THREE.Vector3(-t.z, 0, t.x).normalize();
    const a = p.clone().addScaledVector(n, decalage - demiLargeur), b = p.clone().addScaledVector(n, decalage + demiLargeur);
    pos.push(a.x, y, a.z, b.x, y, b.z);
    if (i < N) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
scene.add(new THREE.Mesh(ruban(0, LARGEUR / 2, 0.05), new THREE.MeshBasicMaterial({ color: 0x120a1e, side: THREE.DoubleSide })));
for (const [d, c] of [[-LARGEUR / 2, 0x00f0ff], [LARGEUR / 2, 0xff2fd0]])
  scene.add(new THREE.Mesh(ruban(d, 0.6, 0.1), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })));
const OBJET_JOUEUR = null;   // modèle 3D généré du joueur : l'atelier remplit ce chemin (null = formes simples)
// --- voiture néon (groupe de boîtes, la voiture regarde vers +z) ---
const voiture = new THREE.Group();
const caisse = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.7, 4.4), new THREE.MeshStandardMaterial({ color: 0x1a0830, emissive: 0xff2fd0, emissiveIntensity: 0.35, metalness: 0.6, roughness: 0.3 }));
caisse.position.y = 0.6; voiture.add(caisse);
const cockpit = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 1.8), new THREE.MeshStandardMaterial({ color: 0x00f0ff, emissive: 0x00a0c0, emissiveIntensity: 0.6 }));
cockpit.position.set(0, 1.15, -0.3); voiture.add(cockpit);
for (const x of [-0.7, 0.7]) {                       // feux arrière rouges (l'arrière est vers -z)
  const feu = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.2, 0.1), new THREE.MeshBasicMaterial({ color: 0xff0033 }));
  feu.position.set(x, 0.7, -2.25); voiture.add(feu);
}
scene.add(voiture);
habiller(voiture, OBJET_JOUEUR, { avant: '+z', mesure: 'longueur' });   // apparence 3D générée (formes simples si absente)
// --- départ : sur la ligne (point 0), orienté dans le sens de la piste ---
const tangenteDepart = courbe.getTangentAt(0);
voiture.position.copy(echant[0]);
let cap = Math.atan2(tangenteDepart.x, tangenteDepart.z), vitesse = 0;     // avance = (sin(cap), 0, cos(cap))
voiture.rotation.y = cap;
camera.position.set(voiture.position.x - Math.sin(cap) * 12, 5, voiture.position.z - Math.cos(cap) * 12); // pas de lerp depuis (0,0,0)
// --- tours et chrono ---
let tour = 1, chronoTour = 0, meilleur = null, passeMilieu = false, kPrec = 0;
// --- HUD : dans le <body> : <div id="hud"><div id="hud-tour"></div><div id="hud-chrono"></div><div id="hud-meilleur"></div><div id="hud-vitesse"></div></div> (style néon en CSS)
const hudTour = document.getElementById('hud-tour'), hudChrono = document.getElementById('hud-chrono');
const hudMeilleur = document.getElementById('hud-meilleur'), hudVitesse = document.getElementById('hud-vitesse');
function formatTemps(t) { return `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`; }
// --- boucle (structure à garder : dt calculé ici, UNE seule variable « avant ») ---
const touches = {};
addEventListener('keydown', e => { touches[e.code] = true; if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault(); });
addEventListener('keyup', e => { touches[e.code] = false; });
let avant = performance.now();
function boucle(maintenant) {
  requestAnimationFrame(boucle);
  const dt = Math.min(0.05, (maintenant - avant) / 1000); avant = maintenant;
  const haut = touches.ArrowUp || touches.KeyW || touches.KeyZ, bas = touches.ArrowDown || touches.KeyS;
  const gauche = touches.ArrowLeft || touches.KeyA || touches.KeyQ, droite = touches.ArrowRight || touches.KeyD;
  let k = 0, d2 = Infinity;                          // point de la piste le plus proche
  for (let i = 0; i < N; i++) { const q = echant[i], ecart = (q.x - voiture.position.x) ** 2 + (q.z - voiture.position.z) ** 2; if (ecart < d2) { d2 = ecart; k = i; } }
  const horsPiste = Math.sqrt(d2) > LARGEUR / 2;
  if (haut) vitesse += 40 * dt; else if (bas) vitesse -= 60 * dt; else vitesse *= 1 - 1.2 * dt;
  vitesse = Math.max(-15, Math.min(vitesse, horsPiste ? 25 : 90));
  const braquage = Math.min(1, Math.abs(vitesse) / 20) * Math.sign(vitesse);
  if (gauche) cap += 1.8 * dt * braquage;
  if (droite) cap -= 1.8 * dt * braquage;
  voiture.position.x += Math.sin(cap) * vitesse * dt; voiture.position.z += Math.cos(cap) * vitesse * dt; voiture.rotation.y = cap;
  chronoTour += dt;                                  // OBLIGATOIRE : le chrono du tour avance
  if (k > N * 0.4 && k < N * 0.6) passeMilieu = true;
  if (passeMilieu && kPrec > N * 0.9 && k < N * 0.1) { meilleur = meilleur === null ? chronoTour : Math.min(meilleur, chronoTour); tour++; chronoTour = 0; passeMilieu = false; }
  kPrec = k;
  const posCamera = new THREE.Vector3(-Math.sin(cap) * 12, 5, -Math.cos(cap) * 12).add(voiture.position);   // caméra
  camera.position.lerp(posCamera, 1 - Math.exp(-6 * dt));
  camera.lookAt(voiture.position.x + Math.sin(cap) * 8, 1.5, voiture.position.z + Math.cos(cap) * 8);
  soleil.position.set(camera.position.x + Math.sin(cap) * 1400, 110, camera.position.z + Math.cos(cap) * 1400); soleil.lookAt(camera.position);
  window.etatJeu = { vitesse, tour, chrono: chronoTour, horsPiste, x: voiture.position.x, z: voiture.position.z };   // OBLIGATOIRE (tests automatiques)
  hudTour.textContent = 'TOUR ' + tour;
  hudChrono.textContent = formatTemps(chronoTour);
  hudMeilleur.textContent = 'MEILLEUR ' + (meilleur === null ? '--:--.--' : formatTemps(meilleur));
  hudVitesse.textContent = Math.round(Math.abs(vitesse) * 3) + ' km/h';
  // + ICI : effets et décor animé
  renderer.render(scene, camera);
}
requestAnimationFrame(boucle);

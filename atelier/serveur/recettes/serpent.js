// Code de référence : jeu du serpent en 3D (testé dans tests/recettes/serpent.html).
// --- grille et décor ---
const TAILLE = 20, CASE = 2;                         // grille TAILLE x TAILLE, cases de CASE unités
const versMonde = (c) => (c - TAILLE / 2 + 0.5) * CASE;   // indice de case -> coordonnée
scene.background = new THREE.Color(0x05010f);
scene.add(new THREE.AmbientLight(0xffffff, 0.5));
const lumiereSerpent = new THREE.DirectionalLight(0xffffff, 1.0); lumiereSerpent.position.set(10, 30, 20); scene.add(lumiereSerpent);
const plateau = new THREE.Mesh(new THREE.BoxGeometry(TAILLE * CASE, 0.5, TAILLE * CASE), new THREE.MeshStandardMaterial({ color: 0x0b0620 }));
plateau.position.y = -0.5; scene.add(plateau);
const grilleSerpent = new THREE.GridHelper(TAILLE * CASE, TAILLE, 0xff2fd0, 0x3a1a6a); grilleSerpent.position.y = -0.24; scene.add(grilleSerpent);
camera.position.set(0, 38, 30); camera.lookAt(0, 0, 2);
// --- état de la partie ---
const corps = [];                                     // cases {x, z}, tête en [0] ; const : on vide avec .length = 0
const blocs = [];                                     // un Mesh par segment
const geoBloc = new THREE.BoxGeometry(CASE * 0.9, CASE * 0.9, CASE * 0.9);
const matTete = new THREE.MeshStandardMaterial({ color: 0x39ff9a, emissive: 0x0f8a4a });
const matCorps = new THREE.MeshStandardMaterial({ color: 0x18c070, emissive: 0x064a28 });
const fruit = new THREE.Mesh(new THREE.SphereGeometry(CASE * 0.45, 16, 12), new THREE.MeshStandardMaterial({ color: 0xff3366, emissive: 0x991133 }));
scene.add(fruit);
let dir = { x: 1, z: 0 }, prochaine = { x: 1, z: 0 }, attente = 2, cumul = 0, pas = 0, score = 0, finPartie = false;
const PERIODE = 0.15;                                 // secondes par case
let caseFruit = { x: 0, z: 0 };
function placerFruit() {                              // case libre au hasard
  do { caseFruit = { x: Math.floor(Math.random() * TAILLE), z: Math.floor(Math.random() * TAILLE) }; }
  while (corps.some(c => c.x === caseFruit.x && c.z === caseFruit.z));
  fruit.position.set(versMonde(caseFruit.x), 0.5, versMonde(caseFruit.z));
}
function afficher() {                                 // un bloc par segment, jamais d'indice hors tableau
  while (blocs.length < corps.length) { const m = new THREE.Mesh(geoBloc, matCorps); scene.add(m); blocs.push(m); }
  while (blocs.length > corps.length) scene.remove(blocs.pop());
  for (let i = 0; i < corps.length; i++) {
    blocs[i].material = i === 0 ? matTete : matCorps;
    blocs[i].position.set(versMonde(corps[i].x), 0.5, versMonde(corps[i].z));
  }
}
function recommencer() {                              // 3 segments au CENTRE, tête vers +x, corps derrière
  corps.length = 0;
  const m = Math.floor(TAILLE / 2);
  for (let i = 0; i < 3; i++) corps.push({ x: m - i, z: m });
  dir = { x: 1, z: 0 }; prochaine = { x: 1, z: 0 }; attente = 2; cumul = 0; pas = 0; score = 0; finPartie = false;
  placerFruit(); afficher();
}
function avancer() {
  dir = prochaine;
  const tete = { x: corps[0].x + dir.x, z: corps[0].z + dir.z };
  const mange = tete.x === caseFruit.x && tete.z === caseFruit.z;
  const corpsTeste = mange ? corps : corps.slice(0, -1);  // la queue libère sa case si on ne mange pas
  if (tete.x < 0 || tete.x >= TAILLE || tete.z < 0 || tete.z >= TAILLE || corpsTeste.some(c => c.x === tete.x && c.z === tete.z)) {
    finPartie = true; return;
  }
  corps.unshift(tete);
  if (mange) { score += 10; placerFruit(); } else corps.pop();
  pas++;
  afficher();
}
// --- HUD : dans le <body> : <div id="hud"><div id="hud-score"></div><div id="hud-info"></div></div><div id="hud-fin"></div>
const hudScore = document.getElementById('hud-score'), hudInfo = document.getElementById('hud-info'), hudFin = document.getElementById('hud-fin');
// --- boucle (structure à garder : dt calculé ici, UNE seule variable « avant ») ---
addEventListener('keydown', e => {
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  if (e.code === 'KeyR' && finPartie) { recommencer(); return; }
  const d = { ArrowUp: [0, -1], KeyW: [0, -1], KeyZ: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
    ArrowLeft: [-1, 0], KeyA: [-1, 0], KeyQ: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] }[e.code];
  if (d && !(d[0] === -dir.x && d[1] === -dir.z)) { prochaine = { x: d[0], z: d[1] }; attente = Math.min(attente, 0); }  // demi-tour ignoré
});
recommencer();
let avant = performance.now();
function boucle(maintenant) {
  requestAnimationFrame(boucle);
  const dt = Math.min(0.05, (maintenant - avant) / 1000); avant = maintenant;
  if (!finPartie) {
    if (attente > 0) attente -= dt;                   // 2 s avant le premier pas (ou dès la première flèche)
    else { cumul += dt; while (cumul >= PERIODE && !finPartie) { cumul -= PERIODE; avancer(); } }
  }
  fruit.rotation.y += 2 * dt; fruit.position.y = 0.5 + Math.sin(maintenant / 200) * 0.2;
  hudScore.textContent = 'SCORE ' + score;
  hudInfo.textContent = attente > 0 ? 'Prêt… flèches pour diriger' : 'Taille ' + corps.length;
  hudFin.style.display = finPartie ? 'block' : 'none';   // « GAME OVER — R pour rejouer », caché au départ
  window.etatJeu = { teteX: corps[0].x, teteZ: corps[0].z, dirX: prochaine.x, dirZ: prochaine.z, longueur: corps.length, pas, score, finPartie };   // OBLIGATOIRE (tests automatiques)
  // + ICI : effets (particules quand on mange, couleurs), décor
  renderer.render(scene, camera);
}
requestAnimationFrame(boucle);

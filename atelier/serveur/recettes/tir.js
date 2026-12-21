// Code de référence : tir spatial 3D (testé dans tests/recette-tir.html).
// --- décor : fond étoilé, lumières ---
scene.background = new THREE.Color(0x02010a);
scene.fog = new THREE.Fog(0x02010a, 150, 420);
scene.add(new THREE.AmbientLight(0x8888ff, 0.6));
const soleilTir = new THREE.DirectionalLight(0xffffff, 1.2); soleilTir.position.set(5, 20, 10); scene.add(soleilTir);
const etoilesGeo = new THREE.BufferGeometry(), etoilesPos = [];
for (let i = 0; i < 1500; i++) etoilesPos.push((Math.random() - 0.5) * 400, (Math.random() - 0.5) * 200 - 20, -Math.random() * 450);
etoilesGeo.setAttribute('position', new THREE.Float32BufferAttribute(etoilesPos, 3));
const etoiles = new THREE.Points(etoilesGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.6 }));
scene.add(etoiles);
const OBJET_JOUEUR = null;   // modèle 3D généré du joueur : l'atelier remplit ce chemin (null = formes simples)
// --- vaisseau du joueur (regarde vers -z) ---
const vaisseau = new THREE.Group();
const coque = new THREE.Mesh(new THREE.ConeGeometry(1.2, 4, 8), new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x0077aa, emissiveIntensity: 0.6 }));
coque.rotation.x = -Math.PI / 2; vaisseau.add(coque);
const ailes = new THREE.Mesh(new THREE.BoxGeometry(5, 0.3, 1.4), new THREE.MeshStandardMaterial({ color: 0x1b2a6b, emissive: 0x2244ff, emissiveIntensity: 0.4 }));
ailes.position.z = 0.8; vaisseau.add(ailes);
scene.add(vaisseau);
habiller(vaisseau, OBJET_JOUEUR, { avant: '-z' });   // apparence 3D générée (formes simples si absente)
const LIMITE_X = 22, LIMITE_Y = 10;                 // zone de jeu du vaisseau
camera.position.set(0, 9, 22); camera.lookAt(0, 0, -30);
// --- état de la partie ---
const projectiles = [], ennemis = [], debris = [];  // tableaux en const : on les vide avec .length = 0, jamais de réaffectation
let score = 0, vies = 3, invincible = 2.5, delaiTir = 0, delaiEnnemi = 1.5, finPartie = false, tirsTotal = 0;
const geoTir = new THREE.CylinderGeometry(0.15, 0.15, 2, 6), matTir = new THREE.MeshBasicMaterial({ color: 0xffee00 });
const geoEnnemi = new THREE.IcosahedronGeometry(1.8, 0);
function tirer() {
  const p = new THREE.Mesh(geoTir, matTir); p.rotation.x = Math.PI / 2;
  p.position.set(vaisseau.position.x, vaisseau.position.y, vaisseau.position.z - 2.5);
  scene.add(p); projectiles.push(p); tirsTotal++;
}
function nouvelEnnemi() {                            // apparaît loin devant, jamais sur le vaisseau
  const e = new THREE.Mesh(geoEnnemi, new THREE.MeshStandardMaterial({ color: 0xff3366, emissive: 0x880022, flatShading: true }));
  e.position.set((Math.random() - 0.5) * 2 * LIMITE_X, (Math.random() - 0.5) * LIMITE_Y, -260);
  e.userData.vitesse = 25 + Math.random() * 15 + score * 0.02;
  scene.add(e); ennemis.push(e);
}
function exploser(pos, couleur) {
  for (let i = 0; i < 12; i++) {
    const d = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), new THREE.MeshBasicMaterial({ color: couleur }));
    d.position.copy(pos); d.userData.v = new THREE.Vector3((Math.random() - 0.5) * 20, (Math.random() - 0.5) * 20, (Math.random() - 0.5) * 20);
    d.userData.vie = 0.8; scene.add(d); debris.push(d);
  }
}
function retirer(liste, i) { scene.remove(liste[i]); liste.splice(i, 1); }
function recommencer() {
  for (const liste of [projectiles, ennemis, debris]) { for (const o of liste) scene.remove(o); liste.length = 0; }
  score = 0; vies = 3; invincible = 2.5; delaiEnnemi = 1.5; finPartie = false;
  vaisseau.position.set(0, 0, 0); vaisseau.visible = true;
}
// --- HUD : dans le <body> : <div id="hud"><div id="hud-score"></div><div id="hud-vies"></div></div><div id="hud-fin"></div>
const hudScore = document.getElementById('hud-score'), hudVies = document.getElementById('hud-vies'), hudFin = document.getElementById('hud-fin');
// --- boucle (structure à garder : dt calculé ici, UNE seule variable « avant ») ---
const touches = {};
addEventListener('keydown', e => {
  touches[e.code] = true;
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  if (e.code === 'KeyR' && finPartie) recommencer();
});
addEventListener('keyup', e => { touches[e.code] = false; });
let avant = performance.now();
function boucle(maintenant) {
  requestAnimationFrame(boucle);
  const dt = Math.min(0.05, (maintenant - avant) / 1000); avant = maintenant;
  const gauche = touches.ArrowLeft || touches.KeyA || touches.KeyQ, droite = touches.ArrowRight || touches.KeyD;
  const haut = touches.ArrowUp || touches.KeyW || touches.KeyZ, bas = touches.ArrowDown || touches.KeyS;
  etoiles.position.z = (etoiles.position.z + 40 * dt) % 150;  // défilement
  if (!finPartie) {
    vaisseau.position.x = THREE.MathUtils.clamp(vaisseau.position.x + ((droite ? 1 : 0) - (gauche ? 1 : 0)) * 28 * dt, -LIMITE_X, LIMITE_X);
    vaisseau.position.y = THREE.MathUtils.clamp(vaisseau.position.y + ((haut ? 1 : 0) - (bas ? 1 : 0)) * 16 * dt, -LIMITE_Y / 2, LIMITE_Y / 2);
    vaisseau.rotation.z = ((gauche ? 1 : 0) - (droite ? 1 : 0)) * 0.4;
    delaiTir -= dt;
    if (touches.Space && delaiTir <= 0) { tirer(); delaiTir = 0.15; }
    delaiEnnemi -= dt;
    if (delaiEnnemi <= 0) { nouvelEnnemi(); delaiEnnemi = Math.max(0.35, 1.1 - score * 0.002); }
    invincible = Math.max(0, invincible - dt);
    vaisseau.visible = invincible === 0 || Math.floor(invincible * 10) % 2 === 0;
  }
  for (let i = projectiles.length - 1; i >= 0; i--) {
    projectiles[i].position.z -= 120 * dt;
    if (projectiles[i].position.z < -300) retirer(projectiles, i);
  }
  for (let i = ennemis.length - 1; i >= 0; i--) {
    const e = ennemis[i];
    e.position.z += e.userData.vitesse * dt; e.rotation.x += dt; e.rotation.y += 1.3 * dt;
    let touche = false;
    for (let j = projectiles.length - 1; j >= 0; j--) {
      if (projectiles[j].position.distanceTo(e.position) < 2.4) { retirer(projectiles, j); touche = true; break; }
    }
    if (touche) { exploser(e.position, 0xff3366); retirer(ennemis, i); score += 10; continue; }
    if (!finPartie && invincible === 0 && e.position.distanceTo(vaisseau.position) < 2.6) {
      exploser(vaisseau.position, 0x00e5ff); retirer(ennemis, i); vies--; invincible = 2;
      if (vies <= 0) { finPartie = true; vaisseau.visible = false; }
      continue;
    }
    if (e.position.z > 30) retirer(ennemis, i);
  }
  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i]; d.position.addScaledVector(d.userData.v, dt); d.userData.vie -= dt;
    if (d.userData.vie <= 0) retirer(debris, i);
  }
  hudScore.textContent = 'SCORE ' + score;
  hudVies.textContent = 'VIES ' + '♥'.repeat(Math.max(0, vies));
  hudFin.style.display = finPartie ? 'block' : 'none';   // « GAME OVER — R pour rejouer », caché au départ
  window.etatJeu = { joueurX: vaisseau.position.x, joueurY: vaisseau.position.y, tirs: tirsTotal, score, vies, finPartie };   // OBLIGATOIRE (tests automatiques)
  // + ICI : effets, ennemis variés, bonus
  renderer.render(scene, camera);
}
requestAnimationFrame(boucle);

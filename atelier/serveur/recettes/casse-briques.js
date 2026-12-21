// Code de référence : casse-briques 3D (testé dans tests/recettes/casse-briques.html).
// --- décor : vue de face, légèrement plongeante ---
scene.background = new THREE.Color(0x070312);
scene.add(new THREE.AmbientLight(0xffffff, 0.6));
const lumiereCasse = new THREE.DirectionalLight(0xffffff, 1.0); lumiereCasse.position.set(0, 20, 30); scene.add(lumiereCasse);
camera.position.set(0, -5, 40); camera.lookAt(0, 0, 0);
const LARG = 30, HAUT = 36;                           // aire de jeu : x de -15 à 15, y de -18 à 18
const murMat = new THREE.MeshStandardMaterial({ color: 0x2a1a5e, emissive: 0x3a1a8a, emissiveIntensity: 0.6 });
for (const [x, y, l, h] of [[-LARG / 2 - 0.5, 0, 1, HAUT], [LARG / 2 + 0.5, 0, 1, HAUT], [0, HAUT / 2 + 0.5, LARG + 2, 1]]) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(l, h, 1), murMat); m.position.set(x, y, 0); scene.add(m);
}
// --- raquette, balle, briques ---
const raquette = new THREE.Mesh(new THREE.BoxGeometry(5, 0.8, 1), new THREE.MeshStandardMaterial({ color: 0x00e5ff, emissive: 0x007799 }));
raquette.position.set(0, -HAUT / 2 + 2, 0); scene.add(raquette);
const balle = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x666666 }));
scene.add(balle);
const briques = [], eclats = [];                      // const : on vide avec .length = 0
const COULEURS = [0xff3366, 0xff9933, 0xffdd33, 0x33dd66, 0x3399ff, 0x9966ff];
function poserBriques() {
  for (const b of briques) scene.remove(b);
  briques.length = 0;
  for (let ligne = 0; ligne < 6; ligne++) for (let col = 0; col < 10; col++) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1, 1), new THREE.MeshStandardMaterial({ color: COULEURS[ligne], emissive: COULEURS[ligne], emissiveIntensity: 0.3 }));
    b.position.set(-13.5 + col * 3, HAUT / 2 - 3 - ligne * 1.4, 0); scene.add(b); briques.push(b);
  }
}
let vx = 0, vy = 0, collee = true, vies = 3, score = 0, finPartie = false;
function engager() { collee = true; vx = 0; vy = 0; }
function lancer() { if (collee) { collee = false; vx = 9 * (Math.random() < 0.5 ? -1 : 1); vy = 16; } }
function recommencer() { vies = 3; score = 0; finPartie = false; poserBriques(); engager(); }
function exploser(pos, couleur) {
  for (let i = 0; i < 10; i++) {
    const e = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshBasicMaterial({ color: couleur }));
    e.position.copy(pos); e.userData = { v: new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, Math.random() * 8), vie: 0.7 };
    scene.add(e); eclats.push(e);
  }
}
// --- HUD : dans le <body> : <div id="hud"><div id="hud-score"></div><div id="hud-vies"></div></div><div id="hud-fin"></div>
const hudScore = document.getElementById('hud-score'), hudVies = document.getElementById('hud-vies'), hudFin = document.getElementById('hud-fin');
// --- boucle (structure à garder : dt calculé ici, UNE seule variable « avant ») ---
const touches = {};
addEventListener('keydown', e => {
  touches[e.code] = true;
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  if (e.code === 'Space') lancer();
  if (e.code === 'KeyR' && finPartie) recommencer();
});
addEventListener('keyup', e => { touches[e.code] = false; });
recommencer();
let avant = performance.now(), attenteLancement = 2;  // la balle part seule après 2 s (ou avec Espace)
function boucle(maintenant) {
  requestAnimationFrame(boucle);
  const dt = Math.min(0.05, (maintenant - avant) / 1000); avant = maintenant;
  const gauche = touches.ArrowLeft || touches.KeyA || touches.KeyQ, droite = touches.ArrowRight || touches.KeyD;
  if (!finPartie) {
    raquette.position.x = THREE.MathUtils.clamp(raquette.position.x + ((droite ? 1 : 0) - (gauche ? 1 : 0)) * 26 * dt, -LARG / 2 + 2.5, LARG / 2 - 2.5);
    if (collee) {
      balle.position.set(raquette.position.x, raquette.position.y + 1, 0);
      attenteLancement -= dt;
      if (attenteLancement <= 0) { lancer(); attenteLancement = 2; }
    } else {
      balle.position.x += vx * dt; balle.position.y += vy * dt;
      if (Math.abs(balle.position.x) > LARG / 2 - 0.5) { vx = -vx; balle.position.x = Math.sign(balle.position.x) * (LARG / 2 - 0.5); }
      if (balle.position.y > HAUT / 2 - 0.5) { vy = -Math.abs(vy); }
      // raquette : l'angle de rebond dépend de l'endroit touché
      if (vy < 0 && Math.abs(balle.position.y - raquette.position.y) < 0.9 && Math.abs(balle.position.x - raquette.position.x) < 3) {
        vy = Math.abs(vy); vx = (balle.position.x - raquette.position.x) * 5;
      }
      for (let i = briques.length - 1; i >= 0; i--) {   // une brique au plus par image
        const b = briques[i];
        if (Math.abs(balle.position.x - b.position.x) < 1.8 && Math.abs(balle.position.y - b.position.y) < 1) {
          exploser(b.position, b.material.color.getHex()); scene.remove(b); briques.splice(i, 1);
          vy = -vy; score += 10; break;
        }
      }
      if (balle.position.y < -HAUT / 2 - 1) {           // balle perdue
        vies--; engager();
        if (vies <= 0) finPartie = true;
      }
      if (briques.length === 0) { poserBriques(); engager(); }   // niveau suivant
    }
  }
  for (let i = eclats.length - 1; i >= 0; i--) {
    const e = eclats[i]; e.position.addScaledVector(e.userData.v, dt); e.userData.vie -= dt;
    if (e.userData.vie <= 0) { scene.remove(e); eclats.splice(i, 1); }
  }
  hudScore.textContent = 'SCORE ' + score;
  hudVies.textContent = 'VIES ' + '♥'.repeat(Math.max(0, vies));
  hudFin.style.display = finPartie ? 'block' : 'none';   // « GAME OVER — R pour rejouer », caché au départ
  window.etatJeu = { raquetteX: raquette.position.x, balleX: balle.position.x, balleY: balle.position.y, briques: briques.length, vies, finPartie };   // OBLIGATOIRE (tests automatiques)
  // + ICI : effets (traînée de la balle, secousse), décor
  renderer.render(scene, camera);
}
requestAnimationFrame(boucle);

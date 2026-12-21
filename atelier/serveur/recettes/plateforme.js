// Code de référence : plateforme 3D (testé dans tests/recettes/plateforme.html).
// --- décor ---
scene.background = new THREE.Color(0x7ec8ff);
scene.fog = new THREE.Fog(0x7ec8ff, 60, 220);
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.0));
const soleilPlat = new THREE.DirectionalLight(0xffffff, 1.2); soleilPlat.position.set(20, 40, 15); scene.add(soleilPlat);
// --- plateformes : boîtes {x, y, z, l (largeur x), p (profondeur z)} ; la 1re est le DÉPART, large, sans ennemi ---
const plateformes = [];
function ajouterPlateforme(x, y, z, l, p, couleur) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(l, 1, p), new THREE.MeshStandardMaterial({ color: couleur }));
  m.position.set(x, y - 0.5, z); scene.add(m);       // le dessus est à la hauteur y
  plateformes.push({ x, y, z, l, p, mesh: m });
}
ajouterPlateforme(0, 0, 0, 12, 10, 0x4caf50);         // départ
for (let i = 1; i <= 14; i++) {                       // parcours CALCULÉ (pas de hasard) vers +x : écart 3, marche <= 2 (saut : 2,6 de haut, 7 de long)
  ajouterPlateforme(i * 9, Math.round(Math.sin(i * 1.3) * 1.2 + i * 0.25), Math.sin(i * 0.8) * 3, 6, 6, i % 2 ? 0x8d6e63 : 0x5c6bc0);
}
// --- pièces et ennemis (jamais sur la plateforme de départ) ---
const pieces = [], ennemisPlat = [];
for (let i = 1; i < plateformes.length; i++) {
  const pl = plateformes[i];
  const piece = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.18, 8, 20), new THREE.MeshStandardMaterial({ color: 0xffd700, emissive: 0x806000 }));
  piece.position.set(pl.x, pl.y + 1.5, pl.z); scene.add(piece); pieces.push(piece);
  if (i % 3 === 0) {
    const e = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.2), new THREE.MeshStandardMaterial({ color: 0xe53935 }));
    e.position.set(pl.x, pl.y + 0.6, pl.z); e.userData = { pl, phase: i }; scene.add(e); ennemisPlat.push(e);
  }
}
const OBJET_JOUEUR = null;   // modèle 3D généré du joueur : l'atelier remplit ce chemin (null = formes simples)
// --- joueur ---
const joueur = new THREE.Mesh(new THREE.CapsuleGeometry(0.5, 1, 6, 12), new THREE.MeshStandardMaterial({ color: 0x29b6f6, emissive: 0x0a3a50 }));
scene.add(joueur);
habiller(joueur, OBJET_JOUEUR, { avant: '+x', mesure: 'hauteur' });   // apparence 3D générée (formes simples si absente)
const DEMI_HAUTEUR = 1;                              // le centre du joueur est à 1 au-dessus de ses pieds
const DEPART = new THREE.Vector3(plateformes[0].x, plateformes[0].y + DEMI_HAUTEUR, plateformes[0].z);   // posé sur la 1re plateforme
let vy = 0, auSol = false, vies = 3, piecesPrises = 0, finPartie = false, invincible = 0;
joueur.position.copy(DEPART);
function recommencer() { vies = 3; piecesPrises = 0; finPartie = false; for (const p of pieces) p.visible = true; reapparaitre(); }
function reapparaitre() { joueur.position.copy(DEPART); vy = 0; invincible = 1.5; }
function perdreVie() { vies--; if (vies <= 0) finPartie = true; else reapparaitre(); }
// --- HUD : dans le <body> : <div id="hud"><div id="hud-pieces"></div><div id="hud-vies"></div></div><div id="hud-fin"></div>
const hudPieces = document.getElementById('hud-pieces'), hudVies = document.getElementById('hud-vies'), hudFin = document.getElementById('hud-fin');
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
  if (!finPartie) {
    const gauche = touches.ArrowLeft || touches.KeyA || touches.KeyQ, droite = touches.ArrowRight || touches.KeyD;
    const haut = touches.ArrowUp || touches.KeyW || touches.KeyZ, bas = touches.ArrowDown || touches.KeyS;
    joueur.position.x += ((droite ? 1 : 0) - (gauche ? 1 : 0)) * 9 * dt;
    joueur.position.z += ((bas ? 1 : 0) - (haut ? 1 : 0)) * 7 * dt;
    if (touches.Space && auSol) { vy = 13; auSol = false; }
    vy -= 32 * dt;                                       // gravité
    const piedsAvant = joueur.position.y - DEMI_HAUTEUR;
    joueur.position.y += vy * dt;
    auSol = false;
    for (const pl of plateformes) {                       // atterrissage par le dessus seulement
      const dedans = Math.abs(joueur.position.x - pl.x) <= pl.l / 2 + 0.3 && Math.abs(joueur.position.z - pl.z) <= pl.p / 2 + 0.3;
      const pieds = joueur.position.y - DEMI_HAUTEUR;
      if (dedans && vy <= 0 && piedsAvant >= pl.y - 0.6 && pieds <= pl.y) {   // tolérant : jamais à travers le sol
        joueur.position.y = pl.y + DEMI_HAUTEUR; vy = 0; auSol = true;
      }
    }
    if (joueur.position.y < -20) perdreVie();             // chute
    invincible = Math.max(0, invincible - dt);
    for (const p of pieces) {
      if (p.visible && p.position.distanceTo(joueur.position) < 1.3) { p.visible = false; piecesPrises++; }
    }
    for (const e of ennemisPlat) {                        // patrouille sur sa plateforme
      const pl = e.userData.pl;
      e.position.x = pl.x + Math.sin(maintenant / 700 + e.userData.phase) * (pl.l / 2 - 0.8);
      if (invincible === 0 && e.position.distanceTo(joueur.position) < 1.3) perdreVie();
    }
  }
  for (const p of pieces) p.rotation.y += 3 * dt;
  const vise = new THREE.Vector3(joueur.position.x - 6, joueur.position.y + 7, joueur.position.z + 14);   // caméra de côté, derrière
  camera.position.lerp(vise, 1 - Math.exp(-5 * dt));
  camera.lookAt(joueur.position.x + 3, joueur.position.y, joueur.position.z);
  hudPieces.textContent = 'PIÈCES ' + piecesPrises + ' / ' + pieces.length;
  hudVies.textContent = 'VIES ' + '♥'.repeat(Math.max(0, vies));
  hudFin.style.display = finPartie ? 'block' : 'none';   // « GAME OVER — R pour rejouer », caché au départ
  window.etatJeu = { joueurX: joueur.position.x, joueurY: joueur.position.y, joueurZ: joueur.position.z, auSol, pieces: piecesPrises, vies, finPartie };   // OBLIGATOIRE (tests automatiques)
  // + ICI : effets, décor (nuages, arbres), animations
  renderer.render(scene, camera);
}
camera.position.set(DEPART.x - 6, DEPART.y + 7, DEPART.z + 14);
requestAnimationFrame(boucle);

// Voiture glTF générée sur l'ordinateur (voiture_joueur, roues séparées) ; physique longitudinale/latérale inchangée.
// Expose voiture, mouvement, creerVoiture(nom,couleur), synchroniserVoiture, animerRoues, fusionnerVoiture.
// J.voiture ; état : vitesse, rapport, regime, glisse, x/y/z, horsPiste, pente, s ; debug : placer(s,vitesse_ms).
// À GARDER : modèles du catalogue, clone des matériaux, pivots au moyeu et peinture clearcoat.
const COULEUR_VOITURE = 0xc8102e; // PERSONNALISABLE : sans effet sur les voitures générées (couleur dans leur texture).
async function creerVoiture(nom, couleur = 0xffffff) {
  const groupe = await RESSOURCES.chargerVoiture(nom,{couleur}); scene.add(groupe); return groupe;
}
const fusionnerVoiture = RESSOURCES.fusionnerMaillages; // À GARDER : lots des bâtiments, pas les roues.
function animerRoues(groupe, vitesse, braquage, dt) {
  RESSOURCES.animerVoiture(groupe,vitesse,braquage,dt);
}
const voiture = await preparer(creerVoiture('voiture_joueur_hd',COULEUR_VOITURE)); // PERSONNALISABLE
voiture.userData.toujoursNet = true; // À GARDER : voiture du joueur toujours nette (masque du flou de mouvement de la bibliothèque)
J.voiture = voiture;
const mouvement = { cap: 0, longitudinal: 0, lateral: 0, lacet: 0, braquage: 0, rapport: 1, regime: 900 };
const rapportsBoite = [410, 280, 195, 140, 112, 94]; // À GARDER : tr/min par m/s, pont inclus
function synchroniserVoiture() {
  const proche = prochePiste(voiture.position.x, voiture.position.z), t = tangentePiste(proche.s);
  // À GARDER : pied glTF à zéro posé sur la surface réelle (asphalte +0,02 m, vibreur bombé +0,06 à +0,10 m, accotement -0,02 m).
  const lat = proche.distance - LARGEUR / 2;
  voiture.position.y = proche.point.y + .005 + (lat < 0 ? .02 : lat < 1.3 ? .06 + .04 * (1 - Math.abs(lat - .65) / .65) : -.02);
  const pente = Math.atan2(t.y, Math.hypot(t.x, t.z));
  voiture.rotation.set(-pente, mouvement.cap, -THREE.MathUtils.clamp(mouvement.lateral * 0.012, -0.08, 0.08), 'YXZ');
  Object.assign(J.etat, { vitesse: Math.hypot(mouvement.longitudinal, mouvement.lateral) * 3.6,
    rapport: mouvement.rapport, regime: mouvement.regime,
    glisse: THREE.MathUtils.radToDeg(Math.atan2(mouvement.lateral, Math.max(1, Math.abs(mouvement.longitudinal)))),
    x: voiture.position.x, y: voiture.position.y, z: voiture.position.z,
    horsPiste: proche.distance > LARGEUR / 2, pente, s: proche.s });
  return proche;
}
J.debug.placer = (s, vitesse_ms = 0) => { // À GARDER : jamais de téléportation dans le pilote automatique
  const fraction = ((s % 1) + 1) % 1, p = pointPiste(fraction), t = tangentePiste(fraction);
  voiture.position.copy(p);
  Object.assign(mouvement, { cap: Math.atan2(t.x, t.z), longitudinal: vitesse_ms, lateral: 0, lacet: 0, braquage: 0,
    rapport: 1, regime: 900 });
  while (mouvement.rapport < 6 && 900 + vitesse_ms * rapportsBoite[mouvement.rapport - 1] > 6800) mouvement.rapport++;
  mouvement.regime = THREE.MathUtils.clamp(900 + Math.abs(vitesse_ms) * rapportsBoite[mouvement.rapport - 1], 900, 7500);
  synchroniserVoiture();
  if (J.placement) J.placement(fraction);
};
J.debug.placer(0, 0);
camera.position.set(0, 5, -12); camera.lookAt(0, 1, 15);
chaqueImage(dt => {
  if (!['libre', 'course'].includes(J.phase) || J.voitureFinie) { synchroniserVoiture(); return; }
  const commande = entrees(), proche = prochePiste(voiture.position.x, voiture.position.z);
  const herbe = proche.distance > LARGEUR / 2, v = mouvement.longitudinal;
  const t = tangentePiste(proche.s), alignement = Math.sin(mouvement.cap) * t.x + Math.cos(mouvement.cap) * t.z;
  const penteForce = -9.81 * t.y * alignement;
  const traction = (herbe ? 3.0 : 7.6) * Math.max(0.12, 1 - (Math.abs(v) / 82) ** 2);
  const resistance = 0.18 + 0.0008 * v * v + (herbe ? Math.abs(v) * 0.30 : 0);
  const freinage = commande.frein * 9.0 + (commande.freinMain ? 3 : 0); // À GARDER : frein fort
  // À GARDER : marche arrière : frein tenu à l'arrêt sans accélérer, jusqu'à 30 km/h ; relâcher ou accélérer ramène à zéro.
  const recul = v <= 0.3 && commande.frein > 0.05 && commande.accel < 0.05;
  if (recul || v < 0) {
    const retenue = 0.18 + 0.0008 * v * v + (herbe ? Math.abs(v) * 0.30 : 0) + commande.accel * 9 + (commande.freinMain ? 3 : 0) + (recul ? 0 : 3.5);
    mouvement.longitudinal = THREE.MathUtils.clamp(v + ((recul ? -commande.frein * 3.2 : 0) + penteForce + retenue) * dt, -8.3, 0);
  } else mouvement.longitudinal = THREE.MathUtils.clamp(v + (commande.accel * traction + penteForce - resistance - freinage) * dt, 0, 61.2);
  const angleMax = 0.5 / (1 + Math.abs(v) / 12);
  mouvement.braquage = THREE.MathUtils.damp(mouvement.braquage, commande.direction * angleMax, 9, dt);
  const cibleLacet = THREE.MathUtils.clamp(v / 2.65 * Math.tan(mouvement.braquage) * (commande.freinMain ? 1.32 : 1), -1.35, 1.35);
  mouvement.lacet = THREE.MathUtils.damp(mouvement.lacet, cibleLacet, 7, dt);
  const delta = mouvement.lacet * dt, u = mouvement.longitudinal, l = mouvement.lateral;
  mouvement.cap += delta;
  mouvement.longitudinal = u * Math.cos(delta) + l * Math.sin(delta);
  mouvement.lateral = l * Math.cos(delta) - u * Math.sin(delta);
  const adherence = (herbe ? 3.4 : 10.5) * (commande.freinMain ? 0.15 : 1);
  mouvement.lateral += THREE.MathUtils.clamp(-mouvement.lateral * 8, -adherence, adherence) * dt;
  mouvement.longitudinal -= Math.sign(mouvement.longitudinal) * Math.min(Math.abs(mouvement.longitudinal), Math.abs(mouvement.lateral) * 0.025 * dt);
  voiture.position.x += (Math.sin(mouvement.cap) * mouvement.longitudinal + Math.cos(mouvement.cap) * mouvement.lateral) * dt;
  voiture.position.z += (Math.cos(mouvement.cap) * mouvement.longitudinal - Math.sin(mouvement.cap) * mouvement.lateral) * dt;
  if (proche.distance > 18.5) {
    const rebond = voiture.position.clone().sub(proche.point).setY(0).normalize();
    voiture.position.x = proche.point.x + rebond.x * 18.4;
    voiture.position.z = proche.point.z + rebond.z * 18.4;
    J.impact = {vitesse:Math.abs(mouvement.lateral)+Math.abs(v)*.15,temps:J.temps};
    mouvement.longitudinal *= Math.exp(-1.8 * dt); mouvement.lateral *= Math.exp(-6 * dt);
  }
  let tr = 900 + Math.abs(mouvement.longitudinal) * rapportsBoite[mouvement.rapport - 1];
  if (tr > 6800 && mouvement.rapport < 6) mouvement.rapport++;
  else if (tr < 3000 && mouvement.rapport > 1) mouvement.rapport--;
  mouvement.regime = THREE.MathUtils.clamp(900 + Math.abs(mouvement.longitudinal) * rapportsBoite[mouvement.rapport - 1], 900, 7500);
  synchroniserVoiture();
  animerRoues(voiture, mouvement.longitudinal, mouvement.braquage, dt);
  if (!J.cameraVoiture) {
    camera.position.copy(voiture.position).add(new THREE.Vector3(-Math.sin(mouvement.cap) * 12, 5, -Math.cos(mouvement.cap) * 12));
    camera.lookAt(voiture.position.x + Math.sin(mouvement.cap) * 12, voiture.position.y + 1, voiture.position.z + Math.cos(mouvement.cap) * 12);
  }
}, 20);

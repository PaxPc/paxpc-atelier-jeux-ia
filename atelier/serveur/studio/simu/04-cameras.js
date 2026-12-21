// Deux vues de conduite : poursuite rigide et capot suivant le relief.
// Expose J.cameraVoiture et J.recalerCamera ; état : vue ('poursuite'/'capot'), cameraPos mesurée par le socle.
// Aucun accès direct aux commandes de conduite ; C ne fait que changer la vue.
const RECUL_CAMERA = 5.6; // PERSONNALISABLE : poursuite proche (voiture grosse à l'écran)
const FOV_REPOS = 58; // À GARDER : angle de vue à l'arrêt, élargi avec la vitesse (11-finition)
let capCamera = 0;
const HAUTEUR_CAMERA = 2.1; // PERSONNALISABLE
const cibleCamera = new THREE.Vector3();
const regardCamera = new THREE.Vector3();
const directionCamera = new THREE.Vector3();
const regardAmorti = new THREE.Vector3();
let vueCamera = 'poursuite';
let premiereCamera = true;
J.cameraVoiture = true;
J.etat.vue = vueCamera;
J.recalerCamera = () => { premiereCamera = true; };
const aideCamera = document.createElement('div');
aideCamera.id = 'aide-camera';
aideCamera.textContent = 'C · VUE CAPOT';
Object.assign(aideCamera.style, {
  position: 'fixed', left: '24px', bottom: '20px', color: '#f3eedc',
  font: '11px system-ui', letterSpacing: '2px', pointerEvents: 'none'
});
document.body.appendChild(aideCamera);
toucheAppuyee('KeyC', () => {
  vueCamera = vueCamera === 'poursuite' ? 'capot' : 'poursuite';
  J.etat.vue = vueCamera;
  aideCamera.textContent = vueCamera === 'capot' ? 'C · VUE POURSUITE' : 'C · VUE CAPOT';
  premiereCamera = true;
});
chaqueImage(dt => { // À GARDER : après la physique, avant le rendu
  const sin = Math.sin(mouvement.cap), cos = Math.cos(mouvement.cap);
  directionCamera.set(sin, Math.tan(J.etat.pente || 0), cos).normalize();
  if (vueCamera === 'capot') {
    cibleCamera.copy(voiture.position).addScaledVector(directionCamera, 0.75);
    cibleCamera.y += 1.48;
    regardCamera.copy(cibleCamera).addScaledVector(directionCamera, 50);
  } else {
    // À GARDER : poursuite rigide, sans retard de position (le retard éloignait la voiture avec la vitesse).
    // Seul le cap est lissé (la caméra montre un peu le flanc en virage) ; quand l'angle de vue s'élargit avec la
    // vitesse, la caméra se rapproche d'autant (travelling compensé) : la voiture garde sa taille à l'écran.
    let ecartCap = mouvement.cap - capCamera; ecartCap = Math.atan2(Math.sin(ecartCap), Math.cos(ecartCap));
    capCamera = premiereCamera ? mouvement.cap : capCamera + ecartCap * (1 - Math.exp(-9 * dt));
    directionCamera.set(Math.sin(capCamera), Math.tan(J.etat.pente || 0), Math.cos(capCamera)).normalize();
    const compense = Math.tan(THREE.MathUtils.degToRad(FOV_REPOS / 2)) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    cibleCamera.copy(voiture.position).addScaledVector(directionCamera, -RECUL_CAMERA * compense);
    cibleCamera.y += HAUTEUR_CAMERA * compense;
    regardCamera.copy(voiture.position).addScaledVector(directionCamera, 7);
    regardCamera.y += 0.9;
    // La caméra ne doit jamais traverser la route après une bosse.
    const solCamera = prochePiste(cibleCamera.x, cibleCamera.z);
    cibleCamera.y = Math.max(cibleCamera.y, solCamera.point.y + 1.3);
  }
  if (premiereCamera) {
    camera.position.copy(cibleCamera);
    regardAmorti.copy(regardCamera);
    premiereCamera = false;
  } else {
    if (vueCamera === 'capot') { camera.position.lerp(cibleCamera, 1 - Math.exp(-24 * dt)); regardAmorti.lerp(regardCamera, 1 - Math.exp(-12 * dt)); }
    else { const y = THREE.MathUtils.damp(camera.position.y, cibleCamera.y, 14, dt); camera.position.copy(cibleCamera); camera.position.y = y; regardAmorti.copy(regardCamera); } // À GARDER : rigide ; seule la hauteur filtre les bosses
  }
  camera.lookAt(regardAmorti);
  J.camera = camera;
  J.etat.vue = vueCamera;
}, 50);
// Le groupe reste visible en capot : le capot et les ailes encadrent la route.
// Le cockpit est derrière l'œil ; aucun modèle supplémentaire n'est nécessaire.
// La projection reste celle du socle et suit ses événements resize.

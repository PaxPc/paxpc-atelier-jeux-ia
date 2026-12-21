// Course complète : grille, menu, décompte, classement réel de toutes les voitures, rejouer.
// Expose TITRE, nombreTours, reinitialiserCourse ; état : phase, position, classement, toursCible.
// Debug : demarrer() remet la grille et passe directement en course ; pas de touche Entrée.
const TITRE = 'CLUB / 220'; // PERSONNALISABLE
const NOM_JOUEUR = 'Vous'; // PERSONNALISABLE
const toursDemandes = Number(new URLSearchParams(location.search).get('tours'));
const nombreTours = Number.isFinite(toursDemandes) && toursDemandes >= 1 ? Math.min(99, Math.floor(toursDemandes)) : 3;
const course = { temps: 0, decompte: 3, tempsJoueur: null };
const ecranCourse = document.createElement('div');
ecranCourse.id = 'ecran-course';
const styleCourse = document.createElement('style');
styleCourse.textContent = `
  #ecran-course{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;
    background:linear-gradient(100deg,#0f202be8,#0f202b55);color:#f4eedb;font-family:system-ui,sans-serif}
  #ecran-course section{width:min(680px,86vw);padding:32px 0}
  #ecran-course h1{font-size:clamp(42px,8vw,84px);letter-spacing:-3px;margin:12px 0}
  #ecran-course p{color:#c7d1cb;line-height:1.9;margin:20px 0}
  #ecran-course .sur-titre{color:#f3bd53;letter-spacing:5px;font-size:11px}
  #ecran-course button{border:1px solid #e5b24f;background:#f3bd53;color:#12212a;
    font:bold 13px system-ui;letter-spacing:2px;padding:17px 24px;cursor:pointer}
  #ecran-course table{width:100%;border-collapse:collapse;margin:22px 0;font-variant-numeric:tabular-nums}
  #ecran-course td{border-bottom:1px solid #ffffff26;padding:10px;text-align:left}
  #ecran-course .vous{color:#f3bd53}#ecran-course.decompte{background:#10212a33;font-size:100px;font-weight:700}
`;
document.head.appendChild(styleCourse); document.body.appendChild(ecranCourse);
function afficherMenuCourse() {
  ecranCourse.className = ''; ecranCourse.style.display = 'flex';
  ecranCourse.replaceChildren();
  const contenu = document.createElement('section');
  contenu.innerHTML = `<div class="sur-titre">COLS & ASPHALTE · ${nombreTours} TOURS</div><h1></h1>
    <p>Une route, du relief, cinq pilotes.<br>Flèches ou ZQSD / WASD : accélérer, freiner, braquer.<br>
    Espace : frein à main · C : vue capot · R : rejouer</p><button>Espace ou clic pour démarrer</button>`;
  contenu.querySelector('h1').textContent = TITRE;
  ecranCourse.appendChild(contenu);
}
function reinitialiserCourse() {
  J.debug.pilotageAuto(false);
  J.voitureFinie = false;
  Object.assign(course, { temps: 0, decompte: 3, tempsJoueur: null });
  J.debug.placer(0, 0); reinitialiserTours(); grilleAdversaires();
  Object.assign(J.etat, { position: adversaires.length + 1, classement: [], toursCible: nombreTours });
  document.getElementById('hud-position').textContent = `${adversaires.length + 1} / ${adversaires.length + 1}`; // place sur la grille, jamais « LIBRE » en course
  if (J.recalerCamera) J.recalerCamera();
}
function lancerDecompte() {
  if (J.phase !== 'menu') return;
  J.phase = 'decompte'; ecranCourse.className = 'decompte'; ecranCourse.textContent = '3';
}
function afficherArrivee() {
  ecranCourse.className = ''; ecranCourse.style.display = 'flex';
  ecranCourse.innerHTML = `<section><div class="sur-titre">DRAPEAU À DAMIER</div><h1>Arrivée.</h1>
    <table aria-label="Classement final"></table><button>R · Rejouer</button></section>`;
  const table = ecranCourse.querySelector('table'), vainqueur = J.etat.classement[0].temps;
  for (const ligne of J.etat.classement) {
    const tr = document.createElement('tr'); if (ligne.joueur) tr.className = 'vous';
    for (const texte of [ligne.position, ligne.nom, ligne.position === 1 ? formatTemps(ligne.temps) : `+${(ligne.temps - vainqueur).toFixed(2)} s`]) {
      const td = document.createElement('td'); td.textContent = texte; tr.appendChild(td);
    }
    table.appendChild(tr);
  }
}
J.debug.demarrer = () => {
  reinitialiserCourse(); J.phase = 'course'; J.etat.phase = J.phase; ecranCourse.style.display = 'none';
};
toucheAppuyee('Space', lancerDecompte);
toucheAppuyee('KeyR', () => { reinitialiserCourse(); J.phase = 'menu'; afficherMenuCourse(); });
ecranCourse.addEventListener('click', () => {
  if (J.phase === 'fin') { reinitialiserCourse(); J.phase = 'menu'; afficherMenuCourse(); }
  else lancerDecompte();
});
reinitialiserCourse(); J.phase = 'menu'; J.etat.phase = 'menu'; afficherMenuCourse();
chaqueImage(dt => {
  if (J.phase === 'decompte') {
    course.decompte -= dt;
    ecranCourse.textContent = String(Math.max(1, Math.ceil(course.decompte)));
    if (course.decompte <= 0) { J.phase = 'course'; ecranCourse.style.display = 'none'; }
  }
  if (J.phase !== 'course') return;
  course.temps += dt;
  if (J.etat.tour > nombreTours && course.tempsJoueur === null) {
    course.tempsJoueur = course.temps; J.voitureFinie = true;
    mouvement.longitudinal = 0; mouvement.lateral = 0;
    document.getElementById('message-simu').textContent = 'ARRIVÉE · LES AUTRES PILOTES TERMINENT';
  }
  for (const a of adversaires) if (a.tour > nombreTours && a.temps === null) a.temps = course.temps;
  const lignes = [{ nom: NOM_JOUEUR, joueur: true, temps: course.tempsJoueur,
    distance: J.etat.tour - 1 + J.etat.progression }, ...adversaires.map(a => ({
    nom: a.nom, joueur: false, temps: a.temps, distance: a.tour - 1 + a.s }))];
  lignes.sort((a, b) => {
    if (a.temps !== null && b.temps !== null) return a.temps - b.temps;
    if (a.temps !== null) return -1;
    if (b.temps !== null) return 1;
    return b.distance - a.distance;
  });
  J.etat.classement = lignes.map((a, i) => ({ ...a, position: i + 1 }));
  J.etat.position = J.etat.classement.find(a => a.joueur).position;
  J.etat.tempsCourse = course.temps;
  document.getElementById('hud-position').textContent = `${J.etat.position} / ${lignes.length}`;
  if (lignes.every(a => a.temps !== null)) {
    J.phase = 'fin'; document.getElementById('message-simu').textContent = ''; afficherArrivee();
  }
}, 45);

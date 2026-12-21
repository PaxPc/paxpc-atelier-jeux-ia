// Chronométrage par progression signée : mi-course et retour en avant obligatoires.
// Expose suiviTours, reinitialiserTours ; état : tour, chrono, meilleurTour, progression.
// J.placement synchronise les téléportations debug sans inventer de tour terminé.
const suiviTours = { tour: 1, chrono: 0, meilleur: null, milieu: false, precedent: 0, progression: 0 };
function reinitialiserTours() {
  Object.assign(suiviTours, { tour: 1, chrono: 0, meilleur: null, milieu: false,
    precedent: J.etat.s || 0, progression: J.etat.s || 0 });
  publierTours();
}
function publierTours() {
  Object.assign(J.etat, { tour: suiviTours.tour, chrono: suiviTours.chrono,
    meilleurTour: suiviTours.meilleur, progression: suiviTours.progression });
}
J.placement = s => {
  // À GARDER : placer au milieu arme le contrôle, placer près du départ ne le contourne pas.
  suiviTours.precedent = s;
  suiviTours.progression = s;
  if (s >= 0.42 && s <= 0.62) suiviTours.milieu = true;
  publierTours();
};
reinitialiserTours();
const texteChrono = document.getElementById('hud-chrono');
const texteMeilleur = document.getElementById('hud-meilleur');
const annonceTour = document.getElementById('message-simu');
let dureeAnnonceTour = 0;
chaqueImage(dt => {
  if (['libre', 'course'].includes(J.phase) && !J.voitureFinie) {
    suiviTours.chrono += dt;
    const s = J.etat.s;
    let delta = s - suiviTours.precedent;
    if (delta < -0.5) delta += 1;
    if (delta > 0.5) delta -= 1;
    if (delta > 0 && s >= 0.42 && s <= 0.62) suiviTours.milieu = true;
    if (suiviTours.milieu && suiviTours.precedent > 0.9 && s < 0.1 && delta > 0) {
      const tempsTour = suiviTours.chrono;
      suiviTours.meilleur = suiviTours.meilleur === null ? tempsTour : Math.min(suiviTours.meilleur, tempsTour);
      suiviTours.tour++;
      suiviTours.chrono = 0;
      suiviTours.milieu = false;
      dureeAnnonceTour = 3;
      if (annonceTour) {
        annonceTour.textContent = `TOUR ${suiviTours.tour} · ${formatTemps(tempsTour)}`;
      }
    }
    suiviTours.precedent = s;
    suiviTours.progression = s;
  }
  publierTours();
  if (texteChrono) texteChrono.textContent = formatTemps(suiviTours.chrono);
  if (texteMeilleur) texteMeilleur.textContent = suiviTours.meilleur === null ? '—' : formatTemps(suiviTours.meilleur);
  if (dureeAnnonceTour > 0) {
    dureeAnnonceTour -= dt;
    if (dureeAnnonceTour <= 0 && annonceTour) annonceTour.textContent = '';
  }
}, 40);
// Le chrono est en secondes simulées, indépendamment du débit d'images.
// Un recul sur la ligne n'ajoute rien ; tourner autour du départ sans mi-course non plus.
// Le mode course remet ce suivi à zéro lorsqu'il installe la grille.

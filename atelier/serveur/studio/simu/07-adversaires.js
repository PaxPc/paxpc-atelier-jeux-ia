// Quatre caractères protégés dans la bibliothèque ; joueur automatique soumis à la vraie physique.
// Expose adversaires, grilleAdversaires, vitesseTrajectoire, publierAdversaires et J.autosAdverses.
// État : adversaires [{nom,s,tour,vitesse,profil,voie,tempsTours,vitesseMax}], graineAdversaires.
const NB_ADVERSAIRES = 4; // À GARDER : quatre caractères et quatre modèles distincts
const MODELES_ADVERSAIRES = ['voiture_adversaire_1_hd','voiture_adversaire_2_hd','voiture_adversaire_3_hd','voiture_adversaire_4_hd']; // PERSONNALISABLE : quatre modèles _hd distincts
// À GARDER : toutes les valeurs de conduite ; seuls nom et couleur sont PERSONNALISABLES.
// vitesses en m/s, accélération/décélération en m/s², freinage et corde en mètres, erreurs/minute.
const PROFILS_PILOTES = [
  { nom: 'M. Costa', couleur: 0xffffff, // PERSONNALISABLE : nom et couleur
    caractere: 'rapide et regulier', vitessePointe: 58, acceleration: 7.0, deceleration: 9.6,
    pointFreinage: 65, vitesseVirage: 1.01, corde: 1.4, regularite: .96, agressivite: .48,
    tauxErreurs: .35, rythme: .978, alternance: .001 }, // À GARDER
  { nom: 'L. Moreau', couleur: 0xffffff, // PERSONNALISABLE : nom et couleur
    caractere: 'agressif au freinage tardif', vitessePointe: 57, acceleration: 6.8, deceleration: 10.8,
    pointFreinage: 48, vitesseVirage: 1.015, corde: 2.5, regularite: .64, agressivite: .92,
    tauxErreurs: 2.4, rythme: .915, alternance: .004 }, // À GARDER
  { nom: 'A. Silva', couleur: 0xffffff, // PERSONNALISABLE : nom et couleur
    caractere: 'prudent rapide en ligne droite', vitessePointe: 61, acceleration: 6.1, deceleration: 8.4,
    pointFreinage: 78, vitesseVirage: .972, corde: .8, regularite: .90, agressivite: .22,
    tauxErreurs: .3, rythme: .990, alternance: .002 }, // À GARDER
  { nom: 'S. Rossi', couleur: 0xffffff, // PERSONNALISABLE : nom et couleur
    caractere: 'irregulier aux tours alternes', vitessePointe: 59, acceleration: 6.5, deceleration: 9.2,
    pointFreinage: 59, vitesseVirage: .98, corde: 2, regularite: .38, agressivite: .70,
    tauxErreurs: 1.7, rythme: .940, alternance: .018 } // À GARDER
];
const adversaires = await preparer(Promise.all(Array.from({ length: NB_ADVERSAIRES }, async (_, i) => ({
  nom: PROFILS_PILOTES[i].nom, voiture: await creerVoiture(MODELES_ADVERSAIRES[i],PROFILS_PILOTES[i].couleur),
  s: 0, tour: 1, vitesse: 0, voie: 0, temps: null
}))));
J.autosAdverses = adversaires.map(a=>a.voiture);
function vitesseTrajectoire(s, niveau = 1) { // À GARDER : repère du pilote physique du joueur
  let courbure = 0.0001;
  for (const metres of [0, 18, 38, 65]) courbure = Math.max(courbure, courburePiste(s + metres / longueurPiste));
  return THREE.MathUtils.clamp(Math.sqrt(5.7 / courbure), 13, 57) * niveau;
}
// À GARDER : décisions, erreurs, dépassements, collisions et chronos dans la bibliothèque protégée.
const pilotesIA = RESSOURCES.creerPilotesIA({ adversaires, profils: PROFILS_PILOTES, J, voiture, mouvement,
  longueurPiste, largeurPiste: LARGEUR, pointPiste, tangentePiste, courburePiste, animerRoues,
  avancer: (a, dt) => a.s + a.vitesse * dt / longueurPiste,
  graine: new URLSearchParams(location.search).get('graine') ?? undefined });
function poserAdversaire(a) { pilotesIA.poser(a); }
function publierAdversaires() { pilotesIA.publier(); }
function grilleAdversaires() { pilotesIA.grille(); }
grilleAdversaires();
function commandesPilote() { // À GARDER : poursuite d'un point avancé, aucun raccourci de physique
  const s = J.etat.s, v = Math.max(0, mouvement.longitudinal), avance = 14 + v * 0.52;
  const cible = pointPiste(s + avance / longueurPiste);
  const angleCible = Math.atan2(cible.x - voiture.position.x, cible.z - voiture.position.z);
  const erreur = Math.atan2(Math.sin(angleCible - mouvement.cap), Math.cos(angleCible - mouvement.cap));
  const angleMax = 0.5 / (1 + v / 12);
  const direction = THREE.MathUtils.clamp(Math.atan2(2 * 2.65 * Math.sin(erreur), avance) / angleMax, -1, 1);
  const cibleVitesse = vitesseTrajectoire(s) * (J.etat.horsPiste ? 0.65 : 1);
  return { accel: THREE.MathUtils.clamp((cibleVitesse - v) / 3, 0, 1),
    frein: THREE.MathUtils.clamp((v - cibleVitesse) / 5, 0, 1), direction, freinMain: false };
}
J.debug.pilotageAuto = actif => {
  J.pilote = actif ? commandesPilote : null;
  J.etat.pilotageAuto = !!actif;
};
J.debug.pilotageAuto(false);
chaqueImage(dt => pilotesIA.actualiser(dt), 30); // À GARDER

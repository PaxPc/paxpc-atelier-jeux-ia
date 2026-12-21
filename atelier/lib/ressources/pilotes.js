// Conduite protégée du générateur : unités SI, cache de piste, décisions simultanées.
// Aucun changement aux commandes du joueur. Seul le contact physique agit sur sa vitesse.
const borner = (v, a, b) => Math.max(a, Math.min(b, v));
const fraction = s => (s % 1 + 1) % 1;
const ecartS = (a, b, l) => { let d = (a - b) * l; if (d > l / 2) d -= l; if (d < -l / 2) d += l; return d; };
function hacher(v) {
  let n = 2166136261;
  for (const c of String(v)) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  return n >>> 0;
}

export function creerPilotesIA({ adversaires, profils, J, voiture, mouvement, longueurPiste: L,
  largeurPiste = 24, pointPiste, tangentePiste, courburePiste, animerRoues, avancer, graine }) {
  // Deux mètres environ par échantillon ; aucune Vector3 créée pendant actualiser().
  const N = 2048, pas = L / N, piste = new Float64Array((N + 1) * 8);
  for (let i = 0; i <= N; i++) {
    const s = i / N, p = pointPiste(s), t = tangentePiste(s);
    const av = tangentePiste(s - .003), ap = tangentePiste(s + .003), k = i * 8;
    piste.set([p.x, p.y, p.z, t.x, t.y, t.z, Math.max(.0001, courburePiste(s)),
      Math.sign(av.z * ap.x - av.x * ap.z)], k);
  }
  const lire = (s, champ) => {
    const u = fraction(s) * N, i = Math.floor(u), f = u - i;
    return piste[i * 8 + champ] * (1 - f) + piste[(i + 1) * 8 + champ] * f;
  };
  const positions = adversaires.map(a => ({ a, s: 0, voie: 0, vitesse: 0, actif: true,
    longueur: a.voiture.userData.dimensions?.longueur || 4.8,
    largeur: a.voiture.userData.dimensions?.largeur || 2 }));
  const joueur = { a: null, s: 0, voie: 0, vitesse: 0, actif: true,
    longueur: voiture.userData.dimensions?.longueur || 4.6, largeur: voiture.userData.dimensions?.largeur || 2 };
  const longueurJoueur = joueur.longueur, largeurJoueur = joueur.largeur;
  const acteurs = [...positions, joueur], limite = largeurPiste / 2 - 1.6, limiteSortie = largeurPiste / 2 + .8;
  const etats = adversaires.map(a => ({ nom: a.nom, modele: a.voiture.userData.modeleCatalogue,
    s: 0, tour: 1, vitesse: 0, voie: 0, profil: null, tempsTours: a.tempsTours = [], vitesseMax: 0 }));
  let numeroCourse = 0, graineBase = hacher(graine ?? `${Date.now()}-${Math.random()}`), graineCourse = 0;
  function hasard(a) {
    let x = a.aleatoire; x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    a.aleatoire = x >>> 0; return a.aleatoire / 4294967296;
  }
  function rythmeTour(a) {
    const p = a.profil;
    a.allureTour = 1 + (hasard(a) * 2 - 1) * (1 - p.regularite) * .024
      + (a.tour % 2 ? -1 : 1) * p.alternance * .9;
  }
  function poser(a) {
    const s = a.s, tx = lire(s, 3), ty = lire(s, 4), tz = lire(s, 5);
    const bord = Math.abs(a.voie) - largeurPiste / 2;
    const sol = bord < 0 ? .02 : bord < 1.3 ? .06 + .04 * (1 - Math.abs(bord - .65) / .65) : -.02;
    a.voiture.position.set(lire(s, 0) + tz * a.voie, lire(s, 1) + .005 + sol, lire(s, 2) - tx * a.voie);
    // Une dérive mesurable aux traces lors d'une faute, puis retour progressif à l'axe.
    const derive = Math.atan2(a.vitesseVoie, Math.max(5, a.vitesse));
    a.voiture.rotation.set(-Math.asin(borner(ty, -1, 1)), Math.atan2(tx, tz) + derive * .45, 0, 'YXZ');
  }
  function publier() {
    for (let i = 0; i < adversaires.length; i++) {
      const a = adversaires[i], e = etats[i], p = a.voiture.position;
      e.s = a.s; e.tour = a.tour; e.vitesse = a.vitesse * 3.6; e.voie = a.voie;
      e.profil = a.profil; e.vitesseMax = a.vitesseMax * 3.6; e.temps = a.temps;
      e.x = p.x; e.y = p.y; e.z = p.z; e.allureTour = a.allureTour; e.erreur = a.erreur;
      e.cap = a.voiture.rotation.y; e.longueur = positions[i].longueur; e.largeur = positions[i].largeur;
      e.voieVisee = a.cibleVoie; e.vitesseVisee = a.cibleVitesse;
    }
    J.etat.adversaires = etats;
    J.etat.graineAdversaires = graineCourse;
  }
  function grille() {
    // La première grille d'une URL ?graine=... est exactement reproductible.
    graineCourse = (graineBase + Math.imul(numeroCourse++, 2654435761)) >>> 0;
    for (let i = 0; i < adversaires.length; i++) {
      const a = adversaires[i];
      a.profil = Object.freeze({ ...profils[i] });
      // Duo de tête devant, grille décalée : les accélérations créent de vrais échanges de place.
      const depart = i < 2 ? 22 + i * 2 : 14 - (i - 2) * 2;
      Object.assign(a, { s: depart / L, tour: 1, vitesse: 0,
        voie: (i % 2 ? -1 : 1) * 3.2, vitesseVoie: 0, cibleVoie: 0, temps: null, chrono: 0,
        vitesseMax: 0, decision: 0, erreur: 'aucune', dureeErreur: 0, ecartErreur: 0,
        defenseAttente: 0, defenseDuree: 0, voieDefense: 0,
        freinErreur: 0, coteSortie: i % 2 ? -1 : 1, aleatoire: hacher(`${graineCourse}/${i}`) || 1 });
      a.tempsTours.length = 0;
      a.prochaineErreur = 7 + hasard(a) * 15;
      rythmeTour(a); poser(a);
    }
    publier();
  }
  function voieLibre(a, voie, horizon = 0.85) {
    for (const b of acteurs) {
      if (b.a === a || !b.actif) continue;
      const d = ecartS(b.s, a.s, L), futur = d + (b.vitesse - a.vitesse) * horizon;
      const marge = b.largeur / 2 + a.largeur / 2 + .65;
      // Une destination libre n'autorise pas à traverser une carrosserie à côté de soi.
      if (Math.min(Math.abs(d), Math.abs(futur)) < (a.longueur + b.longueur) / 2 + 1.2
        && (voie - a.voie) * (b.voie - a.voie) > 0
        && Math.min(a.voie, voie) < b.voie + marge && Math.max(a.voie, voie) > b.voie - marge) return false;
      if (Math.min(d, futur) < 9 && Math.max(d, futur) > -8
        && (Math.abs(voie - b.voie) < marge || Math.abs(voie - b.voieVisee) < marge)) return false;
    }
    return true;
  }
  function preparerDecision(a, dt) {
    if (a.temps !== null) {
      // Libérer la ligne sans effacer le temps d'arrivée ni ajouter un quatrième chrono.
      a.cibleVoie = a.coteSortie * limiteSortie;
      if (!voieLibre(a, a.cibleVoie) && voieLibre(a, -a.cibleVoie)) {
        a.coteSortie *= -1; a.cibleVoie *= -1;
      }
      a.erreur = 'aucune'; a.dureeErreur = 0;
      a.cibleVitesse = Math.abs(a.voie - a.cibleVoie) > .35 ? 9 : 0;
      eviter(a, dt); return;
    }
    const p = a.profil, c = lire(a.s, 6), sens = lire(a.s, 7);
    a.defenseAttente = Math.max(0, a.defenseAttente - dt);
    a.defenseDuree = Math.max(0, a.defenseDuree - dt);
    a.prochaineErreur -= dt; a.dureeErreur = Math.max(0, a.dureeErreur - dt);
    if (a.dureeErreur === 0) {
      a.erreur = 'aucune'; a.ecartErreur = 0; a.freinErreur = 0;
      if (a.prochaineErreur <= 0) {
        const r = hasard(a), cote = hasard(a) < .5 ? -1 : 1;
        a.erreur = r < .08 && p.tauxErreurs > .8 && c > .001 ? 'sortie large' : r < .55 ? 'ecart' : 'freinage';
        a.ecartErreur = a.erreur === 'sortie large' ? -sens * (largeurPiste / 2 + 2)
          : a.erreur === 'ecart' ? cote * (1 + hasard(a) * 1.3) : 0;
        a.freinErreur = a.erreur === 'freinage' ? cote * (9 + hasard(a) * 9) : 0;
        a.dureeErreur = 1.2 + hasard(a) * 1.8;
        if (a.erreur === 'sortie large') a.dureeErreur += 2.5;
        a.prochaineErreur = 8 + -Math.log(Math.max(.001, hasard(a))) * 60 / Math.max(.1, p.tauxErreurs);
      }
    }
    // Même repère que le joueur, anticipation et adhérence propres à chaque caractère.
    let courbure = .0001;
    const anticipation = p.pointFreinage + a.freinErreur;
    for (let j = 0; j < 4; j++) {
      const distance = j === 0 ? 0 : j === 1 ? 18 : j === 2 ? 38 : anticipation;
      courbure = Math.max(courbure, lire(a.s + distance / L, 6));
    }
    a.cibleVitesse = Math.min(p.vitessePointe, Math.max(13, Math.sqrt(5.7 / courbure)) * p.vitesseVirage)
      * p.rythme * a.allureTour * (a.erreur === 'sortie large' ? .96 : 1);
    a.decision -= dt;
    if (a.decision <= 0) {
      a.decision = .22;
      let voie = sens * p.corde * Math.min(1, c * 100) + a.ecartErreur;
      let devant = null, distance = 1e6;
      for (const b of acteurs) {
        if (b.a === a || !b.actif) continue;
        const d = ecartS(b.s, a.s, L);
        if (d > 0 && d < distance && Math.abs(b.voie - a.voie) < 3.2) { devant = b; distance = d; }
      }
      if (devant && distance < 18 + a.vitesse * .5 && a.cibleVitesse > devant.vitesse - .4) {
        // Conserver le côté choisi tant que le dépassement est en cours.
        const gauche = borner(devant.voie - 3.4, -limite, limite), droite = borner(devant.voie + 3.4, -limite, limite);
        const premier = Math.abs(a.cibleVoie - gauche) < Math.abs(a.cibleVoie - droite) ? gauche : droite;
        const second = premier === gauche ? droite : gauche;
        if (voieLibre(a, premier)) voie = premier;
        else if (voieLibre(a, second)) voie = second;
        else {
          voie = a.voie;
          // Un groupe peut occuper les deux couloirs voisins : chercher aussi plus loin,
          // sans traverser une voiture pendant le déplacement (contrôle continu dans eviter).
          let trouve = false;
          for (let rang = 2; rang <= 3 && !trouve; rang++) for (let cote = -1; cote <= 1; cote += 2) {
            const libre = devant.voie + cote * 3.4 * rang;
            if (Math.abs(libre) <= limite && voieLibre(a, libre)) { voie = libre; trouve = true; break; }
          }
        }
      } else {
        // Une défense précoce, jamais un coup de volant sur une voiture déjà à hauteur.
        if (a.defenseDuree > 0) voie = a.voieDefense;
        else if (a.defenseAttente <= 0) for (const b of acteurs) {
          const d = ecartS(b.s, a.s, L);
          if (b.a !== a && b.actif && d < -12 && d > -30 && b.vitesse > a.vitesse + .6
            && p.agressivite > .65 && voieLibre(a, b.voie)) {
            voie = a.voieDefense = b.voie; a.defenseDuree = 1.6; a.defenseAttente = 8; break;
          }
        }
      }
      // Le joueur physique peut arriver vite et garde ses propres commandes. Dégager sa ligne
      // avant qu'il soit à hauteur ; la défense ci-dessus reste possible tant qu'il est loin.
      const derriereJoueur = ecartS(joueur.s, a.s, L);
      if (joueur.actif && derriereJoueur < 0 && derriereJoueur > -Math.max(17, (joueur.vitesse-a.vitesse)*3)
        && joueur.vitesse > a.vitesse + .3 && Math.abs(a.voie-joueur.voie) < 3.2) {
        const cote = a.voie >= joueur.voie ? 1 : -1;
        const libre = borner(joueur.voie+cote*3.7, -limite, limite);
        if (voieLibre(a, libre)) voie = libre;
      }
      const bord = a.erreur === 'sortie large' ? limiteSortie : limite;
      a.cibleVoie = borner(voie, -bord, bord);
    }
    eviter(a, dt);
  }
  function eviter(a, dt) {
    const p = a.profil;
    let lateral = borner((a.cibleVoie - a.voie) * 1.8, -2.1, 2.1);
    for (const b of acteurs) {
      if (b.a === a || !b.actif) continue;
      const d = ecartS(b.s, a.s, L), separation = (a.largeur + b.largeur) / 2 + .8;
      // Interdire un rabattement pendant que les carrosseries se chevauchent longitudinalement.
      if (Math.abs(d) < (a.longueur + b.longueur) / 2 + 1.2
        && Math.abs(a.voie + lateral * dt - b.voie) < separation
        && lateral * (b.voie - a.voie) > 0) lateral = 0;
      const coteFutur = a.voie + lateral * .55;
      if (d > 0 && Math.min(Math.abs(a.voie - b.voie), Math.abs(coteFutur - b.voieVisee)) < separation) {
        const libre = d - (a.longueur + b.longueur) / 2 - 1;
        // Freinage anticipé ; si le côté est fermé, suivre plutôt que traverser.
        const sure = Math.sqrt(b.vitesse * b.vitesse + 2 * p.deceleration * Math.max(0, libre));
        a.cibleVitesse = Math.max(0, Math.min(a.cibleVitesse, sure, b.vitesse + libre / (.65 + (1 - p.agressivite) * .45)));
      }
    }
    a.prochainLateral = lateral;
  }
  function actualiser(dt) {
    if (J.phase !== 'libre' && J.phase !== 'course') { publier(); return; }
    // Lire toutes les positions avant toute décision : pas d'avantage lié à l'ordre de la boucle.
    for (let i = 0; i < adversaires.length; i++) {
      const a = adversaires[i], b = positions[i];
      b.s = a.s; b.voie = a.voie; b.vitesse = a.vitesse; b.actif = true;
      b.voieVisee = a.cibleVoie;
      a.largeur = b.largeur; a.longueur = b.longueur;
    }
    joueur.s = J.etat.s || 0; joueur.vitesse = Math.max(0, mouvement.longitudinal); joueur.actif = true;
    joueur.voie = (voiture.position.x - lire(joueur.s, 0)) * lire(joueur.s, 5)
      - (voiture.position.z - lire(joueur.s, 2)) * lire(joueur.s, 3);
    // Empreinte réelle du joueur projetée sur la piste, y compris quand il est en dérive.
    const angleJoueur = mouvement.cap - Math.atan2(lire(joueur.s, 3), lire(joueur.s, 5));
    const cosJoueur = Math.abs(Math.cos(angleJoueur)), sinJoueur = Math.abs(Math.sin(angleJoueur));
    const deriveJoueur = mouvement.longitudinal * Math.sin(angleJoueur) + mouvement.lateral * Math.cos(angleJoueur);
    joueur.voieVisee = borner(joueur.voie + deriveJoueur * .65, -limiteSortie, limiteSortie);
    joueur.largeur = largeurJoueur * cosJoueur + longueurJoueur * sinJoueur;
    joueur.longueur = longueurJoueur * cosJoueur + largeurJoueur * sinJoueur;
    // Enveloppe de contact anticipée du joueur : absorber la fermeture de l'espace sans
    // traverser la carrosserie. Aucun changement aux commandesPilote ou au déplacement physique.
    // Uniquement sous pilote automatique : un joueur humain garde ses commandes et les vrais contacts.
    if (!J.voitureFinie && J.pilote) for (const b of positions) {
      const d = ecartS(b.s, joueur.s, L);
      if (!b.actif || d <= 0 || Math.min(Math.abs(b.voie-joueur.voie), Math.abs(b.voie-joueur.voieVisee)) > (b.largeur+joueur.largeur)/2 + .8) continue;
      const libre = d - (b.longueur+joueur.longueur)/2 - 1.1;
      mouvement.longitudinal = Math.max(0, Math.min(mouvement.longitudinal, b.vitesse + libre / .75));
    }
    joueur.vitesse = Math.max(0, mouvement.longitudinal);
    for (const a of adversaires) preparerDecision(a, dt);
    for (const a of adversaires) {
      const p = a.profil, avant = a.s, fini = a.temps !== null;
      a.vitesse += borner(a.cibleVitesse - a.vitesse, -(fini ? 3.5 : p.deceleration) * dt, p.acceleration * dt);
      a.vitesseVoie += (a.prochainLateral - a.vitesseVoie) * (1 - Math.exp(-7 * dt));
      a.voie = borner(a.voie + a.vitesseVoie * dt, -limiteSortie, limiteSortie);
      // Correction de sécurité bornée au déplacement de l'image, sans saut vers l'avant.
      let deplacement = Math.max(0, (avancer(a, dt) - a.s) * L);
      for (const b of acteurs) {
        if (b.a === a || !b.actif || Math.abs(a.voie - b.voie) > (a.largeur + b.largeur) / 2 + .65) continue;
        const d = ecartS(b.s, a.s, L), espace = (a.longueur + b.longueur) / 2 + .85;
        if (d > 0) deplacement = Math.min(deplacement, Math.max(0, d + b.vitesse * dt - espace));
      }
      a.s = fraction(a.s + deplacement / L);
      a.vitesse = Math.min(a.vitesse, deplacement / Math.max(.00001, dt));
      if (!fini) a.chrono += dt;
      if (!fini && avant > .9 && a.s < .1) {
        a.tempsTours.push(a.chrono); a.chrono = 0; a.tour++; rythmeTour(a);
      }
      a.vitesseMax = Math.max(a.vitesseMax, a.vitesse);
      poser(a);
      // Contact avec le joueur : conserver choc, poussée et perte d'élan de la référence.
      const dx = voiture.position.x - a.voiture.position.x, dz = voiture.position.z - a.voiture.position.z;
      const tx = lire(a.s, 3), tz = lire(a.s, 5), longitudinal = dx * tx + dz * tz, lateral = dx * tz - dz * tx;
      const longueur = (a.longueur + joueur.longueur) / 2, largeur = (a.largeur + joueur.largeur) / 2;
      if (joueur.actif && Math.abs(longitudinal) < longueur && Math.abs(lateral) < largeur) {
        J.impact = { vitesse: Math.abs(mouvement.longitudinal - a.vitesse), temps: J.temps };
        const poussee = Math.min(.25, (largeur - Math.abs(lateral)) * 4 * dt) * (lateral < 0 ? -1 : 1);
        voiture.position.x += tz * poussee; voiture.position.z -= tx * poussee;
        mouvement.longitudinal *= Math.exp(-.9 * dt);
        mouvement.lateral += poussee;
        a.vitesse = Math.max(0, a.vitesse - dt * 1.2);
      }
      const braquage = borner(lire(a.s, 7) * lire(a.s, 6) * 5.3 + a.vitesseVoie * .025, -.4, .4);
      animerRoues(a.voiture, a.vitesse, braquage, dt);
    }
    publier();
  }
  return { grille, actualiser, publier, poser };
}

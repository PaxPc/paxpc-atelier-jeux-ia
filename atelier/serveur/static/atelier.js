// Atelier de jeux vidéo IA (PAXPC) : interface. Tout passe par le WebSocket /ws du serveur local.
const $ = id => document.getElementById(id);
const PHASES = {
  ecriture: "✍ L'IA écrit le jeu…", verification: "🔎 Vérification dans le navigateur…",
  correction: "🛠 Erreur trouvée : l'IA lit la console et corrige…",
  objet3d: "🧊 Fabrication du modèle 3D sur la carte (environ une minute)…",
};
const ETAPES_3D = {   // progression du générateur 3D (serveur/objets3d.py)
  bascule: "🧊 Je mets l'IA du texte en pause pour fabriquer le modèle 3D…",
  chargement_image: "🧊 Préparation du dessin de l'objet…", chargement_objet: "🧊 Préparation de la sculpture 3D…",
  image: "🎨 Dessin de l'objet", objet: "🧊 Sculpture 3D de l'objet", voiture_refusee: "🧊 Roues mal placées : nouvel essai",
};
const ICONES = { attente: "○", ecriture: "✍", test: "🔎", correction: "🛠", ok: "✔", echec: "✖", saute: "⤼" };
let studio = null;   // mode gros projet : { etapes: [{id, titre, detail, etat, du}], faites, total, version }
let aPenser = "", enReflexion = false;   // réflexion du modèle (gros projet) : affichée en grisé avant le code
let ws, occupe = false, micro = false, debutCode = 0, texteCode = "", nbLignes = 0, aRendre = "", jeuOuvert = null;

function connecter() {
  ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onmessage = m => recevoir(JSON.parse(m.data));
  ws.onclose = () => setTimeout(connecter, 1000);
}

function phase(texte, classe = "") {
  const p = $("phase");
  p.textContent = texte;
  p.className = "phase " + classe;
}

function duree(s) {
  return s < 60 ? `${fmt(s)} s` : `${Math.floor(s / 60)} min ${String(Math.floor(s % 60)).padStart(2, "0")} s`;
}

function fmt(n, d = 1) { return n.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }); }

function recevoir(e) {
  switch (e.type) {
    case "bonjour":
      historique(e.historique);
      $("micro-nom").textContent = e.micro || "micro par défaut";
      if (e.modele) $("m-modele").textContent = e.modele;
      if (e.occupe) { occupe = true; $("parler").classList.add("occupe"); phase(PHASES[e.phase] || "L'IA travaille…", "travail"); }
      if (e.studio) {   // page (re)connectée pendant un gros projet : plan, étapes et aperçu repris
        studioMode(true);
        $("code").textContent = ""; texteCode = ""; aRendre = ""; nbLignes = 0;
        if (e.studio.plan) recevoir({ type: "plan", plan: e.studio.plan, etapes: e.studio.etapes });
        for (const [id, x] of Object.entries(e.studio.etats || {})) recevoir({ type: "etape", id, ...x });
        if (e.studio.version) recevoir(e.studio.version);
        break;
      }
      if (e.actuel && !jeuOuvert) ouvrirJeu(`/jeux/${e.actuel}`, e.actuel);
      break;
    case "stats": {
      const g = e.vram_mio / 1024, t = e.vram_totale_mio / 1024;
      $("m-vram").textContent = `${fmt(g)} / ${fmt(t, 0)} Gio`;
      $("m-vram-j").style.width = `${(100 * e.vram_mio / e.vram_totale_mio).toFixed(1)}%`;
      if (e.phase !== "pret") {
        $("m-vitesse").textContent = e.jetons_s ? `${fmt(e.jetons_s)} t/s` : "—";
        $("m-jetons").textContent = e.jetons.toLocaleString("fr-FR");
      }
      if (e.chrono != null) $("m-chrono").textContent = duree(e.chrono);
      const a = $("anneau");
      a.style.transform = micro ? `scale(${1 + e.micro_niveau * 0.08})` : "";
      break;
    }
    case "micro":
      micro = e.actif;
      $("parler").classList.toggle("ecoute", micro);
      $("parler-texte").textContent = micro ? "J'écoute…" : "Parler";
      if (micro) phase("🎙 J'écoute… (silence ou Espace pour finir)", "travail");
      sonsDuJeu(!micro);
      if (e.nom) $("micro-nom").textContent = e.nom;
      break;
    case "transcription_en_cours":
      phase("📝 Transcription (Whisper)…", "travail");
      break;
    case "transcription":
      if (e.vide) { phase("Je n'ai rien entendu. Appuie sur Parler et décris ton jeu."); break; }
      $("dit").textContent = `« ${e.texte} »`;
      break;
    case "debut":
      studioMode(e.mode === "gros-projet");
      occupe = true;
      $("parler").classList.add("occupe");
      $("m-chrono").textContent = "0,0 s";
      $("m-jetons").textContent = "0";
      montrerCode();
      $("o-jeu").disabled = true;
      $("code").textContent = "";
      texteCode = ""; aRendre = ""; nbLignes = 0; debutCode = performance.now();
      $("info-code").textContent = e.mode === "modification" ? `Modification de « ${e.base || "jeu"} »`
        : e.mode === "gros-projet" ? "Gros projet" : "Nouveau jeu";
      phase(e.mode === "gros-projet" ? "🗺 L'IA écrit le plan du jeu…" : PHASES.ecriture, "travail");
      break;
    case "debut_code":
      if (studio && e.titre) { enReflexion = false; aPenser = ""; $("code").textContent = ""; texteCode = ""; aRendre = ""; nbLignes = 0;
        $("info-code").textContent = e.titre + (e.etape ? ` · correction ${e.etape}` : ""); break; }
      if (e.etape > 0) { $("code").textContent = ""; texteCode = ""; aRendre = ""; nbLignes = 0; }
      break;
    case "pensee":
      if (!enReflexion) {
        enReflexion = true;
        $("code").innerHTML = '<div class="pensee-tete">🧠 Réflexion de l\'IA avant d\'écrire</div><span class="pensee"></span>';
      }
      aPenser += e.texte;
      break;
    case "jeton":
      if (enReflexion) { enReflexion = false; aPenser = ""; $("code").textContent = ""; texteCode = ""; nbLignes = 0; }
      aRendre += e.texte;
      break;
    case "annonce":
    case "ia_dit":
      $("ia-dit").textContent = e.texte;
      break;
    case "verification":
      phase(PHASES.verification, "travail");
      break;
    case "objet3d":
      if (e.etape === "fini") { phase(e.ok ? "🧊 Modèle 3D prêt : vérification dans le navigateur…" : "🧊 Modèle 3D non fabriqué : le jeu garde ses formes simples.", e.ok ? "travail" : "erreur"); break; }
      if (e.etape === "debut") { bandeau("Modèle 3D demandé : " + e.description); phase(PHASES.objet3d, "travail"); break; }
      if (ETAPES_3D[e.etape]) phase(ETAPES_3D[e.etape] + (e.total > 1 ? ` (${e.n || 0}/${e.total})` : "") + (e.etape === "image" || e.etape === "objet" ? "…" : ""), "travail");
      break;
    case "correction":
      phase(PHASES.correction, "erreur");
      bandeau("Erreur au lancement : " + (e.erreurs || [""])[0], true);
      break;
    case "plan":
      if (!studio) break;
      studio.etapes = e.etapes.map(x => ({ ...x, etat: "attente" }));
      studio.total = e.etapes.length;
      $("plan-titre").textContent = e.plan.titre || "Gros projet";
      $("plan-idee").textContent = e.plan.idee || "";
      dessinerPlan();
      break;
    case "etape": {
      if (!studio) break;
      const x = studio.etapes.find(y => y.id === e.id);
      if (!x) break;
      x.etat = e.etat;
      if (e.duree_s) x.du = duree(e.duree_s);
      if (e.etat === "ok") studio.faites++;
      const n = studio.etapes.indexOf(x) + 1;
      const quoi = { ecriture: "✍ écrit", test: "🔎 teste", correction: "🛠 corrige", ok: "✔ a validé", echec: "✖ retire", saute: "⤼ saute" }[e.etat];
      if (quoi) phase(`Étape ${n}/${studio.total} — l'IA ${quoi} : ${x.titre}`, e.etat === "echec" ? "erreur" : e.etat === "ok" ? "ok" : "travail");
      if (e.etat === "correction" && e.erreurs && e.erreurs.length) bandeau("Test raté : " + e.erreurs[0].slice(0, 140), true);
      if (e.etat === "echec") bandeau(`Étape « ${x.titre} » retirée : on garde la dernière version qui marche`, true);
      dessinerPlan();
      break;
    }
    case "studio_phase":
      if (e.phase === "essai_final") phase("🏁 Essai final : une course complète en pilotage automatique…", "travail");
      break;
    case "version":
      if (!studio) break;
      studio.version = e.url;
      $("apercu").hidden = false;
      $("apercu-info").textContent = `Aperçu · version ${e.faites}/${e.total}`;
      apercu(e.url);
      studio.faites = e.faites; studio.total = e.total;
      break;
    case "pret":
      fin();
      historique(e.historique);
      phase(e.sans_erreur ? `✅ Prêt en ${fmt(e.duree_s)} s${e.corrections ? ` (${e.corrections} correction${e.corrections > 1 ? "s" : ""} auto)` : ""}`
        : "⚠ Ouvert avec une erreur restante", e.sans_erreur ? "ok" : "erreur");
      ouvrirJeu(e.url, e.fichier, !!studio);
      bandeau(`${e.titre || "Jeu"} · ${fmt(e.duree_s)} s`);
      break;
    case "ouvert":
      ouvrirJeu(e.url, e.fichier);
      phase(`🎮 ${e.titre || "Jeu"} rouvert. Demande une modification ou un nouveau jeu.`, "ok");
      break;
    case "ferme":
      if (studio && !occupe) studioMode(false);
      effacerJeux();
      jeuOuvert = null; montrerCode();
      $("o-jeu").disabled = true;
      $("code").innerHTML = '<span class="invite">Nouveau jeu : décris-le à voix haute.</span>';
      marquerHisto();
      phase("Prêt. Décris le nouveau jeu.");
      break;
    case "echec":
      annulerPrechargementJeu();
      fin();
      phase("✖ " + (e.erreur || "Jeu non généré"), "erreur");
      break;
  }
}

function studioMode(actif) {
  annulerPrechargementJeu();
  $("atelier").classList.toggle("mode-studio", actif);
  $("plan").hidden = !actif;
  $("apercu").hidden = true;
  effacerApercus();
  studio = actif ? { etapes: [], faites: 0, total: 0, version: null } : null;
  if (actif) { $("plan-titre").textContent = "…"; $("plan-idee").textContent = "L'IA écrit le plan."; dessinerPlan(); }
}

function dessinerPlan() {
  const ol = $("etapes");
  ol.innerHTML = "";
  for (const x of studio.etapes) {
    const li = document.createElement("li");
    li.className = { ecriture: "encours", test: "encours", correction: "encours" }[x.etat] || x.etat;
    li.innerHTML = `<span class="ic"></span><span class="nom"></span><span class="du"></span><span class="det"></span>`;
    li.querySelector(".ic").textContent = ICONES[x.etat] || "○";
    li.querySelector(".nom").textContent = x.titre;
    li.querySelector(".du").textContent = x.du || "";
    li.querySelector(".det").textContent = x.detail;
    ol.appendChild(li);
    if (li.className === "encours") setTimeout(() => li.scrollIntoView({ block: "nearest" }), 0);
  }
  $("plan-avance").textContent = `${studio.faites} / ${studio.total}`;
  $("plan-jauge").style.width = studio.total ? `${(100 * studio.faites / studio.total).toFixed(1)}%` : "0";
}

// Deux hôtes = deux sites Firefox Fission, indépendants du fil principal de l'atelier.
const cheminEnveloppe = new URL('apercu.html', document.currentScript.src).pathname;
const tamponsApercu = [
  { cadre: $('apercu-jeu'), hote: '127.0.0.3' },
  { cadre: $('apercu-suivant'), hote: '127.0.0.2' },
];
for (const tampon of tamponsApercu) {
  const origine = new URL(location.origin);
  origine.hostname = tampon.hote;
  tampon.origine = origine.origin;
}
let apercuVisible = tamponsApercu[0], apercuEnChargement = null, numeroApercu = 0, numeroMesure = 0;
const mesuresApercu = new Map();

// Le jeu final a sa propre origine Fission, distincte de l'atelier et des aperçus.
const origineJeu = new URL(location.origin);
origineJeu.hostname = '127.0.0.4';
const cheminJeu = new URL('jeu.html', document.currentScript.src).pathname;
// Deux hôtes (.4/.5) : le jeu suivant se charge dans un autre processus que le jeu affiché.
const origineJeu2 = new URL(location.origin);
origineJeu2.hostname = '127.0.0.5';
const tamponsJeu = [
  { cadre: $('jeu'), origine: origineJeu.origin },
  { cadre: $('jeu-suivant'), origine: origineJeu2.origin },
];
let jeuVisible = tamponsJeu[0], jeuEnChargement = null, ouvertureDemandee = null, numeroJeu = 0;
const mesuresJeu = new Map();
window.imagesLonguesJeu = [];
window.basculesJeu = [];

function envoyerJeu(tampon, message) {
  if (tampon.generation) tampon.cadre.contentWindow.postMessage({ ...message, generation: tampon.generation }, tampon.origine);
}
function viderJeu(tampon) {
  envoyerJeu(tampon, { type: 'pause-rendu', pause: true });
  for (const [id, mesure] of mesuresJeu) if (mesure.tampon === tampon) {
    clearTimeout(mesure.delai);
    mesure.reject(new Error('Le jeu mesuré a été remplacé'));
    mesuresJeu.delete(id);
  }
  tampon.generation = null;
  tampon.pret = false;
  tampon.url = null;
  delete tampon.cadre.dataset.pret;
  delete tampon.cadre.dataset.jeu;
  tampon.cadre.hidden = true;
  tampon.cadre.src = 'about:blank';
}
function annulerPrechargementJeu() {
  ouvertureDemandee = null;
  if (jeuEnChargement) viderJeu(jeuEnChargement);
  jeuEnChargement = null;
}
function effacerJeux() {
  annulerPrechargementJeu();
  for (const tampon of tamponsJeu) viderJeu(tampon);
}
function prechargerJeu(url) {
  const cible = new URL(url, location.origin);
  const chemin = cible.pathname + cible.search + cible.hash;
  if (jeuEnChargement?.url === chemin) return jeuEnChargement;
  annulerPrechargementJeu();
  const tampon = tamponsJeu.find(t => t !== jeuVisible);
  viderJeu(tampon);
  jeuEnChargement = tampon;
  tampon.url = chemin;
  tampon.generation = String(++numeroJeu);
  const enveloppe = new URL(cheminJeu, tampon.origine);
  // Invalide le cache sans modifier l'identité de la version préchargée à réutiliser à « pret ».
  cible.searchParams.set('t', Date.now());
  enveloppe.searchParams.set('jeu', cible.pathname + cible.search + cible.hash);
  enveloppe.searchParams.set('generation', tampon.generation);
  tampon.cadre.dataset.jeu = url;
  tampon.cadre.hidden = false;
  tampon.cadre.src = enveloppe.href;
  return tampon;
}
function focaliserJeu(tampon) {
  setTimeout(() => {
    if (tampon !== jeuVisible || tampon.cadre.hidden || document.hidden) return;
    tampon.cadre.focus();
    envoyerJeu(tampon, { type: 'focus' });
  }, 50);
}
function basculerJeu() {
  if (!ouvertureDemandee || !ouvertureDemandee.tampon.pret) return;
  const { tampon, fichier, finStudio } = ouvertureDemandee;
  const ancien = jeuVisible;
  ouvertureDemandee = null;
  jeuEnChargement = null;
  jeuVisible = tampon;
  ancien.cadre.id = 'jeu-suivant';
  ancien.cadre.classList.add('jeu-precharge');
  ancien.cadre.tabIndex = -1;
  ancien.cadre.title = 'Préchargement du jeu';
  envoyerJeu(ancien, { type: 'afficher', visible: false });
  ancien.cadre.hidden = true;
  tampon.cadre.id = 'jeu';
  tampon.cadre.classList.remove('jeu-precharge');
  tampon.cadre.removeAttribute('tabindex');
  tampon.cadre.title = 'Jeu';
  jeuOuvert = fichier;
  if (finStudio) {
    $('apercu').hidden = true;
    apercuEnChargement = null;
    // Détruire plusieurs contextes WebGL à la bascule peut bloquer le compositeur partagé.
    // Ils restent suspendus et seront libérés par studioMode au prochain projet.
    for (const t of tamponsApercu) {
      clearTimeout(t.retrait);
      envoyerApercu(t, { type: 'pause-rendu', pause: true });
    }
  }
  $('o-jeu').disabled = false;
  montrerJeu();
  marquerHisto();
  // Même précaution pour l'ancien jeu : viderJeu le libère à sa réutilisation ou à la fermeture.
  window.basculesJeu.push({ t: performance.timeOrigin + performance.now(), generation: tampon.generation, fichier });
}
function ouvrirJeu(url, fichier, finStudio = false) {
  const tampon = prechargerJeu(url);
  ouvertureDemandee = { tampon, fichier, finStudio };
  basculerJeu();
  return tampon.generation;
}
addEventListener('message', e => {
  const tampon = tamponsJeu.find(t => e.source === t.cadre.contentWindow && e.origin === t.origine
    && t.generation && e.data?.generation === t.generation);
  if (!tampon) return;
  if (e.data.type === 'jeu-pret' && tampon === jeuEnChargement) {
    tampon.pret = true;
    tampon.cadre.dataset.pret = 'true';
    envoyerJeu(tampon, { type: 'sons', actifs: !micro });
    basculerJeu();
    synchroniserRendus();
  } else if (e.data.type === 'rendu-pret') {
    envoyerJeu(tampon, { type: 'sons', actifs: !micro });
    synchroniserRendus();
  } else if ((e.data.type === 'parler' || e.data.type === 'basculer-code')
    && tampon === jeuVisible && !tampon.cadre.hidden && !document.hidden) {
    if (e.data.type === 'parler') parler();
    else montrerCode();
  } else if (e.data.type === 'image-longue') {
    window.imagesLonguesJeu.push({ ...e.data, visible: e.data.visible && tampon === jeuVisible && !tampon.cadre.hidden });
  } else if (e.data.type === 'mesure') {
    const mesure = mesuresJeu.get(e.data.id);
    if (!mesure || mesure.tampon !== tampon) return;
    clearTimeout(mesure.delai);
    mesuresJeu.delete(e.data.id);
    mesure.resolve({ jeu_fps: e.data.jeu_fps, jeu_pire_ms: e.data.jeu_pire_ms,
      hote: e.data.hote, intervalles: e.data.intervalles, images_sup_50_ms: e.data.images_sup_50_ms });
  }
});
window.mesurerJeu = function(ms = 1000) {
  const tampon = jeuVisible;
  if (!tampon.pret) return Promise.reject(new Error("Le jeu n'est pas prêt"));
  ms = Math.max(50, Math.min(60000, Number(ms) || 1000));
  const id = ++numeroMesure;
  return new Promise((resolve, reject) => {
    const delai = setTimeout(() => {
      mesuresJeu.delete(id);
      reject(new Error('Le jeu ne répond pas à la mesure'));
    }, ms + 5000);
    mesuresJeu.set(id, { tampon, resolve, reject, delai });
    envoyerJeu(tampon, { type: 'mesurer', ms, id });
  });
};

function envoyerApercu(tampon, message) {
  if (tampon.generation) tampon.cadre.contentWindow.postMessage({ ...message, generation: tampon.generation }, tampon.origine);
}

function viderTampon(tampon) {
  clearTimeout(tampon.retrait);
  envoyerApercu(tampon, { type: 'pause-rendu', pause: true });
  for (const [id, mesure] of mesuresApercu) if (mesure.tampon === tampon) {
    clearTimeout(mesure.delai);
    mesure.reject(new Error("L'aperçu mesuré a été remplacé"));
    mesuresApercu.delete(id);
  }
  tampon.generation = null;
  delete tampon.cadre.dataset.pret;
  delete tampon.cadre.dataset.jeu;
  tampon.cadre.src = 'about:blank';
}

function effacerApercus() {
  apercuEnChargement = null;
  for (const tampon of tamponsApercu) viderTampon(tampon);
}

// Le tampon qui chauffe reste actif même si l'aperçu visible doit être suspendu.
function synchroniserRendus() {
  for (const tampon of tamponsJeu) {
    const chauffe = tampon === jeuEnChargement && !tampon.pret;
    const actif = tampon === jeuVisible && !!jeuOuvert && !tampon.cadre.hidden && !document.hidden;
    envoyerJeu(tampon, { type: 'pause-rendu', pause: !(chauffe || actif) });
  }
  for (const tampon of tamponsApercu) {
    const pause = tampon === apercuEnChargement ? false
      : tampon !== apercuVisible || document.hidden || !!jeuOuvert || $("apercu").hidden;
    envoyerApercu(tampon, { type: 'pause-rendu', pause });
  }
}
addEventListener('visibilitychange',synchroniserRendus);
addEventListener('message',e=>{
  const tampon = tamponsApercu.find(t => e.source === t.cadre.contentWindow && e.origin === t.origine
    && t.generation && e.data?.generation === t.generation);
  if (!tampon) return;
  if (e.data.type === 'apercu-pret' && tampon === apercuEnChargement) {
    const ancien = apercuVisible;
    apercuVisible = tampon;
    apercuEnChargement = null;
    ancien.cadre.id = 'apercu-suivant';
    tampon.cadre.id = 'apercu-jeu';
    tampon.cadre.dataset.pret = 'true';
    tampon.cadre.title = 'Aperçu du jeu';
    ancien.cadre.title = 'Préchargement du jeu';
    tampon.cadre.style.zIndex = '2';
    ancien.cadre.style.zIndex = '1';
    envoyerApercu(tampon, { type: 'demarrer' });
    synchroniserRendus();
    ancien.retrait = setTimeout(() => viderTampon(ancien), 350);
    (window.basculesApercu ??= []).push(Math.round(performance.timeOrigin + performance.now()));
    // Dernière version affichée : le jeu final (même fichier, conservé par studio_projet.py pour l'essai final et
    // « pret ») se précharge ensuite, seul, sur son origine ; pas deux préchauffages en même temps.
    if (studio && studio.total > 0 && studio.faites === studio.total && studio.version) prechargerJeu(studio.version);
  } else if (e.data.type === 'image-longue') {
    (window.imagesLonguesApercu ??= []).push({ t: e.data.t, ms: e.data.ms, hote: tampon.hote,
      visible: e.data.visible && tampon === apercuVisible, etape: e.data.etape });
  } else if (e.data.type === 'mesure') {
    const mesure = mesuresApercu.get(e.data.id);
    if (!mesure || mesure.tampon !== tampon) return;
    clearTimeout(mesure.delai);
    mesuresApercu.delete(e.data.id);
    mesure.resolve({ jeu_fps: e.data.jeu_fps, jeu_pire_ms: e.data.jeu_pire_ms, hote: tampon.hote });
  }
});
new MutationObserver(synchroniserRendus).observe($("atelier"),{subtree:true,attributes:true,attributeFilter:['hidden','class']});
// La nouvelle version chauffe derrière l'ancienne, avec sa taille finale, sans la remplacer au chargement.
function apercu(url) {
  const tampon = tamponsApercu.find(t => t !== apercuVisible);
  viderTampon(tampon);
  apercuEnChargement = tampon;
  tampon.generation = String(++numeroApercu);
  const jeu = new URL(url, location.origin);
  const enveloppe = new URL(cheminEnveloppe, tampon.origine);
  enveloppe.searchParams.set('jeu', jeu.pathname + jeu.search + jeu.hash);
  enveloppe.searchParams.set('generation', tampon.generation);
  tampon.cadre.dataset.jeu = url;
  tampon.cadre.src = enveloppe.href;
  return tampon.generation;
}

// API Marionette : aucun accès au contenu cross-origin depuis l'atelier.
window.mesurerApercu = function(ms = 1000) {
  const tampon = apercuVisible;
  if (!tampon.generation || !tampon.cadre.dataset.pret) return Promise.reject(new Error("L'aperçu n'est pas prêt"));
  ms = Math.max(50, Math.min(60000, Number(ms) || 1000));
  const id = ++numeroMesure;
  return new Promise((resolve, reject) => {
    const delai = setTimeout(() => {
      mesuresApercu.delete(id);
      reject(new Error("L'aperçu ne répond pas à la mesure"));
    }, ms + 5000);
    mesuresApercu.set(id, { tampon, resolve, reject, delai });
    envoyerApercu(tampon, { type: 'mesurer', ms, id });
  });
};

function fin() {
  occupe = false;
  $("parler").classList.remove("occupe");
  if (aRendre) rendre();
  const c = $("code").querySelector(".curseur");
  if (c) c.remove();
}

// le code s'affiche par paquets (60 images/s), avec un curseur au bout
function rendre() {
  if (aPenser && enReflexion) {
    const z = $("code").querySelector(".pensee");
    if (z) { z.textContent = (z.textContent + aPenser).slice(-2500); $("code").scrollTop = $("code").scrollHeight; }
    aPenser = "";
  }
  if (aRendre) {
    const pre = $("code");
    const c = pre.querySelector(".curseur");
    if (c) c.remove();
    pre.appendChild(document.createTextNode(aRendre));
    texteCode += aRendre;
    nbLignes += (aRendre.match(/\n/g) || []).length;
    aRendre = "";
    if (occupe) { const s = document.createElement("span"); s.className = "curseur"; pre.appendChild(s); }
    pre.scrollTop = pre.scrollHeight;
    $("info-code").textContent = $("info-code").textContent.replace(/ · \d+ lignes$/, "") + ` · ${nbLignes} lignes`;
  }
  requestAnimationFrame(rendre);
}

function montrerCode() {
  $("o-code").classList.add("actif"); $("o-jeu").classList.remove("actif");
  $("code").hidden = false; $("jeu").hidden = true;
  $("atelier").classList.remove("mode-jeu");
  synchroniserRendus();
  // Tab envoyé depuis le jeu doit rendre le clavier à l'atelier.
  $("o-code").focus({ preventScroll: true });
}

function montrerJeu() {
  if (!jeuOuvert) return;
  $("o-jeu").classList.add("actif"); $("o-code").classList.remove("actif");
  $("code").hidden = true; $("jeu").hidden = false;
  $("atelier").classList.add("mode-jeu");
  envoyerJeu(jeuVisible, { type: 'afficher', visible: true });
  synchroniserRendus();
  focaliserJeu(jeuVisible);
}

// coupe / rétablit les sons du jeu ouvert (contextes recensés par le serveur)
function sonsDuJeu(actifs) {
  for (const tampon of tamponsJeu) envoyerJeu(tampon, { type: 'sons', actifs });
}

let minuterieBandeau;
function bandeau(texte, erreur = false) {
  const b = $("bandeau");
  b.textContent = texte; b.hidden = false; b.style.opacity = 1;
  b.classList.toggle("erreur", erreur);
  clearTimeout(minuterieBandeau);
  minuterieBandeau = setTimeout(() => { b.style.opacity = 0; setTimeout(() => (b.hidden = true), 700); }, 4000);
}

function historique(h) {
  const ol = $("historique");
  ol.innerHTML = "";
  for (const j of h || []) {
    const li = document.createElement("li");
    li.dataset.fichier = j.fichier;
    const d = new Date(j.date);
    li.innerHTML = `<img src="/jeux/${j.fichier.replace(/\.html$/, ".jpg")}" onerror="this.style.visibility='hidden'">
      <div><div class="t"></div><div class="s">${d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })} · ${fmt(j.duree_s, 0)} s${j.parent ? " · modifié" : ""}${j.sans_erreur ? "" : " · ⚠"}</div></div>`;
    li.querySelector(".t").textContent = j.titre;
    li.onclick = () => !occupe && fetch("/api/ouvrir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fichier: j.fichier }) });
    ol.appendChild(li);
  }
  marquerHisto();
}

function marquerHisto() {
  for (const li of $("historique").children) li.classList.toggle("actif", li.dataset.fichier === jeuOuvert);
}

function parler() {
  if (occupe) return;
  fetch("/api/parler", { method: "POST" });
}

$("parler").onclick = parler;
$("o-code").onclick = montrerCode;
$("o-jeu").onclick = montrerJeu;
$("fermer").onclick = () => {
  $("fermeture").hidden = false;
  fetch("/api/fermer", { method: "POST" }).finally(() => setTimeout(() => window.close(), 3000));  // Firefox est fermé par le serveur
};
$("apercu-jouer").onclick = () => studio && studio.version && ouvrirJeu(studio.version, studio.version.split("/").pop());
$("nouveau").onclick = () => !occupe && fetch("/api/nouveau", { method: "POST" });
addEventListener("keydown", ev => {
  if (ev.code === "Space" || ev.code === "Enter") { ev.preventDefault(); if (!ev.repeat) parler(); }
  if (ev.code === "Tab" && jeuOuvert) { ev.preventDefault(); $("jeu").hidden ? montrerJeu() : montrerCode(); }
});
// boutons : jamais de focus clavier (Espace ne doit pas « cliquer » un bouton en plus de Parler)
for (const b of document.querySelectorAll("button")) b.addEventListener("mousedown", ev => ev.preventDefault());
connecter();
requestAnimationFrame(rendre);

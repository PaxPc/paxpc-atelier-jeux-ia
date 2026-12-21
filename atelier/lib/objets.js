// Objets 3D générés sur cet ordinateur (FLUX.2 klein + TRELLIS.2, voir 3d/generer_objets.py).
//   import { habiller } from '/lib/objets.js';
//   habiller(objet, OBJET_JOUEUR, { avant: '+z' });
// remplace l'apparence de « objet » (groupe ou maillage de formes simples déjà construit) par le modèle généré :
// même taille (plus grande dimension des formes simples), même sol, l'avant du modèle tourné vers « avant »
// ('+z', '-z', '+x', '-x' : direction vers laquelle l'objet du jeu avance) ; mesure : 'max', 'hauteur' ou 'longueur'. Les formes simples sont seulement cachées :
// si le modèle ne se charge pas, elles restent et le jeu continue. URL nulle : rien n'est fait.
// État pour les tests automatiques : window.__objets3d[url] = { etat: 'chargement' | 'charge' | 'echec', ... }.
import * as THREE from 'three';
import { GLTFLoader } from '/lib/addons/loaders/GLTFLoader.js';

const etats = (window.__objets3d = window.__objets3d || {});
const caches = new Map();
const ROTATION = { '+z': 0, '-z': Math.PI, '+x': Math.PI / 2, '-x': -Math.PI / 2 };

function charger(url) {
  if (!caches.has(url)) caches.set(url, new GLTFLoader().loadAsync(url));
  return caches.get(url);
}

function boiteLocale(objet) {
  // boîte des formes simples dans le repère de l'objet (sans sa position ni sa rotation dans le monde)
  const copie = objet.clone(true);
  copie.position.set(0, 0, 0); copie.rotation.set(0, 0, 0); copie.scale.set(1, 1, 1);
  copie.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(copie);
}

export function habiller(objet, url, { avant = '+z', mesure = 'max', lumineux = 0.25 } = {}) {
  if (!objet || !url) return Promise.resolve(null);
  if (typeof url !== 'string') {   // chemin attendu (rempli par l'atelier) : toute autre valeur garde les formes simples
    console.warn('OBJET_JOUEUR doit être un chemin de fichier .glb ou null :', url);
    return Promise.resolve(null);
  }
  etats[url] = { etat: 'chargement' };
  return charger(url).then((gltf) => {
    const modele = gltf.scene.clone(true);
    const cible = boiteLocale(objet);
    const tailleCible = cible.isEmpty() ? new THREE.Vector3(1, 1, 1) : cible.getSize(new THREE.Vector3());
    const pivot = new THREE.Group();
    pivot.rotation.y = ROTATION[avant] ?? 0;
    pivot.add(modele);
    pivot.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(pivot), t = b.getSize(new THREE.Vector3());
    // mesure : 'max' (plus grande dimension), 'hauteur' (personnage), 'longueur' (véhicule, le long de « avant »)
    const axe = mesure === 'hauteur' ? 'y' : mesure === 'longueur' ? (avant.endsWith('x') ? 'x' : 'z') : null;
    const k = axe ? tailleCible[axe] / Math.max(t[axe], 1e-6)
      : Math.max(tailleCible.x, tailleCible.y, tailleCible.z) / Math.max(t.x, t.y, t.z, 1e-6);
    pivot.scale.setScalar(k);
    const centre = cible.isEmpty() ? new THREE.Vector3() : cible.getCenter(new THREE.Vector3());
    const c = b.getCenter(new THREE.Vector3());
    pivot.position.set(centre.x - c.x * k, (cible.isEmpty() ? 0 : cible.min.y) - b.min.y * k, centre.z - c.z * k);
    let triangles = 0;
    modele.traverse((o) => {
      if (!o.isMesh) return;
      triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3;
      const m = o.material = o.material.clone();
      // jeux sans carte d'environnement : un métal pur paraîtrait noir ; léger éclairage propre pour les scènes sombres
      m.metalness = Math.min(m.metalness ?? 0, 0.3);
      if (m.map && lumineux > 0) { m.emissive = new THREE.Color(0xffffff); m.emissiveMap = m.map; m.emissiveIntensity = lumineux; }
      o.castShadow = o.receiveShadow = true;
    });
    // formes simples cachées (pas supprimées : le code du jeu peut encore s'en servir)
    for (const enfant of [...objet.children]) enfant.visible = false;
    if (objet.isMesh) { objet.material = objet.material.clone(); objet.material.visible = false; }   // propriétés gardées (le jeu peut les changer)
    objet.add(pivot);
    etats[url] = { etat: 'charge', triangles: Math.round(triangles), echelle: +k.toFixed(4) };
    return pivot;
  }).catch((e) => {
    etats[url] = { etat: 'echec', erreur: String(e && e.message || e) };
    console.warn('Objet 3D non chargé, formes simples gardées :', url, e);
    return null;
  });
}

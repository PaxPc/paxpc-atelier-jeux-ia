// Circuit fermé en mètres : même construction plane que la recette rapide, relief séparé.
// Expose RAYONS, HAUTEURS, courbe, echant, N, LARGEUR, longueurPiste, pointPiste,
// tangentePiste, prochePiste, courburePiste, hauteurTerrain, panneauCircuit ; état : longueurPiste/denivele.
// Rubans à UV métriques et PBR local, terrain à mélange altitude/pente, rails instanciés et panneau sans UV de boîte.
const RAYONS = [310, 300, 275, 265, 300, 335, 330, 290, 250]; // PERSONNALISABLE
const HAUTEURS = [2, 8, 14, 18, 15, 10, 6, 3, 0]; // PERSONNALISABLE : 0..20, voisins ±8
const pts = [[0, 0], [0, 150], [0, 300], [0, 420]]; // À GARDER : construction du tracé contrôlée par le studio
RAYONS.forEach((r, i) => {
  const a = THREE.MathUtils.degToRad(110 - 210 * i / (RAYONS.length - 1));
  pts.push([250 + r * Math.cos(a), 250 + r * Math.sin(a)]);
});
pts.push([110, -190], [0, -110]); // À GARDER : ligne droite et retour
const ptsPiste = pts.map(([x, z]) => new THREE.Vector3(x, 0, z));
const courbe = new THREE.CatmullRomCurve3(ptsPiste, true);
courbe.arcLengthDivisions = 2400;
const N = 800, LARGEUR = 24, longueurPiste = courbe.getLength();
const niveauxPiste = [0, 0, 0, 0, ...HAUTEURS, 0, 0];
function pointPiste(s) {
  const fraction = ((s % 1) + 1) % 1, u = courbe.getUtoTmapping(fraction);
  const segment = u * pts.length, i = Math.floor(segment), f = segment - i;
  const p = courbe.getPoint(u);
  p.y = THREE.MathUtils.lerp(niveauxPiste[i], niveauxPiste[(i + 1) % pts.length], f * f * (3 - 2 * f));
  return p;
}
function tangentePiste(s) { return pointPiste(s + 0.0002).sub(pointPiste(s - 0.0002)).normalize(); }
function courburePiste(s) {
  return tangentePiste(s - 0.003).angleTo(tangentePiste(s + 0.003)) / (0.006 * longueurPiste);
}
const echant = Array.from({ length: N + 1 }, (_, i) => pointPiste(i / N));
function prochePiste(x, z) { // À GARDER : projection sur les segments, sans marches de hauteur
  let d2 = Infinity, meilleurPoint = null, s = 0;
  for (let i = 0; i < N; i++) {
    const a = echant[i], b = echant[i + 1], dx = b.x - a.x, dz = b.z - a.z;
    const f = THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz), 0, 1);
    const px = a.x + f * dx, pz = a.z + f * dz, d = (x - px) ** 2 + (z - pz) ** 2;
    if (d < d2) { d2 = d; s = (i + f) / N; meilleurPoint = new THREE.Vector3(px, THREE.MathUtils.lerp(a.y, b.y, f), pz); }
  }
  return { s: s % 1, distance: Math.sqrt(d2), point: meilleurPoint };
}
// À GARDER : rubans de la bibliothèque (profil transversal, trajectoire de course et gomme calculées depuis la courbure).
const rubanPiste = RESSOURCES.creerRubansPiste({ echant, N, longueurPiste, tangentePiste });
// PERSONNALISABLE : noms du catalogue ; À GARDER : cartes couleur, normale et ORM photographiques.
const [pbrRoute,pbrHerbe,pbrGravier,pbrTerre] = await preparer(Promise.all([
  RESSOURCES.chargerTexturePBR('asphalte_piste',{pleineResolution:true}), // À GARDER : asphalte photo 2K
  RESSOURCES.chargerTexturePBR('herbe',{repetition:[14,4]}),
  RESSOURCES.chargerTexturePBR('gravier',{repetition:[4,4]}),
  RESSOURCES.chargerTexturePBR('terre',{repetition:[8,4]})]));
const asphalte = pbrRoute.map, herbeTexture = pbrHerbe.map, gravierTexture = pbrGravier.map;
// À GARDER : route réaliste de la bibliothèque (asphalte deux échelles, trajectoire gommée, taches, raccords, fissures,
// vibreurs et peinture en relief, accotements fondus, filtrage anisotrope maximal) ; contrôlée par les sondes.
const matRoute = RESSOURCES.creerMateriauRoute(renderer,pbrRoute);
const matVibreur = RESSOURCES.creerMateriauRoute(renderer,pbrRoute,{type:'vibreur'});
const matLigne = RESSOURCES.creerMateriauRoute(renderer,pbrRoute,{type:'peinture'});
const matAccotement = RESSOURCES.creerMateriauRoute(renderer,pbrGravier,{type:'accotement',sols:{gravier:pbrGravier,terre:pbrTerre,herbe:pbrHerbe}});
const matHerbe = new THREE.MeshStandardMaterial({...pbrHerbe,color:0x7b9660,roughness:1,side:THREE.DoubleSide});
const matGravier = new THREE.MeshStandardMaterial({...pbrGravier,color:0xbdb6a5,roughness:1,side:THREE.DoubleSide});
const matTerre = new THREE.MeshStandardMaterial({...pbrTerre,color:0x9d917b,roughness:1,side:THREE.DoubleSide});
function ajouterRoute(g, mat) { const m = new THREE.Mesh(g, mat); m.receiveShadow = true; scene.add(m); return m; }
scene.remove(repereSocle, baliseSocle, solSocle);
for (const cote of [-1,1]) ajouterRoute(rubanPiste(cote*22.5, 11.5, -0.045), matHerbe); // À GARDER : herbe de 11 à 34 m sous l'accotement (la voiture sortie de piste reste posée), jamais sous la chaussée : aucune surface à 6 cm sous l'asphalte, donc aucune plaque d'herbe au loin
ajouterRoute(rubanPiste(0, LARGEUR / 2, 0.02), matRoute);
// Accotements : gravier puis terre puis herbe depuis le vibreur, bords bruités et fondus (aucun bord net).
for (const cote of [-1,1]) ajouterRoute(rubanPiste(cote*16.7,3.4,-.02,null,0,N,[[-1,0],[1,0]],u=>cote>0?(u+1)/2:(1-u)/2),matAccotement);
function hauteurTerrain(x,z) {
  const p = prochePiste(x,z), d = THREE.MathUtils.smoothstep(p.distance, 28, 120);
  const vagues = -2 + 5*Math.sin(x*.009)*Math.cos(z*.012) + 2*Math.sin(x*.025+z*.014);
  return THREE.MathUtils.lerp(p.point.y - .24, vagues, d);
}
// À GARDER : relief à grille fine (6 m) sous tout le circuit, large (47 m) au loin. Avec une grille de 47 m partout,
// des triangles tendus entre un point au niveau de la route et un point du relief 40 m plus loin passaient au-dessus
// de la chaussée (plaques d'herbe sur la route) ; à 6 m, tout triangle qui touche la route la suit 24 cm dessous.
const reliefTerrain = (() => {
  const b = [Infinity, -Infinity, Infinity, -Infinity];
  for (const p of echant) { b[0] = Math.min(b[0], p.x); b[1] = Math.max(b[1], p.x); b[2] = Math.min(b[2], p.z); b[3] = Math.max(b[3], p.z); }
  const axe = (min, max) => { const a = [];
    for (let v = -1700; v < min - 130; v += 47.2) a.push(v);
    for (let v = Math.max(-1700, min - 130); v < Math.min(1700, max + 130); v += 6) a.push(v);
    for (let v = Math.min(1700, max + 130); v < 1700; v += 47.2) a.push(v);
    a.push(1700); return a.filter((v, i) => i === 0 || v - a[i - 1] > 1); };
  const xs = axe(b[0], b[1]), zs = axe(b[2], b[3]), nx = xs.length, pos = [], uv = [], idx = [];
  for (const z of zs) for (const x of xs) { pos.push(x, 0, z); uv.push((x + 1700) / 3400, (1700 - z) / 3400); }
  for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i, c = a + nx; idx.push(a, c, a + 1, a + 1, c, c + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
})();
const posTerrain = reliefTerrain.attributes.position, couleursTerrain = [];
for (let i=0;i<posTerrain.count;i++) {
  const x=posTerrain.getX(i), z=posTerrain.getZ(i); posTerrain.setY(i,hauteurTerrain(x,z));
  const c=new THREE.Color().setHSL(.225+Math.sin(x*.02)*.018,.24,.24+Math.sin(x*.01)*Math.cos(z*.015)*.045);
  couleursTerrain.push(c.r,c.g,c.b);
}
reliefTerrain.setAttribute('color',new THREE.Float32BufferAttribute(couleursTerrain,3)); reliefTerrain.computeVertexNormals();
const materiauTerrain = await preparer(RESSOURCES.creerMateriauTerrain({altitudeNeige:350})); // PERSONNALISABLE : 250 m minimum
ajouterRoute(reliefTerrain,materiauTerrain);
const matRail = new THREE.MeshStandardMaterial({color:0xaab2b4,metalness:.78,roughness:.37});
for (const cote of [-1,1]) {
  ajouterRoute(rubanPiste(cote*12.65,.65,.06,null,0,N,[[-1,0],[-.55,.04],[.55,.04],[1,0]]),matVibreur); // vibreur bombé
  ajouterRoute(rubanPiste(cote*11.65,.10,.026,null,0,N,[[-1,0],[-.8,.004],[.8,.004],[1,0]]),matLigne); // peinture épaisse
  // Bacs à gravier aux grands virages, sous les barrières mais hors de la trajectoire.
  for (const [debut,fin] of [[155,230],[330,425],[540,620]])
    ajouterRoute(rubanPiste(cote*22,7,-.095,null,debut,fin),matGravier);
  const nb=400, pose=new THREE.Object3D();
  const rails = new THREE.InstancedMesh(new THREE.BoxGeometry(.22,.32,longueurPiste/nb+0.1),matRail,nb*2);
  const poteaux = new THREE.InstancedMesh(new THREE.BoxGeometry(.2,1.1,.18),matRail,nb);
  for(let i=0;i<nb;i++) {
    const s=i/nb,p=pointPiste(s),t=tangentePiste(s);
    pose.position.set(p.x+cote*t.z*18,p.y+.56,p.z-cote*t.x*18);
    pose.rotation.set(-Math.asin(t.y),Math.atan2(t.x,t.z),0);pose.updateMatrix();poteaux.setMatrixAt(i,pose.matrix);
    for(let j=0;j<2;j++){pose.position.y=p.y+.54+j*.38;pose.updateMatrix();rails.setMatrixAt(i*2+j,pose.matrix);}
  }
  rails.userData.infrastructure=poteaux.userData.infrastructure=true;
  rails.castShadow=true; rails.receiveShadow=true; scene.add(rails,poteaux);
}
const textureDamier = textureCanvas(512,128,g=>{
  for(let x=0;x<24;x++)for(let y=0;y<4;y++){g.fillStyle=(x+y)%2?'#101820':'#f3f1e1';g.fillRect(x*512/24,y*32,512/24+1,32);}
});
const damierDepart = new THREE.Mesh(new THREE.PlaneGeometry(24,3),new THREE.MeshStandardMaterial({map:textureDamier,roughness:.8}));
damierDepart.rotation.x=-Math.PI/2;damierDepart.position.set(0,.055,4);damierDepart.receiveShadow=true;scene.add(damierDepart);
// Marques de grille, portique et panneaux lisibles sans police ni image externe.
const marquesGrille = new THREE.Group();scene.add(marquesGrille);
for(let i=0;i<8;i++)for(const dx of [-1.4,1.4]){
  const m = new THREE.Mesh(new THREE.PlaneGeometry(.1,3.8),matLigne);m.rotation.x=-Math.PI/2;
  m.position.set((i%2? -3.2:3.2)+dx,.055,12+Math.floor(i/2)*10);marquesGrille.add(m);
}
RESSOURCES.fusionnerMaillages(marquesGrille);marquesGrille.children[0].castShadow=false; // À GARDER : un seul lot de grille.
const TEXTE_PANNEAUX = ['CLUB / 220','COLS & ASPHALTE','R9700  /  RACING']; // PERSONNALISABLE
const panneauxCircuit = TEXTE_PANNEAUX.map((texte,i)=>textureCanvas(1024,128,g=>{
  g.fillStyle=i%2?'#d6aa48':'#122b38';g.fillRect(0,0,1024,128);g.fillStyle=i%2?'#122b38':'#f1e6ca';
  g.font='bold 60px sans-serif';g.textAlign='center';g.textBaseline='middle';g.fillText(texte,512,64,900);
}));
function panneauCircuit(x,y,z,largeur,angle=0,numero=0) {
  const groupe=new THREE.Group();groupe.position.set(x,y,z);groupe.rotation.y=angle;
  for(const cote of [-1,1]) {
    const m=new THREE.Mesh(new THREE.PlaneGeometry(largeur,largeur/8),new THREE.MeshStandardMaterial({map:panneauxCircuit[numero%3],roughness:.6}));
    m.position.z=cote*.09;m.rotation.y=cote<0?Math.PI:0;groupe.add(m);
  }
  scene.add(groupe);return groupe;
}
const arche = new THREE.Group(), matArche = new THREE.MeshStandardMaterial({color:0x283c47,metalness:.7,roughness:.4});
for(const x of [-15,15]){
  const pilier=new THREE.Mesh(new THREE.BoxGeometry(.75,8,.75),matArche);pilier.position.set(x,4,7);pilier.castShadow=true;arche.add(pilier);
}
const traverseArche=new THREE.Mesh(new THREE.BoxGeometry(31,.4,1.3),matArche);traverseArche.position.set(0,7.8,7);arche.add(traverseArche);scene.add(arche);
panneauCircuit(0,9.1,7,24,0,0); // À GARDER : bas du panneau au-dessus de la traverse (8 m).
const feuxDepart=[];
for(let i=0;i<5;i++){
  const m=new THREE.Mesh(new THREE.SphereGeometry(.22,12,8),new THREE.MeshStandardMaterial({color:0x201510,emissive:0xff2108,emissiveIntensity:2}));
  m.position.set((i-2)*.85,6.5,6.5);scene.add(m);feuxDepart.push(m);
}
for(let i=0;i<12;i++) {
  const s=.06+i*.075,p=pointPiste(s),t=tangentePiste(s);
  panneauCircuit(p.x+t.z*18.5,p.y+2.7,p.z-t.x*18.5,9,Math.atan2(t.x,t.z)+Math.PI/2,i);
}
chaqueImage(()=>{
  for(const m of feuxDepart){m.material.emissive.set(J.phase==='course'?0x38ff83:0xff2308);m.material.emissiveIntensity=J.phase==='decompte'?4:1.5;}
},60);
Object.assign(J.etat, { longueurPiste, denivele: Math.max(...HAUTEURS) - Math.min(...HAUTEURS, 0) });
camera.position.set(24, 12, -28); camera.lookAt(0, 0, 60);

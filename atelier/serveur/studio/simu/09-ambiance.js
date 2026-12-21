// Paysage alpin : relief PBR, milliers de modèles photographiés, tapis végétal, stands et public.
// Expose phares ; état : heure (0..24), meteo ; debug : reglerHeure(h|null) pour observer le cycle.
// Le cycle choisit les HDRI du socle ; ses planchers restent actifs la nuit, phares et feux stop inclus.
const DUREE_JOUR = 14400; // À GARDER >= 14 400 s : 1 min de jeu toutes les 10 s, une course de 5 min garde sa lumière
const HEURE_DEPART = 14.8; // PERSONNALISABLE : jour 8–16,5 ; coucher du soleil doré : 17,3 (doré jusqu'à 17,8, nuit dès 18,2) ; nuit 19–5 (NUIT_AU_DEPART impose 22)
const ALTITUDE_NEIGE = 310; // PERSONNALISABLE : 250 m minimum (sinon neige dans la vallée), modulée par les ravines
const poseDecor = new THREE.Object3D(), couleurDecor = new THREE.Color();
function bruitDecor(x,z) { return Math.sin(x*.013+Math.cos(z*.017))*Math.cos(z*.018-x*.004); }
// Trois couronnes de relief : crêtes irrégulières, ravines, roche et neige, sans cônes.
for(let plan=0;plan<3;plan++) {
  const v=[],c=[],idx=[],nb=256,rangs=38,base=850+plan*520;
  const roche=new THREE.Color(0x6a6057),alpage=new THREE.Color(0x536f3d),neigePure=new THREE.Color(0xe1e6e5);
  for(let j=0;j<=rangs;j++)for(let i=0;i<=nb;i++) {
    const a=i/nb*Math.PI*2, f=j/rangs, r=base+f*420;
    const cr=0.72+.24*Math.sin(a*7+plan)+.14*Math.cos(a*13-2*plan)+.09*Math.sin(a*29);
    const h=Math.pow(Math.sin(f*Math.PI),.8)*(270+plan*210)*cr;
    const x=250+Math.cos(a)*r,z=180+Math.sin(a)*r;
    const y=h+Math.sin(a*43+f*19)*h*.075+Math.sin(a*97+f*57)*h*.025-12;v.push(x,y,z);
    const bruit=bruitDecor(x,z),neige=THREE.MathUtils.smoothstep(y+bruit*32,ALTITUDE_NEIGE-15,ALTITUDE_NEIGE+22);
    const teinte=alpage.clone().lerp(roche,THREE.MathUtils.smoothstep(y+bruit*28,35,170));
    teinte.multiplyScalar(.72+.20*Math.sin(a*31+f*17)+.12*Math.sin(a*67-f*27));
    teinte.lerp(neigePure,neige*.96);c.push(teinte.r,teinte.g,teinte.b);
    if(i<nb&&j<rangs){const k=j*(nb+1)+i;idx.push(k,k+1,k+nb+1,k+1,k+nb+2,k+nb+1);}
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(c,3));g.setIndex(idx);g.computeVertexNormals();
  const m=new THREE.Mesh(g,materiauTerrain);scene.add(m);
}
// PERSONNALISABLE : espèces et densités ; À GARDER : >= 7 500 arbres hauts de 19 à 29 m (échelles ci-dessous : lisière
// épaisse, bois et pentes boisées vus de la piste) et >= 52 000 petites plantes ; la bibliothèque remonte toute demande plus faible.
const ESPECES_FORET = [['sapin_grand',2600],['sapin',1700],['feuillu',1200],['jacaranda',1400],['pin',600],
  ['herbe_haute_hd',42000],['herbe_fine',16000],['pissenlit',2500],['buisson_1_hd',900],['fougere_hd',900],['ortie',1500],
  ['rocher_1',120],['rocher_mousse',140],['rocher_namaqualand',90],['rocher_mousse_2',90],['pierre_1',500]];
const catalogueDecor = await RESSOURCES.chargerCatalogue();
function placerVegetation(i,alea,nom) {
  const type = catalogueDecor.modeles[nom].type, arbre = type === 'arbre';
  if(arbre && i%5===0){
    const a=alea()*Math.PI*2,r=875+alea()*200,f=(r-850)/420;
    const h=Math.pow(Math.sin(f*Math.PI),.8)*270*(.72+.24*Math.sin(a*7)+.14*Math.cos(a*13)+.09*Math.sin(a*29));
    const y=h+Math.sin(a*43+f*19)*h*.075+Math.sin(a*97+f*57)*h*.025-12;
    return {x:250+Math.cos(a)*r,z:180+Math.sin(a)*r,y,echelle:nom==='pin'?15+alea()*6:nom==='jacaranda'?1+alea()*.5:nom==='sapin_grand'?1.05+alea()*.45:nom==='feuillu'?4.2+alea()*1.8:2.2+alea()*1};
  }
  for (let essai=0;essai<16;essai++) {
    const s=alea(),p=pointPiste(s),t=tangentePiste(s),cote=alea()<.5?-1:1;
    // Tapis continu dans les 50 m, puis lisières, bois et bosquets sur les pentes.
    const distance=arbre ? 29+Math.pow(alea(),1.8)*380 : 14+Math.pow(alea(),2.4)*65;
    const x=p.x+t.z*cote*distance,z=p.z-t.x*cote*distance;
    if(z>-25&&z<155&&((x<-24&&x>-54)||(x>28&&x<49)))continue;
    if(prochePiste(x,z).distance < (arbre?27:13.6))continue;
    return {x,z,y:hauteurTerrain(x,z),rotation:alea()*Math.PI*2,
      echelle:arbre ? (nom==='pin'?15+alea()*6:nom==='jacaranda'?1+alea()*.5:nom==='sapin_grand'?1.05+alea()*.45:nom==='feuillu'?4.2+alea()*1.8:2.2+alea()*1) : nom==='herbe_haute_hd'||nom==='pissenlit' ? 4.5+alea()*3 : type==='herbe' ? 2.2+alea()*1.5 : nom==='rocher_1'?3+alea()*5:nom==='pierre_1'?2+alea()*5:nom==='herbe_haute_hd'||nom==='ortie'||nom==='pissenlit'?4+alea()*3:.65+alea()*.9};
  }
  return null;
}
const foret = await preparer(RESSOURCES.creerForet(scene,camera,{graine:9700,tailleCellule:32,distanceMax:1900,
  especes:ESPECES_FORET.map(([nom,nombre])=>({nom,nombre,
    distances:catalogueDecor.modeles[nom].type==='arbre'?[22,85]:catalogueDecor.modeles[nom].type==='herbe'?[6,28]:[16,75]})),
  placement:placerVegetation})); // À GARDER : GLB, instanciation, LOD et imposteurs, aucun cône/arbre primitif.
const batimentsDecor = new THREE.Group(); scene.add(batimentsDecor);
function batiment(w,h,l,x,y,z,mat) {
  const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,l),mat);m.position.set(x,y,z);
  m.castShadow=true;m.receiveShadow=true;batimentsDecor.add(m);return m;
}
const betonDecor=new THREE.MeshStandardMaterial({color:0x9c9f95,roughness:.87});
const acierDecor=new THREE.MeshStandardMaterial({color:0x29434d,metalness:.65,roughness:.4});
const toitDecor=new THREE.MeshStandardMaterial({color:0xd7d0b6,metalness:.25,roughness:.54});
// Tribune à gradins, public en une seule instance, abri et charpente.
for(let i=0;i<7;i++)batiment(2.6,1+i*.8,76,-29-i*2.5,(1+i*.8)/2,96,betonDecor);
batiment(22,.35,80,-36,10.4,96,toitDecor);
for(const z of [59,82,107,132])batiment(.23,10,.23,-45,5,z,acierDecor);
const publicTribune=new THREE.InstancedMesh(new THREE.CapsuleGeometry(.2,.48,2,5),
  new THREE.MeshStandardMaterial({color:0xffffff,roughness:1}),350);
for(let i=0;i<350;i++) {
  const rang=Math.floor(i/50),place=i%50;
  poseDecor.position.set(-28.6-rang*2.5,1.75+rang*.8,60+place*1.45+(Math.random()-.5)*.3);
  poseDecor.rotation.set(0,1.57,0);poseDecor.scale.setScalar(.8+Math.random()*.3);poseDecor.updateMatrix();publicTribune.setMatrixAt(i,poseDecor.matrix);
  couleurDecor.setHSL(Math.random(),.25+Math.random()*.6,.25+Math.random()*.4);publicTribune.setColorAt(i,couleurDecor);
}
scene.add(publicTribune);
// Stands à façades vitrées, portes, bandeaux et toit en débord.
const vitrageStand=new THREE.MeshPhysicalMaterial({color:0x385868,metalness:.5,roughness:.19,clearcoat:1});
for(let i=0;i<5;i++) {
  batiment(12,6,16,38,3,48+i*19,betonDecor);batiment(14,.35,18,38,6.2,48+i*19,acierDecor);
  batiment(.08,1.4,13,31.94,4.9,48+i*19,vitrageStand);
  batiment(.12,2.7,10,31.9,1.5,48+i*19,acierDecor);
  panneauCircuit(31.8,3.6,48+i*19,12,-Math.PI/2,i);
}
// Les nuages et les étoiles sont photographiés dans les HDRI du socle.
const lampesRoute=[], ampoules=new THREE.MeshStandardMaterial({color:0xffe9b0,emissive:0xffbf63,emissiveIntensity:0});
for(let i=0;i<18;i++){
  const p=pointPiste(i/18),t=tangentePiste(i/18),x=p.x+t.z*17.2,z=p.z-t.x*17.2;
  batiment(.17,7,.17,x,p.y+3.5,z,acierDecor);batiment(1.6,.16,.5,x-.65*t.z,p.y+7,z+.65*t.x,ampoules);
  const halo=new THREE.Sprite(new THREE.SpriteMaterial({map:haloCanvas(),color:0xffc26d,transparent:true,
    blending:THREE.AdditiveBlending,depthWrite:false,opacity:0}));
  halo.position.set(x-.65*t.z,p.y+6.8,z+.65*t.x);halo.scale.set(3,3,1);scene.add(halo);lampesRoute.push(halo);
}
fusionnerVoiture(batimentsDecor); // À GARDER : tous les stands et lampadaires en cinq lots.
const phares=[];
const lueursPhares=[],textureLueurPhare=haloCanvas();
for(const auto of [voiture,...(typeof adversaires==='undefined'?[]:adversaires.map(a=>a.voiture))])for(const cote of [-1,1]) {
  const lueur=new THREE.Sprite(new THREE.SpriteMaterial({map:textureLueurPhare,color:0xadd9ff,transparent:true,
    blending:THREE.AdditiveBlending,depthWrite:false,opacity:0}));
  lueur.position.set(cote*.69,.68,2.38);lueur.scale.set(.52,.32,1);auto.add(lueur);lueursPhares.push(lueur);
}
for(const x of [-.72,.72]){
  const phare=new THREE.SpotLight(0xd6eaff,0,95,.32,.6,1),cible=new THREE.Object3D();
  phare.position.set(x,.73,2.35);cible.position.set(x,-1.5,55);voiture.add(phare,cible);phare.target=cible;phares.push(phare);
}
const METEO_PLUIE = 0; // PERSONNALISABLE : 0 temps sec, 0..1 pluie (route mouillée, flaques, ciel couvert)
let pluieFixe=null; const pluieDecor=RESSOURCES.creerPluie(scene); // À GARDER
J.debug.reglerPluie=v=>{pluieFixe=v===null?null:Number(v);};
const DERIVE_HEURE_MAX = 0.5; // À GARDER : l'heure avance d'une demi-heure au plus depuis le chargement ou le départ de la course
let origineHeure=0,phaseHeure=null;
let heureFixe=null;
J.debug.reglerHeure=h=>{heureFixe=h===null?null:((Number(h)%24)+24)%24;};
const directionSoleil=new THREE.Vector3();J.etat.meteo=METEO_PLUIE>0?'pluie':'clair';
chaqueImage(()=>{
  if(J.phase!==phaseHeure){if(J.phase==='menu'||((J.phase==='decompte'||J.phase==='course')&&phaseHeure!=='decompte'))origineHeure=J.temps;phaseHeure=J.phase;} // À GARDER : menu et chaque course repartent à HEURE_DEPART
  const heure=heureFixe??((NUIT_AU_DEPART?22:HEURE_DEPART)+Math.min(DERIVE_HEURE_MAX,(J.temps-origineHeure)*24/DUREE_JOUR))%24,angle=(heure-6)/24*Math.PI*2; // À GARDER : page ouverte des heures = jamais la nuit
  const jour=THREE.MathUtils.smoothstep(Math.sin(angle),-.12,.45),nuit=1-jour;
  const pluie=pluieFixe??METEO_PLUIE;J.pluie=pluie;RESSOURCES.reglerPluieMonde(pluie);pluieDecor.actualiser(J.camera,J.temps,pluie);postTraitement.regler({pluie}); // À GARDER
  directionSoleil.set(Math.cos(angle)*.8,Math.sin(angle),.32).normalize();reglerCiel(jour,directionSoleil);
  scene.fog.near=480+jour*80;scene.fog.far=4200+jour*1600;
  foret.actualiser(J.temps,false,J.camera);
  for (const a of [voiture,...(J.autosAdverses || [])]) RESSOURCES.reglerFeux(a,nuit,a===voiture&&entrees().frein>0);
  for(const p of phares){p.intensity=nuit*95;p.visible=nuit>.02;}
  RESSOURCES.reglerLueursPhares(lueursPhares,J.camera,nuit); // À GARDER
  ampoules.emissiveIntensity=nuit*4;
  for(const l of lampesRoute){l.material.opacity=nuit*.8;l.visible=nuit>.02;}
  J.etat.meteo=pluie>0?'pluie':'clair';
  // À GARDER : reglerCiel conserve exposition et lumières minimales ; une seule ombre soleil/lune.
  J.etat.heure=heure;
},60);

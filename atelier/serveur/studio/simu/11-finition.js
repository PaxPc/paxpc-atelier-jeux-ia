// Finition à budgets fixes : traces, fumée/poussière texturée, gravillons instanciés, mini-carte et FOV.
// État : traces (segments cumulés), minimap (bool), fumee/poussiere/gravillons (vivants), fov.
// Aucun crochet debug ; les effets dépendent du dérapage physique mesuré.
const MAX_FUMEE = 60; // PERSONNALISABLE : budget de la poussière hors piste
// À GARDER : traces de la bibliothèque sous chaque pneu (joueur et adversaires), bandes continues collées au sol,
// déposées seulement quand le pneu glisse, estompées lentement, fumée synchronisée ; budget fixe (tampon circulaire).
const tracesPneus = RESSOURCES.creerTracesPneus(scene, { max: 3600 });
const solTraces = (x, z) => { const p = prochePiste(x, z); return p.distance < 13.3 ? p.point.y + .02 : hauteurTerrain(x, z); };
const agesFumee = new Float32Array(MAX_FUMEE), fumee = new THREE.Group();
const typesFumee = new Uint8Array(MAX_FUMEE),vitessesFumee=new Float32Array(MAX_FUMEE*3);
const textureFumee = textureCanvas(128,128,g=>{
  for(let i=0;i<18;i++){
    const x=28+Math.random()*72,y=28+Math.random()*72,r=15+Math.random()*24;
    const d=g.createRadialGradient(x,y,0,x,y,r);d.addColorStop(0,'#e3e2d45c');d.addColorStop(1,'#d0d4cc00');
    g.fillStyle=d;g.fillRect(x-r,y-r,r*2,r*2);
  }
});
const particulesFumee = Array.from({length:MAX_FUMEE},()=>{
  const m=new THREE.Sprite(new THREE.SpriteMaterial({map:textureFumee,transparent:true,opacity:0,depthWrite:false,color:0xe4e3d9}));
  m.visible=false;fumee.add(m);return m;
});
scene.add(fumee);
const MAX_GRAVILLONS=32,agesGravillons=new Float32Array(MAX_GRAVILLONS),vitessesGravillons=new Float32Array(MAX_GRAVILLONS*3);
const positionsGravillons=new Float32Array(MAX_GRAVILLONS*3),poseGravillon=new THREE.Object3D();
const gravillons=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(.045,0),
  new THREE.MeshStandardMaterial({color:0xa89472,roughness:1}),MAX_GRAVILLONS);
gravillons.instanceMatrix.setUsage(THREE.DynamicDrawUsage);gravillons.frustumCulled=false;
poseGravillon.scale.setScalar(0);poseGravillon.updateMatrix();
for(let i=0;i<MAX_GRAVILLONS;i++)gravillons.setMatrixAt(i,poseGravillon.matrix);
scene.add(gravillons);
let indiceFumee = 0; const poseTrace = new THREE.Object3D();
let attentePoussiere=0,indiceGravillon=0;
function projeterPoussiere(position,cote) {
  const i=indiceFumee++%MAX_FUMEE,m=particulesFumee[i],v=J.etat.vitesse/3.6;
  m.position.copy(position);m.position.y+=.15;m.visible=true;m.material.color.set(0xc5ad7e);agesFumee[i]=1.2;typesFumee[i]=1;
  vitessesFumee.set([Math.cos(mouvement.cap)*cote*1.8-Math.sin(mouvement.cap)*v*.12,.6+Math.random(),
    -Math.sin(mouvement.cap)*cote*1.8-Math.cos(mouvement.cap)*v*.12],i*3);
  const j=indiceGravillon++%MAX_GRAVILLONS;agesGravillons[j]=.6;
  positionsGravillons.set([position.x,position.y+.14,position.z],j*3);
  vitessesGravillons.set([vitessesFumee[i*3]*2,1.5+Math.random()*2,vitessesFumee[i*3+2]*2],j*3);
}
const minimap = document.createElement('canvas');
minimap.id = 'minimap-simu'; minimap.width = 340; minimap.height = 260;
minimap.setAttribute('aria-label', 'Mini-carte du circuit et position des pilotes');
Object.assign(minimap.style, { position: 'fixed', left: '18px', bottom: '54px', width: '170px', height: '130px',
  borderRadius: '10px', background: '#10212ab8', pointerEvents: 'none' });
document.body.appendChild(minimap);
const dessinCarte = minimap.getContext('2d');
const limitesCarte = { x: Math.min(...echant.map(p => p.x)), z: Math.min(...echant.map(p => p.z)),
  largeur: Math.max(...echant.map(p => p.x)) - Math.min(...echant.map(p => p.x)),
  hauteur: Math.max(...echant.map(p => p.z)) - Math.min(...echant.map(p => p.z)) };
const echelleCarte = Math.min(292 / limitesCarte.largeur, 212 / limitesCarte.hauteur);
function surCarte(x, z) { return [24 + (x - limitesCarte.x) * echelleCarte, 236 - (z - limitesCarte.z) * echelleCarte]; }
J.etat.traces = 0; J.etat.minimap = true;
chaqueImage(dt => {
  const commande = entrees();
  if (J.etat.horsPiste) voiture.userData.salete.value = Math.min(1, voiture.userData.salete.value + dt * .09); // À GARDER : la carrosserie se salit hors piste
  const bilanTraces = tracesPneus.actualiser(dt, [
    { objet: voiture, freinMain: commande.freinMain, patinage: commande.accel > .8 && J.etat.rapport <= 2 && J.etat.vitesse < 45 && J.etat.regime > 5200 },
    ...adversaires.map(a => ({ objet: a.voiture }))], solTraces); // À GARDER
  attentePoussiere-=dt;
  if(J.etat.horsPiste&&J.etat.vitesse>18&&attentePoussiere<=0) {
    attentePoussiere=.055;
    for(const cote of [-1,1]) {
      poseTrace.position.set(voiture.position.x+Math.cos(mouvement.cap)*cote-Math.sin(mouvement.cap)*1.4,
        voiture.position.y+.04,voiture.position.z-Math.sin(mouvement.cap)*cote-Math.cos(mouvement.cap)*1.4);
      projeterPoussiere(poseTrace.position,cote);
    }
  }
  let vivantes = 0,poussieres=0,cailloux=0;
  for (let i = 0; i < MAX_FUMEE; i++) {
    if (agesFumee[i] > 0) {
      agesFumee[i] -= dt; const m=particulesFumee[i],vie=agesFumee[i]/1.2; vivantes++;
      const poussiere=typesFumee[i];poussieres+=poussiere;
      m.position.x+=dt*(poussiere?vitessesFumee[i*3]:.4);m.position.y+=dt*(poussiere?vitessesFumee[i*3+1]:1.4);
      m.position.z+=dt*(poussiere?vitessesFumee[i*3+2]:0);m.scale.setScalar(.5+(1-vie)*(poussiere?3.4:4.3));
      m.material.opacity = Math.sin(Math.max(0,vie)*Math.PI)*(poussiere?.80:.48);
      if (agesFumee[i] <= 0) m.visible=false;
    }
  }
  for(let i=0;i<MAX_GRAVILLONS;i++) {
    if(agesGravillons[i]<=0)continue;
    agesGravillons[i]-=dt;vitessesGravillons[i*3+1]-=9.81*dt;cailloux++;
    for(let j=0;j<3;j++)positionsGravillons[i*3+j]+=vitessesGravillons[i*3+j]*dt;
    poseGravillon.position.fromArray(positionsGravillons,i*3);poseGravillon.rotation.x+=dt*11;
    poseGravillon.scale.setScalar(agesGravillons[i]>0?1:0);poseGravillon.updateMatrix();gravillons.setMatrixAt(i,poseGravillon.matrix);
  }
  gravillons.instanceMatrix.needsUpdate=true;

  camera.fov = THREE.MathUtils.damp(camera.fov, FOV_REPOS + Math.min(10, J.etat.vitesse * 0.05), 3, dt); // À GARDER : la vitesse se sent par l'angle ; la poursuite compense la distance (taille de la voiture constante)
  camera.updateProjectionMatrix();
  dessinCarte.clearRect(0, 0, 340, 260); dessinCarte.strokeStyle = '#d1d7cb'; dessinCarte.lineWidth = 5;
  dessinCarte.beginPath();
  echant.forEach((p, i) => { const [x, y] = surCarte(p.x, p.z); if (i) dessinCarte.lineTo(x, y); else dessinCarte.moveTo(x, y); });
  dessinCarte.closePath(); dessinCarte.stroke();
  for (const a of [...adversaires.map(a => ({ p: a.voiture.position, couleur: '#d96c57' })), { p: voiture.position, couleur: '#ffd370' }]) {
    const [x, y] = surCarte(a.p.x, a.p.z); dessinCarte.fillStyle = a.couleur;
    dessinCarte.beginPath(); dessinCarte.arc(x, y, 6, 0, Math.PI * 2); dessinCarte.fill();
  }
  Object.assign(J.etat, { traces: bilanTraces.segments, fumeePneus: bilanTraces.fumee, minimap: true, fumee: vivantes, poussiere:poussieres,gravillons:cailloux,fov:camera.fov });
}, 70);

// Sons réels OGG uniquement : moteurs charge/levée, deux micros joueur, HRTF adversaires, effets et limiteur.
// État : son, frequenceMoteur, audioReel ; création du contexte au premier geste, PCM préchargé au démarrage.
// Expose contexteSon, moteurSon ; J.pauseSon coupe tout le mixage et suspend le contexte en pause.
const VOLUME_SON = .62; // PERSONNALISABLE : niveau général
const SONS_EFFETS = ['pneus_crissement_1','vent_montagne','choc_collision','moteur_demarrage','foule_stade']; // PERSONNALISABLE
const catalogueSon = await RESSOURCES.chargerCatalogue();
const nomsMoteur = Object.keys(catalogueSon.sons).filter(n=>n.startsWith('moteur_')&&n!=='moteur_demarrage');
await preparer(RESSOURCES.prechargerSons([...nomsMoteur,...SONS_EFFETS])); // À GARDER : chargement hors de la conduite.
let contexteSon = null, moteurSon = null, audioPret = null, mixageSon = null;
let moteursJoueur = [], moteursAdverses = [], effetsSon = {}, dernierImpactSon = -10;
J.etat.son = 'attente';
function effetReel(nom,{boucle=false,spatial=false,volume=0,position=[0,0,0]}={}) {
  const source=contexteSon.createBufferSource(),gain=contexteSon.createGain(),meta=catalogueSon.sons[nom];
  source.buffer=effetsSon[nom];source.loop=boucle;source.loopStart=meta.boucle_debut||0;source.loopEnd=meta.boucle_fin||source.buffer.duration;
  gain.gain.value=volume;source.connect(gain);
  if(spatial){const p=contexteSon.createPanner();p.panningModel='HRTF';p.distanceModel='inverse';p.refDistance=18;p.maxDistance=400;
    [p.positionX.value,p.positionY.value,p.positionZ.value]=position;gain.connect(p);p.connect(mixageSon);
  }else gain.connect(mixageSon);
  source.start(0,meta.boucle_debut||0);return {source,gain};
}
async function preparerAudioReel() {
  const compresseur=contexteSon.createDynamicsCompressor();
  Object.assign(compresseur.threshold,{value:-15});compresseur.knee.value=15;compresseur.ratio.value=5;
  compresseur.attack.value=.003;compresseur.release.value=.18;compresseur.connect(contexteSon.destination);
  mixageSon=contexteSon.createGain();mixageSon.gain.value=VOLUME_SON;mixageSon.connect(compresseur);
  const micros=await Promise.all(['echap','capot'].map(micro=>RESSOURCES.creerMoteur(contexteSon,{micro,destination:mixageSon,volume:0})));
  moteursJoueur=micros;moteurSon=micros[0];
  moteursAdverses=await Promise.all((typeof adversaires==='undefined'?[]:adversaires).map(()=>
    RESSOURCES.creerMoteur(contexteSon,{micro:'loin',spatial:true,destination:mixageSon,volume:.36})));
  await Promise.all(SONS_EFFETS.map(async n=>{effetsSon[n]=await RESSOURCES.chargerSon(n,contexteSon);}));
  effetsSon.pneus=effetReel('pneus_crissement_1',{boucle:true});effetsSon.vent=effetReel('vent_montagne',{boucle:true});
  effetsSon.foule=effetReel('foule_stade',{boucle:true,spatial:true,volume:.5,position:[-35,4,96]});
  effetReel('moteur_demarrage',{volume:.45});
  J.etat.audioReel={micros:['echap','capot'],couches:moteursJoueur[0].couches,adversairesHRTF:moteursAdverses.length,limiteur:true};
}
function activerSon() { // À GARDER : contexte créé dans le geste utilisateur, jamais pendant le chargement.
  try {
    if(!contexteSon){contexteSon=new AudioContext();audioPret=preparerAudioReel().catch(e=>{J.etat.son='indisponible';console.error(e);});}
    if(!J.etat.pauseRendu)contexteSon.resume().catch(()=>{});
  }catch(e){J.etat.son='indisponible';}
}
addEventListener('keydown',activerSon);addEventListener('pointerdown',activerSon);
J.pauseSon=pause=>{
  if(!contexteSon)return;
  if(mixageSon)mixageSon.gain.setTargetAtTime(pause?0:VOLUME_SON,contexteSon.currentTime,.015);
  (pause?contexteSon.suspend():contexteSon.resume()).catch(()=>{});
};
const avantSon=new THREE.Vector3(),hautSon=new THREE.Vector3(0,1,0);
chaqueImage(()=>{
  if(!contexteSon)return;J.etat.son=contexteSon.state;
  if(!effetsSon.pneus)return;
  const t=contexteSon.currentTime,c=entrees(),capot=J.etat.vue==='capot';
  moteursJoueur.forEach((m,i)=>{m.regler(J.etat.regime,c.accel);m.sortie.gain.setTargetAtTime((i===1)===capot?.72:0,t,.08);});
  (typeof adversaires==='undefined'?[]:adversaires).forEach((a,i)=>{
    const m=moteursAdverses[i];m.regler(1100+a.vitesse*85,a.vitesse>5?.75:.1);m.placer(a.voiture.position.x,a.voiture.position.y+.7,a.voiture.position.z);
  });
  const l=contexteSon.listener,p=J.camera.position;J.camera.getWorldDirection(avantSon);
  if(l.positionX){[l.positionX.value,l.positionY.value,l.positionZ.value]=[p.x,p.y,p.z];
    [l.forwardX.value,l.forwardY.value,l.forwardZ.value]=avantSon.toArray();[l.upX.value,l.upY.value,l.upZ.value]=hautSon.toArray();
  }else{l.setPosition(p.x,p.y,p.z);l.setOrientation(...avantSon.toArray(),0,1,0);}
  effetsSon.pneus.gain.gain.setTargetAtTime(J.etat.vitesse>20?Math.min(.5,Math.abs(J.etat.glisse)/55):0,t,.04);
  effetsSon.vent.gain.gain.setTargetAtTime(Math.min(.26,(J.etat.vitesse/220)**2*.26),t,.15);
  if(J.impact&&J.impact.temps>dernierImpactSon+.4&&J.impact.vitesse>2){dernierImpactSon=J.impact.temps;effetReel('choc_collision',{volume:Math.min(.7,J.impact.vitesse/28)});}
  J.etat.frequenceMoteur=J.etat.regime/30;
},90);

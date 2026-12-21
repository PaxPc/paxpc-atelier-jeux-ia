/** Extension additive de la pipeline locale : NodeIO, meshoptimizer, MASK/dilatation,
 * normalisation métrique, LOD0/LOD1. Aucune acquisition réseau ici. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import sharp from 'sharp';
import {NodeIO,getBounds,Logger} from '@gltf-transform/core';
import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import {prune,flatten,join,weld,dedup,transformPrimitive} from '@gltf-transform/functions';
import {MeshoptSimplifier} from 'meshoptimizer';
import {Matrix4} from 'three';
import {reduire} from './preparer_ressources.mjs';
import {dilaterAlpha} from './dilater_alpha.mjs';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const RAW=path.join(ROOT,'ressources-brutes'),OUT=path.join(ROOT,'lib/ressources');
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS);sharp.concurrency(4);
const sources=JSON.parse(await fs.readFile(path.join(RAW,'qualite/sources.json')));
const alpha=JSON.parse(await fs.readFile(path.join(RAW,'preparation/alpha/sources-qualite.json')));
const metaFile=path.join(RAW,'qualite/modeles.json');
export const choix=[
 ['sapin_grand','fir_tree_01','arbre',24000,3000,0],
 ['pin_grand','pine_tree_01','arbre',24000,3000,0],
 ['feuillu','tree_small_02','arbre',24000,3000,0],
 ['rocher_namaqualand','namaqualand_boulder_02','rocher',3000,750,0],
 ['pierre_1','stone_01','rocher',3000,750,0],
 ['rocher_mousse_2','rock_moss_set_01','rocher',3000,750,1],
 ['herbe_haute_hd','grass_medium_01','herbe',1500,375,0],
 ['ortie','nettle_plant','buisson',4000,1000,0],
 ['pissenlit','dandelion_01','herbe',1500,375,0],
 ['buisson_1_hd','shrub_02','buisson',4000,1000,0],
 ['fougere_hd','fern_02','buisson',4000,1000,0],
];
const tris=d=>d.getRoot().listMeshes().reduce((s,m)=>s+m.listPrimitives().reduce((a,p)=>a+p.getIndices().getCount()/3,0),0);
const file=async rel=>({fichier:rel,octets:(await fs.stat(path.join(OUT,rel))).size});
const dims=b=>b.max.map((v,i)=>+(v-b.min[i]).toFixed(5));
function apply(doc,M){for(const m of doc.getRoot().listMeshes())for(const p of m.listPrimitives())transformPrimitive(p,M.elements);}
function align(doc,scene,reference){const b=getBounds(scene),s=reference.max.map((v,i)=>(v-reference.min[i])/(b.max[i]-b.min[i]));const M=new Matrix4().makeScale(...s);M.setPosition(...reference.min.map((v,i)=>v-b.min[i]*s[i]));apply(doc,M);}
/** Les positions des millions d'aiguilles/feuilles du vrai modèle donnent les grappes.
 * Deux cartes croisées par grappe, portant un rameau de son propre atlas photographique.
 * La taille des cartes au LOD1 compense le nombre de grappes ; aucun cône procédural.
 * Identique au principe bouquets() puis densifier-coniferes, en un seul budget borné. */
function grappes(doc,p,points,lod,id){
 const small=id==='tree_small_02',step=small?(lod?.32:.12):(lod?.95:.34),max=lod?540:4400;
 const grid=new Map();
 for(let i=0;i<points.length;i+=3){const x=points[i],y=points[i+1],z=points[i+2],key=[Math.floor(x/step),Math.floor(y/step),Math.floor(z/step)].join(',');
  const b=grid.get(key);if(b){b[0]+=x;b[1]+=y;b[2]+=z;b[3]++;}else grid.set(key,[x,y,z,1]);}
 // Tri spatial : échantillonnage uniforme et déterministe dans toute la couronne.
 const cells=[...grid.values()].map(v=>[v[0]/v[3],v[1]/v[3],v[2]/v[3]]).sort((a,b)=>a[1]-b[1]||a[0]-b[0]||a[2]-b[2]);
 const count=Math.min(max,cells.length),pos=[],normal=[],uv=[],idx=[];
 const rect=small?[.61,.01,.86,.72]:id==='pine_tree_01'?[.015,.015,.25,.45]:[.62,.02,.99,.41];
 const width=small?(lod?.58:.24):(lod?1.8:.74),height=small?(lod?.74:.32):(lod?2.1:.94);
 for(let k=0;k<count;k++)for(let plane=0;plane<2;plane++){
  const [x,y,z]=cells[Math.floor((k+.5)*cells.length/count)],a=k*2.3999632297+plane*Math.PI/2;
  // Inclinaisons des vrais rameaux : casser les rangées verticales des cartes.
  // La graine dépend de la grappe ; les deux nappes gardent leur orientation croisée.
  const tilt=Math.sin(k*12.9898)*1.15,roll=Math.sin(k*7.233)*.75,scale=.75+.5*(.5+.5*Math.sin(k*4.123));
  const up=[Math.sin(a)*Math.sin(tilt),Math.cos(tilt),Math.cos(a)*Math.sin(tilt)];
  const r0=[Math.cos(a),0,-Math.sin(a)];
  const right=r0.map((v,i)=>v*Math.cos(roll)+up[i]*Math.sin(roll));
  const vertical=up.map((v,i)=>v*Math.cos(roll)-r0[i]*Math.sin(roll));
  const n=[right[1]*vertical[2]-right[2]*vertical[1],right[2]*vertical[0]-right[0]*vertical[2],right[0]*vertical[1]-right[1]*vertical[0]],start=pos.length/3;
  for(const [sx,sy,u,v]of[[-1,-1,rect[0],rect[3]],[1,-1,rect[2],rect[3]],[-1,1,rect[0],rect[1]],[1,1,rect[2],rect[1]]]){
   pos.push(x+scale*(sx*width/2*right[0]+sy*height/2*vertical[0]),y+scale*(sx*width/2*right[1]+sy*height/2*vertical[1]),z+scale*(sx*width/2*right[2]+sy*height/2*vertical[2]));normal.push(...n);uv.push(u,v);}
  idx.push(start,start+1,start+2,start+2,start+1,start+3);
 }
 for(const sem of p.listSemantics())p.setAttribute(sem,null);
 const buffer=doc.getRoot().listBuffers()[0];
 for(const [sem,type,array]of[['POSITION','VEC3',new Float32Array(pos)],['NORMAL','VEC3',new Float32Array(normal)],['TEXCOORD_0','VEC2',new Float32Array(uv)]])p.setAttribute(sem,doc.createAccessor().setType(type).setArray(array).setBuffer(buffer));
 p.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(idx)).setBuffer(buffer));p.setExtras({bouquets_alpha:true,grappes:count});
}
async function modele([nom,id,type,budget0,budget1,variant]){
 const dir=path.join(RAW,'modeles',id),gltf=(await fs.readdir(dir)).find(p=>p.endsWith('.gltf'));
 const doc=await io.read(path.join(dir,gltf));doc.setLogger(new Logger(Logger.Verbosity.WARN));
 const scene=doc.getRoot().listScenes()[0],chosen=scene.listChildren()[variant];if(!chosen)throw Error('Variante absente '+nom);
 const variantName=chosen.getName();for(const n of scene.listChildren())if(n!==chosen)scene.removeChild(n);
 await doc.transform(prune({keepLeaves:false}),flatten());
 for(const n of scene.listChildren())if(n.getMesh()){for(const p of n.getMesh().listPrimitives())transformPrimitive(p,n.getWorldMatrix());n.setMatrix(new Matrix4().elements);}
 await doc.transform(join());
 for(const ext of doc.getRoot().listExtensionsUsed())if(ext.extensionName!=='KHR_texture_transform')ext.dispose();
 for(const m of doc.getRoot().listMaterials()){
  m.setMetallicFactor(0).setRoughnessFactor(1).setDoubleSided(true);
  const leaf=/leaves|twig/.test(m.getName())||['buisson','herbe'].includes(type);
  if(leaf){
   const mask=alpha.find(a=>a.id===id && (type!=='arbre'|| /twig|leaves/.test(a.carte)));if(!mask)throw Error('Masque absent '+id);
   const tex=m.getBaseColorTexture(),a=await sharp(path.join(ROOT,mask.fichier)).resize(1024,1024).greyscale().raw().toBuffer();
   // Séparer les opérations : sharp applique removeAlpha après joinChannel dans
   // une seule chaîne, ce qui supprimerait précisément le masque ajouté.
   const rgb=await sharp(tex.getImage()).resize(1024,1024).removeAlpha().png().toBuffer();
   const rgba=await sharp(rgb).joinChannel(a,{raw:{width:1024,height:1024,channels:1}}).png().toBuffer();
   const stats=await sharp(rgba).stats();if(stats.channels[3]?.min!==0||stats.channels[3]?.max!==255)throw Error('Alpha non découpé '+id);
   tex.setImage(await dilaterAlpha(rgba)).setMimeType('image/png').setURI('');m.setAlphaMode('MASK').setAlphaCutoff(.34);
  }else m.setAlphaMode('OPAQUE');
 }
 const b=getBounds(scene);apply(doc,new Matrix4().makeTranslation(-(b.min[0]+b.max[0])/2,-b.min[1],-(b.min[2]+b.max[2])/2));
 const ref=getBounds(scene),original=tris(doc);
 const leaf=type==='arbre'?doc.getRoot().listMeshes().flatMap(m=>m.listPrimitives()).find(p=>p.getMaterial().getAlphaMode()==='MASK'):null;
 const points=leaf?.getAttribute('POSITION').getArray().slice();
 const meta={nom,type,source:sources['modele:'+id],variante:variantName,triangles_originaux_variante:original,dimensions:dims(ref),pivot:'pied y=0, centre x/z ; échelle glTF en mètres',
  budgets_triangles:{LOD0:budget0,LOD1:budget1},feuillage:leaf?'Grappes spatiales mesurées sur le vrai modèle, rameaux de son atlas alpha en cartes croisées ; densité compensée au LOD1.':'Maillage photographique simplifié avec attributs ; alpha MASK double face.',usage:type==='arbre'?'LOD0 proche, LOD1 moyen, imposteur 8 vues loin.':'Instancier au bord de la piste ; masquer progressivement au loin.',lods:{},fichiers:[]};
 for(const lod of [0,1]){
  if(leaf)grappes(doc,leaf,points,lod,id);
  await doc.transform(prune({keepAttributes:true,keepIndices:true}),weld());
  await reduire(doc,lod?budget1:budget0);align(doc,scene,ref);
  for(const t of doc.getRoot().listTextures()){
   const hasAlpha=(await sharp(t.getImage()).metadata()).hasAlpha;
   const op=sharp(t.getImage()).resize(lod?512:1024,lod?512:1024,{fit:'inside',withoutEnlargement:true});
   t.setImage(await(hasAlpha?op.png({compressionLevel:9}):op.jpeg({quality:88,chromaSubsampling:'4:4:4'})).toBuffer()).setMimeType(hasAlpha?'image/png':'image/jpeg').setURI('');
  }
  if(lod)for(const m of doc.getRoot().listMaterials())if(m.getAlphaMode()==='MASK')m.setAlphaCutoff(.28);
  await doc.transform(dedup(),prune({keepAttributes:true,keepIndices:true}));
  const rel=`modeles/${nom}${lod?'_lod1':''}.glb`;await io.write(path.join(OUT,rel),doc);
  meta.lods['LOD'+lod]={...await file(rel),triangles:tris(doc),textures:lod?512:1024,primitives:doc.getRoot().listMeshes().reduce((s,m)=>s+m.listPrimitives().length,0),dimensions:dims(getBounds(scene))};meta.fichiers.push(await file(rel));
 }
 console.log(nom,original,'→',meta.lods.LOD0.triangles,'/',meta.lods.LOD1.triangles,meta.dimensions);return meta;
}
const args=process.argv.slice(2),selected=choix.filter(c=>!args.length||args.includes(c[0]));
const metas=await fs.readFile(metaFile,'utf8').then(JSON.parse).catch(()=>({}));
for(const c of selected){metas[c[0]]=await modele(c);await fs.writeFile(metaFile,JSON.stringify(metas,null,2)+'\n');}
// Les entrées restent en préparation jusqu'à inspection visuelle et génération des imposteurs.

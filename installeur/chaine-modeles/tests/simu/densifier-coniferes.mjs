/** Deux nappes de rameaux photographiés, un seul lot par matériau ; script idempotent. */
import fs from 'node:fs/promises';
import {NodeIO} from '../../outils/node_modules/@gltf-transform/core/dist/index.js';
import {ALL_EXTENSIONS} from '../../outils/node_modules/@gltf-transform/extensions/dist/index.js';
import {join,prune,transformPrimitive} from '../../outils/node_modules/@gltf-transform/functions/dist/index.js';
import {Matrix4} from '../../outils/node_modules/three/build/three.module.js';
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS),base='lib/ressources/',c=JSON.parse(await fs.readFile(base+'catalogue.json'));
for(const nom of ['sapin','pin'])for(const lod of ['LOD0','LOD1']){
  const meta=c.modeles[nom].lods[lod],file=base+meta.fichier,d=await io.read(file);
  if(!d.getRoot().getExtras().feuillageDense){
    for(const mesh of d.getRoot().listMeshes())for(const p of [...mesh.listPrimitives()])if(p.getMaterial().getAlphaMode()==='MASK'){
      const copie=p.clone();
      for(const sem of p.listSemantics()){const a=p.getAttribute(sem);copie.setAttribute(sem,a.clone().setArray(a.getArray().slice()));}
      if(p.getIndices())copie.setIndices(p.getIndices().clone().setArray(p.getIndices().getArray().slice()));
      const m=new Matrix4().makeRotationY(.42).scale({x:.94,y:.98,z:.94});transformPrimitive(copie,m.elements);
      mesh.addPrimitive(copie);p.getMaterial().setAlphaCutoff(.34);
    }
    await d.transform(join({keepNamed:false}),prune());d.getRoot().setExtras({...d.getRoot().getExtras(),feuillageDense:true});await io.write(file,d);
  }
  meta.triangles=d.getRoot().listMeshes().reduce((n,m)=>n+m.listPrimitives().reduce((a,p)=>a+p.getIndices().getCount()/3,0),0);
  meta.octets=(await fs.stat(file)).size;
  if(!c.modeles[nom].usage.includes('rameaux densifiés'))c.modeles[nom].usage+=' ; rameaux densifiés (deux nappes tournées, alphaTest .34).';
  console.log(nom,lod,meta.triangles,meta.octets);
}
await fs.writeFile(base+'catalogue.json',JSON.stringify(c,null,2)+'\n');

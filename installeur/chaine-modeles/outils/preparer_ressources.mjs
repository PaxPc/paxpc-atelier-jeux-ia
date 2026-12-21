/** Préparation déterministe, uniquement à partir des originaux locaux. Appelé par le script Python. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import {dilaterAlpha} from './dilater_alpha.mjs';
import { NodeIO, getBounds, Logger } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, flatten, join, prune, weld, compactPrimitive, transformPrimitive } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { Matrix4 } from 'three';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'ressources-brutes');
const OUT = path.join(ROOT, 'lib/ressources');
const PREP = path.join(RAW, 'preparation');
sharp.concurrency(4);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const ph = JSON.parse(await fs.readFile(path.join(RAW, 'sources-polyhaven.json')));
const alpha = JSON.parse(await fs.readFile(path.join(PREP, 'alpha/sources.json')));
export const choix = [
  ['sapin', 'fir_sapling_medium', 'arbre', 12000, 0],
  ['pin', 'pine_sapling_small', 'arbre', 12000, 1],
  ['jacaranda', 'jacaranda_tree', 'arbre', 12000, 0],
  ['arbre_ile', 'island_tree_02', 'arbre', 12000, 0],
  ['buisson_1', 'shrub_02', 'buisson', 2500, 0],
  ['buisson_2', 'shrub_03', 'buisson', 2500, 0],
  ['fougere', 'fern_02', 'buisson', 2500, 0],
  ['herbe_haute', 'grass_medium_01', 'herbe', 300, 4],
  ['herbe_fine', 'grass_medium_02', 'herbe', 300, 4],
  ['rocher_1', 'rock_07', 'rocher', 3000, 0],
  ['rocher_2', 'rock_09', 'rocher', 3000, 0],
  ['rocher_bloc', 'boulder_01', 'rocher', 3000, 0],
  ['rocher_mousse', 'rock_moss_set_01', 'rocher', 3000, 0],
];
const catalogue = { version: 1, base: '/lib/ressources/', unite: 'metre', three: '0.160.0', textures: {}, ciels: {}, modeles: {}, sons: {} };
const fichier = async rel => ({ fichier: rel, octets: (await fs.stat(path.join(OUT, rel))).size });
const writeJSON = (p, value) => fs.writeFile(p, JSON.stringify(value, null, 2) + '\n');
const tris = doc => doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().reduce((v, p) => v + p.getIndices().getCount() / 3, 0), 0);

async function addons() {
  const src = path.join(ROOT, 'outils/node_modules/three/examples/jsm');
  const dst = path.join(ROOT, 'lib/addons');
  const done = new Set();
  async function copy(rel) {
    rel = path.posix.normalize(rel);
    if (done.has(rel)) return;
    if (rel.startsWith('../')) throw new Error('Dépendance addon hors jsm : ' + rel);
    done.add(rel);
    const code = await fs.readFile(path.join(src, rel), 'utf8');
    await fs.mkdir(path.dirname(path.join(dst, rel)), { recursive: true });
    await fs.writeFile(path.join(dst, rel), code);
    for (const m of code.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:[^;]*?\sfrom\s*)?['"]([^'"]+)['"]/g)) {
      if (m[1].startsWith('.')) await copy(path.posix.join(path.posix.dirname(rel), m[1]));
      else if (m[1] !== 'three') throw new Error('Dépendance non locale : ' + m[1]);
    }
  }
  for (const rel of ['loaders/GLTFLoader.js', 'loaders/RGBELoader.js', 'postprocessing/EffectComposer.js', 'postprocessing/RenderPass.js', 'postprocessing/ShaderPass.js', 'postprocessing/OutputPass.js', 'postprocessing/UnrealBloomPass.js', 'postprocessing/GTAOPass.js', 'postprocessing/SMAAPass.js', 'shaders/FXAAShader.js', 'utils/BufferGeometryUtils.js']) await copy(rel);
  await fs.copyFile(path.join(ROOT, 'outils/node_modules/three/LICENSE'), path.join(dst, 'LICENSE-three.txt'));
  console.log('Addons r160 :', done.size, 'modules, aucune compression nécessitant un décodeur.');
}

async function textures() {
  const seams = {};
  for (const [key, source] of Object.entries(ph).filter(([key]) => key.startsWith('texture:'))) {
    const nom = key.split(':')[1], dir = path.join(OUT, 'textures', nom);
    await fs.mkdir(dir, { recursive: true });
    seams[nom] = {};
    for (const carte of ['couleur', 'normale']) {
      const image = sharp(path.join(RAW, 'textures', nom, carte + '.jpg')).resize(2048, 2048, { fit: 'fill' });
      await image.clone().jpeg({ quality: 88, chromaSubsampling: '4:4:4' }).toFile(path.join(dir, carte + '.jpg'));
      const { data, info } = await image.clone().removeAlpha().raw().toBuffer({ resolveWithObject: true });
      let edge = 0, interior = 0, n = 0;
      for (let i = 0; i < 2048; i++) for (let c = 0; c < info.channels; c++) {
        edge += Math.abs(data[(i * 2048) * info.channels + c] - data[(i * 2048 + 2047) * info.channels + c]);
        edge += Math.abs(data[i * info.channels + c] - data[(2047 * 2048 + i) * info.channels + c]);
        interior += Math.abs(data[(i * 2048 + 1023) * info.channels + c] - data[(i * 2048 + 1024) * info.channels + c]);
        interior += Math.abs(data[(1023 * 2048 + i) * info.channels + c] - data[(1024 * 2048 + i) * info.channels + c]);
        n += 2;
      }
      seams[nom][carte] = { ecart_bords_255: +(edge / n).toFixed(3), ecart_interieur_255: +(interior / n).toFixed(3) };
    }
    const ao = await sharp(path.join(RAW, 'textures', nom, 'ao.jpg')).resize(2048, 2048).greyscale().raw().toBuffer();
    const rough = await sharp(path.join(RAW, 'textures', nom, 'rugosite.jpg')).resize(2048, 2048).greyscale().raw().toBuffer();
    const orm = Buffer.alloc(2048 * 2048 * 3);
    for (let i = 0; i < ao.length; i++) { orm[3 * i] = ao[i]; orm[3 * i + 1] = rough[i]; }
    await sharp(orm, { raw: { width: 2048, height: 2048, channels: 3 } }).jpeg({ quality: 88, chromaSubsampling: '4:4:4' }).toFile(path.join(dir, 'orm.jpg'));
    catalogue.textures[nom] = { nom, type: 'texture', dimensions: [2048, 2048], espace_couleur: { couleur: 'sRGB', normale: 'lineaire OpenGL', orm: 'lineaire R=AO G=rugosite B=0 (avant JPEG)' }, tuilable: true, usage: 'Sol ou matériau PBR répétable ; repetition = nombre de tuiles par surface.', source, fichiers: await Promise.all(['couleur', 'normale', 'orm'].map(c => fichier(`textures/${nom}/${c}.jpg`))) };
  }
  await writeJSON(path.join(ROOT, 'tests/ressources/textures-coutures.json'), seams);
}

async function ciels() {
  await fs.mkdir(path.join(OUT, 'ciels'), { recursive: true });
  for (const nom of ['jour', 'coucher', 'nuit']) {
    const rel = `ciels/${nom}_4k.hdr`;
    await fs.copyFile(path.join(RAW, rel), path.join(OUT, rel));
    catalogue.ciels[nom] = { nom, type: 'ciel', dimensions: [4096, 2048], format: 'Radiance RGBE HDR 4K, décodé en float16 ; original conservé pour le fond, PMREM séparée pour environment.', usage: 'Un seul téléchargement ; fond non flouté, sans quantification JPEG. Environ 750 pixels source sur un champ de 66° : le détail angulaire reste celui du HDRI 4K.', source: ph['ciel:' + nom], fichiers: [await fichier(rel)] };
  }
}

// Le sapin source contient des centaines de milliers d'aiguilles disjointes.
// Un simple élagage des petites composantes donne un arbre dénudé. On regroupe
// ces positions en bouquets de cartes portant le véritable rameau alpha CC0.
function bouquets(doc, primitive, sourcePositions, lod,nom) {
  const jacaranda=nom==='jacaranda';
  const step=jacaranda?(lod?1.6:.8):(lod?.52:.29), max=lod?450:1800, buckets=new Map();
  for(let i=0;i<sourcePositions.length;i+=3){
    const x=sourcePositions[i],y=sourcePositions[i+1],z=sourcePositions[i+2];
    const key=[Math.floor(x/step),Math.floor(y/step),Math.floor(z/step)].join(',');
    if(!buckets.has(key))buckets.set(key,[x,y,z]);
  }
  const all=[...buckets.values()],chosen=[];
  for(let i=0;i<Math.min(max,all.length);i++)chosen.push(all[Math.floor(i*all.length/Math.min(max,all.length))]);
  const positions=[],normals=[],uvs=[],indices=[];
  const width=jacaranda?(lod?1.25:.65):(lod?.80:.44),height=jacaranda?(lod?.70:.36):(lod?1.10:.60);
  const rect=jacaranda?[.16,.01,.995,.48]:[.65,.03,.98,.40];
  for(let k=0;k<chosen.length;k++)for(let plane=0;plane<2;plane++){
    const [x,y,z]=chosen[k],angle=k*2.3999632297+plane*Math.PI/2;
    const right=[Math.cos(angle),0,-Math.sin(angle)], normal=[Math.sin(angle),0,Math.cos(angle)];
    const start=positions.length/3;
    // Rectangle supérieur droit de l'atlas source : rameau complet avec ses aiguilles.
    for(const [a,b,u,v]of[[-1,-1,rect[0],rect[3]],[1,-1,rect[2],rect[3]],[-1,1,rect[0],rect[1]],[1,1,rect[2],rect[1]]]){
      positions.push(x+a*width*.5*right[0],y+b*height*.5,z+a*width*.5*right[2]);normals.push(...normal);uvs.push(u,v);
    }
    indices.push(start,start+1,start+2,start+2,start+1,start+3);
  }
  for(const semantic of primitive.listSemantics())if(!['POSITION','NORMAL','TEXCOORD_0'].includes(semantic))primitive.setAttribute(semantic,null);
  primitive.setAttribute('POSITION',doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)));
  primitive.setAttribute('NORMAL',doc.createAccessor().setType('VEC3').setArray(new Float32Array(normals)));
  primitive.setAttribute('TEXCOORD_0',doc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)));
  primitive.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(indices)));
  primitive.setExtras({bouquets_alpha:true});
}

export async function reduire(doc, budget) {
  const prims = doc.getRoot().listMeshes().flatMap(m => m.listPrimitives());
  // Répartition sous-linéaire pour garder le tronc malgré les millions de faces du feuillage.
  budget -= prims.filter(p=>p.getExtras().bouquets_alpha).reduce((n,p)=>n+p.getIndices().getCount()/3,0);
  const weights = prims.map(p => p.getExtras().bouquets_alpha?0:Math.sqrt(p.getIndices().getCount()));
  const sum = weights.reduce((a, b) => a + b, 0);
  for (let k = 0; k < prims.length; k++) {
    const p = prims[k], pos = p.getAttribute('POSITION').getArray();
    if (p.getExtras().bouquets_alpha) continue;
    const indices = Uint32Array.from(p.getIndices().getArray());
    const target = Math.max(4, Math.floor(budget * weights[k] / sum));
    if (indices.length <= target * 3) continue;
    const uv = p.getAttribute('TEXCOORD_0')?.getArray(), norm = p.getAttribute('NORMAL')?.getArray();
    const attrs = new Float32Array(pos.length / 3 * 5);
    for (let i = 0; i < pos.length / 3; i++) {
      for (let a = 0; a < 3; a++) attrs[5 * i + a] = norm?.[3 * i + a] ?? 0;
      attrs[5 * i + 3] = uv?.[2 * i] ?? 0; attrs[5 * i + 4] = uv?.[2 * i + 1] ?? 0;
    }
    let [out, error] = MeshoptSimplifier.simplifyWithAttributes(indices, pos, 3, attrs, 5, [.1, .1, .1, .05, .05], null, target * 3, 1, ['Permissive', 'Prune']);
    if(!out.length)[out,error]=MeshoptSimplifier.simplifyWithAttributes(indices,pos,3,attrs,5,[.1,.1,.1,.05,.05],null,target*3,1,['Permissive']);
    if (out.length > target * 3) [out, error] = MeshoptSimplifier.simplifySloppy(indices, pos, 3, null, target * 3, 1);
    if (!out.length) throw new Error('Simplification vide : ' + p.getMaterial()?.getName());
    p.setIndices(doc.createAccessor().setType('SCALAR').setArray(out));
    compactPrimitive(p);
    p.setExtras({ erreur_meshopt_relative: error });
  }
  await doc.transform(prune({ keepAttributes: true, keepIndices: true, keepLeaves: false }));
  if (tris(doc) > budget + prims.filter(p=>p.getExtras().bouquets_alpha).reduce((n,p)=>n+p.getIndices().getCount()/3,0)) throw new Error('Budget dépassé : ' + tris(doc));
}

async function modeles() {
  await MeshoptSimplifier.ready;
  await fs.mkdir(path.join(OUT, 'modeles'), { recursive: true });
  for (const [nom, id, type, budget, variant] of choix) {
    const dir = path.join(RAW, 'modeles', id), filename = (await fs.readdir(dir)).find(x => x.endsWith('.gltf'));
    const doc = await io.read(path.join(dir, filename));
    doc.setLogger(new Logger(Logger.Verbosity.WARN));
    const scene = doc.getRoot().listScenes()[0], selected = scene.listChildren()[variant];
    const variantName = selected.getName();
    for (const n of scene.listChildren()) if (n !== selected) scene.removeChild(n);
    await doc.transform(prune({ keepLeaves: false }), flatten());
    for (const node of scene.listChildren()) {
      if (!node.getMesh()) continue;
      for (const p of node.getMesh().listPrimitives()) transformPrimitive(p, node.getWorldMatrix());
      node.setMatrix(new Matrix4().elements);
    }
    await doc.transform(join());
    // Matériaux Standard, pas de surcoût Physical pour les forêts.
    for (const ext of doc.getRoot().listExtensionsUsed()) if (ext.extensionName !== 'KHR_texture_transform') ext.dispose();
    for (const m of doc.getRoot().listMaterials()) {
      m.setMetallicFactor(0).setRoughnessFactor(1).setDoubleSided(true);
      const leaf = /leaves|twigs|twig/.test(m.getName()) || ['buisson', 'herbe'].includes(type);
      if (leaf) {
        m.setAlphaMode('MASK').setAlphaCutoff(.45);
        const mask = alpha.find(a => a.id === id);
        if (!mask) throw new Error('Masque alpha absent : ' + id);
        const tex = m.getBaseColorTexture();
        const a = await sharp(path.join(ROOT, mask.fichier)).resize(1024, 1024).greyscale().raw().toBuffer();
        const rgba = await sharp(tex.getImage()).resize(1024, 1024).joinChannel(a, { raw: { width: 1024, height: 1024, channels: 1 } }).png().toBuffer();
        tex.setImage(await dilaterAlpha(rgba)).setMimeType('image/png').setURI('');
      } else m.setAlphaMode('OPAQUE');
    }
    const b = getBounds(scene);
    const matrix = new Matrix4().makeTranslation(-(b.min[0] + b.max[0]) / 2, -b.min[1], -(b.min[2] + b.max[2]) / 2);
    // join a déjà appliqué toutes les matrices monde aux primitives et remis les nœuds à l'identité.
    for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) transformPrimitive(p, matrix.elements);
    await doc.transform(weld());
    const reference = getBounds(scene);
    const originalTris = tris(doc);
    let twig=null,twigPositions=null;
    if(['sapin','jacaranda'].includes(nom)){twig=doc.getRoot().listMeshes().flatMap(m=>m.listPrimitives()).find(p=>p.getMaterial().getName().endsWith(nom==='sapin'?'_twigs':'_leaves'));twigPositions=twig.getAttribute('POSITION').getArray().slice();bouquets(doc,twig,twigPositions,0,nom);}
    await reduire(doc, budget);
    const pivotBounds = reference;
    const dimensions = pivotBounds.max.map((v, i) => +(v - pivotBounds.min[i]).toFixed(5));
    const ent = { nom, type, source: ph['modele:' + id], variante: variantName, triangles_originaux_variante: originalTris, feuillage: ['sapin','jacaranda'].includes(nom)?'Regroupement spatial des aiguilles ou folioles en bouquets de cartes croisées utilisant le rameau alpha original ; densité compensée au LOD1.':'Simplification meshoptimizer avec préservation des attributs et élagage des petites composantes.', dimensions, pivot: 'pied y=0, centre x/z ; échelle glTF en mètres', usage: type === 'arbre' ? 'Instancier ; LOD0 proche, LOD1 moyen, atlas 8 vues loin.' : 'Instancier ; masquer progressivement au-delà de la distance utile.', lods: {} };
    // Même normalisation pour les deux LOD : pas de changement de pivot à la simplification.
    for (const lod of [0, 1]) {
      if(lod)for(const m of doc.getRoot().listMaterials())if(m.getAlphaMode()==='MASK')m.setAlphaCutoff(.30);
      if (lod) { if(twig)bouquets(doc,twig,twigPositions,1,nom); await reduire(doc, Math.floor(budget / 4)); }
      const current = getBounds(scene), scale = reference.max.map((v, i) => (v - reference.min[i]) / (current.max[i] - current.min[i]));
      const align = new Matrix4().makeScale(...scale);
      align.setPosition(...reference.min.map((v, i) => v - current.min[i] * scale[i]));
      for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) transformPrimitive(p, align.elements);
      for (const tex of doc.getRoot().listTextures()) {
        const hasAlpha = (await sharp(tex.getImage()).metadata()).hasAlpha;
        const op = sharp(tex.getImage()).resize(lod ? 512 : 1024, lod ? 512 : 1024, { fit: 'inside', withoutEnlargement: true });
        tex.setImage(await (hasAlpha ? op.png({ compressionLevel: 9 }) : op.jpeg({ quality: 88, chromaSubsampling: '4:4:4' })).toBuffer()).setMimeType(hasAlpha ? 'image/png' : 'image/jpeg').setURI('');
      }
      await doc.transform(dedup(), prune({ keepAttributes: true, keepIndices: true }));
      const rel = `modeles/${nom}${lod ? '_lod1' : ''}.glb`;
      await io.write(path.join(OUT, rel), doc);
      ent.lods['LOD' + lod] = { ...await fichier(rel), triangles: tris(doc), textures: lod ? 512 : 1024, primitives: doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives().length, 0), dimensions: getBounds(scene).max.map((v, i) => +(v - getBounds(scene).min[i]).toFixed(5)) };
    }
    catalogue.modeles[nom] = ent;
    console.log(nom, originalTris, '→', ent.lods.LOD0.triangles, '/', ent.lods.LOD1.triangles, 'triangles', dimensions.join(' × '), 'm');
  }
}
const phase = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ? (process.argv[2] ?? 'tout') : null;
if(phase==='modeles'){await modeles();const old=JSON.parse(await fs.readFile(path.join(PREP,'catalogue-geometrie.json')));old.modeles=catalogue.modeles;await writeJSON(path.join(PREP,'catalogue-geometrie.json'),old);}
else if (phase === 'tout') { await addons(); await textures(); await ciels(); await modeles(); await writeJSON(path.join(PREP, 'catalogue-geometrie.json'), catalogue); }

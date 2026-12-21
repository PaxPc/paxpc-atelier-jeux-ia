/**
 * Ressources locales CC0 + voitures CC-BY 4.0 créditées au catalogue — three.js r160 / Firefox.
 * Chargements, forêt, terrain et moteur async ; post-traitement et animation synchrones.
 * Importmap : {"three":"/lib/three.module.js","three/addons/":"/lib/addons/"}.
 * const pbr = await chargerTexturePBR('herbe', {repetition: [80,80]});
 * await chargerCiel('jour', renderer, scene);
 * const foret = await creerForet(scene, camera, {especes:[{nom:'sapin',nombre:5000}],
 *   placement:(i,alea,nom)=>({x:alea()*1000-500,z:alea()*1000-500,y:0})});
 * Voiture : await chargerVoiture(nom,{couleur}) ; clone des matériaux, quatre roues/pivots et dimensions réelles.
 * Rendu : creerPostTraitement(renderer,scene,camera), puis rendre(cameraActive), redimensionner(w,h).
 * Terrain : await creerMateriauTerrain({altitudeNeige}) ; shader herbe/terre/roche/neige selon pente/altitude.
 * Boucle : foret.actualiser(tempsSecondes,force=false,cameraActive=camera). placement retourne null pour exclure un emplacement (piste).
 * Les candidats refusés sont retirés, jamais déplacés sur la piste. echelle=1 respecte les mètres du catalogue.
 * const ctx = new AudioContext(); await ctx.resume(); const moteur=await creerMoteur(ctx,{micro:'echap'});
 * moteur.regler(3500,.8); moteur.placer(x,y,z); moteur.dispose(); // HRTF optionnel : {spatial:true}
 * Pour boucler un effet, utiliser sons[nom].boucle_debut / boucle_fin du catalogue (gardes Vorbis exclues).
 * Charger un effet : await chargerSon('choc_collision',ctx). Avec un autre ctx, le PCM est redécodé une fois.
 * Propriété des caches : ne pas dispose() les modèles/textures retournés. foret.dispose() libère ses seuls clones.
 * Compteurs : window.ressourcesChargees ; species.total = population, LOD* = instances soumises (transitions doubles).
 * Aucun CDN ni fetch distant : l'origine doit être le bouclage http(s)://127.x.x.x (aperçus de l'atelier sur 127.0.0.2/3), URL contrôlées par LoadingManager.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

export * from './pilotes.js';
export { creerCascadesSoleil } from './cinema.js';
import { creerChaineCinema } from './cinema.js';
const BASE = '/lib/ressources/';
const enApercu=new URLSearchParams(location.search).has('apercu');
const uniformesMonde={pluie:{value:0},vent:{value:0}}; // pluie 0..1 (route, ciel) ; temps du vent
export function reglerPluieMonde(v){uniformesMonde.pluie.value=THREE.MathUtils.clamp(v,0,1);}
const stats = globalThis.ressourcesChargees ??= {textures:0,modeles:0,sons:0,ciel:0,instances:{},octets:0};
const caches = {textures:new Map(), modeles:new Map(), ciels:new Map(), fichiers:new Map()};
const pmrems = new WeakMap(), audioCaches = new WeakMap(), fondsHDRI=new WeakSet(), refletsHDRI=new WeakSet();
let cataloguePromise, defaultAudio, resolutionTextures=2048;
export function configurerQualite({textures=2048}={}){resolutionTextures=textures===1024?1024:2048;}
function localURL(value) {
  if (value.startsWith('data:') || value.startsWith('blob:')) return value;
  const url = new URL(value, location.href);
  if (!/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(url.hostname) || !['http:','https:'].includes(url.protocol) || url.origin !== location.origin) throw new Error('Ressource hors de l’origine locale refusée : ' + url.href);
  return url.href;
}
const manager = new THREE.LoadingManager();manager.setURLModifier(localURL);
const textureLoader = new THREE.TextureLoader(manager), gltfLoader = new GLTFLoader(manager), hdrLoader = new RGBELoader(manager);
function memo(map,key,create) {if(!map.has(key))map.set(key,Promise.resolve().then(create).catch(e=>{map.delete(key);throw e;}));return map.get(key);}
async function bytes(rel){return memo(caches.fichiers,rel,async()=>{const r=await fetch(localURL(BASE+rel));if(!r.ok)throw new Error(`${rel} : HTTP ${r.status}`);const b=await r.arrayBuffer();stats.octets+=b.byteLength;return b;});}
export function chargerCatalogue(){return cataloguePromise??=bytes('catalogue.json').then(b=>globalThis.__catalogueLocal=JSON.parse(new TextDecoder().decode(b)));}
function entry(cat,kind,nom){const e=cat[kind][nom];if(!e)throw new Error(`${kind} inconnu : ${nom}`);return e;}
export async function chargerTexturePBR(nom,{repetition=1,pleineResolution=false}={}) {
  if(enApercu)pleineResolution=false;
  const rep=Array.isArray(repetition)?repetition:[repetition,repetition];
  if(rep.length!==2||rep.some(x=>!Number.isFinite(x)||x<=0))throw new Error('Répétition PBR invalide');
  return memo(caches.textures,JSON.stringify([nom,rep,pleineResolution]),async()=>{
    const cat=await chargerCatalogue(), e=entry(cat,'textures',nom);
    const all=await Promise.all(['couleur','normale','orm'].map(k=>memo(caches.textures,'image:'+nom+':'+k+(pleineResolution?':2k':''),async()=>{
      const variante=!pleineResolution&&resolutionTextures===1024&&e.fichiers_jeu, fichier=(variante||e.fichiers).find(f=>f.fichier.endsWith(k+(variante?'_1k':'')+'.jpg'));
      const t=await textureLoader.loadAsync(localURL(BASE+fichier.fichier));stats.textures++;stats.octets+=fichier.octets;return t;
    })));
    const [map,normalMap,orm]=all.map((base,i)=>{const t=base.clone();t.colorSpace=i===0?THREE.SRGBColorSpace:THREE.NoColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(...rep);t.anisotropy=8;t.channel=0;t.userData.pbr=nom;t.needsUpdate=true;return t;});
    return {map,normalMap,aoMap:orm,roughnessMap:orm};
  });
}
export async function chargerCiel(nom,renderer,scene,{haute=false}={}) {
  const cat=await chargerCatalogue(),e=entry(cat,'ciels',nom);
  // Dans l'atelier (paramètre vram=partagee), le modèle occupe déjà la carte : envoyer quatre ciels 4K pendant un préchargement
  // déclenche une éviction de ses tampons et gèle le GPU une seconde (mesuré le 1er novembre) ; 2K y suffit.
  const hd=haute&&e.fond_4k&&!new URLSearchParams(location.search).has('vram');
  const source=hd?e.fond_4k:e.fichiers[0];
  const hdr=await memo(caches.ciels,nom+(hd?':4k':''),async()=>{const t=await hdrLoader.loadAsync(localURL(BASE+source.fichier));t.mapping=THREE.EquirectangularReflectionMapping;stats.ciel++;stats.octets+=source.octets;return t;});
  let cache=pmrems.get(renderer);if(!cache){cache=new Map();pmrems.set(renderer,cache);}
  const target=await memo(cache,nom,()=>{
    // Fond 2K conservé ; un HDR 1K suffit à la convolution des reflets (cube 256), quatre fois moins de travail GPU.
    let eclairage=hdr;
    if(hdr.image.width>1024){const src=hdr.image,w=1024,h=Math.round(src.height*1024/src.width),data=new src.data.constructor(w*h*4),pas=src.width/w;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){const a=(Math.floor(y*pas)*src.width+Math.floor(x*pas))*4,b=(y*w+x)*4;for(let k=0;k<4;k++)data[b+k]=src.data[a+k];}
      eclairage=new THREE.DataTexture(data,w,h,THREE.RGBAFormat,hdr.type);eclairage.colorSpace=hdr.colorSpace;eclairage.mapping=hdr.mapping;
      eclairage.flipY=hdr.flipY;eclairage.minFilter=eclairage.magFilter=THREE.LinearFilter;eclairage.needsUpdate=true;
    }
    const gen=new THREE.PMREMGenerator(renderer),rt=gen.fromEquirectangular(eclairage);gen.dispose();if(eclairage!==hdr)eclairage.dispose();return rt;
  });
  scene.background=hdr;scene.backgroundBlurriness=0;scene.environment=target.texture;
  fondsHDRI.add(hdr);refletsHDRI.add(target.texture);
  return {fond:hdr,environment:target.texture,directionLumiere:new THREE.Vector3(...(e.direction_lumiere??[-.65,.55,.3])).normalize()};
}
// Aperçu : vignette pendant la génération, textures à la moitié de leur taille (un quart de la mémoire GPU).
async function reduireTextures(textures){await Promise.all([...textures].map(async t=>{const i=t?.image;
  if(!i||!(i.width>=1024)||typeof createImageBitmap!=='function')return;
  t.image=await createImageBitmap(i,{resizeWidth:i.width>>1,resizeHeight:i.height>>1,resizeQuality:'medium',colorSpaceConversion:'none',premultiplyAlpha:'none'});t.needsUpdate=true;}));}
export async function chargerModele(nom) {
  return memo(caches.modeles,nom,async()=>{
    const e=entry(await chargerCatalogue(),'modeles',nom),parts=await Promise.all([0,1].map(i=>gltfLoader.loadAsync(localURL(BASE+e.lods['LOD'+i].fichier))));
    let imposteur=null;
    if(e.imposteur){const [texture,normales]=await Promise.all([e.imposteur.couleurs,e.imposteur.normales].map(async f=>{const t=await textureLoader.loadAsync(localURL(BASE+f.fichier));t.generateMipmaps=true;t.minFilter=THREE.LinearMipmapLinearFilter;t.magFilter=THREE.LinearFilter;t.anisotropy=4;t.flipY=true;return t;}));texture.colorSpace=THREE.SRGBColorSpace;normales.colorSpace=THREE.NoColorSpace;imposteur={...e.imposteur,texture,normales};stats.octets+=e.imposteur.couleurs.octets+e.imposteur.normales.octets;}
    const embedded=new Set();for(const p of parts){p.scene.updateMatrixWorld(true);p.scene.traverse(o=>{if(o.isMesh)for(const value of Object.values(o.material))if(value?.isTexture)embedded.add(value);});}stats.textures+=embedded.size+(imposteur?2:0);
    if(enApercu)await reduireTextures([...embedded,...(imposteur?[imposteur.texture,imposteur.normales]:[])]);
    stats.modeles++;stats.octets+=e.lods.LOD0.octets+e.lods.LOD1.octets;
    return {LOD0:parts[0].scene,LOD1:parts[1].scene,imposteur,meta:e};
  });
}
const ditherGLSL=`
float bruitLOD=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
float procheLOD=smoothstep(uDistances.x-uLargeurs.x,uDistances.x+uLargeurs.x,vDistanceLOD);
float loinLOD=smoothstep(uDistances.y-uLargeurs.y,uDistances.y+uLargeurs.y,vDistanceLOD);
if(uEtage<.5){if(bruitLOD>=1.-procheLOD)discard;}
else if(uEtage<1.5){if(bruitLOD<1.-procheLOD||bruitLOD>=1.-loinLOD)discard;}
else if(bruitLOD<1.-loinLOD)discard;
`;
function patchLOD(mat,stage,distances,largeurs,imposteur=null,positionCamera,vent=0) {
  mat.onBeforeCompile=shader=>{
    if(vent>0&&!imposteur){shader.uniforms.uVent=uniformesMonde.vent;shader.vertexShader='uniform float uVent;\n'+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
{vec4 oV=instanceMatrix*vec4(0.,0.,0.,1.);float phV=oV.x*.13+oV.z*.17+uVent*1.7,rafale=.65+.35*sin(uVent*.31+oV.x*.012+oV.z*.009);
transformed.x+=sin(phV)*position.y*${vent.toFixed(4)}*rafale;transformed.z+=sin(phV*.73+1.3)*position.y*${(vent*.7).toFixed(4)}*rafale;}`);}
    Object.assign(shader.uniforms,{uDistances:{value:new THREE.Vector2(...distances)},uLargeurs:{value:new THREE.Vector2(...largeurs)},uEtage:{value:stage},uPositionCameraLOD:{value:positionCamera}});
    const decl='varying float vDistanceLOD;uniform vec3 uPositionCameraLOD;';
    shader.vertexShader=decl+'\n'+shader.vertexShader;
    shader.fragmentShader=decl+'\nuniform vec2 uDistances;uniform vec2 uLargeurs;uniform float uEtage;\n'+shader.fragmentShader;
    shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>\nvDistanceLOD=distance(uPositionCameraLOD,(modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz);`);
    shader.fragmentShader=shader.fragmentShader.replace('#include <alphatest_fragment>',`#include <alphatest_fragment>\n${ditherGLSL}`);
    if(imposteur){
      shader.uniforms.uAtlasN={value:imposteur.normales};shader.uniforms.uCentreY={value:imposteur.centre_y};
      shader.vertexShader='uniform float uCentreY;attribute float orientation;varying float vAngle;varying float vYaw;\n'+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`
vec3 origine=(modelMatrix*instanceMatrix*vec4(0.,0.,0.,1.)).xyz;
float cap=atan(cameraPosition.x-origine.x,cameraPosition.z-origine.z);
vYaw=orientation;vAngle=mod((cap-orientation)/6.28318530718+1.,1.)*8.;
float scaleI=length(instanceMatrix[0].xyz);
vec3 centre=origine+vec3(0.,uCentreY*scaleI,0.);
vec3 pCarte=centre+vec3(cos(cap),0.,-sin(cap))*position.x*scaleI+vec3(0.,position.y*scaleI,0.);
vec4 mvPosition=viewMatrix*vec4(pCarte,1.);gl_Position=projectionMatrix*mvPosition;
`);
      shader.fragmentShader=`uniform sampler2D uAtlasN;varying float vAngle;varying float vYaw;
vec2 atlasUV(float i,vec2 uvI){return vec2((mod(i,8.)+clamp(uvI.x,.001,.999))/8.,clamp(uvI.y,.001,.999));}
`+shader.fragmentShader;
      shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
float iA=floor(vAngle), melange=fract(vAngle);
vec4 cA=texture2D(map,atlasUV(iA,vMapUv)),cB=texture2D(map,atlasUV(iA+1.,vMapUv));
vec4 texelCarte=mix(vec4(cA.rgb*cA.a,cA.a),vec4(cB.rgb*cB.a,cB.a),melange);
texelCarte.rgb/=max(texelCarte.a,.001);diffuseColor*=texelCarte;
`);
      shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_begin>',`
vec3 nA=texture2D(uAtlasN,atlasUV(floor(vAngle),vMapUv)).rgb*2.-1.;
vec3 nB=texture2D(uAtlasN,atlasUV(floor(vAngle)+1.,vMapUv)).rgb*2.-1.;
vec3 n=normalize(nA*cA.a*(1.-fract(vAngle))+nB*cB.a*fract(vAngle));
n=vec3(cos(vYaw)*n.x+sin(vYaw)*n.z,n.y,-sin(vYaw)*n.x+cos(vYaw)*n.z);
vec3 normal=normalize(mat3(viewMatrix)*n);vec3 nonPerturbedNormal=normal;
`);
    }
  };
  mat.customProgramCacheKey=()=>`foret-v1-${stage}-${!!imposteur}-${distances.join(',')}-${largeurs.join(',')}`;
}
function aleatoire(seed){return()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
// Planchers de la forêt (niveau de la simulation n° 1 du 31/10) : un jeu ne peut pas descendre en dessous ; la demande
// réelle reste notée (densiteDemandee) pour que la sonde explique au modèle ce qu'il doit rétablir.
export const PLANCHER_FORET = {arbres:7500,petiteVegetation:52000,hauteurArbre:12};
export async function creerForet(scene,camera,specs={}) {
  const group=new THREE.Group();group.name='foret-ressources';scene.add(group);
  const random=aleatoire(specs.graine??9700),size=specs.tailleCellule??32, species=[];
  const frustum=new THREE.Frustum(),projection=new THREE.Matrix4(),sphere=new THREE.Sphere(),dummy=new THREE.Object3D();
  const positionCameraLOD=camera.position.clone();
  let disposed=false,last=-Infinity,lastPosition=new THREE.Vector3(Infinity,0,0),lastQuaternion=new THREE.Quaternion();
  let derniereVue=camera,densiteDemandee={arbres:0,petiteVegetation:0,hauteurMinArbre:Infinity};
  try{
    await Promise.all((specs.especes??[]).map(s=>chargerModele(s.nom)));
    const especes=(specs.especes??[]).map(s=>({...s})),typeDe=s=>globalThis.__catalogueLocal.modeles[s.nom].type;
    for(const s of especes)densiteDemandee[typeDe(s)==='arbre'?'arbres':'petiteVegetation']+=s.nombre;
    for(const [cle,arbre] of [['arbres',true],['petiteVegetation',false]]){
      const facteur=PLANCHER_FORET[cle]/Math.max(1,densiteDemandee[cle]);
      if(facteur>1)for(const s of especes)if((typeDe(s)==='arbre')===arbre)s.nombre=Math.ceil(s.nombre*facteur);
    }
    for(const spec of especes){
      const model=await chargerModele(spec.nom),type=model.meta.type;
      const distances=spec.distances??(type==='arbre'?[35,110]:type==='herbe'?[12,55]:[25,100]);
      const widths=spec.largeurs??(type==='arbre'?[6,18]:[3,10]);
      const cells=new Map(),placements=[];
      for(let i=0;i<spec.nombre;i++){
        const place=(spec.placement??specs.placement)?.(i,random,spec.nom)??(spec.placement||specs.placement?null:{x:(random()-.5)*1000,z:(random()-.5)*1000});
        if(!place)continue;
        let {x,y=0,z,rotation=random()*Math.PI*2,echelle=1}=place;
        if(![x,y,z,rotation,echelle].every(Number.isFinite)||echelle<=0)throw new Error('Placement invalide : '+spec.nom);
        if(type==='arbre'){const h=model.meta.dimensions[1]*echelle;densiteDemandee.hauteurMinArbre=Math.min(densiteDemandee.hauteurMinArbre,h);
          if(h<PLANCHER_FORET.hauteurArbre)echelle*=PLANCHER_FORET.hauteurArbre/h;}
        dummy.position.set(x,y,z);dummy.rotation.set(0,rotation,0);dummy.scale.setScalar(echelle);dummy.updateMatrix();
        const item={matrix:dummy.matrix.clone(),rotation,hauteur:model.meta.dimensions[1]*echelle,color:new THREE.Color().setHSL(.24+random()*.13,.04+random()*.11,.82+random()*.14)};placements.push(item);
        const key=Math.floor(x/size)+','+Math.floor(z/size);
        if(!cells.has(key))cells.set(key,{items:[],box:new THREE.Box3()});
        const cell=cells.get(key);cell.items.push(item);
        const w=Math.max(model.meta.dimensions[0],model.meta.dimensions[2])*echelle/2,h=model.meta.dimensions[1]*echelle;
        cell.box.expandByPoint(new THREE.Vector3(x-w,y,z-w));cell.box.expandByPoint(new THREE.Vector3(x+w,y+h,z+w));
      }
      for(const c of cells.values())c.sphere=c.box.getBoundingSphere(new THREE.Sphere());
      const batches=[[],[],[]],owned=[];
      for(const stage of [0,1])model['LOD'+stage].traverse(o=>{
        if(!o.isMesh)return;
        const geo=o.geometry.clone();geo.applyMatrix4(o.matrixWorld);geometriesDecor.add(geo);
        const vent=type==='herbe'?.22:type==='arbre'?.008:type==='buisson'?.05:0;
        const mat=o.material.clone();patchLOD(mat,stage,distances,widths,null,positionCameraLOD,vent);
        // Feuillage découpé (alphaTest) : rugosité 1, sinon les cartes vues par la tranche reflètent le ciel (Fresnel) en taches blanches.
        if(mat.alphaTest>0){mat.roughnessMap=null;mat.roughness=1;mat.metalness=0;}
        const mesh=new THREE.InstancedMesh(geo,mat,Math.max(1,placements.length));mesh.count=0;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.frustumCulled=false;mesh.castShadow=stage===0||(stage===1&&type==='arbre');mesh.receiveShadow=stage===0;mesh.userData.espece=spec.nom;mesh.userData.etage=stage;
        if(mesh.castShadow){
          mesh.customDepthMaterial=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,map:mat.map,alphaTest:mat.alphaTest,side:mat.side});
          mesh.customDistanceMaterial=new THREE.MeshDistanceMaterial({map:mat.map,alphaTest:mat.alphaTest,side:mat.side});
          patchLOD(mesh.customDepthMaterial,stage,distances,widths,null,positionCameraLOD);patchLOD(mesh.customDistanceMaterial,stage,distances,widths,null,positionCameraLOD);
        }
        group.add(mesh);batches[stage].push(mesh);owned.push(mesh);
      });
      if(model.imposteur){
        const imp=model.imposteur,geo=new THREE.PlaneGeometry(imp.taille_metres,imp.taille_metres);
        geo.setAttribute('orientation',new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1,placements.length)),1).setUsage(THREE.DynamicDrawUsage));
        geometriesDecor.add(geo);
        const mat=new THREE.MeshStandardMaterial({map:imp.texture,alphaTest:.35,side:THREE.DoubleSide,roughness:1,metalness:0});patchLOD(mat,2,distances,widths,imp,positionCameraLOD);
        const mesh=new THREE.InstancedMesh(geo,mat,Math.max(1,placements.length));mesh.count=0;mesh.frustumCulled=false;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.userData.espece=spec.nom;mesh.userData.etage=2;group.add(mesh);batches[2].push(mesh);owned.push(mesh);
      }
      const counts=stats.instances[spec.nom]??={total:0,LOD0:0,LOD1:0,imposteur:0,masque:0};counts.total+=placements.length;counts.masque+=placements.length;
      species.push({nom:spec.nom,placements,cells,batches,owned,distances,widths,counts,previous:[0,0,0],previousMasque:placements.length});
    }
  }catch(e){group.removeFromParent();for(const s of species){s.counts.total-=s.placements.length;s.counts.masque-=s.previousMasque;for(const m of s.owned){m.geometry.dispose();m.material.dispose();m.customDepthMaterial?.dispose();m.customDistanceMaterial?.dispose();m.dispose();}}throw e;}
  function actualiser(time=performance.now()/1000,force=false,cameraActive=camera){
    uniformesMonde.vent.value=time;
    const vue=cameraActive;derniereVue=vue;positionCameraLOD.copy(vue.position);
    if(disposed)return;
    if(!force&&time-last<.15&&lastPosition.distanceToSquared(vue.position)<4&&1-Math.abs(lastQuaternion.dot(vue.quaternion))<.001)return;
    last=time;lastPosition.copy(vue.position);lastQuaternion.copy(vue.quaternion);
    vue.updateMatrixWorld();frustum.setFromProjectionMatrix(projection.multiplyMatrices(vue.projectionMatrix,vue.matrixWorldInverse));
    for(const s of species){
      const totals=[0,0,0];let active=0;
      for(const c of group.visible?s.cells.values():[]){
        if(!frustum.intersectsSphere(c.sphere))continue;
        const d=vue.position.distanceTo(c.sphere.center),near=Math.max(0,d-c.sphere.radius),far=d+c.sphere.radius;
        const levels=[near<s.distances[0]+s.widths[0],far>s.distances[0]-s.widths[0]&&near<s.distances[1]+s.widths[1],far>s.distances[1]-s.widths[1]&&near<(specs.distanceMax??1200)&&s.batches[2].length>0];
        if(!levels.some(Boolean))continue;
        for(const item of c.items){
          const e=item.matrix.elements,dI=Math.hypot(e[12]-vue.position.x,e[13]-vue.position.y,e[14]-vue.position.z);
          const precise=[dI<s.distances[0]+s.widths[0],dI>s.distances[0]-s.widths[0]&&dI<s.distances[1]+s.widths[1],dI>s.distances[1]-s.widths[1]&&dI<(specs.distanceMax??1200)];
          if(precise.some((p,i)=>p&&levels[i]&&s.batches[i].length))active++;
          for(let stage=0;stage<3;stage++)if(levels[stage]&&precise[stage]){const index=totals[stage]++;for(const mesh of s.batches[stage]){mesh.setMatrixAt(index,item.matrix);mesh.setColorAt(index,item.color);if(stage===2)mesh.geometry.attributes.orientation.setX(index,item.rotation);}}
        }
      }
      for(let stage=0;stage<3;stage++)for(const mesh of s.batches[stage]){mesh.count=totals[stage];mesh.visible=totals[stage]>0;mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;if(stage===2)mesh.geometry.attributes.orientation.needsUpdate=true;}
      for(let i=0;i<3;i++)s.counts[['LOD0','LOD1','imposteur'][i]]+=totals[i]-s.previous[i];s.previous=totals;
      const masque=s.placements.length-active;s.counts.masque+=masque-s.previousMasque;s.previousMasque=masque;
    }
  }
  group.userData.populationCatalogue=species.map(s=>({nom:s.nom,type:globalThis.__catalogueLocal.modeles[s.nom].type,nombre:s.placements.length}));
  // Densité vue depuis la caméra active : arbres dans le champ classés par distance au tracé (points [x,z] fournis par la
  // sonde) : lisière < 60 m, bois 60–150 m, pentes au-delà ; petite végétation à moins de 40 m de la caméra.
  group.userData.densiteVue=(trace=[])=>{
    const v=derniereVue,f=new THREE.Frustum(),p=new THREE.Vector3(),r={lisiere:0,bois:0,pentes:0,herbeProche:0};
    v.updateMatrixWorld();f.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(v.projectionMatrix,v.matrixWorldInverse));
    const auTrace=(x,z)=>{let m=Infinity;for(let i=0;i<trace.length;i++){const [ax,az]=trace[i],[bx,bz]=trace[(i+1)%trace.length],dx=bx-ax,dz=bz-az;
      const t=Math.min(1,Math.max(0,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1)));m=Math.min(m,(x-ax-t*dx)**2+(z-az-t*dz)**2);}return Math.sqrt(m);};
    for(const s of species){const arbre=globalThis.__catalogueLocal.modeles[s.nom].type==='arbre';
      for(const it of s.placements){const e=it.matrix.elements;p.set(e[12],e[13]+(arbre?it.hauteur/2:0),e[14]);
        if(!f.containsPoint(p))continue;
        if(!arbre){if(p.distanceTo(v.position)<40)r.herbeProche++;continue;}
        const d=auTrace(p.x,p.z);r[d<60?'lisiere':d<150?'bois':'pentes']++;}}
    return r;
  };
  group.userData.densiteDemandee=densiteDemandee;
  // Mesure en pixels (sonde) : masque les seuls arbres (matériau, car le LOD réécrit mesh.visible à chaque image).
  group.userData.afficherArbres=v=>{for(const s of species)if(globalThis.__catalogueLocal.modeles[s.nom].type==='arbre')for(const m of s.owned)m.material.visible=v;};
  (globalThis.__forets??=[]).push(group);
  actualiser(0,true);
  return {groupe:group,especes:species,actualiser,dispose(){if(disposed)return;disposed=true;group.removeFromParent();for(const s of species){s.counts.total-=s.placements.length;for(let i=0;i<3;i++)s.counts[['LOD0','LOD1','imposteur'][i]]-=s.previous[i];s.counts.masque-=s.previousMasque;for(const m of s.owned){m.geometry.dispose();m.material.dispose();m.customDepthMaterial?.dispose();m.customDistanceMaterial?.dispose();m.dispose();}}}};
}
export async function prechargerSons(noms){const c=await chargerCatalogue();await Promise.all(noms.map(n=>bytes(entry(c,'sons',n).fichiers[0].fichier)));}
export async function chargerSon(nom,ctx=defaultAudio??=new AudioContext()) {
  let cache=audioCaches.get(ctx);if(!cache){cache=new Map();audioCaches.set(ctx,cache);}
  return memo(cache,nom,async()=>{const e=entry(await chargerCatalogue(),'sons',nom),b=await bytes(e.fichiers[0].fichier);const audio=await ctx.decodeAudioData(b.slice(0));stats.sons++;return audio;});
}
export async function creerMoteur(ctx,{micro='echap',spatial=false,volume=.7,destination=ctx.destination}={}) {
  if(!['echap','capot','loin'].includes(micro))throw new Error('Micro inconnu : '+micro);
  const cat=await chargerCatalogue(),mix=ctx.createGain();mix.gain.value=volume;
  const panner=spatial?ctx.createPanner():null;
  if(panner){panner.panningModel='HRTF';panner.distanceModel='inverse';panner.refDistance=4;panner.maxDistance=500;mix.connect(panner);panner.connect(destination);}else mix.connect(destination);
  // Les originaux à vide ne comportent qu'un micro échappement. Repli explicite pour capot/loin.
  const layers=await Promise.all(['charge','levee'].flatMap(charge=>['bas','moyen','haut'].map(async plage=>{
    const nom=`moteur_${charge}_${plage}_${charge==='levee'?'echap':micro}`,meta=cat.sons[nom],buffer=await chargerSon(nom,ctx);
    return {nom,charge,plage,regime:meta.regime_mesure,buffer,debut:meta.boucle_debut,fin:meta.boucle_fin};
  })));
  const now=ctx.currentTime;
  for(const layer of layers){const source=ctx.createBufferSource(),gain=ctx.createGain();source.buffer=layer.buffer;source.loop=true;source.loopStart=layer.debut;source.loopEnd=layer.fin;gain.gain.value=0;source.connect(gain);gain.connect(mix);source.start(now,layer.debut);Object.assign(layer,{source,gain});}
  let disposed=false;
  function regler(regime,charge){
    if(disposed)return;
    regime=THREE.MathUtils.clamp(Number.isFinite(regime)?regime:900,500,8500);charge=THREE.MathUtils.clamp(Number.isFinite(charge)?charge:0,0,1);
    const t=ctx.currentTime;
    for(const mode of ['charge','levee']){
      const all=layers.filter(x=>x.charge===mode).sort((a,b)=>a.regime-b.regime);
      let lo=all[0],hi=all[0],blend=0;
      if(regime>=all.at(-1).regime){lo=hi=all.at(-1);}else if(regime>lo.regime){for(let i=0;i<all.length-1;i++)if(regime>=all[i].regime&&regime<all[i+1].regime){lo=all[i];hi=all[i+1];blend=Math.log(regime/lo.regime)/Math.log(hi.regime/lo.regime);break;}}
      for(const l of all){const w=lo===hi?(l===lo?1:0):l===lo?Math.cos(blend*Math.PI/2):l===hi?Math.sin(blend*Math.PI/2):0;const load=mode==='charge'?Math.sqrt(charge):Math.sqrt(1-charge);
        l.gain.gain.setTargetAtTime(w*load,t,.045);l.source.playbackRate.setTargetAtTime(regime/l.regime,t,.05);
      }
    }
  }
  regler(900,0);
  return {regler,panner,sortie:mix,couches:layers.map(l=>({nom:l.nom,regime:l.regime})),placer(x,y,z){if(panner){panner.positionX.setTargetAtTime(x,ctx.currentTime,.04);panner.positionY.setTargetAtTime(y,ctx.currentTime,.04);panner.positionZ.setTargetAtTime(z,ctx.currentTime,.04);}},dispose(){if(disposed)return;disposed=true;for(const l of layers){l.source.stop();l.source.disconnect();l.gain.disconnect();}mix.disconnect();panner?.disconnect();}};
}

// API stable du jeu : la référence ne réécrit ni les chargeurs, ni les shaders, ni le mixeur.
// Les WeakSet attestent les géométries effectivement chargées, pas une simple étiquette userData.
const geometriesVoitures = new WeakMap(), geometriesDecor = new WeakSet(), voituresCache = new Map();
// Peinture : pouvoir réflecteur pour le SSR (canal alpha de la cible) et salissure venue du bas de caisse, selon le temps hors piste.
function peintureCinema(m,salete,reflet){
  m.onBeforeCompile=sh=>{sh.uniforms.uSalete=salete;
    sh.vertexShader='varying vec3 vPosCaisse;\n'+sh.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvPosCaisse=position;');
    sh.fragmentShader='varying vec3 vPosCaisse;uniform float uSalete;\n'+BRUIT_GLSL+sh.fragmentShader;
    sh.fragmentShader=sh.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
float masqueSale=uSalete*smoothstep(.95,.1,vPosCaisse.y+(bruit(vPosCaisse.xz*5.)-.5)*.35)*(.55+.45*bruit(vPosCaisse.xz*17.));
diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.20,.15,.10),clamp(masqueSale,0.,.85));`);
    sh.fragmentShader=sh.fragmentShader.replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.95,clamp(masqueSale,0.,1.));');
    sh.fragmentShader=sh.fragmentShader.replace('#include <opaque_fragment>',`#include <opaque_fragment>\ngl_FragColor.a=1.-${reflet.toFixed(2)}*(1.-clamp(masqueSale,0.,1.));`);
  };
  m.customProgramCacheKey=()=>'peinture-cinema-'+reflet;
}
const matDisque=new THREE.MeshStandardMaterial({color:0x8e9296,metalness:1,roughness:.34}),matEtrier=new THREE.MeshStandardMaterial({color:0xa8181c,metalness:.4,roughness:.45});
// Ombre de contact : plan sombre flou collé sous la caisse, la voiture est posée sur le sol à toute heure.
const texContact=(()=>{const n=64,d=new Uint8Array(n*n*4);for(let y=0;y<n;y++)for(let x=0;x<n;x++){const u=Math.abs((x+.5)/n*2-1),v=Math.abs((y+.5)/n*2-1),k=(y*n+x)*4;
    const a=(1-THREE.MathUtils.smoothstep(u,.62,1))*(1-THREE.MathUtils.smoothstep(v,.74,1));d.set([0,0,0,Math.round(a*255)],k);}
  const t=new THREE.DataTexture(d,n,n);t.minFilter=t.magFilter=THREE.LinearFilter;t.needsUpdate=true;return t;})();
function ajouterContact(g,dim){const m=new THREE.Mesh(new THREE.PlaneGeometry((dim?.largeur||1.9)*1.16,(dim?.longueur||4.5)*1.08),
    new THREE.MeshBasicMaterial({map:texContact,transparent:true,opacity:.72,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-3}));
  m.rotation.x=-Math.PI/2;m.position.y=.012;m.renderOrder=1;m.userData.feuAjoute=true;g.add(m);}
function ajouterFreins(g){
  for(const roue of g.userData.roues){const r=roue.userData.rayon,pivot=roue.userData.pivot,cote=Math.sign(pivot.position.x)||1;
    const disque=new THREE.Mesh(new THREE.CylinderGeometry(r*.6,r*.6,.028,28),matDisque);disque.rotation.z=Math.PI/2;disque.position.x=-cote*.035;disque.userData.feuAjoute=true;roue.add(disque);
    const etrier=new THREE.Mesh(new THREE.BoxGeometry(.05,r*.42,r*.26),matEtrier);etrier.position.set(-cote*.035,r*.42,-r*.2);etrier.userData.feuAjoute=true;pivot.add(etrier);}
}
export async function chargerVoiture(nom,{couleur=0xffffff}={}) {
  // Aperçu pendant la génération : le modèle occupe la carte, la petite vignette n'a pas besoin des variantes HD.
  if(enApercu&&nom.endsWith('_hd'))nom=nom.slice(0,-3);
  const cat=await chargerCatalogue(),meta=entry(cat,'voitures',nom);
  const base=await memo(voituresCache,nom,async()=>{
    const g=(await gltfLoader.loadAsync(localURL(BASE+meta.fichiers[0].fichier))).scene;
    const textures=new Set();g.traverse(o=>{if(o.isMesh){geometriesVoitures.set(o.geometry,nom);for(const v of Object.values(o.material))if(v?.isTexture)textures.add(v);}});
    if(enApercu)await reduireTextures(textures);stats.textures+=textures.size;stats.modeles++;stats.octets+=meta.octets;return g;
  });
  const g=base.clone(true),materiaux=new Map();g.userData.modeleCatalogue=nom;g.userData.dimensions=meta.dimensions_m;
  const salete={value:0};g.userData.salete=salete;
  g.traverse(o=>{if(!o.isMesh)return;const original=o.material;
    if(!materiaux.has(original)){
      let m=original.clone();const roles=meta.materiaux_roles||{};const roleDe=r=>roles[r]?.includes(original.name);
      if(m.name==='peinture_generee'){ // voiture générée sur l'ordinateur : couleur dans la texture, vernis physique
        m=new THREE.MeshPhysicalMaterial();THREE.MeshStandardMaterial.prototype.copy.call(m,original);m.name='peinture_generee';
        m.metalness=Math.min(m.metalness,.4);m.clearcoat=1;m.clearcoatRoughness=.08;m.envMapIntensity=.8;peintureCinema(m,salete,.55);
      }else if(m.name==='carrosserie'||roleDe('carrosserie')){const nomM=m.name;
        m=new THREE.MeshPhysicalMaterial();THREE.MeshStandardMaterial.prototype.copy.call(m,original);
        m.name=meta.materiaux_roles?nomM:'carrosserie';m.color.set(couleur);m.metalness=.05;m.roughness=.34;m.clearcoat=1;m.clearcoatRoughness=.05;m.envMapIntensity=.7;if(!m.map)m.color.multiplyScalar(.62);
        peintureCinema(m,salete,.55);
      }else if(m.name==='vitre'||roleDe('vitres')){const nomM=m.name;m=new THREE.MeshPhysicalMaterial();THREE.MeshStandardMaterial.prototype.copy.call(m,original);m.name=meta.materiaux_roles?nomM:'vitre';m.color.set(0x1b262c);m.roughness=.06;m.metalness=.35;m.clearcoat=1;m.clearcoatRoughness=.02;m.envMapIntensity=1.5;peintureCinema(m,salete,.7);}
      else if(roleDe('jantes')||/jante|roue|rim|wheel/i.test(m.name)){m.metalness=Math.max(m.metalness,.9);m.roughness=Math.min(m.roughness,.32);m.envMapIntensity=1.4;}
      materiaux.set(original,m);
    }
    o.material=materiaux.get(original);
    if(o.material.isMeshPhysicalMaterial)o.material.transmission=0; // Vitres teintées sans seconde scène de réfraction.
    o.material.forceSinglePass=true;
    o.castShadow=o.parent?.name==='carrosserie' && o.material.name==='carrosserie';o.receiveShadow=true;
  });
  let ombre=null;g.traverse(o=>{if(o.isMesh)o.castShadow=false;});
  (g.getObjectByName('carrosserie')??g).traverse(o=>{if(o.isMesh&&(!ombre||o.geometry.attributes.position.count>ombre.geometry.attributes.position.count))ombre=o;});if(ombre)ombre.castShadow=true;
  g.userData.roues=Object.entries(meta.roues).map(([nomRoue,r])=>{
    const roue=g.getObjectByName(nomRoue);if(!roue)throw new Error(`${nom} : roue absente ${nomRoue}`);
    const pivot=new THREE.Group();pivot.position.copy(roue.position);roue.parent.add(pivot);pivot.add(roue);roue.position.set(0,0,0);
    roue.userData={pivot,avant:nomRoue.startsWith('roue_av'),rayon:r.rayon};return roue;
  });
  ajouterFreins(g);ajouterContact(g,meta.dimensions_m);
  g.userData.feux=[];
  g.traverse(o=>{if(o.isMesh&&['phare','feu_arriere'].includes(o.material.name))g.userData.feux.push(o.material);});
  // Les feux peints des prototypes sont complétés par quatre petites surfaces émissives.
  for(const arriere of [false,true])if(!g.userData.feux.some(m=>m.name===(arriere?'feu_arriere':'phare'))){
    const mat=new THREE.MeshStandardMaterial({color:arriere?0x7f0710:0xd8ecff,emissive:arriere?0xff0918:0xc6e4ff,emissiveIntensity:0});
    mat.name=arriere?'feu_arriere':'phare';g.userData.feux.push(mat);
    for(const cote of [-1,1]){const m=new THREE.Mesh(new THREE.PlaneGeometry(.25,.08),mat);
      m.position.set(cote*meta.dimensions_m.largeur*.34,.63,(arriere?-1:1)*meta.dimensions_m.longueur*.485);
      m.rotation.y=arriere?Math.PI:0;m.userData.feuAjoute=true;g.add(m);}
  }
  return g;
}
export function animerVoiture(g,vitesse,braquage,dt){
  for(const r of g.userData.roues??[]){r.rotation.x+=vitesse*dt/r.userData.rayon;r.userData.pivot.rotation.y=r.userData.avant?braquage:0;}
}
export function reglerFeux(g,nuit,frein){
  for(const m of g.userData.feux??[]){m.emissive.set(m.name==='phare'?0xb8dfff:0xff0715);m.emissiveIntensity=m.name==='phare'?nuit*3:frein?4:.3+nuit*1.3;}
}

export function fusionnerMaillages(parent){
  const lots=new Map();
  parent.updateMatrixWorld(true);
  for(const o of [...parent.children])if(o.isMesh&&!o.isInstancedMesh){if(!lots.has(o.material))lots.set(o.material,[]);lots.get(o.material).push(o);}
  for(const [material,meshes] of lots){const geos=meshes.map(o=>{o.updateMatrix();return o.geometry.clone().applyMatrix4(o.matrix);});
    const g=mergeGeometries(geos,false),m=new THREE.Mesh(g,material);m.castShadow=true;m.receiveShadow=true;parent.add(m);
    for(const o of meshes)parent.remove(o);for(const g of geos)g.dispose();}
}
const chainesRendu=new WeakMap();
export function creerPostTraitement(renderer,scene,camera,{cinema:avecCinema=false,apercu=false}={}){
  renderer.info.autoReset=false;renderer.shadowMap.autoUpdate=false;
  const composer=new EffectComposer(renderer,new THREE.WebGLRenderTarget(innerWidth,innerHeight,{type:THREE.HalfFloatType}));
  const cin=avecCinema?creerChaineCinema(renderer,scene,camera,{apercu}):null;
  const rendu=cin?new cin.PasseScene():new RenderPass(scene,camera);composer.addPass(rendu);
  const ao=new GTAOPass(scene,camera,innerWidth,innerHeight);ao.blendIntensity=.20;
  ao.updateGtaoMaterial({radius:.6,samples:8,distanceExponent:1,thickness:.8});ao.updatePdMaterial({samples:4,rings:2,radius:2});
  const renderOverride=ao.renderOverride.bind(ao);
  ao.renderOverride=(...args)=>{const hidden=[];
    // sprites et objets transparents (fumée, traces, halos) hors du pré-rendu AO : sinon leurs quads assombrissent la scène
    scene.traverse(o=>{if((o.isMesh||o.isSprite)&&o.visible&&(o.isSprite||o.material?.transparent||geometriesVoitures.has(o.geometry)||o.material?.alphaTest>0||o.userData.feuAjoute||o.parent?.userData?.pivot||o.isInstancedMesh)){
      hidden.push(o);o.visible=false;}});
    try{return renderOverride(...args);}finally{for(const o of hidden)o.visible=true;}
  };
  const aoSize=ao.setSize.bind(ao);ao.setSize=(w,h)=>aoSize(Math.ceil(w/2),Math.ceil(h/2));composer.addPass(ao);
  const flou=cin?new cin.PasseFlou():null;if(flou)composer.addPass(flou);
  const bloom=new UnrealBloomPass(new THREE.Vector2(innerWidth/2,innerHeight/2),.075,.25,1.5);composer.addPass(bloom);
  composer.addPass(new OutputPass());const fxaa=new ShaderPass(FXAAShader);composer.addPass(fxaa);
  if(cin)composer.addPass(new cin.PasseEtalonnage());
  // Un « resize » sans changement de taille ne réalloue rien : réallouer MSAA et HDR en plein préchargement gèle le GPU.
  if(cin){const tailleR=new THREE.Vector2(),setSizeR=renderer.setSize.bind(renderer);renderer.setSize=(w,h,u)=>{renderer.getSize(tailleR);if(tailleR.x!==w||tailleR.y!==h)setSizeR(w,h,u);};}
  let tailleC=null;
  function redimensionner(w,h){if(cin&&tailleC===w+'x'+h)return;tailleC=w+'x'+h;composer.setSize(w,h);fxaa.material.uniforms.resolution.value.set(1/(w*renderer.getPixelRatio()),1/(h*renderer.getPixelRatio()));}
  redimensionner(innerWidth,innerHeight);chainesRendu.set(scene,{composer,ao,bloom,fxaa,renderer,cin,flou});
  return {composer,ao,bloom,fxaa,cin,redimensionner,regler:(o)=>cin?.regler(o),
    rendre(cam){const t0=performance.now();if(cin){cin.image(t0);flou.camera=cam;}renderer.shadowMap.needsUpdate=true;rendu.camera=ao.camera=cam;composer.render();if(cin)cin.etat.msRendu=(cin.etat.msRendu||0)*.95+(performance.now()-t0)*.05;},
    async prechauffer(ceder){if(!cin)return;for(const m of cin.materiaux){cin.quad.material=m;const t=renderer.getRenderTarget();renderer.setRenderTarget(cin.rtScene);
      renderer.compile(new THREE.Mesh(new THREE.PlaneGeometry(2,2),m),camera,scene);renderer.setRenderTarget(t);await ceder(true);}}};
}
export async function creerMateriauTerrain({altitudeNeige=350}={}){
  const [herbe,terre,roche,neige]=await Promise.all(['herbe','terre','roche','neige'].map(n=>chargerTexturePBR(n)));
  const mat=new THREE.MeshStandardMaterial({...herbe,roughness:1,normalScale:new THREE.Vector2(.6,.6)});
  mat.userData.terrainPBR=true;
  mat.onBeforeCompile=s=>{
    Object.assign(s.uniforms,{uTerre:{value:terre.map},uRoche:{value:roche.map},uNeige:{value:neige.map},uAltitudeNeige:{value:altitudeNeige},uNormaleRoche:{value:roche.normalMap},uNormaleNeige:{value:neige.normalMap}});
    s.vertexShader='varying vec3 vSol;varying vec3 vNormaleSol;\n'+s.vertexShader;
    s.vertexShader=s.vertexShader.replace('#include <worldpos_vertex>','#include <worldpos_vertex>\nvSol=(modelMatrix*vec4(transformed,1.)).xyz;vNormaleSol=normalize(mat3(modelMatrix)*objectNormal);');
    s.fragmentShader='varying vec3 vSol;varying vec3 vNormaleSol;uniform sampler2D uTerre,uRoche,uNeige,uNormaleRoche,uNormaleNeige;uniform float uAltitudeNeige;\n'+BRUIT_GLSL.replaceAll('bruit','bruitT').replaceAll('hashRoute','hashT')+s.fragmentShader;
    s.fragmentShader=s.fragmentShader.replace('#include <normal_fragment_maps>',THREE.ShaderChunk.normal_fragment_maps.replaceAll('vNormalMapUv','(vSol.xz*.12)').replace('mapN.xy *= normalScale;', 'mapN=mix(mapN,texture2D(uNormaleRoche,vSol.xz*.08).xyz*2.-1.,pierre);mapN=mix(mapN,texture2D(uNormaleNeige,vSol.xz*.054).xyz*2.-1.,neige);mapN.xy *= normalScale*(1.-smoothstep(180.,800.,length(vViewPosition))); /* pas de moiré au loin */'));
    s.fragmentShader=s.fragmentShader.replace('#include <roughnessmap_fragment>',THREE.ShaderChunk.roughnessmap_fragment.replaceAll('vRoughnessMapUv','(vSol.xz*.12)'));
    s.fragmentShader=s.fragmentShader.replace('#include <aomap_fragment>',THREE.ShaderChunk.aomap_fragment.replaceAll('vAoMapUv','(vSol.xz*.12)'));
    s.fragmentShader=s.fragmentShader.replace('#include <map_fragment>',`
      vec2 solUV=vSol.xz*.12;
      float variation=sin(vSol.x*.021+sin(vSol.z*.013))*sin(vSol.z*.018)+.35*sin(vSol.x*.17+vSol.z*.08);
      float pente=1.-abs(normalize(vNormaleSol).y);
      float pierre=max(smoothstep(.12,.5,pente),smoothstep(65.,220.,vSol.y+variation*22.));
      float neige=smoothstep(uAltitudeNeige-28.,uAltitudeNeige+32.,vSol.y+variation*24.)*(1.-smoothstep(.25,.65,pente));
      vec3 c=mix(texture2D(map,solUV).rgb*vec3(.48,.72,.35),texture2D(uTerre,solUV).rgb*vec3(.65,.58,.44),smoothstep(.1,.95,variation*.5+.4)*.35);
      vec3 triplan=pow(abs(normalize(vNormaleSol)),vec3(4.));triplan/=max(.001,triplan.x+triplan.y+triplan.z);
      vec3 pierrePhoto=texture2D(uRoche,vSol.yz*.08).rgb*triplan.x+texture2D(uRoche,vSol.xz*.08).rgb*triplan.y+texture2D(uRoche,vSol.xy*.08).rgb*triplan.z;
      c=mix(c,pierrePhoto*vec3(.52,.56,.61),pierre);c=mix(c,texture2D(uNeige,solUV*.45).rgb,neige);
      float macroT=bruitT(vSol.xz/230.)*.6+bruitT(vSol.xz/61.)*.4;diffuseColor.rgb*=c*(.9+.1*variation)*(.72+.56*macroT); // grande échelle : pas de répétition visible
    `);
  };mat.customProgramCacheKey=()=>`terrain-pbr-${altitudeNeige}`;return mat;
}
export function auditerScene(scene,joueur,adversaires=[]){
  const chaine=chainesRendu.get(scene),cars=[joueur,...adversaires].filter(Boolean),liste=[];
  for(const car of cars){const noms=new Set();let authentiques=0,primitives=0,total=0;
    car.traverse(o=>{if(!o.isMesh||o.userData.feuAjoute)return;const n=(o.geometry.index?.count??o.geometry.attributes.position.count)/3;total+=n;
      const nom=geometriesVoitures.get(o.geometry);if(nom){noms.add(nom);authentiques+=n;}else primitives++;});
    liste.push({nom:noms.size===1?[...noms][0]:null,authentiques,total,primitives,roues:car.userData.roues?.length??0,salete:car.userData.salete?.value??0});
  }
  let arbres=0,petiteVegetation=0,arbresVisibles=0,primitivesDecor=0,terrainPBR=false,pistePBR=false,densiteDemandee=null,traces=null;
  const route={types:[],anisotropie:0,anisotropieMax:0,resolution:0,attributs:false};
  const cat=globalThis.__catalogueLocal;
  // Les populations viennent des matrices détenues par creerForet et attachées à la scène.
  scene.traverse(o=>{if(o.userData.populationCatalogue&&o.visible){for(const p of o.userData.populationCatalogue){
      if(p.type==='arbre')arbres+=p.nombre;else petiteVegetation+=p.nombre;}
      densiteDemandee??={arbres:0,petiteVegetation:0,hauteurMinArbre:Infinity};const q=o.userData.densiteDemandee;
      densiteDemandee.arbres+=q.arbres;densiteDemandee.petiteVegetation+=q.petiteVegetation;densiteDemandee.hauteurMinArbre=Math.min(densiteDemandee.hauteurMinArbre,q.hauteurMinArbre);}
    if(o.isInstancedMesh&&o.userData.espece&&geometriesDecor.has(o.geometry)&&cat?.modeles[o.userData.espece]?.type==='arbre'&&o.visible)arbresVisibles+=o.count;
    if(o.isInstancedMesh&&o.count>=100&&!geometriesDecor.has(o.geometry)&&/Cone|Sphere|Icosahedron|Box|Cylinder/.test(o.geometry.type)&&!o.userData.infrastructure)primitivesDecor+=o.count;
    if(o.userData.tracesPneus&&o.parent)traces=o.userData.bilan();
    for(const m of Array.isArray(o.material)?o.material:[o.material])if(m&&o.isMesh&&m.userData.routeRealiste){const t=m.userData.routeRealiste;
      if(!route.types.includes(t))route.types.push(t);
      if(t==='asphalte'){route.anisotropie=m.map?.anisotropy??0;route.anisotropieMax=m.userData.anisotropie;route.resolution=m.map?.image?.width??0;
        route.attributs=!!(o.geometry.attributes.aRoute&&o.geometry.attributes.aTan);
        const ni=o.geometry.index?.count??0,nv=o.geometry.attributes.position.count;route.continue=ni>0&&ni===(nv/2-1)*6;}}
    for(const m of Array.isArray(o.material)?o.material:[o.material])if(m){if(m.userData.terrainPBR)terrainPBR=true;
      if(m.map?.userData.pbr==='asphalte_piste'&&m.normalMap?.userData.pbr==='asphalte_piste'&&m.roughnessMap?.userData.pbr==='asphalte_piste'&&(m.userData.routeRealiste??'asphalte')==='asphalte')pistePBR=true;}
  });
  if(densiteDemandee)densiteDemandee.hauteurMinArbre=Number.isFinite(densiteDemandee.hauteurMinArbre)?+densiteDemandee.hauteurMinArbre.toFixed(2):null;
  return {voitures:liste,arbres,petiteVegetation,arbresVisibles,densiteDemandee,primitivesDecor,terrainPBR,pistePBR,route,traces,
    hdri:fondsHDRI.has(scene.background)&&refletsHDRI.has(scene.environment),
    postTraitement:!!chaine&&chaine.composer.passes.filter(p=>p.enabled).length>=5&&chaine.ao.enabled&&chaine.bloom.enabled&&chaine.fxaa.enabled,
    cinema:chaine?.cin?{...chaine.cin.effets(),passes:chaine.composer.passes.filter(p=>p.enabled).length}:null,ombres:(()=>{let n=0,tailles=[];scene.traverse(o=>{if(o.isDirectionalLight&&o.castShadow&&o.visible){n++;tailles.push(o.shadow.camera.right);}});return{cascades:n,tailles};})(),
    instances:structuredClone(stats.instances),octets:stats.octets,compteurs:{textures:stats.textures,modeles:stats.modeles,sons:stats.sons,ciel:stats.ciel}};
}

// ---------------------------------------------------------------------------------------------------------------------
// Route réaliste (31/10) : asphalte photo en coordonnées monde, deux échelles mélangées par un bruit lent (aucune
// répétition visible), teinte à grande échelle, trajectoire gommée au milieu des virages, taches, raccords et fissures,
// bords poussiéreux ; vibreurs et peinture en relief ; accotements gravier / terre / herbe fondus sans bord net.
// La géométrie porte aRoute = (latéral -1..1, trajectoire -1..1, gomme 0..1, distance m) ; filtrage anisotrope maximal.
const BRUIT_GLSL=`float hashRoute(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float bruit(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hashRoute(i),hashRoute(i+vec2(1,0)),f.x),mix(hashRoute(i+vec2(0,1)),hashRoute(i+1.),f.x),f.y);}
`;
export function creerMateriauRoute(renderer,pbr,{type='asphalte',sols=null}={}){
  const maxAniso=renderer.capabilities.getMaxAnisotropy();
  for(const t of [pbr.map,pbr.normalMap,pbr.roughnessMap,...(sols?Object.values(sols).flatMap(x=>[x.map,x.normalMap]):[])])
    if(t&&t.anisotropy!==maxAniso){t.anisotropy=maxAniso;t.needsUpdate=true;}
  const params={map:pbr.map,normalMap:pbr.normalMap,roughnessMap:pbr.roughnessMap,aoMap:pbr.aoMap,roughness:.92,metalness:0, // .92 : reflets des phares la nuit
    side:THREE.DoubleSide};
  if(type==='accotement')Object.assign(params,{transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-4});
  const mat=new THREE.MeshStandardMaterial(params);
  mat.userData.routeRealiste=type;mat.userData.anisotropie=maxAniso;
  mat.onBeforeCompile=sh=>{
    if(sols)Object.assign(sh.uniforms,{uGravier:{value:sols.gravier.map},uTerre:{value:sols.terre.map},uHerbe:{value:sols.herbe.map}});
    sh.vertexShader='attribute vec4 aRoute;attribute vec2 aTan;varying vec4 vRoute;varying vec2 vTan;varying vec3 vMondeR;varying vec3 vNormaleR;\n'+sh.vertexShader.replace('#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nvRoute=aRoute;vTan=aTan;vMondeR=(modelMatrix*vec4(transformed,1.)).xyz;vNormaleR=normalize(mat3(modelMatrix)*objectNormal);');
    sh.uniforms.uPluieR=uniformesMonde.pluie;
    sh.fragmentShader='varying vec4 vRoute;varying vec2 vTan;varying vec3 vMondeR;varying vec3 vNormaleR;uniform sampler2D uGravier,uTerre,uHerbe;uniform float uPluieR;\n'+BRUIT_GLSL+sh.fragmentShader;
    const rot='mat2(.8,-.6,.6,.8)';
    let couleur=`
      vec2 pA=vMondeR.xz/4.,pB=${rot}*vMondeR.xz/9.7+17.3;
      float mel=smoothstep(.25,.75,bruit(vMondeR.xz/23.));
      vec3 c=vec3(.30);
      #ifdef USE_MAP
      c=mix(texture2D(map,pA).rgb,texture2D(map,pB).rgb,mel);
      #endif
      c*=.84+.30*(bruit(vMondeR.xz/71.)*.6+bruit(vMondeR.xz/13.)*.4);
      float dl=(vRoute.x-vRoute.y)/.2,g=0.,tache=0.,defaut=0.,flaque=0.,reflet=0.;`;
    if(type==='asphalte')couleur+=`
      c*=1.0*(1.+.10*(smoothstep(.55,.65,bruit(vMondeR.xz/45.+11.))-.5));
      float stries=bruit(vec2(vRoute.x*14.,vRoute.w*.07))*bruit(vec2(vRoute.x*40.,vRoute.w*.2));
      g=exp(-dl*dl)*vRoute.z*(.75+.5*stries);c=mix(c,c*.40,clamp(g,0.,1.)*.90);
      tache=smoothstep(.62,.80,bruit(vMondeR.xz/5.3)*bruit(vMondeR.xz/19.+3.));c*=1.-.45*tache;
      float jt=abs(fract(vRoute.w/61.)-.5)*61.,joint=1.-smoothstep(.03,.07,jt);
      float jc=1.-smoothstep(.004,.012,abs(vRoute.x+(bruit(vec2(vRoute.w*.3,1.))-.5)*.012));
      float fi=abs(bruit(vMondeR.xz*.45)*2.-1.),fis=(1.-smoothstep(0.,.03,fi))*smoothstep(.55,.75,bruit(vMondeR.xz/31.+7.));
      defaut=max(joint,max(jc*.7,fis));c*=1.-.32*defaut;
      float bord=smoothstep(.84,1.,abs(vRoute.x)+(bruit(vMondeR.xz*.8)-.5)*.1);c=mix(c,vec3(.50,.45,.38)*(c.r+c.g+c.b),bord*.42);
      flaque=uPluieR*smoothstep(.56,.66,bruit(vMondeR.xz/7.3+3.)*.75+bruit(vMondeR.xz/2.1)*.25);
      c*=mix(1.,.5,uPluieR);c*=1.-.25*flaque;reflet=clamp(uPluieR*.30+flaque*.5,0.,1.);`;
    else if(type==='vibreur')couleur+=`
      float bande=step(.5,fract(vRoute.w/2.));c=mix(vec3(.62,.07,.06),vec3(.86,.84,.78),bande)*(.80+.25*c.r*2.);
      c*=.85+.15*bruit(vMondeR.xz*3.);`;
    else if(type==='peinture')couleur+=`
      c=vec3(.88,.87,.82)*(.82+.30*c.r)*(1.-.18*smoothstep(.6,.9,bruit(vMondeR.xz*1.7)));`;
    else couleur+=`
      float x=vRoute.x+(bruit(vMondeR.xz*.35)-.5)*.35+(bruit(vMondeR.xz*1.9)-.5)*.08;
      vec3 gr=texture2D(uGravier,vMondeR.xz/2.6).rgb*vec3(.80,.77,.70),te=texture2D(uTerre,vMondeR.xz/3.1).rgb*vec3(.66,.60,.48),
        he=texture2D(uHerbe,vMondeR.xz/3.4).rgb*vec3(.48,.60,.39);
      c=mix(mix(gr,te,smoothstep(.18,.42,x)),he,smoothstep(.38,.70,x));
      diffuseColor.a*=1.-smoothstep(.72,1.,x);`;
    sh.fragmentShader=sh.fragmentShader.replace('#include <map_fragment>',couleur+'\ndiffuseColor.rgb*=c;');
    sh.fragmentShader=sh.fragmentShader.replace('#include <roughnessmap_fragment>',`float roughnessFactor=roughness;
      #ifdef USE_ROUGHNESSMAP
      roughnessFactor*=mix(texture2D(roughnessMap,pA).g,texture2D(roughnessMap,pB).g,mel);
      #endif
      ${type==='asphalte'?'roughnessFactor=mix(roughnessFactor,roughnessFactor*.78,g);roughnessFactor=mix(roughnessFactor,.34,uPluieR*.75);roughnessFactor=mix(roughnessFactor,.07,flaque);':''}
      ${type==='vibreur'||type==='peinture'?'roughnessFactor=.55+.25*roughnessFactor;':''}${type==='accotement'?'roughnessFactor=1.;':''}`);
    sh.fragmentShader=sh.fragmentShader.replace('#include <normal_fragment_maps>',`
      vec3 nT=vec3(0.,0.,1.);
      #ifdef USE_NORMALMAP
      vec3 nA=texture2D(normalMap,pA).xyz*2.-1.,nB=texture2D(normalMap,pB).xyz*2.-1.;nB.xy=transpose(${rot})*nB.xy;
      nT=normalize(mix(nA,nB,mel));nT.xy*=normalScale*${type==='asphalte'?'(1.-.6*g)*(1.-flaque)*(1.-.45*uPluieR)':type==='accotement'?'1.6':'.45'};
      #endif
      vec3 geo=normalize(vNormaleR),Tg=normalize(vec3(1.,0.,0.)-geo*geo.x),Bg=normalize(cross(Tg,geo))*-1.;
      vec3 nW=normalize(Tg*nT.x+Bg*nT.y+geo*nT.z);
      ${type==='vibreur'?`vec3 tW=vec3(vTan.x,0.,vTan.y),lW=vec3(vTan.y,0.,-vTan.x);float ph=fract(vRoute.w/2.);
      float marche=smoothstep(0.,.04,ph)*(1.-smoothstep(.04,.08,ph))-smoothstep(.42,.46,ph)*(1.-smoothstep(.46,.5,ph));
      nW=normalize(nW-tW*marche*1.4+lW*vRoute.x*.30);`:''}
      normal=normalize((viewMatrix*vec4(nW,0.)).xyz);`);
    sh.fragmentShader=sh.fragmentShader.replace('#include <aomap_fragment>',THREE.ShaderChunk.aomap_fragment.replaceAll('vAoMapUv','pA'));
    if(type==='asphalte')sh.fragmentShader=sh.fragmentShader.replace('#include <opaque_fragment>','#include <opaque_fragment>\ngl_FragColor.a=1.-reflet;'); // pouvoir réflecteur pour le SSR
  };
  mat.customProgramCacheKey=()=>'route-'+type;
  return mat;
}
// Rubans le long du tracé : rubanPiste(decalage, demiLargeur, hauteur, couleurs, debut, fin, profil, lateral). Dans la
// bibliothèque depuis le 1er novembre : recopiée par le modèle, cette construction a perdu un indice et troué la route.
export function creerRubansPiste({echant,N,longueurPiste,tangentePiste}){
  const courbures=echant.map((p,i)=>{const a=tangentePiste((i-3)/N),b=tangentePiste((i+3)/N),n=new THREE.Vector3(a.z,0,-a.x);
    return Math.sign(n.dot(b.clone().sub(a)))*a.angleTo(b)/(6/N*longueurPiste);});
  const lisser=(v,r)=>v.map((_,i)=>{let s=0,w=0;for(let k=-r;k<=r;k++){const p=Math.exp(-k*k/(r*r/4));s+=v[(i+k+N)%N]*p;w+=p;}return s/w;});
  const kLisse=lisser(courbures,24),trajectoire=kLisse.map(k=>THREE.MathUtils.clamp(k*42,-.7,.7)),gomme=kLisse.map(k=>.2+.8*THREE.MathUtils.smoothstep(Math.abs(k),.004,.015));
  return function rubanPiste(decalage,demiLargeur,hauteur,couleurs=null,debut=0,fin=N,profil=[[-1,0],[1,0]],lateral=u=>u){
    const positions=[],indices=[],teintes=[],uv=[],route={lateral:[],trajectoire:[],gomme:[],distance:[],tangente:[]},nc=profil.length;
    for(let i=debut;i<=fin;i++){
      const p=echant[i],t=tangentePiste(i/N),n=new THREE.Vector3(t.z,0,-t.x).normalize(),ii=i%N;
      const couleur=couleurs&&new THREE.Color(couleurs[Math.floor(i/2)%couleurs.length]);
      for(const [j,[u,dh]] of profil.entries()){
        positions.push(p.x+n.x*(decalage+u*demiLargeur),p.y+hauteur+dh,p.z+n.z*(decalage+u*demiLargeur));
        uv.push(j/(nc-1),i/N*longueurPiste/16);
        route.lateral.push(lateral(u));route.trajectoire.push(trajectoire[ii]);route.gomme.push(gomme[ii]);
        route.distance.push(i/N*longueurPiste);route.tangente.push([t.x,t.z]);
        if(couleur)teintes.push(couleur.r,couleur.g,couleur.b);
      }
      const k=(i-debut)*nc;
      if(i<fin)for(let c=0;c<nc-1;c++)indices.push(k+c,k+c+nc,k+c+1,k+c+1,k+c+nc,k+c+nc+1);
    }
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    if(couleurs)g.setAttribute('color',new THREE.Float32BufferAttribute(teintes,3));
    g.setIndex(indices);g.computeVertexNormals();return attributsRoute(g,route);
  };
}
// Attributs aRoute d'un ruban le long du tracé : latéral -1..1 (ou 0..1 pour l'accotement), trajectoire et gomme
// calculées depuis la courbure (corde au point de corde, gomme au milieu des virages), distance en mètres.
export function attributsRoute(geometrie,{trajectoire,gomme,distance,lateral,tangente}){
  geometrie.setAttribute('aRoute',new THREE.Float32BufferAttribute(lateral.flatMap((l,i)=>[l,trajectoire[i],gomme[i],distance[i]]),4));
  geometrie.setAttribute('aTan',new THREE.Float32BufferAttribute(tangente.flat(),2));
  return geometrie;
}

// Traces de pneus : bandes continues sous chaque roue (joueur et adversaires), déposées seulement quand le pneu glisse
// (angle de dérive, freinage bloqué, frein à main, patinage, adhérence latérale à la limite), opacité selon le glissement,
// collées au sol (décalage de profondeur), estompées en 90 s, tampon circulaire ; fumée émise aux mêmes points.
export function creerTracesPneus(scene,{max=3600,largeur=.27,fumees=90}={}){
  const pos=new Float32Array(max*4*3),alpha=new Float32Array(max*4),naissance=new Float32Array(max*4).fill(-1e6),uvT=new Float32Array(max*4*2);
  const idx=new Uint32Array(max*6);
  for(let i=0;i<max;i++){const v=i*4;idx.set([v,v+2,v+1,v+1,v+2,v+3],i*6);uvT.set([0,0,1,0,0,1,1,1],i*8);}
  const g=new THREE.BufferGeometry();
  const aPos=new THREE.BufferAttribute(pos,3).setUsage(THREE.DynamicDrawUsage),aAlpha=new THREE.BufferAttribute(alpha,1).setUsage(THREE.DynamicDrawUsage),
    aNais=new THREE.BufferAttribute(naissance,1).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position',aPos);g.setAttribute('aAlpha',aAlpha);g.setAttribute('aNaissance',aNais);g.setAttribute('uv',new THREE.BufferAttribute(uvT,2));
  g.setIndex(new THREE.BufferAttribute(idx,1));g.boundingSphere=new THREE.Sphere(new THREE.Vector3(),1e5);
  const uTemps={value:0};
  const mat=new THREE.MeshBasicMaterial({color:0x0b0b0a,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-6});
  mat.onBeforeCompile=sh=>{sh.uniforms.uTemps=uTemps;
    sh.vertexShader='attribute float aAlpha,aNaissance;varying float vAlphaT;varying vec2 vUvT;uniform float uTemps;\n'+sh.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvAlphaT=aAlpha*(1.-smoothstep(20.,90.,uTemps-aNaissance));vUvT=uv;');
    sh.fragmentShader='varying float vAlphaT;varying vec2 vUvT;\n'+sh.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\nfloat sculpt=.78+.22*step(.5,fract(vUvT.x*7.));diffuseColor.a*=vAlphaT*sculpt*(1.-pow(abs(vUvT.x*2.-1.),6.));');};
  mat.customProgramCacheKey=()=>'traces-pneus';
  const mesh=new THREE.Mesh(g,mat);mesh.frustumCulled=false;mesh.renderOrder=1;mesh.userData.tracesPneus=true;scene.add(mesh);
  // fumée : sprites doux, synchronisés avec le dépôt des traces
  // texture de fumée : blanche partout, seule l'opacité varie (aucun bord sombre au filtrage)
  const tex=(()=>{const n=64,d=new Uint8Array(n*n*4),bl=Array.from({length:9},()=>{const a=Math.random()*6.28,e=Math.random()*.25;
      return [.5+Math.cos(a)*e,.5+Math.sin(a)*e,.12+Math.random()*.14];});
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){let v=0;for(const [bx,by,r] of bl)v+=Math.exp(-(((x+.5)/n-bx)**2+((y+.5)/n-by)**2)/(r*r));
      const m=Math.max(0,1-Math.hypot((x+.5)/n-.5,(y+.5)/n-.5)*2),k=(y*n+x)*4;d.set([255,255,255,Math.round(255*Math.min(1,v*.45)*m*m)],k);}
    const t=new THREE.DataTexture(d,n,n);t.magFilter=t.minFilter=THREE.LinearFilter;t.needsUpdate=true;return t;})();
  const sprites=Array.from({length:fumees},()=>{const s=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthWrite:false,opacity:0,color:0xdedcd4}));
    s.visible=false;s.userData={age:0,vie:0,v:new THREE.Vector3(),force:0};scene.add(s);return s;});
  let tete=0,total=0,indFumee=0,temps=0;const suivis=new Map(),v3=new THREE.Vector3(),w3=new THREE.Vector3(),avant=new THREE.Vector3();
  const etatRoue=new WeakMap();
  function emettreFumee(p,vitesse,force){const s=sprites[indFumee++%fumees],u=s.userData;s.position.copy(p);s.position.y+=.25;
    u.age=0;u.vie=1.3+Math.random()*.9;u.force=force;u.v.set(vitesse.x*.25+(Math.random()-.5)*.8,.6+Math.random()*.6,vitesse.z*.25+(Math.random()-.5)*.8);s.visible=true;}
  function deposer(roue,point,force,vitesse){
    let e=etatRoue.get(roue);if(!e){e={g:null,d:null,p:null,f:0,actif:false,fum:0};etatRoue.set(roue,e);}
    if(force<=.04){e.actif=false;return;}
    if(!e.actif){e.p=point.clone();e.f=force;e.actif=true;e.g=null;return;}
    w3.subVectors(point,e.p);w3.y=0;const l=w3.length();if(l<.22)return;
    if(l>Math.max(3,90*dtCourant)){e.p=point.clone();e.f=force;e.g=null;e.d=null;return;}   // jamais de bande à travers un saut
    w3.multiplyScalar(1/l);const nx=-w3.z*largeur/2,nz=w3.x*largeur/2;
    const gN=[point.x+nx,point.y,point.z+nz],dN=[point.x-nx,point.y,point.z-nz];
    const gA=e.g||[e.p.x+nx,e.p.y,e.p.z+nz],dA=e.d||[e.p.x-nx,e.p.y,e.p.z-nz];
    const i=tete++%max,v=i*4;
    pos.set([...gA,...dA,...gN,...dN],v*3);alpha.set([e.f,e.f,force,force],v);naissance.fill(temps,v,v+4);total++;
    for(const a of [aPos,aAlpha,aNais]){a.addUpdateRange?.(v*a.itemSize,4*a.itemSize);a.needsUpdate=true;}
    e.g=gN;e.d=dN;e.p.copy(point);e.f=force;
    e.fum-=l*(roue.userData.avant?.4:1);if(force>.4&&e.fum<=0){e.fum=2.6;emettreFumee(point,vitesse,force);}
  }
  // glissement observé : dérive (vitesse / cap), accélération longitudinale et latérale, filtrées
  function glissement(objet,dt,indices={}){
    let s=suivis.get(objet);objet.getWorldPosition(v3);objet.getWorldDirection(avant);avant.y=0;avant.normalize();
    if(!s){s={p:v3.clone(),v:new THREE.Vector3(),vl:0,al:0,at:0,lacet:Math.atan2(avant.x,avant.z)};suivis.set(objet,s);return null;}
    // téléportation (placer, retour sur la grille) : saut > 3 m en une image, aucun glissement, bandes coupées
    if(v3.distanceTo(s.p)>Math.max(3,90*dt)){s.p.copy(v3);s.v.set(0,0,0);s.vl=0;s.al=0;s.at=0;s.lacet=Math.atan2(avant.x,avant.z);s.saut=true;return null;}
    const vit=w3.subVectors(v3,s.p).multiplyScalar(1/Math.max(dt,1e-3));vit.y=0;s.p.copy(v3);
    const k=1-Math.exp(-dt/.12);s.v.lerp(vit,k);
    const vl=s.v.dot(avant),lacet=Math.atan2(avant.x,avant.z);let dl=lacet-s.lacet;dl=Math.atan2(Math.sin(dl),Math.cos(dl));s.lacet=lacet;
    s.al+=((vl-s.vl)/Math.max(dt,1e-3)-s.al)*k;s.at+=(Math.abs(s.v.length()*dl/Math.max(dt,1e-3))-s.at)*k;s.vl=vl;
    const vitesse=s.v.length(),derive=vitesse>6?THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(Math.abs(vl)/vitesse,0,1))):0;
    const lat=THREE.MathUtils.smoothstep(derive,5,18),limite=THREE.MathUtils.smoothstep(s.at,10.5,14)*.4;
    const blocage=vitesse>4?THREE.MathUtils.smoothstep(-s.al,10.5,12.5):0,  // au-delà du freinage maximal sans blocage (9,7 m/s²)
      main=indices.freinMain&&vitesse>3?1:0,patin=indices.patinage?.75:0;
    return {av:Math.min(1,Math.max(lat*.65,limite*.8,blocage*.9)),ar:Math.min(1,Math.max(lat,limite,blocage*.5,main,patin)),vitesse:s.v};
  }
  let solDernier=null,dtCourant=1/60;
  const objet={groupe:mesh,
    actualiser(dt,voitures,hauteurSol){
      temps+=dt;dtCourant=dt;uTemps.value=temps;solDernier=hauteurSol;
      for(const {objet,freinMain,patinage} of voitures){
        const r=glissement(objet,dt,{freinMain,patinage});
        if(!r){for(const roue of objet.userData.roues||[]){const e=etatRoue.get(roue);if(e)e.actif=false;}continue;}
        for(const roue of objet.userData.roues||[]){
          roue.getWorldPosition(v3);const sol=hauteurSol?hauteurSol(v3.x,v3.z):v3.y-(roue.userData.rayon||.34);
          v3.y=sol+.012;deposer(roue,v3,roue.userData.avant?r.av:r.ar,r.vitesse);
        }
      }
      let vivantes=0;
      for(const s of sprites){const u=s.userData;if(!s.visible)continue;u.age+=dt;if(u.age>=u.vie){s.visible=false;continue;}vivantes++;
        const t=u.age/u.vie;s.position.addScaledVector(u.v,dt);u.v.multiplyScalar(1-dt*.9);s.scale.setScalar(.7+t*3.2);
        s.material.opacity=Math.sin(Math.min(1,t*4)*Math.PI/2)*(1-t)*.42*u.force;s.material.rotation+=dt*.3;}
      return {segments:total,fumee:vivantes};
    },
    bilan(hauteurSol){let n=0,a=0,e=0;const vus=Math.min(total,max);
      for(let i=0;i<vus;i++){const v=i*4;a+=alpha[v+2]*(1-THREE.MathUtils.smoothstep(temps-naissance[v+2],20,90));n++;
        if(hauteurSol)e=Math.max(e,Math.abs(pos[v*3+7]-hauteurSol(pos[v*3+6],pos[v*3+8])));}
      return {segments:total,alphaMoyen:n?+(a/n).toFixed(3):0,ecartSol:+e.toFixed(3),largeur,max};},
    dispose(){mesh.removeFromParent();g.dispose();mat.dispose();for(const s of sprites){s.removeFromParent();s.material.dispose();}tex.dispose();}};
  mesh.userData.bilan=()=>objet.bilan(solDernier);
  return objet;
}

// Préchauffage du rendu par petits morceaux (31/10) : un jeu qui se charge derrière un autre (aperçu, jeu final) ne doit
// jamais occuper le processus GPU partagé de Firefox plus de quelques ms d'affilée. Firefox n'a pas
// KHR_parallel_shader_compile : liaisons des shaders une à une, envois de textures un à un, puis géométries et ombres
// par lots dans une image de 64×64 (le premier rendu complet envoyait tout d'un bloc : 220 ms, aperçu figé jusqu'à
// 119 ms pendant la lecture d'invite du modèle), enfin un rendu complet et le post-traitement.
export async function prechaufferRendu(renderer,scene,camera,postTraitement=null,{poidsLot=250000}={}){
  const gl=renderer.getContext(),image=()=>new Promise(r=>{requestAnimationFrame(r);setTimeout(r,50);});
  let tranche=performance.now();
  const ceder=async(force=false)=>{gl.getError();if(force||performance.now()-tranche>8){await image();tranche=performance.now();}};
  const objets=[],textures=new Set();
  scene.traverseVisible(o=>{if(!o.material)return;objets.push(o);
    for(const m of [o.material,o.customDepthMaterial,o.customDistanceMaterial].flat())if(m)for(const v of Object.values(m))if(v?.isTexture)textures.add(v);});
  for(const o of objets){renderer.compile(o,camera,scene);await ceder();}
  for(const t of textures){renderer.initTexture(t);await ceder();}
  const etats=new Map(objets.map(o=>[o,[o.visible,o.frustumCulled]])),rt=new THREE.WebGLRenderTarget(64,64);
  const ombresAuto=renderer.shadowMap.autoUpdate,cible=renderer.getRenderTarget();
  renderer.shadowMap.autoUpdate=false;renderer.setRenderTarget(rt);
  try{
    for(const ombres of [false,true]){
      let lot=[],poids=0;
      const rendre=async()=>{if(!lot.length)return;for(const o of objets)o.visible=false;
        for(const o of lot){o.visible=etats.get(o)[0];o.frustumCulled=false;}
        renderer.shadowMap.needsUpdate=ombres;renderer.render(scene,camera);lot=[];poids=0;await ceder(true);};
      for(const o of objets){if(ombres&&!o.castShadow)continue;lot.push(o);
        poids+=(o.geometry?.attributes.position?.count??4)*(o.isInstancedMesh?Math.max(1,o.count):1);if(poids>poidsLot)await rendre();}
      await rendre();
    }
  }finally{for(const [o,[v,f]] of etats){o.visible=v;o.frustumCulled=f;}renderer.setRenderTarget(cible);renderer.shadowMap.autoUpdate=ombresAuto;rt.dispose();}
  renderer.shadowMap.needsUpdate=true;renderer.render(scene,camera);await ceder(true);
  if(postTraitement){await postTraitement.prechauffer?.(ceder);postTraitement.rendre(camera);await ceder(true);}
}

// Pluie : traits en boucle autour de la caméra (coût fixe), une seule géométrie ; route mouillée et flaques via reglerPluieMonde.
// Halos de phares : seulement quand la voiture est vue de face, jamais à travers la carrosserie vue de dos.
export function reglerLueursPhares(lueurs,camera,nuit){const av=new THREE.Vector3(),vers=new THREE.Vector3();
  for(const l of lueurs){const auto=l.parent;if(!auto)continue;auto.getWorldDirection(av);vers.subVectors(camera.position,auto.position).normalize();
    const f=THREE.MathUtils.smoothstep(av.dot(vers),.1,.6);l.material.opacity=nuit*.65*f;l.visible=nuit*f>.02;}}
export function creerPluie(scene,{nombre=5000,rayon=38,hauteur=26}={}){
  const pos=new Float32Array(nombre*6),gr=new Float32Array(nombre*2*3);
  for(let i=0;i<nombre;i++){const x=(Math.random()-.5)*2*rayon,y=Math.random()*hauteur,z=(Math.random()-.5)*2*rayon;
    pos.set([x,y,z,x,y,z],i*6);gr.set([0,Math.random(),Math.random(),1,0,0],i*6);}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('aRel',new THREE.BufferAttribute(gr,3));
  g.boundingSphere=new THREE.Sphere(new THREE.Vector3(),1e6);
  const u={uT:{value:0},uC:{value:new THREE.Vector3()},uA:{value:0},uR:{value:rayon},uH:{value:hauteur}};
  const m=new THREE.ShaderMaterial({transparent:true,depthWrite:false,uniforms:u,
    vertexShader:`attribute vec3 aRel;uniform float uT,uR,uH;uniform vec3 uC;varying float vB;void main(){vec3 p=position;float bas=aRel.x;
      p.y=mod(p.y-uT*(17.+6.*aRel.y),uH);p.x=mod(p.x-uC.x+uR,uR*2.)-uR+uC.x;p.z=mod(p.z-uC.z+uR,uR*2.)-uR+uC.z;p.y+=uC.y-6.;
      p.y+=bas*.55;p.x+=bas*.03;vB=.45+.55*aRel.z;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
    fragmentShader:'uniform float uA;varying float vB;void main(){gl_FragColor=vec4(vec3(.62,.66,.7),.13*uA*vB);}'});
  const l=new THREE.LineSegments(g,m);l.frustumCulled=false;l.visible=false;l.renderOrder=3;scene.add(l);
  return {actualiser(camera,temps,force){u.uT.value=temps;u.uC.value.copy(camera.position);u.uA.value=force;l.visible=force>.01;g.setDrawRange(0,Math.floor(nombre*2*force)&~1);}};
}

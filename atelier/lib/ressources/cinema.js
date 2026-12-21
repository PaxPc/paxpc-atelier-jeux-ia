/**
 * Chaîne « cinéma » de la simulation (1er novembre) : la scène est rendue dans une cible avec profondeur, puis composée.
 *  - composition HDR : reflets en espace écran (SSR), perspective aérienne, nuages mobiles, rayons de lumière, reflets de lentille ;
 *  - flou : profondeur de champ légère et flou de mouvement à haute vitesse (décor seulement, jamais la voiture) ;
 *    la voiture du joueur (objet marqué userData.toujoursNet = true) est repérée par un masque rendu à chaque image :
 *    ses pixels ne sont jamais flous et le flou du décor ne prend pas sa couleur ; sans objet marqué (anciens jeux),
 *    règle d'origine : net à moins de 7 m de la caméra ;
 *  - étalonnage après tone mapping : LUT 3D, vignettage, grain fin ;
 *  - cascades d'ombres du soleil (nettes de près, douces au loin) sans toucher aux matériaux ;
 *  - qualité adaptative : si des images dépassent 24 ms, les effets les moins visibles se réduisent d'abord.
 * Le canal alpha de la cible de scène porte le pouvoir réflecteur (alpha = 1 - reflet) écrit par la route et la carrosserie.
 */
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// --- Cascades : trois lumières directionnelles, chacune pondérée selon la distance à la caméra ------------------------
let cascadesPatch = false;
function patcherCascades() {
  if (cascadesPatch) return; cascadesPatch = true;
  const C = THREE.ShaderChunk;
  C.lights_pars_begin += `
#if NUM_DIR_LIGHTS == 3
float poidsCascade(int i,float z){float a=smoothstep(22.,26.,z),b=smoothstep(100.,112.,z);return i==0?1.-a:(i==1?a*(1.-b):b);}
#endif
`;
  const c = C.lights_fragment_begin, i = c.indexOf('NUM_DIR_LIGHTS > 0'), j = c.indexOf('RE_Direct( directLight', i);
  C.lights_fragment_begin = c.slice(0, j) + '#if NUM_DIR_LIGHTS == 3\ndirectLight.color *= poidsCascade( UNROLLED_LOOP_INDEX, length( vViewPosition ) );\n#endif\n' + c.slice(j);
}
export function creerCascadesSoleil(scene, lumiere) {
  patcherCascades();
  const lumieres = [lumiere, new THREE.DirectionalLight(), new THREE.DirectionalLight()];
  const tailles = [26, 112, 430], cadences = [1, 2, 4], biais = [-.00015, -.0003, -.0006], normales = [.035, .08, .2];
  lumieres.forEach((l, i) => {
    l.castShadow = true; l.shadow.mapSize.set(2048, 2048); l.shadow.bias = biais[i]; l.shadow.normalBias = normales[i];
    Object.assign(l.shadow.camera, { left: -tailles[i], right: tailles[i], top: tailles[i], bottom: -tailles[i], near: 1, far: 1500 });
    l.shadow.camera.updateProjectionMatrix(); l.shadow.autoUpdate = false; l.shadow.needsUpdate = true;
    if (i) scene.add(l, l.target);
  });
  let image = 0, diviseurLoin = 1;
  const centre = new THREE.Vector3(), axeX = new THREE.Vector3(), axeY = new THREE.Vector3(), haut = new THREE.Vector3(0, 1, 0);
  return { lumieres, tailles,
    ralentirLoin(k) { diviseurLoin = k; },
    suivre(position, direction, avant = null) {
      image++;
      axeX.crossVectors(haut, direction).normalize(); axeY.crossVectors(direction, axeX).normalize();
      lumieres.forEach((l, i) => {
        // centre décalé vers l'avant, calé sur la grille des texels : pas de scintillement quand la voiture avance
        centre.copy(position); if (avant) centre.addScaledVector(avant, tailles[i] * .55);
        const texel = 2 * tailles[i] / 2048, x = centre.dot(axeX), y = centre.dot(axeY);
        centre.addScaledVector(axeX, Math.round(x / texel) * texel - x).addScaledVector(axeY, Math.round(y / texel) * texel - y);
        l.target.position.copy(centre); l.position.copy(centre).addScaledVector(direction, 700);
        l.target.updateMatrixWorld();
        if (i) { l.color.copy(lumiere.color); l.intensity = lumiere.intensity; }
        l.shadow.needsUpdate = image % (cadences[i] * (i === 2 ? diviseurLoin : 1)) === 0;
      });
    } };
}

// --- Shaders ------------------------------------------------------------------------------------------------------------
const VS = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
const COMMUN = `
varying vec2 vUv;uniform sampler2D tProfondeur;uniform mat4 uInvProj,uMonde;uniform vec3 uCam;
vec3 vuePos(vec2 uv,float d){vec4 v=uInvProj*vec4(vec3(uv,d)*2.-1.,1.);return v.xyz/v.w;}
vec3 mondePos(vec3 v){return (uMonde*vec4(v,1.)).xyz;}
float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float bruit(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+1.),f.x),f.y);}
`;
const SSR = COMMUN + `
uniform sampler2D tScene;uniform mat4 uProj,uVue;uniform int uPas;
void main(){
  float d=texture2D(tProfondeur,vUv).r;vec4 s=texture2D(tScene,vUv);float reflet=1.-s.a;
  gl_FragColor=vec4(0.,0.,0.,1.);if(d>=.9999995||reflet<.02)return;
  vec3 P=vuePos(vUv,d),N=normalize(cross(dFdx(P),dFdy(P)));if(dot(N,P)>0.)N=-N;
  vec3 V=normalize(P),R=reflect(V,N);float fres=pow(1.-max(dot(-V,N),0.),4.)*.9+.1;
  if(R.z>.35)return;
  float t=.25+.4*ign(gl_FragCoord.xy),pas=.45;vec3 c=vec3(0.);float tr=0.;
  for(int i=0;i<uPas;i++){
    vec3 Q=P+R*t;vec4 q=uProj*vec4(Q,1.);vec2 uv=q.xy/q.w*.5+.5;
    if(any(lessThan(uv,vec2(.005)))||any(greaterThan(uv,vec2(.995))))break;
    float ds=texture2D(tProfondeur,uv).r;
    if(ds<.9999995){vec3 S=vuePos(uv,ds);float e=S.z-Q.z;
      if(e>0.&&e<pas*2.5+.3){float bord=smoothstep(0.,.08,min(min(uv.x,1.-uv.x),min(uv.y,1.-uv.y)));
        c=texture2D(tScene,uv).rgb;tr=bord*(1.-float(i)/float(uPas));break;}}
    t+=pas;pas*=1.22;
  }
  gl_FragColor=vec4(min(c,vec3(6.))*tr*fres*reflet,1.);
}`;
const RAYONS = `
varying vec2 vUv;uniform sampler2D tProfondeur;uniform vec2 uSoleilUV;uniform float uForce;uniform int uPas;
float ign(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
void main(){
  float s=0.;vec2 dv=(uSoleilUV-vUv)/float(uPas);vec2 uv=vUv+dv*ign(gl_FragCoord.xy);float poids=1.;
  for(int i=0;i<uPas;i++){if(uv.x>0.&&uv.x<1.&&uv.y>0.&&uv.y<1.&&texture2D(tProfondeur,uv).r>=.9999995)s+=poids;poids*=.965;uv+=dv;}
  gl_FragColor=vec4(vec3(s/float(uPas)*uForce),1.);
}`;
const COMPOSITION_VS = `
varying vec2 vUv;varying float vSoleilVu;uniform sampler2D tProfondeur;uniform vec2 uSoleilUV;uniform float uDevant;
void main(){vUv=uv;float n=0.;for(int x=-2;x<=2;x++)for(int y=-2;y<=2;y++){vec2 q=uSoleilUV+vec2(float(x),float(y))*.006;
  if(q.x>0.&&q.x<1.&&q.y>0.&&q.y<1.&&textureLod(tProfondeur,q,0.).r>=.9999995)n+=1.;}
  vSoleilVu=n/25.*uDevant;gl_Position=vec4(position.xy,0.,1.);}`;
const COMPOSITION = COMMUN + `
varying float vSoleilVu;
uniform sampler2D tScene,tSSR,tRayons;uniform vec3 uSoleil,uCouleurSoleil,uHorizon;uniform vec2 uSoleilUV;uniform float uJour,uCrepuscule,uTemps,uAspect,uSSR,uRayons,uAerien,uPluie;
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*bruit(p);p=p*2.03+vec2(11.3,7.1);a*=.5;}return s;}
void main(){
  vec4 s=texture2D(tScene,vUv);vec3 c=s.rgb;float d=texture2D(tProfondeur,vUv).r;
  vec3 V=vuePos(vUv,d),W=mondePos(V),ray=normalize(W-uCam);
  float clarte=max(uJour,uCrepuscule);
  if(d>=.9999995){
    if(ray.y>.015){ // nuages mobiles par-dessus le ciel photographié, éclairés d'après sa propre luminosité
      vec2 p=ray.xz/(ray.y+.14)*1.15+vec2(uTemps*.012,uTemps*.005);
      float n=fbm(p)*.72+fbm(p*2.7+3.1)*.28,dens=smoothstep(mix(.50,.34,uPluie),mix(.78,.60,uPluie),n)*smoothstep(.015,.2,ray.y);
      float lum=dot(c,vec3(.2126,.7152,.0722));
      vec3 nuage=vec3(lum)*mix(1.12,.7,uPluie)+uCouleurSoleil*uCrepuscule*.35*smoothstep(.2,1.,dot(ray,uSoleil)+.3);
      c=mix(c,nuage,dens*mix(.25,.62,clarte)*mix(.75,1.,uPluie));
    }
  }else{
    c+=texture2D(tSSR,vUv).rgb*uSSR;
    // perspective aérienne : extinction exponentielle dépendant de l'altitude, teintée vers le soleil
    float dist=length(V),ext=1.-exp(-dist*uAerien*exp(-max(W.y,0.)*.004));
    vec3 ciel=mix(uHorizon,uCouleurSoleil*1.15,pow(max(dot(ray,uSoleil),0.),6.)*.75*clarte)*mix(.35,1.05,clarte);
    c=mix(c,ciel,ext);
  }
  c+=uCouleurSoleil*texture2D(tRayons,vUv).r*uRayons*clarte*(1.-uPluie);
  c*=mix(vec3(1.),vec3(1.07,1.,.82),uCrepuscule*(d>=.9999995?.45:1.)*(1.-uPluie)); // balance des blancs chaude en fin de journée
  // reflets de lentille discrets : halo et trois fantômes alignés sur le soleil
  if(vSoleilVu>.01&&uPluie<.5){
    vec2 a=vec2(uAspect,1.),q=(vUv-.5)*a,sp=(uSoleilUV-.5)*a;float l=0.;
    l+=.035/(1.+length(q-sp)*22.);
    l+=.012*smoothstep(.055,.04,length(q+sp*.45));l+=.008*smoothstep(.10,.075,length(q+sp*.8));l+=.006*smoothstep(.03,.02,length(q-sp*.35));
    c+=uCouleurSoleil*l*vSoleilVu*2.2;
  }
  gl_FragColor=vec4(c,1.);
}`;
const FLOU = COMMUN + `
uniform sampler2D tDiffuse,tNet;uniform mat4 uVPPrec;uniform float uMouvement,uDof,uNet;uniform int uPas;
const vec2 DISQUE[8]=vec2[8](vec2(.71,.14),vec2(-.29,.76),vec2(-.82,-.2),vec2(.2,-.89),vec2(.38,.41),vec2(-.43,.13),vec2(-.1,-.46),vec2(.5,-.36));
void main(){
  vec4 base=texture2D(tDiffuse,vUv);float d=texture2D(tProfondeur,vUv).r;vec3 V=vuePos(vUv,d);float z=d>=.9999995?4000.:-V.z;
  // voiture du joueur : masque exact (uNet) ; sinon règle d'origine (moins de 7 m nette) ; le décor fuit
  if(uNet>.5){vec2 m=texture2D(tNet,vUv).rg;if(m.g>.5&&abs(m.r-z)<.8+.02*z){gl_FragColor=base;return;}}
  vec2 vit=vec2(0.);
  if(uMouvement>0.&&(uNet>.5||z>7.)){vec4 pp=uVPPrec*vec4(mondePos(d>=.9999995?V*.9999:V),1.);vit=(vUv-(pp.xy/pp.w*.5+.5))*uMouvement*(uNet>.5?1.:smoothstep(7.,14.,z));
    float m=length(vit);if(m>.035)vit*=.035/m;}
  float coc=uDof*(smoothstep(320.,1400.,z)*1.+(1.-smoothstep(.6,2.4,z))*.8);
  if(dot(vit,vit)<1e-7&&coc<.2){gl_FragColor=base;return;}
  vec3 s=base.rgb;float n=1.,j=ign(gl_FragCoord.xy)-.5;vec2 px=coc/vec2(textureSize(tDiffuse,0));
  for(int i=0;i<uPas;i++){float t=(float(i)+.5+j)/float(uPas)-.5;vec2 q=vUv+vit*t*2.+DISQUE[i]*px;
    if(uNet>.5&&texture2D(tNet,q).g>.5)continue; // le décor ne bave pas sur la voiture du joueur
    s+=texture2D(tDiffuse,q).rgb;n+=1.;}
  gl_FragColor=vec4(s/n,1.);
}`;
const ETALONNAGE = `
varying vec2 vUv;uniform sampler2D tDiffuse;uniform highp sampler3D tLUT;uniform float uTemps,uGrain,uVignette,uForceLUT;
float h(vec2 p){p=fract(p*vec2(443.897,441.423));p+=dot(p,p.yx+19.19);return fract((p.x+p.y)*p.x);}
void main(){
  vec3 c=clamp(texture2D(tDiffuse,vUv).rgb,0.,1.);
  c=mix(c,texture(tLUT,c*(32./33.)+.5/33.).rgb,uForceLUT);
  vec2 q=(vUv-.5)*vec2(1.25,1.);c*=1.-uVignette*smoothstep(.34,.92,length(q));
  float g=h(gl_FragCoord.xy*.73+fract(uTemps*7.3)*91.)-.5,l=dot(c,vec3(.3,.59,.11));
  c+=g*uGrain*(1.-.65*smoothstep(.1,.9,l));
  gl_FragColor=vec4(c,1.);
}`;
// Étalonnage cinéma généré : ombres légèrement froides, hautes lumières chaudes, courbe en S douce, saturation contenue.
function creerLUT(n = 33) {
  const d = new Uint8Array(n * n * n * 4); let k = 0;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    let R = r / (n - 1), G = g / (n - 1), B = b / (n - 1);
    const s = x => x + .16 * (x * x * (3 - 2 * x) - x) * 2.2;
    R = s(R); G = s(G); B = s(B);
    const l = .3 * R + .59 * G + .11 * B, om = (1 - l) * (1 - l), ha = l * l;
    R += -.018 * om + .030 * ha; G += .002 * om + .010 * ha; B += .026 * om - .030 * ha;
    const sat = 1.06; R = l + (R - l) * sat; G = l + (G - l) * sat; B = l + (B - l) * sat;
    const o = x => Math.round(255 * Math.min(1, Math.max(0, x)));
    d[k++] = o(R); d[k++] = o(G); d[k++] = o(B); d[k++] = 255;
  }
  const t = new THREE.Data3DTexture(d, n, n, n);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}
function mat(fragmentShader, uniforms, vertexShader = VS) {
  return new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, depthTest: false, depthWrite: false, glslVersion: null });
}

// Niveaux de qualité, du plus complet au plus économe : on retire d'abord ce qui se voit le moins.
const NIVEAUX = [
  { dof: 1, flouPas: 8, ssrPas: 28, rayonsPas: 32, mouvement: 1, ssr: 1, rayons: 1, loin: 1 },
  { dof: 0, flouPas: 6, ssrPas: 28, rayonsPas: 32, mouvement: 1, ssr: 1, rayons: 1, loin: 1 },
  { dof: 0, flouPas: 6, ssrPas: 18, rayonsPas: 24, mouvement: 1, ssr: 1, rayons: 1, loin: 2 },
  { dof: 0, flouPas: 4, ssrPas: 12, rayonsPas: 16, mouvement: 1, ssr: 1, rayons: 1, loin: 2 },
  { dof: 0, flouPas: 0, ssrPas: 12, rayonsPas: 16, mouvement: 0, ssr: 1, rayons: 1, loin: 3 },
  { dof: 0, flouPas: 0, ssrPas: 0, rayonsPas: 16, mouvement: 0, ssr: 0, rayons: 1, loin: 3 },
  { dof: 0, flouPas: 0, ssrPas: 0, rayonsPas: 0, mouvement: 0, ssr: 0, rayons: 0, loin: 4 },
];

export function creerChaineCinema(renderer, scene, camera, { apercu = false } = {}) {
  const uInvProj = { value: new THREE.Matrix4() }, uMonde = { value: new THREE.Matrix4() }, uCam = { value: new THREE.Vector3() };
  const uProj = { value: new THREE.Matrix4() }, uVue = { value: new THREE.Matrix4() }, uVPPrec = { value: new THREE.Matrix4() };
  const taille = renderer.getDrawingBufferSize(new THREE.Vector2());
  const depth = new THREE.DepthTexture(taille.x, taille.y, THREE.UnsignedIntType);
  depth.minFilter = depth.magFilter = THREE.NearestFilter;
  const rtScene = new THREE.WebGLRenderTarget(taille.x, taille.y, { type: THREE.HalfFloatType, depthTexture: depth, depthBuffer: true, samples: apercu || globalThis.__sondeSansEcran || new URLSearchParams(location.search).has('vram') ? 0 : 4, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const rtSSR = new THREE.WebGLRenderTarget(taille.x >> 1, taille.y >> 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const rtRayons = new THREE.WebGLRenderTarget(taille.x >> 1, taille.y >> 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const communs = { tProfondeur: { value: depth }, uInvProj, uMonde, uCam };
  const U = { soleil: { value: new THREE.Vector3(0, 1, 0) }, couleur: { value: new THREE.Color(1, 1, 1) }, horizon: { value: new THREE.Color(.7, .8, .9) },
    jour: { value: 1 }, crepuscule: { value: 0 }, temps: { value: 0 }, pluie: { value: 0 }, soleilUV: { value: new THREE.Vector2(.5, .5) }, devant: { value: 0 } };
  const matSSR = mat(SSR, { ...communs, tScene: { value: rtScene.texture }, uProj, uVue, uPas: { value: 28 } });
  const matRayons = mat(RAYONS, { tProfondeur: { value: depth }, uSoleilUV: U.soleilUV, uForce: { value: 0 }, uPas: { value: 32 } });
  const matCompo = mat(COMPOSITION, { ...communs, tScene: { value: rtScene.texture }, tSSR: { value: rtSSR.texture }, tRayons: { value: rtRayons.texture },
    uSoleil: U.soleil, uCouleurSoleil: U.couleur, uHorizon: U.horizon, uSoleilUV: U.soleilUV, uDevant: U.devant, uJour: U.jour, uCrepuscule: U.crepuscule, uTemps: U.temps,
    uAspect: { value: taille.x / taille.y }, uSSR: { value: 1 }, uRayons: { value: .55 }, uAerien: { value: 1 / 3000 }, uPluie: U.pluie }, COMPOSITION_VS);
  const quad = new FullScreenQuad(matCompo), noir = new THREE.Color(0, 0, 0);
  const etat = { niveau: 0, logiciel: false, apercu, maxNiveau: NIVEAUX.length - 1 };
  const proj = new THREE.Vector3();
  class PasseScene extends Pass {
    constructor() { super(); this.needsSwap = false; this.camera = camera; }
    setSize(w, h) { rtScene.setSize(w, h); rtSSR.setSize(w >> 1, h >> 1); rtRayons.setSize(w >> 1, h >> 1); matCompo.uniforms.uAspect.value = w / h; }
    render(rd, _w, readBuffer) {
      const cam = this.camera, q = NIVEAUX[etat.niveau];
      rd.setRenderTarget(rtScene); rd.clear(); rd.render(scene, cam);
      uInvProj.value.copy(cam.projectionMatrixInverse); uMonde.value.copy(cam.matrixWorld); uCam.value.setFromMatrixPosition(cam.matrixWorld);
      uProj.value.copy(cam.projectionMatrix); uVue.value.copy(cam.matrixWorldInverse);
      proj.copy(uCam.value).addScaledVector(U.soleil.value, 3000).project(cam);
      const devant = U.soleil.value.dot(cam.getWorldDirection(new THREE.Vector3())) > .05 && U.soleil.value.y > -.02;
      U.soleilUV.value.set(proj.x * .5 + .5, proj.y * .5 + .5);
      const horsCadre = Math.max(0, Math.abs(proj.x) - 1, Math.abs(proj.y) - 1);
      U.devant.value = devant ? 1 - THREE.MathUtils.smoothstep(horsCadre, 0, .9) : 0;
      if (q.ssr) { matSSR.uniforms.uPas.value = q.ssrPas; quad.material = matSSR; rd.setRenderTarget(rtSSR); quad.render(rd); }
      else { rd.setRenderTarget(rtSSR); rd.setClearColor(noir, 1); rd.clear(); }
      if (q.rayons && U.devant.value > .01) { matRayons.uniforms.uPas.value = q.rayonsPas; matRayons.uniforms.uForce.value = U.devant.value; quad.material = matRayons; rd.setRenderTarget(rtRayons); quad.render(rd); }
      else { rd.setRenderTarget(rtRayons); rd.setClearColor(noir, 1); rd.clear(); }
      quad.material = matCompo; rd.setRenderTarget(this.renderToScreen ? null : readBuffer); quad.render(rd);
    }
    dispose() { rtScene.dispose(); rtSSR.dispose(); rtRayons.dispose(); depth.dispose(); quad.dispose(); }
  }
  // masque de la voiture du joueur : distance à la caméra (r) et couverture (g), rendu sur le calque 30
  const rtNet = new THREE.WebGLRenderTarget(taille.x, taille.y, { type: THREE.HalfFloatType, depthBuffer: true });
  const matNet = new THREE.ShaderMaterial({ vertexShader: 'varying float vZ;\n#include <common>\nvoid main(){vec4 mv=modelViewMatrix*vec4(position,1.);vZ=-mv.z;gl_Position=projectionMatrix*mv;}',
    fragmentShader: 'varying float vZ;void main(){gl_FragColor=vec4(vZ,1.,0.,1.);}', side: THREE.DoubleSide });
  const CALQUE_NET = 30, camNet = new THREE.PerspectiveCamera(); let nets = [], recherche = 0;
  const matFlou = mat(FLOU, { ...communs, tDiffuse: { value: null }, tNet: { value: rtNet.texture }, uNet: { value: 0 }, uVPPrec, uMouvement: { value: 0 }, uDof: { value: 1.6 }, uPas: { value: 8 } });
  function rendreMasqueNet(rd, cam) {
    if (recherche-- <= 0) { recherche = 60; nets = []; scene.traverse(o => { if (o.userData.toujoursNet) nets.push(o); });
      for (const o of nets) o.traverse(c => c.layers.enable(CALQUE_NET)); }
    matFlou.uniforms.uNet.value = nets.length ? 1 : 0; if (!nets.length) return;
    camNet.copy(cam); camNet.layers.set(CALQUE_NET);
    const bg = scene.background, ov = scene.overrideMaterial, auto = rd.shadowMap.autoUpdate, cc = rd.getClearColor(new THREE.Color()), ca = rd.getClearAlpha();
    scene.background = null; scene.overrideMaterial = matNet; rd.shadowMap.autoUpdate = false;
    rd.setRenderTarget(rtNet); rd.setClearColor(noir, 0); rd.clear(); rd.render(scene, camNet);
    scene.background = bg; scene.overrideMaterial = ov; rd.shadowMap.autoUpdate = auto; rd.setClearColor(cc, ca);
  }
  const courant = new THREE.Matrix4();
  class PasseFlou extends Pass {
    constructor() { super(); this.q = new FullScreenQuad(matFlou); this.camera = camera; this.precedente = new THREE.Vector3(); this.tPrec = performance.now(); this.vitesse = 0; }
    render(rd, writeBuffer, readBuffer) {
      const cam = this.camera, q = NIVEAUX[etat.niveau], t = performance.now(), dt = Math.max(1, t - this.tPrec) / 1000; this.tPrec = t;
      const p = uCam.value, v = p.distanceTo(this.precedente) / dt; this.precedente.copy(p);
      if (v < 200) this.vitesse += (v - this.vitesse) * .15;
      matFlou.uniforms.tDiffuse.value = readBuffer.texture;
      // flou de mouvement à partir de 90 km/h, jamais pour un saut de caméra
      matFlou.uniforms.uMouvement.value = q.mouvement && !etat.sansFlouMouvement && v < 200 ? THREE.MathUtils.smoothstep(this.vitesse, 25, 55) * .6 : 0;
      matFlou.uniforms.uDof.value = q.dof ? 1.6 : 0; matFlou.uniforms.uPas.value = Math.max(q.flouPas, 1);
      if (matFlou.uniforms.uMouvement.value > 0 || q.dof) rendreMasqueNet(rd, cam); else matFlou.uniforms.uNet.value = 0;
      rd.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.q.render(rd);
      uVPPrec.value.copy(courant.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    }
    setSize(w, h) { rtNet.setSize(w, h); }
    dispose() { this.q.dispose(); rtNet.dispose(); matNet.dispose(); }
  }
  const lut = creerLUT();
  const matEtal = mat(ETALONNAGE, { tDiffuse: { value: null }, tLUT: { value: lut }, uTemps: U.temps, uGrain: { value: .022 }, uVignette: { value: .20 }, uForceLUT: { value: 1 } });
  class PasseEtalonnage extends Pass {
    constructor() { super(); this.q = new FullScreenQuad(matEtal); }
    render(rd, writeBuffer, readBuffer) { matEtal.uniforms.tDiffuse.value = readBuffer.texture; rd.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.q.render(rd); }
    dispose() { this.q.dispose(); lut.dispose(); }
  }
  // adaptation : plus de 8 % d'images > 24 ms (image de vsync manquée) sur 2 s => un cran de moins (3 s de grâce après chaque changement)
  let tPrec = 0, nb = 0, lentes = 0, tFen = 0, grace = 5000, surNiveau = () => {};
  // logiciel (sondes sans écran) : effets coûteux coupés d'emblée ; ils restent déclarés et contrôlés par l'audit
  const gl = renderer.getContext(), info = gl.getExtension('WEBGL_debug_renderer_info');
  const nomRendu = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  etat.logiciel = !!globalThis.__sondeSansEcran || /llvmpipe|softpipe|swiftshader|software/i.test(nomRendu);
  etat.niveau = etat.logiciel ? etat.maxNiveau : apercu ? 2 : 0;
  if (etat.logiciel) grace = Infinity;
  function mesurer(t) {
    if (!tPrec) { tPrec = tFen = t; return; }
    const d = t - tPrec; tPrec = t;
    if (d > 250) { nb = lentes = 0; tFen = t; return; }   // pause, onglet caché : aucun jugement
    if (grace > 0) { grace -= d; nb = lentes = 0; tFen = t; return; }
    nb++; if (d > 24) lentes++;
    if (t - tFen >= 2000) {
      if (nb && lentes / nb > .08 && etat.niveau < etat.maxNiveau) { etat.niveau++; grace = 3000; surNiveau(etat.niveau); }
      nb = lentes = 0; tFen = t;
    }
  }
  return {
    PasseScene, PasseFlou, PasseEtalonnage, etat, uniformes: U, rtScene, profondeur: depth, materiaux: [matSSR, matRayons, matCompo, matFlou, matEtal], quad,
    effets: () => ({ cinema: true, tonemapping: renderer.toneMapping === THREE.AgXToneMapping ? 'agx' : renderer.toneMapping === THREE.ACESFilmicToneMapping ? 'aces' : 'autre',
      ssr: true, rayons: true, aerien: matCompo.uniforms.uAerien.value > 0, nuages: true, flare: true, flou: true, dof: true, lut: matEtal.uniforms.uForceLUT.value > 0,
      grain: matEtal.uniforms.uGrain.value > 0, vignette: matEtal.uniforms.uVignette.value > 0, niveau: etat.niveau, logiciel: etat.logiciel, rendu: nomRendu, msRendu: +(etat.msRendu || 0).toFixed(2),
      flouMouvement: +matFlou.uniforms.uMouvement.value.toFixed(3), flouMouvementCoupe: !!etat.sansFlouMouvement, masqueVoiture: matFlou.uniforms.uNet.value > .5 }),
    regler({ soleil, couleur, horizon, jour, crepuscule, pluie } = {}) {
      if (soleil) U.soleil.value.copy(soleil); if (couleur) U.couleur.value.copy(couleur); if (horizon) U.horizon.value.copy(horizon);
      if (jour !== undefined) U.jour.value = jour; if (crepuscule !== undefined) U.crepuscule.value = crepuscule; if (pluie !== undefined) U.pluie.value = pluie;
    },
    surNiveau(f) { surNiveau = f; },
    image(t) { U.temps.value = t / 1000; mesurer(t); },
  };
}

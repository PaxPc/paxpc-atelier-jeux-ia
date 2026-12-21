// Textures PBR de l'atelier, préparées chez l'abonné à partir des originaux 2K de Poly Haven (CC0, téléchargés à leur
// source) : même chaîne que l'atelier (sharp 0.35.5), octets identiques, vérifiés ensuite par l'installeur.
//   node textures.mjs DOSSIER_SHARP DOSSIER_SOURCES DOSSIER_SORTIE NOM...
//   sources : NOM/{couleur,normale,ao,rugosite}.jpg ; sortie : NOM/{couleur,normale,orm}{,_1k}.jpg
import fs from 'node:fs/promises';
import path from 'node:path';
const [dSharp, src, out, ...noms] = process.argv.slice(2);
const sharp = (await import(path.join(dSharp, 'node_modules/sharp/dist/index.mjs'))).default;
const SOLS = new Set(['sol_foret', 'sol_rocheux']);   // compléments « qualité » : 2K et 1K tirés directement des originaux
const jpeg = (q) => ({ quality: q, chromaSubsampling: '4:4:4' });
async function orm(nom, taille, fichier, resizeOpts) {
  const lire = (c) => sharp(path.join(src, nom, c + '.jpg')).resize(taille, taille, resizeOpts).greyscale().raw().toBuffer();
  const ao = await lire('ao'), ro = await lire('rugosite'), b = Buffer.alloc(taille * taille * 3);
  for (let i = 0; i < ao.length; i++) { b[3 * i] = ao[i]; b[3 * i + 1] = ro[i]; }
  await sharp(b, { raw: { width: taille, height: taille, channels: 3 } }).jpeg(jpeg(88)).toFile(fichier);
}
for (const nom of noms) {
  const dir = path.join(out, nom); await fs.mkdir(dir, { recursive: true });
  if (SOLS.has(nom)) {
    for (const [taille, suf] of [[2048, ''], [1024, '_1k']]) {
      for (const c of ['couleur', 'normale']) await sharp(path.join(src, nom, c + '.jpg')).resize(taille, taille).jpeg(jpeg(88)).toFile(path.join(dir, c + suf + '.jpg'));
      await orm(nom, taille, path.join(dir, 'orm' + suf + '.jpg'));
    }
  } else {
    for (const c of ['couleur', 'normale']) await sharp(path.join(src, nom, c + '.jpg')).resize(2048, 2048, { fit: 'fill' }).jpeg(jpeg(88)).toFile(path.join(dir, c + '.jpg'));
    await orm(nom, 2048, path.join(dir, 'orm.jpg'));
    for (const c of ['couleur', 'normale', 'orm']) await sharp(path.join(dir, c + '.jpg')).resize(1024, 1024).jpeg(jpeg(90)).toFile(path.join(dir, c + '_1k.jpg'));
  }
  console.log(nom, 'ok');
}

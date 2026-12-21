#!/usr/bin/env bash
# Fabrique le fichier unique à distribuer : build/installer-atelier-jeux-ia.run
set -euo pipefail
R=$(cd "$(dirname "$0")/.." && pwd); cd "$R"
paquet/construire-paquet.sh "$@"
A=build/atelier
mkdir -p $A/.installeur
cp installeur/requirements.txt installeur/requirements-3d.txt installeur/etape-3d.sh installeur/modeles-3d.txt installeur/sources-3d.txt installeur/ciels.txt installeur/ciels_2k.py installeur/textures.txt installeur/textures.mjs installeur/textures-attendues.txt installeur/npm.txt installeur/modeles-sources.txt installeur/modeles-attendus.txt $A/.installeur/; cp -r installeur/chaine-modeles $A/.installeur/; cp installeur/desinstaller.sh installeur/icone.svg installeur/icone-arret.svg installeur/icone-desinstaller.svg $A/; chmod +x $A/desinstaller.sh
rm -f $A/voix/*.onnx.json   # la voix (et son .json) sont téléchargés à leur source, révision figée
VERSION=$(date +%Y.%m.%d)-$(git -C "$R" rev-parse --short HEAD 2>/dev/null || echo local)
PAQUETS=$(grep -v '^#' installeur/paquets-apt.txt | xargs)
tar -C build -czf build/charge.tar.gz atelier
sed -e "s|@VERSION@|$VERSION|" -e "s|@PAQUETS_APT@|$PAQUETS|" -e "s|@ESPACE_GO@|90|" installeur/entete.sh > build/installer-atelier-jeux-ia.run
cat build/charge.tar.gz >> build/installer-atelier-jeux-ia.run; rm build/charge.tar.gz
chmod +x build/installer-atelier-jeux-ia.run
bash -n <(sed '/^__ARCHIVE_ATELIER__$/q' build/installer-atelier-jeux-ia.run)
sha256sum build/installer-atelier-jeux-ia.run > build/installer-atelier-jeux-ia.run.sha256
echo "✔ $(ls -la build/installer-atelier-jeux-ia.run | awk '{print $5}') octets — build/installer-atelier-jeux-ia.run ($VERSION)"

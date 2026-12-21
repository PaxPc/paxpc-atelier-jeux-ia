# Étape de l'installeur (lue par entete.sh avec « source ») : générateur 3D local de l'atelier.
#   modèles (empreintes SHA-256 vérifiées), sources figées, environnement Python (empreintes vérifiées), extensions
#   compilées pour la R9700, conversion DINOv3. Reprise automatique : chaque partie déjà faite est sautée.
# Utilise les fonctions de entete.sh : etape ok info alerte echec journal telecharger.
G3D="$DEST/3d"; SRC3D="$DEST/.installeur/sources-3d"; mkdir -p "$G3D/modeles" "$G3D/src" "$SRC3D"

# --- modèles (≈ 27 Go) -------------------------------------------------------------------------------------------
while IFS='|' read -r d f t s u; do
  [[ -z $d || $d == \#* ]] && continue
  mkdir -p "$G3D/modeles/$d/$(dirname "$f")"
  telecharger "$f" "3d/modeles/$d" "$t" "$s" "$u"
done < "$DEST/.installeur/modeles-3d.txt"

# --- DINOv3 (analyse d'image de TRELLIS.2) : poids timm publics convertis au format transformers, à l'identique ----
if [[ ! -f $G3D/modeles/dinov3/model.safetensors ]]; then
  NEED_DINO=1
fi

# --- sources figées (archives vérifiées) ----------------------------------------------------------------------------
source_3d() { # nom taille sha url -> archive vérifiée dans $SRC3D
  local n=$1 t=$2 s=$3 u=$4 a="$SRC3D/$1.tar.gz"
  if [[ -f $a && $(sha256sum "$a" | cut -d' ' -f1) == "$s" ]]; then return 0; fi
  journal curl -sL --fail --retry 5 -o "$a" "$u" || echec "Téléchargement des sources de $n impossible."
  [[ $(sha256sum "$a" | cut -d' ' -f1) == "$s" ]] || { rm -f "$a"; echec "Sources de $n abîmées (empreinte incorrecte)." "Relancez l'installeur."; }
}
extraire_3d() { # nom destination
  rm -rf "$2"; mkdir -p "$2"; tar -xzf "$SRC3D/$1.tar.gz" -C "$2" --strip-components=1 || echec "Archive des sources de $1 abîmée."
}
VERSION_3D=$(sha256sum "$DEST/.installeur/sources-3d.txt" "$DEST/.installeur/requirements-3d.txt" "$G3D/construire-extensions.sh" \
  "$G3D/trellis2-rocm.diff" "$G3D/corriger_cumesh_io.py" "$G3D/sans_nvdiffrast.py" "$G3D/trame_uv.py" | sha256sum | cut -c1-16)
if [[ -f $G3D/.version && $(cat "$G3D/.version") == "$VERSION_3D" && -x $G3D/.venv/bin/python ]]; then
  ok "Générateur 3D déjà installé."
else
  info "Sources du générateur 3D (TRELLIS.2, CuMesh, FlexGEMM, Eigen)…"
  while IFS='|' read -r n t s u; do [[ -z $n || $n == \#* ]] && continue; source_3d "$n" "$t" "$s" "$u"; done < "$DEST/.installeur/sources-3d.txt"
  CONSTR="$SRC3D/construction"; rm -rf "$CONSTR"; mkdir -p "$CONSTR"
  extraire_3d TRELLIS.2 "$CONSTR/TRELLIS.2"; extraire_3d eigen-ovoxel "$CONSTR/TRELLIS.2/o-voxel/third_party/eigen"
  extraire_3d CuMesh "$CONSTR/CuMesh"; extraire_3d cubvh "$CONSTR/CuMesh/third_party/cubvh"
  extraire_3d eigen-cubvh "$CONSTR/CuMesh/third_party/cubvh/third_party/eigen"; extraire_3d FlexGEMM "$CONSTR/FlexGEMM"
  journal patch -d "$CONSTR/TRELLIS.2" -p1 -i "$G3D/trellis2-rocm.diff" || echec "Correctifs ROCm de TRELLIS.2 inapplicables." "Détail : $JOURNAL"

  info "Environnement Python du générateur 3D (PyTorch pour ROCm, ≈ 6,7 Go, empreintes vérifiées)…"
  rm -rf "$G3D/.venv"
  journal python3 -m venv "$G3D/.venv" || echec "Création de l'environnement Python 3D impossible."
  PIP_NO_CACHE_DIR=1 journal "$G3D/.venv/bin/pip" install --disable-pip-version-check -q --require-hashes \
      -r "$DEST/.installeur/requirements-3d.txt" || echec "Installation des bibliothèques du générateur 3D impossible." "Détail : $JOURNAL"

  info "Compilation des extensions 3D pour la R9700 (environ 10 minutes)…"
  journal bash "$G3D/construire-extensions.sh" "$G3D/.venv/bin/python" "$CONSTR" || echec "Compilation du générateur 3D impossible." "Détail : $JOURNAL"
  rm -rf "$G3D/src/TRELLIS.2"; cp -a "$CONSTR/TRELLIS.2" "$G3D/src/TRELLIS.2"; rm -rf "$G3D/src/TRELLIS.2/o-voxel"
  rm -rf "$CONSTR"
  echo "$VERSION_3D" > "$G3D/.version"
  ok "Générateur 3D installé."
fi

if [[ -n ${NEED_DINO:-} ]]; then
  journal "$G3D/.venv/bin/python" "$G3D/convertir_dinov3.py" "$G3D/modeles/dinov3-timm" "$G3D/modeles/dinov3" \
    || echec "Préparation du modèle DINOv3 impossible." "Détail : $JOURNAL"
  cp "$G3D/dinov3/config.json" "$G3D/dinov3/preprocessor_config.json" "$G3D/modeles/dinov3/"
  ok "Modèle d'analyse d'image (DINOv3) préparé."
fi

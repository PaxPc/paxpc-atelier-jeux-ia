#!/usr/bin/env bash
# =====================================================================================================
#  Atelier de jeux vidéo IA — installeur
#  Pour : Ubuntu 26.04 + carte AMD Radeon AI PRO R9700 (32 Go)
#  Lancer : clic droit sur le fichier > « Exécuter comme un programme » (une fenêtre de terminal s'ouvre),
#           ou dans un terminal :   bash installer-atelier-jeux-ia.run
#  Tout est automatique. Le mot de passe de l'ordinateur est demandé UNE fois, au début (installation des logiciels).
#  On peut relancer l'installeur à tout moment : il reprend là où il s'était arrêté (téléchargements compris).
# =====================================================================================================
set -uo pipefail
VERSION_INSTALLEUR="@VERSION@"
DEST="${ATELIER_DEST:-$HOME/atelier-jeux-ia}"
SOI="$(readlink -f "$0")"
if [[ ! -t 0 || ! -t 1 ]] && [[ -z ${ATELIER_SANS_FENETRE:-} && -n ${WAYLAND_DISPLAY:-}${DISPLAY:-} ]]; then
  # lancé depuis le gestionnaire de fichiers (clic droit « Exécuter comme un programme ») : aucune fenêtre où écrire
  # ni où taper le mot de passe -> l'installeur se rouvre dans une fenêtre de terminal, qui reste ouverte à la fin
  CMD="export ATELIER_SANS_FENETRE=1${ATELIER_DEST:+ ATELIER_DEST=$(printf %q "$ATELIER_DEST")}; bash $(printf %q "$SOI"); echo; read -rp 'Appuyez sur Entrée pour fermer cette fenêtre…' _"
  for TERMINAL in ptyxis gnome-terminal kgx x-terminal-emulator; do
    command -v "$TERMINAL" >/dev/null || continue
    case $TERMINAL in
      ptyxis) exec ptyxis --new-window --title "Installation de l'Atelier de jeux vidéo IA" -- bash -c "$CMD" ;;
      gnome-terminal|kgx) exec "$TERMINAL" -- bash -c "$CMD" ;;
      *) exec "$TERMINAL" -e bash -c "$CMD" ;;
    esac
  done
  command -v notify-send >/dev/null && notify-send "Atelier de jeux vidéo IA" "Aucun terminal trouvé : ouvrez un terminal et tapez  bash $SOI"
  exit 1
fi
export LC_ALL=C.UTF-8 DEBIAN_FRONTEND=noninteractive USER="${USER:-$(id -un)}"

# ---------- sources d'origine, figées (commit + empreinte SHA-256) ------------------------------------
HF=https://huggingface.co
MODELES=(
 # fichier|dossier|taille_octets|sha256|url
 "Qwen3.6-35B-A3B-UD-Q5_K_XL.gguf|models|26592508896|25233af7642e3a91bd52cc4aeefdbd4a117479088e06cf1aea5b6bedb443c506|$HF/unsloth/Qwen3.6-35B-A3B-GGUF/resolve/a483e9e6cbd595906af30beda3187c2663a1118c/Qwen3.6-35B-A3B-UD-Q5_K_XL.gguf"
 "ggml-large-v3-turbo.bin|models|1624555275|1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69|$HF/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo.bin"
 "fr_FR-siwis-medium.onnx|voix|63221984|b1d946fd68d0347155fa59bce0a018924abbef3c1561181db45ca463d83963ef|$HF/rhasspy/piper-voices/resolve/7e394cbe8861b97c4b4bccbae60f2ce57dcd916f/fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx"
 "fr_FR-siwis-medium.onnx.json|voix|6369|3b3efdbcdcae930c40d8255527170ec5c87bf05e510b67f53d75fd028df40f43|$HF/rhasspy/piper-voices/resolve/7e394cbe8861b97c4b4bccbae60f2ce57dcd916f/fr/fr_FR/siwis/medium/fr_FR-siwis-medium.onnx.json"
 "silero_vad.onnx|vad|2327524|1a153a22f4509e292a94e67d6f9b85e8deb25b4988682b7e174c65279d8788e3|https://github.com/snakers4/silero-vad/raw/v6.2/src/silero_vad/data/silero_vad.onnx"
)
LLAMA_COMMIT=f5027fb21307eb264aed483242603d68c87b0fe3
WHISPER_COMMIT=231638a0717b7822784297e5980965ffcec05810
PAQUETS_APT=(@PAQUETS_APT@)
ESPACE_MIN_GO=@ESPACE_GO@

# ---------- affichage ----------------------------------------------------------------------------------
if [[ -t 1 ]]; then V=$'\e[32m'; R=$'\e[31m'; J=$'\e[33m'; B=$'\e[36m'; G=$'\e[1m'; N=$'\e[0m'; else V= R= J= B= G= N=; fi
ETAPE=0; NB_ETAPES=9
etape() { ETAPE=$((ETAPE+1)); echo; echo "${G}${B}━━ Étape $ETAPE/$NB_ETAPES : $* ━━${N}"; }
ok()    { echo "${V}✔ $*${N}"; }
info()  { echo "  $*"; }
alerte(){ echo "${J}⚠ $*${N}"; }
echec() { echo; echo "${R}${G}✖ $1${N}"; shift; for l in "$@"; do echo "${R}  $l${N}"; done
          echo; echo "  Rien n'est perdu : corrigez le problème puis relancez l'installeur, il reprendra où il s'est arrêté."
          echo "  Journal détaillé : $JOURNAL"; exit 1; }
octets_go() { awk -v o="$1" 'BEGIN{printf "%.1f", o/1e9}' | tr . ,; }
taille() { if (( $1 >= 1000000000 )); then echo "$(octets_go "$1") Go"; elif (( $1 >= 1000000 )); then echo "$(( $1/1000000 )) Mo"; else echo "$(( ($1+999)/1000 )) ko"; fi; }

mkdir -p "$DEST/.installeur" 2>/dev/null || { echo "Impossible de créer $DEST"; exit 1; }
JOURNAL="$DEST/.installeur/journal.txt"
exec 3>>"$JOURNAL"; echo "=== $(date '+%F %T') installeur $VERSION_INSTALLEUR ===" >&3
journal() { "$@" >&3 2>&1; }
T_DEBUT=$(date +%s)
# caches des outils (pip, compilateur ROCm, MIOpen, Triton, Hugging Face) dans le dossier de l'atelier, pas dans ~/.cache
export XDG_CACHE_HOME="$DEST/.cache" MIOPEN_USER_DB_PATH="$DEST/.cache/miopen-db" MIOPEN_CUSTOM_CACHE_DIR="$DEST/.cache/miopen" \
  TRITON_CACHE_DIR="$DEST/.cache/triton" FLEX_GEMM_AUTOTUNE_CACHE_PATH="$DEST/.cache/flex_gemm/autotune_cache.json" \
  HF_HOME="$DEST/.cache/huggingface"
# dossiers de cache déjà présents avant la 1re installation : la désinstallation ne retirera que ceux créés depuis
CACHES_PERSO=".cache/comgr .cache/miopen .config/miopen .triton .flex_gemm .cache/Microsoft/DeveloperTools"
[[ -f $DEST/.installeur/caches-avant.txt ]] || for d in $CACHES_PERSO; do [[ -e $HOME/$d ]] && echo "$d"; done > "$DEST/.installeur/caches-avant.txt"

# archive intégrée (atelier, listes des téléchargements) : extraite dès le début pour annoncer la taille à télécharger
TMPX=$(mktemp -d); trap 'rm -rf "$TMPX"' EXIT
LIGNE=$(awk '/^__ARCHIVE_ATELIER__$/{print NR+1; exit}' "$SOI")
tail -n +"$LIGNE" "$SOI" | tar -xz -C "$TMPX" || { echo "Le fichier de l'installeur est abîmé (archive illisible) : retéléchargez-le."; exit 1; }
LISTES="$TMPX/atelier/.installeur"
echo "${G}Atelier de jeux vidéo IA — installation (version $VERSION_INSTALLEUR)${N}"
echo "Dossier d'installation : $DEST"
[[ $EUID -eq 0 ]] && { echo "${R}Ne lancez pas l'installeur avec sudo : lancez-le normalement (bash installer-atelier-jeux-ia.run).${N}"; exit 1; }

# =====================================================================================================
etape "vérification de l'ordinateur"
. /etc/os-release 2>/dev/null
if [[ ${ID:-} == ubuntu && ${VERSION_ID:-} == 26.04 ]]; then ok "Ubuntu 26.04 détecté."
else
  alerte "Ce système est « ${PRETTY_NAME:-inconnu} ». L'atelier n'a été testé que sur Ubuntu 26.04."
  [[ ${ATELIER_FORCER:-} == 1 ]] || echec "Installation arrêtée : système non pris en charge." "Pour essayer quand même : ATELIER_FORCER=1 bash $(basename "$SOI")"
fi
[[ $(uname -m) == x86_64 ]] || echec "Processeur non pris en charge ($(uname -m)) : il faut un PC x86_64."
CARTE=""
for d in /sys/bus/pci/devices/*; do
  [[ $(cat "$d/vendor" 2>/dev/null) == 0x1002 && $(cat "$d/device" 2>/dev/null) == 0x7551 ]] && CARTE=$d && break
done
if [[ -z $CARTE ]]; then
  echec "Carte graphique AMD Radeon AI PRO R9700 introuvable." \
        "Cartes détectées : $(lspci 2>/dev/null | grep -iE 'vga|display|3d' | cut -d: -f3- | paste -sd';')" \
        "L'atelier a besoin de cette carte (32 Go de mémoire vidéo)."
fi
ok "Carte AMD Radeon AI PRO R9700 détectée ($(basename "$CARTE"))."
[[ -r $CARTE/mem_info_vram_total ]] || echec "Le pilote AMD (amdgpu) ne gère pas la carte." \
   "Vérifiez qu'Ubuntu est à jour (Logiciels et mises à jour) puis redémarrez l'ordinateur."
VRAM=$(cat "$CARTE/mem_info_vram_total")
(( VRAM >= 30000000000 )) || echec "Mémoire vidéo insuffisante : $(( VRAM / 1073741824 )) Go (il faut la version 32 Go de la carte)."
ok "Mémoire vidéo : $(( (VRAM + 536870912) / 1073741824 )) Go."
MEM_KO=$(awk '/MemTotal/{print $2}' /proc/meminfo)
(( MEM_KO >= 15000000 )) || alerte "Mémoire vive : $((MEM_KO/1000000)) Go. 16 Go ou plus sont recommandés."
# espace disque : ce qui reste à télécharger + logiciels
DEJA=0; for m in "${MODELES[@]}"; do IFS='|' read -r f d t s u <<<"$m"; for x in "$DEST/$d/$f" "$DEST/$d/$f.part"; do [[ -f $x ]] && DEJA=$((DEJA+$(stat -c %s "$x"))); done; done
for x in "$DEST"/3d/modeles/*/* "$DEST"/3d/modeles/*/*/*; do [[ -f $x ]] && DEJA=$((DEJA+$(stat -c %s "$x"))); done   # générateur 3D déjà téléchargé
[[ -d $DEST/3d/.venv ]] && DEJA=$((DEJA+$(du -sb "$DEST/3d/.venv" | cut -f1)))
LIBRE=$(df -B1 --output=avail "$DEST" | tail -1)
BESOIN=$(( ESPACE_MIN_GO*1000000000 - DEJA ))
(( LIBRE >= BESOIN )) || echec "Espace disque insuffisant : $(octets_go "$LIBRE") Go libres, il en faut $(octets_go "$BESOIN") Go." \
   "Libérez de la place (Corbeille, Téléchargements…) puis relancez."
ok "Espace disque : $(octets_go "$LIBRE") Go libres (besoin : $(octets_go "$BESOIN") Go)."
LIBRE_RACINE=$(df -B1 --output=avail / | tail -1)
(( LIBRE_RACINE >= 8000000000 )) || echec "Espace insuffisant sur le disque système : $(octets_go "$LIBRE_RACINE") Go libres, il en faut 8 Go."
internet() { curl -sfI -m 20 https://huggingface.co >/dev/null 2>&1 && return 0
  wget -q --no-hsts --spider -T 20 https://huggingface.co 2>/dev/null; local rc=$?; (( rc == 0 || rc == 5 )); }  # 5 = certificats pas encore installés
if ! internet; then
  echec "Pas d'accès à Internet (huggingface.co injoignable)." "Vérifiez la connexion puis relancez."
fi
ok "Connexion Internet disponible."
# ce qui reste à télécharger : modèles d'IA, générateur 3D, ciels (tailles exactes), logiciels (estimation mesurée)
reste_fichier() { local c=$1 t=$2; if [[ -f $c && $(stat -c %s "$c") == "$t" ]]; then echo 0; elif [[ -f $c.part ]]; then echo $(( t - $(stat -c %s "$c.part") )); else echo "$t"; fi; }
RESTE=0
for m in "${MODELES[@]}"; do IFS='|' read -r f d t s u <<<"$m"; RESTE=$(( RESTE + $(reste_fichier "$DEST/$d/$f" "$t") )); done
while IFS='|' read -r d f t s u; do [[ -z $d || $d == \#* ]] && continue; RESTE=$(( RESTE + $(reste_fichier "$DEST/3d/modeles/$d/$f" "$t") )); done < "$LISTES/modeles-3d.txt"
while IFS='|' read -r n t s u t2 s2; do [[ -z $n || $n == \#* ]] && continue; RESTE=$(( RESTE + $(reste_fichier "$DEST/lib/ressources/ciels/${n}_4k.hdr" "$t") )); done < "$LISTES/ciels.txt"
# textures PBR : originaux Poly Haven (2K) + sharp (registre npm), seulement si les textures préparées manquent
textures_ok() { local l f s; while IFS='|' read -r f s; do [[ -f $DEST/lib/ressources/$f && $(sha256sum "$DEST/lib/ressources/$f" | cut -d' ' -f1) == "$s" ]] || return 1; done < "$1"; }
if ! textures_ok "$LISTES/textures-attendues.txt"; then
  while IFS='|' read -r n c t s u; do [[ -z $n || $n == \#* ]] && continue; RESTE=$(( RESTE + $(reste_fichier "$DEST/.installeur/textures-sources/$n/$c.jpg" "$t") )); done < "$LISTES/textures.txt"
fi
# végétation et rochers : originaux Poly Haven (glTF) + chaîne de préparation de l'atelier (Node.js, registre npm)
if ! textures_ok "$LISTES/modeles-attendus.txt"; then
  while IFS='|' read -r p t s u; do [[ -z $p || $p == \#* ]] && continue; RESTE=$(( RESTE + $(reste_fichier "$DEST/.installeur/chaine-modeles/ressources-brutes/$p" "$t") )); done < "$LISTES/modeles-sources.txt"
fi
textures_ok "$LISTES/textures-attendues.txt" && textures_ok "$LISTES/modeles-attendus.txt" || RESTE=$(( RESTE + 19000000 ))   # paquets npm (sharp, glTF-Transform, three…)
LOGICIELS=0
[[ -x $DEST/3d/.venv/bin/python ]] || LOGICIELS=$(( LOGICIELS + 6700000000 ))      # PyTorch pour ROCm et bibliothèques 3D
[[ -x $DEST/.venv/bin/python ]] || LOGICIELS=$(( LOGICIELS + 600000000 ))          # Python de l'atelier + Firefox de vérification
command -v hipcc >/dev/null || LOGICIELS=$(( LOGICIELS + 1500000000 ))           # paquets Ubuntu (ROCm, compilateur)
RESTE=$(( RESTE + LOGICIELS ))
# débit mesuré 8 s sur un fichier de Hugging Face (wget : curl n'est pas installé sur un Ubuntu 26.04 vierge)
DEBIT=$(( $(timeout 9 wget -q --no-hsts --no-check-certificate -O - "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo.bin" 2>/dev/null | head -c 400000000 | wc -c) / 8 ))
(( DEBIT > 100000 )) || DEBIT=5000000
DUREE_DL=$(( RESTE / DEBIT )); DUREE_TOT=$(( DUREE_DL + 45*60 ))
echo
echo "${G}  À télécharger : $(octets_go "$RESTE") Go   •   Espace disque requis : $(octets_go "$BESOIN") Go   •   Durée estimée : $(( DUREE_TOT/3600 )) h $(( DUREE_TOT%3600/60 )) min${N}"
info "(téléchargement ≈ $(( DUREE_DL/60 )) min au débit mesuré de $(( DEBIT/1000000 )) Mo/s, puis ≈ 45 min de compilation, d'installation et d'essais)"
info "Seule question : le mot de passe de l'ordinateur, juste après. Ensuite l'installation se fait seule."

# =====================================================================================================
etape "installation des logiciels nécessaires (mot de passe demandé une seule fois)"
info "Ubuntu va vous demander le mot de passe de votre session (les caractères ne s'affichent pas, c'est normal)."
# sudo-rs (Ubuntu 26.04) n'affiche ses invites qu'en anglais : le mot de passe est demandé ici, en français
mot_de_passe() {
  sudo -n true 2>/dev/null && return 0
  local mdp i
  for i in 1 2 3; do
    IFS= read -rsp "Mot de passe de $USER : " mdp < /dev/tty || return 1; echo
    printf '%s\n' "$mdp" | sudo -S -p "" -v 2>/dev/null && { mdp=; return 0; }
    (( i < 3 )) && echo "Mot de passe incorrect, réessayez."
  done
  mdp=; return 1
}
mot_de_passe || echec "Mot de passe refusé : l'installation des logiciels est impossible sans lui."
( while true; do sleep 50; sudo -n true 2>/dev/null || exit; kill -0 $$ 2>/dev/null || exit; done ) & GARDE_SUDO=$!
trap 'kill $GARDE_SUDO 2>/dev/null; rm -rf "$TMPX"' EXIT
# opérations atomiques PCIe : sans elles, ROCm refuse les noyaux « hostcall » (le générateur 3D en a besoin)
if sudo journalctl -k -b 0 -q --no-pager 2>/dev/null | grep -q "$(basename "$CARTE").*PCIE atomic ops is not supported"; then
  SANS_ATOMIQUES=1
  alerte "L'emplacement de la carte ne permet pas les « opérations atomiques PCIe » (port relié au chipset, rallonge ou boîtier externe)."
  info "L'IA et la voix marcheront, mais pas la fabrication d'objets 3D. Solution : mettre la carte dans le premier"
  info "emplacement PCIe x16 (celui relié au processeur), puis relancer l'installeur."
fi
dpkg-query -W -f='${Package}\n' 2>/dev/null | sort > "$DEST/.installeur/paquets-avant.txt"
info "Mise à jour de la liste des logiciels…"
journal sudo apt-get update || echec "La mise à jour de la liste des logiciels a échoué (apt-get update)."
info "Installation de ${#PAQUETS_APT[@]} paquets (ROCm, compilateur, Python, son…). Cela peut prendre 5 à 15 minutes."
if ! journal sudo apt-get install -y --no-install-recommends "${PAQUETS_APT[@]}"; then
  echec "L'installation des paquets a échoué." "Fermez « Logiciels » ou toute mise à jour en cours, puis relancez." "Détail : fin du journal $JOURNAL"
fi
dpkg-query -W -f='${Package}\n' | sort | comm -13 "$DEST/.installeur/paquets-avant.txt" - > "$DEST/.installeur/paquets-ajoutes.nouveaux"
cat "$DEST/.installeur/paquets-ajoutes.nouveaux" >> "$DEST/.installeur/paquets-ajoutes.txt"; sort -u -o "$DEST/.installeur/paquets-ajoutes.txt" "$DEST/.installeur/paquets-ajoutes.txt"
ok "Logiciels installés ($(wc -l < "$DEST/.installeur/paquets-ajoutes.nouveaux") nouveaux paquets)."
for g in render video; do
  if ! id -nG "$USER" | tr ' ' '\n' | grep -qx $g; then
    journal sudo usermod -aG $g "$USER" && echo $g >> "$DEST/.installeur/groupes-ajoutes.txt"
  fi
done
if ! [[ -r /dev/kfd && -w /dev/kfd ]]; then
  alerte "Accès à la carte pour le calcul (/dev/kfd) pas encore actif : il le sera après redémarrage de la session."
  KFD_A_REDEMARRER=1
fi

# =====================================================================================================
etape "copie de l'atelier"
# mise à jour sans perdre les jeux créés ni les modèles déjà téléchargés
cp -a "$TMPX/atelier/." "$DEST/" || echec "Copie de l'atelier impossible." "Détail : $JOURNAL"
mkdir -p "$DEST"/{models,jeux,logs,vad,voix,llama,whisper}
chmod +x "$DEST"/bin/* "$DEST/desinstaller.sh"
ok "Atelier copié dans $DEST."
# garde thermique (mesure B6 : réglages d'usine, la mémoire de la carte atteint 92 °C en 11 min de créations) :
# copiée hors de $DEST (un service root ne doit pas exécuter un fichier modifiable par l'utilisateur)
journal sudo install -m 755 -o root -g root "$DEST/bin/garde-thermique" /usr/local/sbin/atelier-garde-thermique \
  && printf '%s\n' "[Unit]" "Description=Atelier de jeux IA : garde thermique de la carte (seuil par capteur)" \
     "After=multi-user.target" "" "[Service]" "ExecStart=/usr/local/sbin/atelier-garde-thermique" "Restart=always" \
     "RestartSec=2" "" "[Install]" "WantedBy=multi-user.target" | journal sudo tee /etc/systemd/system/atelier-garde-thermique.service \
  && if [[ -d /run/systemd/system ]]; then
       journal sudo systemctl daemon-reload && journal sudo systemctl enable atelier-garde-thermique \
         && journal sudo systemctl restart atelier-garde-thermique
     else   # système démarré sans systemd (conteneur de test) : garde lancée pour cette session seulement
       sudo pkill -f '[a]telier-garde-thermique' 2>/dev/null; sudo setsid -f /usr/local/sbin/atelier-garde-thermique </dev/null >/dev/null 2>&1 \
         && sleep 2 && pgrep -f '[a]telier-garde-thermique' >/dev/null
     fi \
  || echec "Installation de la garde thermique de la carte impossible." "Détail : $JOURNAL"
ok "Garde thermique de la carte active (limite 260 W ; ralentit puis arrête selon chaque capteur : bord, jonction, mémoire)."

# =====================================================================================================
etape "téléchargement des modèles d'IA (≈ 28 Go, reprise automatique en cas de coupure)"
barre() { # fichier.part taille_totale pid
  local p=$1 tot=$2 pid=$3 t0 o0 o pct n v reste
  t0=$(date +%s); o0=$(stat -c %s "$p" 2>/dev/null || echo 0)
  while kill -0 "$pid" 2>/dev/null; do
    o=$(stat -c %s "$p" 2>/dev/null || echo 0); pct=$(( o*100/tot )); n=$(( pct*30/100 ))
    v=$(( (o-o0) / ( $(date +%s)-t0+1 ) ))
    if (( v > 0 )); then reste=$(( (tot-o)/v )); reste="$((reste/60)) min $((reste%60)) s"; else reste="…"; fi
    printf '\r  [%-30s] %3d %%  %s / %s Go  %s Mo/s  reste %s   ' "$(printf '%*s' $n '' | tr ' ' '#')" $pct \
      "$(octets_go "$o")" "$(octets_go "$tot")" "$(( v/1000000 ))" "$reste"
    sleep 1
  done; echo
}
telecharger() { # fichier dossier taille sha url
  local f=$1 d=$2 t=$3 s=$4 u=$5 c="$DEST/$2/$1" essai
  if [[ -f $c && $(stat -c %s "$c") == "$t" ]]; then
    # déjà là (installation précédente ou copie préalable) : empreinte vérifiée une fois, mémorisée à côté du fichier
    if [[ $(cat "$c.verifie" 2>/dev/null) == "$s $(stat -c %Y "$c")" ]]; then ok "$f déjà présent et vérifié."; return 0; fi
    info "Vérification de l'intégrité de $f (déjà présent)…"
    if [[ $(sha256sum "$c" | cut -d' ' -f1) == "$s" ]]; then echo "$s $(stat -c %Y "$c")" > "$c.verifie"; ok "$f déjà présent et vérifié."; return 0; fi
    alerte "$f est présent mais abîmé (empreinte incorrecte) : il est supprimé et retéléchargé."; rm -f "$c" "$c.verifie"
  fi
  info "$f ($(taille "$t")) depuis $(echo "$u" | cut -d/ -f3-5)"
  for essai in $(seq 1 30); do
    curl -sL --fail -C - --connect-timeout 30 --speed-limit 20000 --speed-time 60 -o "$c.part" "$u" 2>>"$JOURNAL" & local pid=$!
    barre "$c.part" "$t" $pid; wait $pid; local rc=$?
    [[ -f $c.part && $(stat -c %s "$c.part") -ge $t ]] && break
    [[ $rc == 22 || $rc == 33 ]] && [[ -f $c.part && $(stat -c %s "$c.part") -gt $t ]] && rm -f "$c.part"
    alerte "Connexion interrompue (code $rc). Nouvelle tentative $essai/30 dans 10 s… (la partie déjà téléchargée est gardée)"
    sleep 10
  done
  [[ -f $c.part && $(stat -c %s "$c.part") == "$t" ]] || echec "Téléchargement de $f impossible après 30 tentatives." "Relancez l'installeur plus tard : il reprendra où il s'est arrêté."
  info "Vérification de l'intégrité de $f…"
  if [[ $(sha256sum "$c.part" | cut -d' ' -f1) != "$s" ]]; then
    rm -f "$c.part"; echec "Le fichier $f est abîmé (empreinte incorrecte) : il a été supprimé." "Relancez l'installeur pour le retélécharger."
  fi
  mv "$c.part" "$c"; echo "$s $(stat -c %Y "$c")" > "$c.verifie"; ok "$f téléchargé et vérifié."
}
for m in "${MODELES[@]}"; do IFS='|' read -r f d t s u <<<"$m"; telecharger "$f" "$d" "$t" "$s" "$u"; done
info "Ciels HDRI (Poly Haven, CC0)…"
mkdir -p "$DEST/lib/ressources/ciels"
while IFS='|' read -r n t s u t2 s2; do [[ -z $n || $n == \#* ]] && continue; telecharger "${n}_4k.hdr" lib/ressources/ciels "$t" "$s" "$u"; done < "$DEST/.installeur/ciels.txt"
TEX_A_FAIRE=; MOD_A_FAIRE=
textures_ok "$DEST/.installeur/textures-attendues.txt" || TEX_A_FAIRE=1
textures_ok "$DEST/.installeur/modeles-attendus.txt" || MOD_A_FAIRE=1
if [[ -n $TEX_A_FAIRE ]]; then
  info "Textures (originaux Poly Haven, CC0)…"
  while IFS='|' read -r n c t s u; do [[ -z $n || $n == \#* ]] && continue; mkdir -p "$DEST/.installeur/textures-sources/$n"; telecharger "$c.jpg" ".installeur/textures-sources/$n" "$t" "$s" "$u"; done < "$DEST/.installeur/textures.txt"
fi
if [[ -n $MOD_A_FAIRE ]]; then
  info "Végétation et rochers (originaux Poly Haven, CC0, ≈ 2 Go)…"
  while IFS='|' read -r p t s u; do [[ -z $p || $p == \#* ]] && continue; mkdir -p "$DEST/.installeur/chaine-modeles/ressources-brutes/$(dirname "$p")"
    telecharger "$(basename "$p")" ".installeur/chaine-modeles/ressources-brutes/$(dirname "$p")" "$t" "$s" "$u"; done < "$DEST/.installeur/modeles-sources.txt"
fi
if [[ -n $TEX_A_FAIRE$MOD_A_FAIRE ]]; then
  info "Outils de préparation des images et des modèles 3D (sharp, glTF-Transform, three : registre npm)…"
  ON="$DEST/.installeur/outils-node"; mkdir -p "$ON/archives"
  while IFS='|' read -r n v u i; do
    [[ -z $n || $n == \#* ]] && continue
    a="$ON/archives/$(basename "$u")"
    [[ -f $a && "sha512-$(openssl dgst -sha512 -binary "$a" | base64 -w0)" == "$i" ]] || journal curl -sfL --retry 5 -o "$a" "$u" || echec "Téléchargement de $n (registre npm) impossible."
    [[ "sha512-$(openssl dgst -sha512 -binary "$a" | base64 -w0)" == "$i" ]] || { rm -f "$a"; echec "$n : archive abîmée (empreinte incorrecte)." "Relancez l'installeur."; }
    rm -rf "$ON/node_modules/$n"; mkdir -p "$ON/node_modules/$n"; tar -xzf "$a" -C "$ON/node_modules/$n" --strip-components=1 || echec "Archive de $n illisible."
  done < "$DEST/.installeur/npm.txt"
  ok "Sources des textures et des modèles téléchargées et vérifiées."
fi

# =====================================================================================================
etape "compilation du moteur d'IA pour la R9700 (llama.cpp et whisper.cpp, 10 à 25 minutes)"
SRC="$DEST/.installeur/sources"; mkdir -p "$SRC"
export HIPCXX="$(hipconfig -l 2>/dev/null)/clang" HIP_PATH="$(hipconfig -R 2>/dev/null)"
compiler() { # nom commit url_archive cible_dossier options_cmake cibles...
  local nom=$1 commit=$2 url=$3 cible=$4 opts=$5; shift 5
  if [[ -f $DEST/$cible/.commit && $(cat "$DEST/$cible/.commit") == "$commit" && -x $DEST/$cible/$1 ]]; then ok "$nom déjà compilé."; return; fi
  info "Téléchargement des sources de $nom (commit ${commit:0:7})…"
  journal curl -sL --fail --retry 5 -C - -o "$SRC/$nom.tar.gz" "$url" || { rm -f "$SRC/$nom.tar.gz"; journal curl -sL --fail --retry 5 -o "$SRC/$nom.tar.gz" "$url"; } \
    || echec "Téléchargement des sources de $nom impossible."
  rm -rf "$SRC/$nom"; mkdir -p "$SRC/$nom"; tar -xzf "$SRC/$nom.tar.gz" -C "$SRC/$nom" --strip-components=1 || echec "Archive des sources de $nom abîmée."
  info "Compilation de $nom (le ventilateur du processeur peut accélérer, c'est normal)…"
  journal cmake -S "$SRC/$nom" -B "$SRC/$nom/build" -DGGML_HIP=ON -DGPU_TARGETS=gfx1201 -DCMAKE_BUILD_TYPE=Release \
      $opts || echec "Préparation de la compilation de $nom impossible (cmake)." "Détail : $JOURNAL"
  journal cmake --build "$SRC/$nom/build" -j"$(nproc)" --target "$@" || echec "Compilation de $nom impossible." "Détail : $JOURNAL"
  rm -rf "${DEST:?}/$cible"; mkdir -p "$DEST/$cible"
  for b in "$@"; do cp -a "$SRC/$nom/build/bin/$b" "$DEST/$cible/"; done
  find "$SRC/$nom/build" -name '*.so*' -exec cp -a {} "$DEST/$cible/" \;
  echo "$commit" > "$DEST/$cible/.commit"; rm -rf "$SRC/$nom"
  ok "$nom compilé."
}
compiler llama.cpp "$LLAMA_COMMIT" "https://github.com/ggml-org/llama.cpp/archive/$LLAMA_COMMIT.tar.gz" llama \
  "-DGGML_HIP_ROCWMMA_FATTN=ON -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_USE_PREBUILT_UI=OFF" llama-server
compiler whisper.cpp "$WHISPER_COMMIT" "https://github.com/ggml-org/whisper.cpp/archive/$WHISPER_COMMIT.tar.gz" whisper \
  "-DWHISPER_BUILD_TESTS=OFF" whisper-server

# =====================================================================================================
etape "environnement Python et navigateur de vérification des jeux"
if [[ ! -x $DEST/.venv/bin/python ]]; then journal python3 -m venv "$DEST/.venv" || echec "Création de l'environnement Python impossible."; fi
info "Installation des bibliothèques Python (FastAPI, Piper, ONNX Runtime, Playwright…)…"
PIP_NO_CACHE_DIR=1 journal "$DEST/.venv/bin/pip" install --disable-pip-version-check -q -r "$DEST/.installeur/requirements.txt" \
  || echec "Installation des bibliothèques Python impossible." "Détail : $JOURNAL"
info "Téléchargement du Firefox de vérification (Playwright)…"
PLAYWRIGHT_BROWSERS_PATH="$DEST/.playwright" journal "$DEST/.venv/bin/playwright" install firefox \
  || echec "Téléchargement du navigateur de vérification impossible." "Détail : $JOURNAL"
ok "Python et navigateur de vérification prêts."
CIELS_2K=()
while IFS='|' read -r n t s u t2 s2; do
  [[ -z $n || $n == \#* ]] && continue
  c="$DEST/lib/ressources/ciels/${n}_2k.hdr"
  [[ -f $c && $(stat -c %s "$c") == "$t2" && $(sha256sum "$c" | cut -d' ' -f1) == "$s2" ]] || CIELS_2K+=("$n")
done < "$DEST/.installeur/ciels.txt"
if (( ${#CIELS_2K[@]} )); then
  info "Ciels en 2K pour les jeux (calculés à partir des originaux 4K)…"
  journal "$DEST/.venv/bin/python" "$DEST/.installeur/ciels_2k.py" "$DEST/lib/ressources/ciels" "${CIELS_2K[@]}" || echec "Préparation des ciels impossible." "Détail : $JOURNAL"
  while IFS='|' read -r n t s u t2 s2; do
    [[ -z $n || $n == \#* ]] && continue
    [[ $(sha256sum "$DEST/lib/ressources/ciels/${n}_2k.hdr" | cut -d' ' -f1) == "$s2" ]] || echec "Ciel ${n} : résultat différent de celui de l'atelier." "Détail : $JOURNAL"
  done < "$DEST/.installeur/ciels.txt"
fi
ok "Ciels prêts (5 originaux 4K vérifiés, 5 versions 2K identiques à celles de l'atelier)."
if textures_ok "$DEST/.installeur/textures-attendues.txt"; then ok "Textures déjà prêtes."
else
  info "Textures en 2K et 1K pour les jeux (préparées à partir des originaux Poly Haven)…"
  journal node "$DEST/.installeur/textures.mjs" "$DEST/.installeur/outils-node" "$DEST/.installeur/textures-sources" "$DEST/lib/ressources/textures" \
    $(cut -d'|' -f1 "$DEST/.installeur/textures.txt" | grep -v '^#' | sort -u) || echec "Préparation des textures impossible." "Détail : $JOURNAL"
  textures_ok "$DEST/.installeur/textures-attendues.txt" || echec "Textures : résultat différent de celui de l'atelier." "Détail : $JOURNAL"
  rm -rf "$DEST/.installeur/textures-sources"
  ok "Textures prêtes (78 fichiers identiques à ceux de l'atelier)."
fi
if textures_ok "$DEST/.installeur/modeles-attendus.txt"; then ok "Végétation et rochers déjà prêts."
else
  info "Végétation et rochers : préparation des modèles 3D pour les jeux (2 à 3 minutes)…"
  CM="$DEST/.installeur/chaine-modeles"; mkdir -p "$CM/lib/ressources" "$CM/tests/ressources"
  ln -sfn "$DEST/.installeur/outils-node/node_modules" "$CM/outils/node_modules"
  cp "$DEST/lib/ressources/catalogue.json" "$CM/lib/ressources/catalogue.json"
  ( cd "$CM" && journal node outils/preparer_ressources.mjs modeles && journal node tests/simu/densifier-coniferes.mjs \
      && journal node outils/preparer_qualite.mjs ) || echec "Préparation des modèles 3D impossible." "Détail : $JOURNAL"
  mkdir -p "$DEST/lib/ressources/modeles"
  while IFS='|' read -r f s; do cp "$CM/lib/ressources/$f" "$DEST/lib/ressources/$f" || echec "Modèle $f absent après préparation."; done < "$DEST/.installeur/modeles-attendus.txt"
  textures_ok "$DEST/.installeur/modeles-attendus.txt" || echec "Modèles 3D : résultat différent de celui de l'atelier." "Détail : $JOURNAL"
  rm -rf "$CM/ressources-brutes/modeles" "$CM/ressources-brutes/preparation/alpha/"*.png "$CM/lib/ressources/modeles"
  ok "Végétation et rochers prêts (48 modèles identiques à ceux de l'atelier)."
fi
rm -rf "$DEST/.installeur/outils-node"

# =====================================================================================================
etape "générateur 3D local (modèles ≈ 27 Go, PyTorch ≈ 7 Go, compilation ≈ 10 min)"
source "$DEST/.installeur/etape-3d.sh"

# =====================================================================================================
etape "raccourcis"
APPS="$HOME/.local/share/applications"; mkdir -p "$APPS"
BUREAU=$(xdg-user-dir DESKTOP 2>/dev/null); [[ -n $BUREAU && $BUREAU != "$HOME" ]] || BUREAU=""
TERM_CMD='ptyxis --new-window --'; command -v ptyxis >/dev/null || TERM_CMD='gnome-terminal --'
command -v ptyxis >/dev/null || command -v gnome-terminal >/dev/null || TERM_CMD='x-terminal-emulator -e'
raccourci() { # nom fichier titre commentaire commande icone attente
  cat > "$APPS/$1" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=$2
Comment=$3
Exec=$TERM_CMD bash -c "'$4'; echo; $6"
Icon=$5
Terminal=false
Categories=Game;
EOF
  chmod 755 "$APPS/$1"
  if [[ -n $BUREAU ]]; then mkdir -p "$BUREAU"; cp "$APPS/$1" "$BUREAU/$1"; chmod 755 "$BUREAU/$1"
    gio set -t string "$BUREAU/$1" metadata::trusted true 2>/dev/null || true; fi
}
raccourci atelier-jeux-ia.desktop "Atelier jeux IA" "Charge l'IA sur la R9700 et ouvre l'atelier de jeux vidéo à la voix" \
  "$DEST/bin/lancer-atelier" "$DEST/icone.svg" "read -rp 'Appuyez sur Entrée pour fermer cette fenêtre…'"
raccourci arreter-atelier-jeux-ia.desktop "Arrêter l'atelier" "Ferme l'atelier de jeux IA et libère la carte graphique" \
  "$DEST/bin/arreter-atelier" "$DEST/icone-arret.svg" "sleep 6"
raccourci desinstaller-atelier-jeux-ia.desktop "Désinstaller l'atelier jeux IA" "Supprime l'atelier de jeux IA de cet ordinateur" \
  "$DEST/desinstaller.sh" "$DEST/icone-desinstaller.svg" "read -rp 'Appuyez sur Entrée pour fermer cette fenêtre…'"
rm -f "$BUREAU/desinstaller-atelier-jeux-ia.desktop" 2>/dev/null   # la désinstallation reste dans le menu des applications
ok "Raccourcis créés : « Atelier jeux IA » et « Arrêter l'atelier »${BUREAU:+ (bureau et menu)}, « Désinstaller » dans le menu."

# =====================================================================================================
etape "vérification finale (l'IA est chargée une fois sur la carte)"
if [[ -n ${KFD_A_REDEMARRER:-} ]]; then
  alerte "Vérification sur la carte reportée : redémarrez l'ordinateur, puis cliquez sur « Atelier jeux IA »."
else
  "$DEST/bin/arreter-atelier" --silencieux >/dev/null 2>&1
  source "$DEST/bin/commun.sh"
  V0=$(( $(cat "$CARTE/mem_info_vram_used")/1048576 )); L0=$(( $(cat "$CARTE/mem_info_vram_total")/1048576 - V0 ))
  if (( L0 < 23000 )); then
    alerte "La carte est déjà occupée par un autre programme ($V0 Mio utilisés) : vérification sur la carte sautée."
  else
    # 1. générateur 3D : un petit objet (≈ 6 min la 1re fois : noyaux Triton compilés et mis en cache), seul sur la carte
    info "Essai du générateur 3D : un petit objet (la première fois, la carte prépare ses calculs : 5 à 7 minutes)…"
    printf '[{"id":"essai","description":"a small wooden treasure chest","sortie":"%s","genre":"objet","graine":1}]' \
      "$DEST/.installeur/essai-3d/essai" > "$DEST/.installeur/essai-3d.json"
    T3=$(date +%s)
    if HIP_VISIBLE_DEVICES=$(hip_r9700) journal "$DEST/3d/.venv/bin/python" "$DEST/3d/generer_objets.py" "$DEST/.installeur/essai-3d.json" \
        && [[ -s $DEST/.installeur/essai-3d/essai.glb ]]; then
      ok "Le générateur 3D fonctionne sur la R9700 (objet d'essai en $(( $(date +%s)-T3 )) s)."
    else
      if [[ -n ${SANS_ATOMIQUES:-} ]]; then
        alerte "Le générateur 3D ne peut pas fonctionner dans cet emplacement PCIe (voir l'étape 2) : l'atelier marchera sans objets 3D."
      else alerte "Le générateur 3D n'a pas réussi son essai : l'atelier marchera, mais sans objets 3D générés. Détail : $JOURNAL"; fi
    fi
    rm -rf "$DEST/.installeur/essai-3d" "$DEST/.installeur/essai-3d.json"
    for i in $(seq 120); do (( $(cat "$CARTE/mem_info_vram_used")/1048576 < V0 + 768 )) && break; sleep 0.5; done
    # 2. modèle de langage
    setsid -f "$DEST/bin/serveur-modele.sh" > "$DEST/logs/verif-modele.log" 2>&1 < /dev/null
    for i in $(seq 240); do curl -sf -m 2 http://127.0.0.1:8180/health >/dev/null && break; sleep 1; done
    REP=$(curl -s -m 120 http://127.0.0.1:8180/v1/chat/completions -H 'Content-Type: application/json' \
      -d '{"messages":[{"role":"user","content":"Réponds seulement : OK"}],"max_tokens":200,"chat_template_kwargs":{"enable_thinking":false}}' 2>/dev/null)
    VRAM_IA=$(( $(cat "$CARTE/mem_info_vram_used")/1048576 ))
    "$DEST/bin/arreter-atelier" --silencieux >/dev/null 2>&1
    if [[ $REP == *'"content"'* ]]; then ok "L'IA répond sur la R9700 (mémoire vidéo utilisée : $VRAM_IA Mio)."
    else alerte "L'IA n'a pas répondu pendant la vérification. Détail : $DEST/logs/verif-modele.log"; fi
  fi
fi
echo "$VERSION_INSTALLEUR" > "$DEST/.installeur/version"
DUREE=$(( $(date +%s)-T_DEBUT )); echo "durée=${DUREE}s" >&3
echo
echo "${G}${V}━━ Installation terminée en $((DUREE/60)) min $((DUREE%60)) s ━━${N}"
echo "  • Pour jouer : double-cliquez sur « Atelier jeux IA » (bureau ou menu des applications)."
echo "    Au premier double-clic sur le bureau, choisissez « Autoriser le lancement » si Ubuntu le demande."
echo "  • Parlez dans le micro : « Crée un jeu de serpent », « Fais un jeu de course avec une voiture de rallye orange »…"
echo "    Les véhicules et personnages sont fabriqués en 3D sur votre carte (environ une minute de plus)."
echo "  • Pour tout arrêter : « Arrêter l'atelier ». Pour désinstaller : « Désinstaller l'atelier jeux IA » (menu)."
[[ -n ${KFD_A_REDEMARRER:-} ]] && echo "  ${J}${G}• IMPORTANT : redémarrez l'ordinateur avant la première utilisation (accès à la carte graphique).${N}"
exit 0
__ARCHIVE_ATELIER__

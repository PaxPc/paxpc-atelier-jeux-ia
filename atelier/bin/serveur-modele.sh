#!/usr/bin/env bash
# llama.cpp (copie locale, ROCm/HIP, R9700) compatible API OpenAI sur 127.0.0.1:8180.
# Usage : bin/serveur-modele.sh [fichier.gguf]   (défaut : config/modele.conf)
# Mémoire vidéo : llama.cpp mesure la mémoire réellement libre de la carte au démarrage (--fit, comme Ollama et
# LM Studio) et place sur la carte tout ce qui tient en gardant MARGE_VRAM_MIO libres pour le bureau, Firefox et le jeu
# (si l'écran est branché sur la R9700, le bureau y occupe déjà sa part). Ce qui ne tient pas (couches d'experts du
# modèle) reste en mémoire vive : plus lent, jamais de saturation. Le contexte reste fixé (CONTEXTE).
source "$(dirname "$(readlink -f "$0")")/commun.sh"
source "$JEU/config/modele.conf"
M=${1:-$MODELE}; [[ -f $M ]] || M="$JEU/models/$M"
[[ -f $M ]] || { echo "✖ modèle introuvable : $M" >&2; exit 1; }
export HIP_VISIBLE_DEVICES=$(hip_r9700) LD_LIBRARY_PATH="$JEU/llama"
echo "=== $(date '+%F %T') serveur-modele : VRAM utilisée avant chargement $(vram_mio) / $(vram_totale_mio) Mio, marge ${MARGE_VRAM_MIO:-2048} Mio"
exec "$JEU/llama/llama-server" -m "$M" --alias local --host 127.0.0.1 --port $PORT_MODELE \
  --fit on --fit-target "${MARGE_VRAM_MIO:-2048}" -c "${CONTEXTE:-49152}" -fa on --jinja -np 1 --no-webui --metrics ${LLAMA_EXTRA:-}

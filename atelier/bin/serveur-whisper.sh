#!/usr/bin/env bash
# Reconnaissance vocale locale : whisper.cpp (copie locale, R9700), large-v3-turbo, français, port 8182.
source "$(dirname "$(readlink -f "$0")")/commun.sh"
export HIP_VISIBLE_DEVICES=$(hip_r9700) LD_LIBRARY_PATH="$JEU/whisper"
exec "$JEU/whisper/whisper-server" -m "$JEU/models/ggml-large-v3-turbo.bin" \
  --host 127.0.0.1 --port $PORT_WHISPER -l fr -fa -t 8 --no-timestamps \
  --prompt "Crée un jeu de course, de tir, de plateforme, casse-briques, néon, années 80, ennemis, pluie, plus rapide, vaisseau, voiture, piste, chrono."

#!/usr/bin/env bash
# surveiller-gpu.sh SORTIE.csv [PAS_S] : relève la R9700 (lecture seule) jusqu'à interruption :
# puissance moyenne, plafond, températures bord / jonction / mémoire, ventilateur, VRAM.
source "$(dirname "$(readlink -f "$0")")/commun.sh"
OUT=${1:?fichier CSV} PAS=${2:-2}
H=$(echo "$(carte_r9700)"/hwmon/hwmon*)
echo "heure,puissance_w,plafond_w,bord_c,jonction_c,memoire_c,ventilateur_tr_min,vram_mio" > "$OUT"
while :; do
  printf '%s,%d,%d,%d,%d,%d,%s,%s\n' "$(date +%T)" $(( $(cat $H/power1_average) / 1000000 )) $(( $(cat $H/power1_cap) / 1000000 )) \
    $(( $(cat $H/temp1_input) / 1000 )) $(( $(cat $H/temp2_input) / 1000 )) $(( $(cat $H/temp3_input) / 1000 )) \
    "$(cat $H/fan1_input)" "$(vram_mio)" >> "$OUT"
  sleep "$PAS"
done

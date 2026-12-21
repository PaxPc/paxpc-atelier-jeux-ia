# Fonctions communes de l'atelier (sourcé par les scripts de bin/).
JEU=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
PORT_MODELE=8180; PORT_WHISPER=8182; PORT_ATELIER=8190
export PLAYWRIGHT_BROWSERS_PATH="$JEU/.playwright"   # navigateur de vérification installé dans le dossier de l'atelier
# caches des outils d'IA (compilateur ROCm, MIOpen, Triton, Hugging Face, pip…) dans le dossier de l'atelier, pas dans
# ~/.cache : la désinstallation les emporte. Firefox est lancé sans XDG_CACHE_HOME (voir lancer-atelier).
export XDG_CACHE_HOME="$JEU/.cache" MIOPEN_USER_DB_PATH="$JEU/.cache/miopen-db" MIOPEN_CUSTOM_CACHE_DIR="$JEU/.cache/miopen" \
  TRITON_CACHE_DIR="$JEU/.cache/triton" FLEX_GEMM_AUTOTUNE_CACHE_PATH="$JEU/.cache/flex_gemm/autotune_cache.json" \
  HF_HOME="$JEU/.cache/huggingface" PIP_NO_CACHE_DIR=1
# Carte R9700 : celle dont la VRAM totale dépasse 30 Gio (l'iGPU en a beaucoup moins).
carte_r9700() { for c in /sys/class/drm/card*/device/mem_info_vram_total; do (( $(cat "$c") > 30000000000 )) && { dirname "$c"; return; }; done; }
vram_mio() { echo $(( $(cat "$(carte_r9700)/mem_info_vram_used") / 1048576 )); }
vram_totale_mio() { echo $(( $(cat "$(carte_r9700)/mem_info_vram_total") / 1048576 )); }
hip_r9700() { rocminfo 2>/dev/null | awk '/^  Name: +gfx/{print $2}' | grep -n gfx1201 | head -1 | cut -d: -f1 | awk '{print $1-1}'; }
demo_en_marche() { false; }   # (version distribuée : aucune autre application à fermer)
atelier_en_marche() { pgrep -f "[l]lama-server .*--port $PORT_MODELE" >/dev/null || pgrep -f "[w]hisper-server .*--port $PORT_WHISPER" >/dev/null || pgrep -f "[g]enerer_objets.py" >/dev/null || fuser $PORT_ATELIER/tcp >/dev/null 2>&1; }

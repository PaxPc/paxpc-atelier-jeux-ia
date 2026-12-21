#!/usr/bin/env bash
# Désinstallation de l'atelier de jeux vidéo IA.
#   desinstaller.sh            : pose les questions (garder les jeux ? retirer les logiciels système ajoutés ?)
#   desinstaller.sh --oui      : sans question — jeux copiés dans ~/Documents, logiciels système retirés
set -uo pipefail
USER="${USER:-$(id -un)}"
DEST=$(cd "$(dirname "$(readlink -f "$0")")" && pwd)
AUTO=""; [[ ${1:-} == --oui ]] && AUTO=1
if [[ -t 1 ]]; then V=$'\e[32m'; J=$'\e[33m'; G=$'\e[1m'; N=$'\e[0m'; else V= J= G= N=; fi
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
question() { [[ -n $AUTO ]] && return 0; local r; read -rp "$1 [O/n] " r; [[ -z $r || $r == [oOyY]* ]]; }
[[ -f $DEST/bin/lancer-atelier && -d $DEST/.installeur ]] || { echo "Ce dossier ne ressemble pas à une installation de l'atelier : $DEST"; exit 1; }
echo "${G}Désinstallation de l'atelier de jeux vidéo IA ($DEST)${N}"
question "Confirmer la désinstallation ?" || { echo "Rien n'a été supprimé."; exit 0; }

"$DEST/bin/arreter-atelier" --silencieux >/dev/null 2>&1
echo "${V}✔ Atelier arrêté.${N}"
if [[ -f /etc/systemd/system/atelier-garde-thermique.service ]]; then
  echo "Retrait de la garde thermique de la carte (mot de passe demandé)."
  if mot_de_passe && if [[ -d /run/systemd/system ]]; then sudo systemctl disable --now atelier-garde-thermique >/dev/null 2>&1
                      else sudo pkill -f '[a]telier-garde-thermique'; true; fi; then
    sudo rm -f /etc/systemd/system/atelier-garde-thermique.service /usr/local/sbin/atelier-garde-thermique /run/atelier-garde-thermique.json
    [[ -d /run/systemd/system ]] && sudo systemctl daemon-reload
    for c in /sys/class/drm/card*/device; do   # carte rendue à ses réglages d'usine
      [[ -f $c/power_dpm_force_performance_level ]] && echo auto | sudo tee $c/power_dpm_force_performance_level >/dev/null
      systemctl is-active -q r9700-guard && continue   # une autre garde gère déjà la limite de puissance
      for h in $c/hwmon/hwmon*; do [[ -f $h/power1_cap_default ]] && sudo tee $h/power1_cap < $h/power1_cap_default >/dev/null; done
    done
    echo "${V}✔ Garde thermique retirée.${N}"
  else
    echo "${J}⚠ Garde thermique non retirée (mot de passe refusé).${N}"
  fi
fi

if compgen -G "$DEST/jeux/*.html" >/dev/null; then
  if question "Garder une copie de vos jeux créés dans ~/Documents/jeux-atelier-ia ?"; then
    mkdir -p "$HOME/Documents/jeux-atelier-ia" && cp -a "$DEST/jeux/." "$HOME/Documents/jeux-atelier-ia/"
    echo "${V}✔ Jeux copiés dans ~/Documents/jeux-atelier-ia.${N}"
  fi
fi

BUREAU=$(xdg-user-dir DESKTOP 2>/dev/null)
for f in atelier-jeux-ia.desktop arreter-atelier-jeux-ia.desktop desinstaller-atelier-jeux-ia.desktop; do
  rm -f "$HOME/.local/share/applications/$f"; [[ -n $BUREAU ]] && rm -f "$BUREAU/$f"
done
echo "${V}✔ Raccourcis supprimés.${N}"

PAQ="$DEST/.installeur/paquets-ajoutes.txt"; GRP="$DEST/.installeur/groupes-ajoutes.txt"
TMP=$(mktemp -d); cp -a "$PAQ" "$GRP" "$TMP/" 2>/dev/null
# caches de calcul (compilateur ROCm, MIOpen, Triton…) apparus depuis l'installation, hors du dossier de l'atelier
if [[ -f $DEST/.installeur/caches-avant.txt ]]; then
  for d in .cache/comgr .cache/miopen .config/miopen .triton .flex_gemm .cache/Microsoft/DeveloperTools; do
    grep -qFx "$d" "$DEST/.installeur/caches-avant.txt" || rm -rf "${HOME:?}/$d"
  done
  rmdir "$HOME/.cache/Microsoft" 2>/dev/null
fi
rm -rf "${DEST:?}"
echo "${V}✔ Dossier $DEST supprimé (modèles, moteur d'IA, environnement Python, navigateur de vérification).${N}"

if [[ -s $TMP/paquets-ajoutes.txt ]]; then
  echo "L'installation avait ajouté $(wc -l < "$TMP/paquets-ajoutes.txt") paquets système (ROCm, compilateur…)."
  if question "Les retirer aussi ? (mot de passe demandé ; seuls ceux dont plus rien ne dépend seront retirés)"; then
    # Méthode sûre : on marque NOS paquets « installés automatiquement », puis on ne retire que ceux qu'apt juge
    # devenus inutiles ET qui figurent dans notre liste. Jamais de cascade sur un logiciel installé ensuite.
    mapfile -t P < <(dpkg-query -W -f='${Package} ${Status}\n' $(cat "$TMP/paquets-ajoutes.txt") 2>/dev/null | awk '/install ok installed/{print $1}')
    if (( ${#P[@]} )) && mot_de_passe && sudo apt-mark auto "${P[@]}" >/dev/null; then
      total=0; echo "  Analyse des paquets (une minute environ)…"
      for passe in 1 2 3 4 5 6; do   # plusieurs passes : un paquet devient inutile quand celui qui en dépendait est parti
        mapfile -t C < <(apt-get -s autoremove 2>/dev/null | awk '/^Remv /{print $2}' | grep -Fxf "$TMP/paquets-ajoutes.txt")
        OK=()
        for p in "${C[@]}"; do   # retiré seulement si tout ce qu'il emporte vient de l'installation
          apt-get -s remove "$p" 2>/dev/null | awk '/^Remv /{print $2}' | grep -qvFxf "$TMP/paquets-ajoutes.txt" || OK+=("$p")
        done
        (( ${#OK[@]} )) || break
        sudo apt-get remove -y "${OK[@]}" >/dev/null 2>&1 || break
        total=$(( total + ${#OK[@]} ))
      done
      reste=$(dpkg-query -W -f='${Package} ${Status}\n' $(cat "$TMP/paquets-ajoutes.txt") 2>/dev/null | grep -c 'install ok installed')
      (( total )) && echo "${V}✔ $total paquets système retirés.${N}"
      (( reste )) && echo "${J}⚠ $reste paquets gardés : d'autres logiciels s'en servent.${N}"
    fi
  fi
fi
if [[ -s $TMP/groupes-ajoutes.txt ]]; then
  for g in $(cat "$TMP/groupes-ajoutes.txt"); do sudo -n gpasswd -d "$USER" "$g" >/dev/null 2>&1 && echo "${V}✔ Groupe $g retiré.${N}"; done
fi
rm -rf "$TMP"
echo "${G}${V}Désinstallation terminée.${N}"

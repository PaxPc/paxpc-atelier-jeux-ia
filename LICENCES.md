# Licences des modèles, logiciels et ressources

Les modèles d'IA, logiciels, ciels, textures et végétation ne sont **pas** dans le fichier
`installer-atelier-jeux-ia.run` : l'installeur les télécharge **depuis leur source d'origine** (révision figée,
empreinte SHA-256 vérifiée), sur l'ordinateur et pour l'usage de la personne qui l'installe. Listes exactes :
`installeur/*.txt` et `installeur/chaine-modeles/`.

Seuls sont **inclus** dans le fichier `.run` : le code de l'atelier, three.js (MIT), 28 sons Freesound (CC0) et
des imposteurs d'arbres (images rendues à partir de modèles Poly Haven CC0).

Le code écrit pour ce projet (installeur et atelier) est sous licence MIT (`LICENSE`). Détail fichier par
fichier des ressources incluses : `atelier/CREDITS.md` et `atelier/lib/ressources/LICENCES.md`.

Ce document n'est pas un avis juridique.

## Modèles d'IA (téléchargés)

| Composant | Source d'origine | Licence |
|---|---|---|
| Qwen3.6-35B-A3B (Alibaba Qwen), quantification GGUF UD-Q5_K_XL (Unsloth) | huggingface.co/unsloth | Apache-2.0 |
| Whisper large-v3-turbo (OpenAI), format ggml | huggingface.co/ggerganov/whisper.cpp | MIT |
| Voix Piper `fr_FR-siwis-medium` (révision 7e394cbe) | huggingface.co/rhasspy/piper-voices | Données SIWIS CC BY 4.0 ; modèle de base Hi-Fi TTS (NVIDIA, voix de Cori Samuel), CC BY 4.0 |
| Silero VAD v6.2 | github.com/snakers4/silero-vad | MIT |
| FLUX.2 [klein] 4B (Black Forest Labs) — image de l'objet | huggingface.co/black-forest-labs | Apache-2.0 |
| TRELLIS.2-4B et TRELLIS-image-large (Microsoft) — objet 3D | huggingface.co/microsoft | MIT |
| DINOv3 ViT-L/16 (Meta), copie timm | huggingface.co/timm | DINOv3 License (copie de la licence téléchargée avec le modèle) |
| BiRefNet (ZhengPeng7) — détourage | huggingface.co/ZhengPeng7 | MIT |

## Logiciels (téléchargés)

| Composant | Licence |
|---|---|
| llama.cpp, whisper.cpp (ggml-org), compilés sur l'ordinateur | MIT |
| Code TRELLIS.2, CuMesh, cubvh, FlexGEMM, compilés sur l'ordinateur | MIT |
| Eigen (en-têtes pour la compilation) | MPL-2.0 |
| piper-tts 1.8.0 (PyPI, contient espeak-ng) | GPL-3.0-or-later (installé par pip, non redistribué par ce projet) |
| Playwright et son Firefox (vérification automatique des jeux) | Apache-2.0 / MPL-2.0 |
| PyTorch (ROCm) et bibliothèques Python (`installeur/requirements*.txt`) | BSD, MIT, Apache-2.0… |
| Outils de préparation npm (`installeur/npm.txt`) : sharp et @img/sharp-linux-x64 (Apache-2.0), libvips (LGPL-3.0+), glTF-Transform, meshoptimizer, three (MIT), petites dépendances (MIT/ISC/Apache-2.0) | Téléchargés depuis le registre npm, effacés après la préparation |
| ROCm et paquets système (archive Ubuntu 26.04) | Licences libres par composant |

## Ressources graphiques et sonores

| Composant | Licence | Comment l'utilisateur l'obtient |
|---|---|---|
| 5 ciels HDRI Poly Haven (et leurs versions 2K recalculées sur place) | CC0 | Téléchargés chez Poly Haven |
| 13 textures PBR Poly Haven | CC0 | Téléchargées chez Poly Haven, préparées sur place |
| 24 arbres, plantes et rochers Poly Haven | CC0 | Téléchargés chez Poly Haven, préparés sur place |
| Imposteurs d'arbres (images rendues à partir des modèles Poly Haven) | CC0 | Inclus |
| 28 sons Freesound (Chippy569, DallasBass, FoolBoyMedia, petebuchwald, qubodup, squareal, tonant) | CC0 | Inclus |
| three.js r160 et ses modules | MIT (`atelier/lib/addons/LICENSE-three.txt`) | Inclus |
| Correctifs ROCm de TRELLIS.2 (`atelier/3d/trellis2-rocm.diff`, d'après bioritmovideo/trellis2-rocm-gfx1201 et Aero-Ex) | MIT | Inclus |

**Voitures** : aucun modèle 3D de voiture n'est fourni. Les voitures du mode « gros projet » sont fabriquées sur
l'ordinateur de l'utilisateur par le générateur 3D local, sans marque ni logo. Les objets générés appartiennent à
l'utilisateur (FLUX.2 [klein] et TRELLIS.2 n'imposent aucune restriction sur les résultats).

## Mentions obligatoires

**Voix française (CC BY 4.0, attribution obligatoire)**

> Voix française entraînée sur *The SIWIS French Speech Synthesis Database* — Junichi Yamagishi,
> Pierre-Edouard Honnet, Philip Garner, Alexandros Lazaridis, University of Edinburgh, The Centre for Speech
> Technology Research (2017), https://doi.org/10.7488/ds/1705 — licence Creative Commons Attribution 4.0
> (https://creativecommons.org/licenses/by/4.0/). Fournie sans garantie.
> Modèle de base : Hi-Fi TTS (NVIDIA, voix de Cori Samuel), CC BY 4.0. Moteur : Piper (rhasspy).

**Autres mentions**

> Modèle Qwen3.6-35B-A3B © Alibaba Qwen (Apache-2.0), quantification Unsloth ; Whisper large-v3-turbo © OpenAI
> (MIT) ; Silero VAD (MIT) ; llama.cpp et whisper.cpp (ggml-org, MIT) ; TRELLIS.2 © Microsoft (MIT) ;
> FLUX.2 [klein] 4B © Black Forest Labs (Apache-2.0) ; DINOv3 © Meta (DINOv3 License) ; BiRefNet (MIT) ;
> three.js (MIT) ; ciels, textures et végétation Poly Haven (CC0) ; sons Freesound (CC0).

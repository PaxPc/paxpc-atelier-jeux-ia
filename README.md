# Atelier de jeux vidéo IA — installeur

Créez des jeux vidéo **en parlant**, avec une IA qui tourne **entièrement sur votre PC** (aucun compte, aucun
abonnement). Dites « Crée un jeu de course avec une voiture de sport rouge », puis « Ajoute des arbres »,
« Plus rapide »… L'IA écrit le jeu, et les véhicules, vaisseaux et personnages sont fabriqués en 3D sur votre
carte graphique.

L'installeur est **un seul fichier de 21 Mo** (`installer-atelier-jeux-ia.run`). Il télécharge ensuite chaque
modèle d'IA, logiciel et ressource **depuis sa source d'origine** (Hugging Face, GitHub, Poly Haven, PyPI,
npm, archive Ubuntu). Chaque fichier a une version figée et est vérifié par son empreinte SHA-256.

## Ce qu'il vous faut

| | |
|---|---|
| Système | **Ubuntu 26.04** (version Bureau) |
| Carte graphique | **AMD Radeon AI PRO R9700, 32 Go** (obligatoire : l'installeur s'arrête sans elle), dans le premier emplacement PCIe x16 de la carte mère |
| Place sur le disque | **90 Go libres** |
| À télécharger | **66,7 Go** annoncés par l'installeur, 69,8 Go reçus au total lors de la mesure (IA qui écrit les jeux, reconnaissance vocale, voix, générateur 3D, ciels, textures, végétation) |
| Durée | **132 min 24 s** mesurées avec un lien à 12 Mo/s (voir ci-dessous) |
| Micro | celui d'une webcam ou un micro USB suffit |
| Manette | facultative (manette Xbox reconnue dans les jeux de course), le clavier suffit |

Durée mesurée le 21/12/2026 sur un Ubuntu 26.04 neuf avec la carte R9700, sans aucun fichier en cache :
**132 min 24 s** avec un lien à 12 Mo/s (environ 100 Mbit/s), 66,7 Go à télécharger annoncés, 90 Go de disque.
L'installeur **annonce la taille à télécharger, la place nécessaire et une durée estimée avant de commencer**.

## Installer

1. Téléchargez l'installeur (lien permanent vers la dernière version) :
   https://github.com/PaxPc/paxpc-atelier-jeux-ia/releases/latest/download/installer-atelier-jeux-ia.run
   (Facultatif : vérifiez son empreinte avec le fichier `SHA256SUMS` : `sha256sum -c SHA256SUMS`.)
2. Ouvrez **Fichiers** → **Téléchargements**. Faites un **clic droit** sur le fichier → **Propriétés**, activez
   **« Exécutable comme programme »**, puis fermez la fenêtre. Ubuntu exige cette étape pour tout fichier
   téléchargé.
3. **Clic droit** sur le fichier → **« Exécuter comme un programme »**. Une fenêtre de terminal s'ouvre :
   l'installeur annonce ce qu'il va télécharger, la place nécessaire et la durée estimée.
4. Tapez le mot de passe de votre session quand il est demandé (rien ne s'affiche pendant la frappe, c'est
   normal). **C'est la seule question.** Le reste est automatique : vérification du PC, logiciels,
   téléchargements avec barre de progression, compilation pour votre carte, garde thermique, raccourcis, puis un
   essai complet sur la carte (un objet 3D et une réponse de l'IA).
5. À la fin (ou en cas d'arrêt), la fenêtre reste ouverte avec « Processus arrêté » : lisez le message, puis
   fermez-la.

Autre méthode, identique : ouvrez un **Terminal** et tapez `bash ~/Téléchargements/installer-atelier-jeux-ia.run`.

**Coupure Internet, PC éteint, fenêtre fermée ?** Relancez de la même façon (ou bouton « Redémarrer » de la
fenêtre) : l'installation reprend là où elle s'était arrêtée, sans retélécharger ce qui est déjà là.

## Jouer

- Double-cliquez sur **« Atelier jeux IA »** (bureau ou menu des applications). Au premier lancement, Ubuntu peut
  demander d'**autoriser le lancement** : acceptez.
- Appuyez sur **Parler** (ou Espace) et décrivez votre jeu. Mesuré : un jeu rapide prêt en 3 min 05 s (184,5 s).
- Deux modes : le **jeu rapide** et le **gros projet** (34 min 29 s mesurées : un jeu de course complet, avec forêt, adversaires et voitures fabriquées en 3D sur votre carte).
- Une **garde thermique** surveille chaque capteur de la carte : si elle chauffe trop, elle réduit un peu la
  puissance, puis la rend quand la carte a refroidi. Rien à régler.
- **« Arrêter l'atelier »** ferme tout et libère la carte graphique.

## Désinstaller

Menu des applications → **« Désinstaller l'atelier jeux IA »**. Vos jeux peuvent être gardés dans
`Documents/jeux-atelier-ia`. La garde thermique est retirée (la carte revient à ses réglages d'usine) et les
logiciels système ajoutés par l'installation peuvent aussi être retirés.

## Dépannage

| Problème | Solution |
|---|---|
| Double-cliquer le fichier `.run` l'ouvre dans l'éditeur de texte | Normal sur Ubuntu 26.04 : utilisez le clic droit → **« Exécuter comme un programme »** (étapes 2 et 3). |
| « Exécuter comme un programme » n'apparaît pas | L'étape 2 (Propriétés → « Exécutable comme programme ») n'a pas été faite. |
| « R9700 introuvable » | La carte R9700 32 Go est obligatoire. Vérifiez qu'elle est bien branchée et reconnue (`lspci | grep -i vga`). |
| Le générateur 3D est signalé comme impossible | La carte doit être dans le premier emplacement PCIe x16 (relié au processeur), sans rallonge ni boîtier externe. |
| « Espace disque insuffisant » | Libérez de la place (90 Go) puis relancez. |
| L'installation s'est arrêtée (coupure, erreur) | Lisez le message affiché, puis relancez : l'installation reprend où elle en était. Journal détaillé : `~/atelier-jeux-ia/.installeur/journal.txt` (dossier caché : Ctrl+H pour l'afficher). |
| L'icône ne fait rien la première fois | Clic droit sur l'icône → **« Autoriser le lancement »**. |
| L'atelier n'entend pas | Vérifiez le micro choisi dans Paramètres → Son → Entrée. |
| Un jeu ne marche pas comme prévu | Dites ce qui ne va pas (« la voiture ne tourne pas ») : l'IA corrige le jeu. |

## Contenu du dépôt

| Dossier | Rôle |
|---|---|
| `installeur/entete.sh` | Le script d'installation (vérifications, annonce, téléchargements, compilation, garde thermique, raccourcis, essai). |
| `installeur/*.txt` | Listes des fichiers téléchargés : adresse d'origine, taille, empreinte SHA-256 (modèles, ciels, textures, végétation, paquets npm et Python). |
| `installeur/chaine-modeles/`, `textures.mjs`, `ciels_2k.py` | Préparation sur votre PC des ciels, textures, arbres et rochers téléchargés chez Poly Haven. |
| `installeur/desinstaller.sh` | Le désinstalleur. |
| `installeur/fabriquer.sh` | Assemble le fichier `.run` (en-tête + archive). |
| `atelier/` | L'atelier lui-même (serveur, interface, générateur 3D, studio de jeux, sons, three.js) : exactement le contenu de l'archive du fichier `.run` de la release. |

L'archive de l'atelier est préparée à partir du dépôt de travail de l'auteur par un script privé, qui n'est pas
publié. Le dossier `atelier/` en est le résultat exact.

## Licences

Le code de ce dépôt est sous licence **MIT** (fichier `LICENSE`). Les modèles, logiciels et ressources gardent
leur propre licence : voir **`LICENCES.md`** (mention obligatoire de la voix SIWIS incluse) et
`atelier/CREDITS.md`.

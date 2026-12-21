"""(Copié de la démo PAXPC, adapté à l'atelier : sortie par défaut, nom de flux « atelier-voix ».)
Lecture des réponses vocales par le serveur, dans UN SEUL flux audio continu (PipeWire, `pw-cat`).

Historique : lue par Firefox, la voix était coupée (fenêtres en concurrence, contrôle média). Lue par un `pw-play`
par phrase, chaque phrase ouvrait et fermait un flux, et la sortie USB pouvait se mettre en veille entre deux
réponses (WirePlumber : session.suspend-timeout-seconds, désactivé par
~/.config/wireplumber/wireplumber.conf.d/51-paxpc-pas-de-veille.conf).
Ici, un unique `pw-cat` reste ouvert pendant toute la démo : les phrases y sont écrites à la suite, et du silence
entre les réponses, de sorte que le flux et le périphérique ne s'arrêtent jamais. L'écriture est cadencée en temps
réel (≤ 0,15 s d'avance) : pas de latence ajoutée, interruption immédiate possible.
Chaque phrase est journalisée (durée produite / durée envoyée) dans logs/lecture-audio.jsonl.
"""
import collections
import fcntl
import json
import queue
import subprocess
import threading
import time
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
JOURNAL = ROOT / "logs/lecture-audio.jsonl"  # ROOT = ~/r9700-jeu
TAUX = 22050           # Piper fr_FR-siwis-medium : 22,05 kHz, mono, 16 bits
BLOC = TAUX // 50      # 20 ms par écriture
AVANCE_MAX = 0.15      # avance maximale du flux sur le temps réel (s)
SILENCE = b"\x00\x00" * BLOC
F_SETPIPE_SZ = 1031


class Lecteur:
    def __init__(self, emit, audio_dir):
        self.emit = emit
        self.audio_dir = Path(audio_dir)
        self.file = queue.Queue()
        self.generation = 0            # incrémentée à chaque arrêt : la phrase en cours et la file sont abandonnées
        self.lecture_en_cours = False
        self.reponse_en_cours = False  # le modèle génère encore des phrases
        self.derniers = []             # phrases de la dernière réponse (pour « Réécouter »)
        self._lock = threading.Lock()
        self.proc = None
        self.niveaux = collections.deque(maxlen=200)  # (instant où on l'entend, niveau 0-1) pour l'animation
        threading.Thread(target=self._flux, daemon=True).start()

    def niveau_sortie(self):
        """Niveau de la voix de l'IA à l'instant présent (aligné sur ce qu'on entend)."""
        maintenant, niv = time.monotonic(), 0.0
        for t, n in list(self.niveaux):
            if t <= maintenant:
                niv = n
            else:
                break
        return niv

    # --- état « l'IA parle » (le micro du tableau de bord est ignoré pendant ce temps) ---------------
    @property
    def parle(self):
        return self.lecture_en_cours or self.reponse_en_cours or not self.file.empty()

    def _signaler(self):
        self.emit({"type": "voix_lecture", "parle": self.parle})
        if not self.parle:
            self.emit({"type": "voix_etat", "etat": "pret"})

    def debut_reponse(self):
        with self._lock:
            self.reponse_en_cours = True
            self.derniers = []
        self._signaler()

    def fin_reponse(self):
        with self._lock:
            self.reponse_en_cours = False
        self._signaler()

    def ajouter(self, url, texte="", duree_produite=None):
        with self._lock:
            self.derniers.append((url, texte, duree_produite))
            self.file.put((self.generation, url, texte, duree_produite))
        self._signaler()

    def arreter(self, raison="arrêt"):
        with self._lock:
            en_cours = self.lecture_en_cours or not self.file.empty()
            self.generation += 1
            self.reponse_en_cours = False
            while not self.file.empty():
                self.file.get_nowait()
        if en_cours:
            self._journal({"evenement": "interrompu", "raison": raison})
        self._signaler()

    def rejouer(self):
        self.arreter("réécoute")
        for url, texte, duree in list(self.derniers):
            self.file.put((self.generation, url, texte, duree))
        self._signaler()

    # --- flux continu ------------------------------------------------------------------------
    def _ouvrir(self):
        cible = []
        self.proc = subprocess.Popen(
            ["pw-cat", "--playback", "--raw", "--format", "s16", "--rate", str(TAUX), "--channels", "1", *cible,
             "-P", "{ node.name = atelier-voix media.name = \"Voix de l'atelier de jeux IA\" media.role = Communication }", "-"],
            stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            fcntl.fcntl(self.proc.stdin.fileno(), F_SETPIPE_SZ, 4096)  # petit tampon : pas de latence cachée
        except OSError:
            pass
        self.t0, self.envoye = time.monotonic(), 0.0
        self._journal({"evenement": "flux_ouvert", "cible": cible[1] if cible else "sortie par défaut"})

    def _ecrire(self, donnees):
        """Écrit un bloc dans le flux, cadencé sur le temps réel ; rouvre le flux s'il a disparu."""
        avance = self.envoye - (time.monotonic() - self.t0)
        if avance > AVANCE_MAX:
            time.sleep(avance - AVANCE_MAX)
        elif avance < -0.5:  # le flux a pris du retard (rouvert, machine chargée) : on recale l'horloge
            self.t0, self.envoye = time.monotonic(), 0.0
        try:
            self.proc.stdin.write(donnees)
            self.proc.stdin.flush()
        except (BrokenPipeError, OSError, AttributeError, ValueError):
            self._journal({"evenement": "flux_perdu", "code": self.proc.poll() if self.proc else None})
            time.sleep(0.5)
            self._ouvrir()
            self.proc.stdin.write(donnees)
            self.proc.stdin.flush()
        x = np.frombuffer(donnees, np.int16).astype(np.float32) / 32768
        db = 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9)
        # instant où ce bloc sera entendu : début du flux + durée déjà envoyée
        self.niveaux.append((self.t0 + self.envoye, min(max((db + 50) / 40, 0.0), 1.0)))
        self.envoye += len(donnees) / 2 / TAUX

    def _flux(self):
        self._ouvrir()
        while True:
            try:
                gen, url, texte, duree = self.file.get(timeout=0.02)
            except queue.Empty:
                self._ecrire(SILENCE)  # garde le flux et le périphérique éveillés entre les réponses
                continue
            if gen != self.generation:
                continue
            chemin = self.audio_dir / Path(url).name
            with wave.open(str(chemin)) as w:
                assert w.getframerate() == TAUX and w.getnchannels() == 1 and w.getsampwidth() == 2, chemin
                pcm = w.readframes(w.getnframes())
            self.lecture_en_cours = True
            self.emit({"type": "voix_lecture", "parle": True, "audio": url, "texte": texte})
            debut, envoye, complet = time.monotonic(), 0, True
            for i in range(0, len(pcm), 2 * BLOC):
                if gen != self.generation:  # interruption demandée (Échap, nouvelle question)
                    complet = False
                    break
                bloc = pcm[i:i + 2 * BLOC]
                self._ecrire(bloc.ljust(2 * BLOC, b"\x00"))
                envoye += len(bloc)
            # attendre que l'avance du flux soit jouée : la phrase est alors réellement sortie
            time.sleep(max(self.envoye - (time.monotonic() - self.t0), 0))
            self.lecture_en_cours = False
            self._journal({"evenement": "fin" if complet else "coupee_par_arret", "url": url, "texte": texte,
                           "duree_produite_s": duree, "duree_envoyee_s": round(envoye / 2 / TAUX, 3),
                           "duree_jouee_s": round(time.monotonic() - debut, 3), "flux": "continu (pw-cat)"})
            self._signaler()

    def _journal(self, ev):
        ev["t"] = time.strftime("%H:%M:%S")
        ev["source"] = "serveur"
        JOURNAL.parent.mkdir(parents=True, exist_ok=True)
        with open(JOURNAL, "a") as f:
            f.write(json.dumps(ev, ensure_ascii=False) + "\n")

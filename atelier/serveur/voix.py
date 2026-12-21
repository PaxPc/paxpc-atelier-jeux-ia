"""Voix de l'atelier : micro Elgato choisi par son nom (pw-cat), Whisper (port 8182) et Piper (voix de l'IA).
Inspiré de la chaîne vocale de la démo PAXPC (copie adaptée : enregistrement « Parler » au lieu de l'écoute continue)."""
import io
import json
import re
import subprocess
import threading
import time
import uuid
import wave
from pathlib import Path

import numpy as np
import requests

from vad import FENETRE, TAUX, Silero

ROOT = Path(__file__).resolve().parents[1]
WHISPER_URL = "http://127.0.0.1:8182/inference"
VOIX = ROOT / "voix/fr_FR-siwis-medium.onnx"
AUDIO_DIR = ROOT / "logs/audio"
AUDIO_DIR.mkdir(parents=True, exist_ok=True)
MICRO = "Elgato"              # micro de l'atelier, choisi PAR NOM (jamais celui de la webcam)
SILENCE_FIN_S = 1.3           # silence après la parole qui clôt l'enregistrement
ATTENTE_MAX_S = 8.0           # rien dit pendant ce temps : on abandonne
PHRASE_MAX_S = 15.0
CRETE_CIBLE = 10 ** (-9 / 20)  # pics à −9 dBFS (mesuré sur la démo : évite les coupures des haut-parleurs USB)

_piper = None


def piper():
    global _piper
    if _piper is None:
        import onnxruntime
        from piper import PiperVoice
        _piper = PiperVoice.load(str(VOIX))
        # 2 fils de calcul au lieu de tous les cœurs : sinon chaque phrase sature le processeur et Firefox perd des
        # images (mesuré le 31/10 : aperçu figé jusqu'à 105 ms, page 57 ms pendant la synthèse).
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads, options.inter_op_num_threads = 2, 1
        _piper.session = onnxruntime.InferenceSession(str(VOIX), sess_options=options, providers=["CPUExecutionProvider"])
    return _piper


def micro_par_nom(motif=MICRO):
    """(node.name, description) de l'entrée micro dont le nom contient `motif` ; (None, None) si absente."""
    try:
        for n in json.loads(subprocess.run(["pw-dump"], capture_output=True, text=True, timeout=5).stdout):
            p = (n.get("info") or {}).get("props") or {}
            nom = p.get("node.name", "")
            if p.get("media.class") == "Audio/Source" and nom.startswith("alsa_input") and motif.lower() in nom.lower():
                return nom, p.get("node.description", nom)
    except (OSError, ValueError, subprocess.TimeoutExpired):
        pass
    return None, None


class Enregistreur:
    """Bouton « Parler » : enregistre le micro jusqu'au silence (VAD Silero) ou au 2e appui."""

    def __init__(self, emit, ia_parle=lambda: False):
        """ia_parle() : vrai pendant que la voix de l'IA sort des haut-parleurs (ignorée par la détection de parole)."""
        self.emit, self.ia_parle = emit, ia_parle
        self.actif = False
        self.niveau = 0.0
        self._stop = threading.Event()
        self.source, self.nom_micro = micro_par_nom()

    def demarrer(self, fini):
        """fini(wav_bytes | None, duree_parole_s) appelé dans un thread à la fin de l'enregistrement."""
        if self.actif:
            self._stop.set()
            return False
        self.source, self.nom_micro = micro_par_nom()
        self.actif = True
        self._stop.clear()
        threading.Thread(target=self._boucle, args=(fini,), daemon=True).start()
        return True

    def arreter(self):
        self._stop.set()

    def _boucle(self, fini):
        cmd = ["pw-cat", "--record", "--raw", "--format", "s16", "--rate", str(TAUX), "--channels", "1"]
        if self.source:
            cmd += ["--target", self.source]
        proc = subprocess.Popen(cmd + ["-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
        vad, morceaux = Silero(), []
        t0, parole, dernier_son = time.time(), 0, None
        self.emit({"type": "micro", "actif": True, "nom": self.nom_micro or "micro par défaut"})
        try:
            while not self._stop.is_set():
                brut = proc.stdout.read(FENETRE * 2)
                if len(brut) < FENETRE * 2:
                    break
                x = np.frombuffer(brut, np.int16).astype(np.float32) / 32768
                morceaux.append(brut)
                db = 20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9)
                self.niveau = float(min(max((db + 60) / 45, 0.0), 1.0))
                maintenant = time.time()
                if vad.probabilite(x) >= 0.5 and not self.ia_parle():
                    parole += 1
                    dernier_son = maintenant
                if parole >= 3 and dernier_son and maintenant - dernier_son > SILENCE_FIN_S:
                    break
                if parole < 3 and maintenant - t0 > ATTENTE_MAX_S:
                    break
                if maintenant - t0 > PHRASE_MAX_S:
                    break
        finally:
            proc.terminate()
            self.actif, self.niveau = False, 0.0
            self.emit({"type": "micro", "actif": False})
        pcm = b"".join(morceaux)
        if parole < 3:
            fini(None, 0.0)
            return
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1), w.setsampwidth(2), w.setframerate(TAUX)
            w.writeframes(pcm)
        fini(buf.getvalue(), parole * FENETRE / TAUX)


def transcrire(wav: bytes) -> tuple[str, float]:
    t = time.time()
    r = requests.post(WHISPER_URL, files={"file": ("q.wav", wav, "audio/wav")},
                      data={"response_format": "json", "temperature": "0"}, timeout=60)
    r.raise_for_status()
    texte = re.sub(r"^\[.*?\]\s*", "", r.json().get("text", "").strip())
    return texte, time.time() - t


def pour_la_voix(texte):
    texte = re.sub(r"[*_#`]", "", texte)
    texte = re.sub(r"\b3D\b", "3 D", texte)
    texte = re.sub(r"\b2D\b", "2 D", texte)
    texte = re.sub(r"\bHUD\b", "affichage", texte)
    return texte


def synthetiser(texte: str):
    """Piper -> fichier WAV dans logs/audio ; renvoie (url, durée)."""
    nom = f"{uuid.uuid4().hex[:12]}.wav"
    brut = io.BytesIO()
    with wave.open(brut, "wb") as w:
        piper().synthesize_wav(pour_la_voix(texte), w)
    brut.seek(0)
    with wave.open(brut) as w:
        params, pcm = w.getparams(), np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32)
    crete = float(np.abs(pcm).max()) if pcm.size else 0.0
    if crete > 0:
        pcm *= min(1.0, CRETE_CIBLE * 32767 / crete)
    pcm = np.concatenate([pcm, np.zeros(int(params.framerate * 0.3), np.float32)])
    tmp = AUDIO_DIR / f".{nom}.part"
    with wave.open(str(tmp), "wb") as w:
        w.setparams(params)
        w.writeframes(np.clip(pcm, -32767, 32767).astype(np.int16).tobytes())
    tmp.rename(AUDIO_DIR / nom)
    return f"/audio/{nom}", len(pcm) / params.framerate

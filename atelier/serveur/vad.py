"""(Copié de la démo PAXPC.) Détection d'activité vocale locale : Silero VAD v5 (ONNX, CPU), fenêtres de 512 échantillons à 16 kHz (32 ms)."""
from pathlib import Path

import numpy as np
import onnxruntime as ort

MODELE = Path(__file__).resolve().parents[1] / "vad/silero_vad.onnx"  # copie du modèle de la démo PAXPC
TAUX = 16000
FENETRE = 512
CONTEXTE = 64


class Silero:
    def __init__(self):
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 1
        opts.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(MODELE), sess_options=opts, providers=["CPUExecutionProvider"])
        self.reinitialiser()

    def reinitialiser(self):
        self.etat = np.zeros((2, 1, 128), np.float32)
        self.contexte = np.zeros((1, CONTEXTE), np.float32)

    def probabilite(self, fenetre: np.ndarray) -> float:
        """Probabilité de parole (0-1) pour 512 échantillons float32 dans [-1, 1]."""
        x = np.concatenate([self.contexte, fenetre.reshape(1, -1).astype(np.float32)], axis=1)
        sortie, self.etat = self.session.run(None, {"input": x, "state": self.etat, "sr": np.array(TAUX, np.int64)})
        self.contexte = x[:, -CONTEXTE:]
        return float(sortie[0][0])

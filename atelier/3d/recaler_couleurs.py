"""Recalage des teintes de la texture TRELLIS.2 sur l'image source (FLUX.2) : TRELLIS.2 sature et décale certaines
couleurs (or -> orange : texture moyenne 230,106,15 pour une image dorée). On garde la luminosité de la texture (ses
ombres et détails) et on lui donne la chromaticité moyenne de l'objet sur l'image, en lumière linéaire.
Gains bornés : une texture déjà juste ne bouge presque pas ; aucune couleur inventée."""
import numpy as np
from PIL import Image

def _lin(c):
    c = c / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)

def _srgb(l):
    l = np.clip(l, 0, 1)
    return np.where(l <= 0.0031308, l * 12.92, 1.055 * l ** (1 / 2.4) - 0.055) * 255.0

LUM = np.array([0.2126, 0.7152, 0.0722])

def moyenne_objet(image):
    """Couleur moyenne (linéaire) des pixels de l'objet : alpha > 0,5 (RGBA), ou non noirs (RGB détouré sur fond noir,
    sortie de preprocess_image de TRELLIS.2)."""
    if image.mode == "RGBA":
        a = np.asarray(image).reshape(-1, 4).astype(float); m = a[a[:, 3] > 127, :3]
    else:
        a = np.asarray(image.convert("RGB")).reshape(-1, 3).astype(float); m = a[a.sum(1) > 24]
    return _lin(m).mean(0) if len(m) > 100 else None

def recaler(texture, image_rgba, gain_max=3.0):  # image_rgba : RGBA, ou RGB sur fond noir
    """texture : PIL RGB(A) de couleur de base ; renvoie (nouvelle texture, gains appliqués) ou (texture, None)."""
    cible = moyenne_objet(image_rgba)
    if cible is None: return texture, None
    t = np.asarray(texture.convert("RGB")).astype(float); lin = _lin(t)
    utiles = lin.reshape(-1, 3)[t.reshape(-1, 3).sum(1) > 24]   # zones vides de l'atlas (noires) ignorées
    if len(utiles) < 100: return texture, None
    actuel = utiles.mean(0)
    chroma = lambda c: c / max(1e-6, float(c @ LUM))
    gains = np.clip(chroma(cible) / np.maximum(chroma(actuel), 1e-6), 1 / gain_max, gain_max)
    gains /= float((actuel * gains) @ LUM) / max(1e-6, float(actuel @ LUM))   # luminosité moyenne conservée
    sortie = Image.fromarray(_srgb(lin * gains).round().astype(np.uint8), "RGB")
    if texture.mode == "RGBA": sortie.putalpha(texture.getchannel("A"))
    return sortie, gains.round(3).tolist()

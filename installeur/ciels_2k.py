"""Ciels 2K de l'atelier, recalculés chez l'abonné à partir des originaux 4K de Poly Haven (CC0, téléchargés à leur
source) : moyenne linéaire 2×2 en RGBE, même algorithme que la préparation de l'atelier (octets identiques).
Usage : python ciels_2k.py DOSSIER_CIELS NOM...   (lit NOM_4k.hdr, écrit NOM_2k.hdr)"""
import sys
from pathlib import Path
import numpy as np

def ligne_rgbe(f, w):
    h = f.read(4)
    assert h[:2] == b'\x02\x02' and int.from_bytes(h[2:], 'big') == w
    row = np.empty((w, 4), np.uint8)
    for k in range(4):
        i = 0
        while i < w:
            n = f.read(1)[0]
            if n > 128:
                n -= 128; row[i:i + n, k] = f.read(1)[0]
            else:
                row[i:i + n, k] = np.frombuffer(f.read(n), np.uint8)
            i += n
    return row

def ecrire(f, row):
    w = len(row); f.write(bytes([2, 2, w >> 8, w & 255]))
    for col in row.T:
        data = col.tobytes(); i = 0; literal = bytearray()
        def vider():
            if literal: f.write(bytes([len(literal)])); f.write(literal); literal.clear()
        while i < w:
            n = 1
            while i + n < w and n < 127 and data[i + n] == data[i]: n += 1
            if n >= 4:
                vider(); f.write(bytes([128 + n, data[i]])); i += n
            else:
                literal.append(data[i]); i += 1
                if len(literal) == 127: vider()
        vider()

def reduire(src, dst):
    with src.open('rb') as f, dst.open('wb') as out:
        while True:
            line = f.readline()
            if line.startswith(b'-Y '): break
        _, h, _, w = line.split(); h, w = int(h), int(w)
        out.write(f'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y {h // 2} +X {w // 2}\n'.encode())
        for y in range(h // 2):
            r = np.stack([ligne_rgbe(f, w), ligne_rgbe(f, w)])
            rgb = np.ldexp(r[:, :, :3].astype(np.float32), r[:, :, 3:4].astype(np.int32) - 136)
            rgb = rgb.reshape(2, w // 2, 2, 3).mean(axis=(0, 2))
            maximum = rgb.max(axis=1); mant, exp = np.frexp(maximum)
            outrow = np.zeros((w // 2, 4), np.uint8)
            outrow[:, :3] = np.clip(np.ldexp(rgb, 8 - exp[:, None]), 0, 255).astype(np.uint8)
            outrow[:, 3] = np.where(maximum > 1e-32, exp + 128, 0).astype(np.uint8)
            ecrire(out, outrow)

if __name__ == '__main__':
    d = Path(sys.argv[1])
    for nom in sys.argv[2:]:
        tmp = d / f'{nom}_2k.hdr.part'; reduire(d / f'{nom}_4k.hdr', tmp); tmp.replace(d / f'{nom}_2k.hdr'); print(nom, 'ok')

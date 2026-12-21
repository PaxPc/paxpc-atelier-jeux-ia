"""Remplace nvdiffrast (licence NVIDIA, recherche seulement) par trame_uv (PyTorch pur) dans o_voxel/postprocess.py.
  python sans_nvdiffrast.py CHEMIN/o_voxel/postprocess.py"""
import sys, re
from pathlib import Path
p = Path(sys.argv[1]); s = p.read_text()
if "trame_uv" in s:
    print("déjà fait"); sys.exit()
s = s.replace("import nvdiffrast.torch as dr\n", "from trame_uv import positions_texels   # remplace nvdiffrast (PyTorch pur, MIT)\n")
debut = s.index("    # Setup differentiable rasterizer context")
fin = s.index("    valid_pos = pos[mask]\n") + len("    valid_pos = pos[mask]\n")
s = s[:debut] + "    mask, valid_pos = positions_texels(out_vertices, out_faces, out_uvs, texture_size)\n" + s[fin:]
assert "dr." not in s, [l for l in s.splitlines() if "dr." in l]
p.write_text(s); print("nvdiffrast remplacé")

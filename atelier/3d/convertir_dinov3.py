"""Convertit DINOv3 ViT-L/16 (copie timm/vit_large_patch16_dinov3.lvd1689m, licence DINOv3) au format transformers
(DINOv3ViTModel) attendu par TRELLIS.2. Conversion exacte : mêmes tenseurs, q/k/v séparés, biais q/v et mask_token nuls.
  python convertir_dinov3.py DOSSIER_TIMM DOSSIER_SORTIE"""
import json, shutil, sys
from pathlib import Path
import numpy as np
from safetensors.numpy import load_file, save_file

src, dst = Path(sys.argv[1]), Path(sys.argv[2])
b = load_file(src / "model.safetensors")
a = {}
a["embeddings.cls_token"] = b["cls_token"]
a["embeddings.mask_token"] = np.zeros_like(b["cls_token"])
a["embeddings.patch_embeddings.weight"] = b["patch_embed.proj.weight"]
a["embeddings.patch_embeddings.bias"] = b["patch_embed.proj.bias"]
a["embeddings.register_tokens"] = b["reg_token"]
a["norm.weight"], a["norm.bias"] = b["norm.weight"], b["norm.bias"]
n = 1 + max(int(k.split(".")[1]) for k in b if k.startswith("blocks."))
for i in range(n):
    p, q = f"blocks.{i}.", f"layer.{i}."
    w = b[p + "attn.qkv.weight"]; d = w.shape[0] // 3
    a[q + "attention.q_proj.weight"], a[q + "attention.k_proj.weight"], a[q + "attention.v_proj.weight"] = w[:d], w[d:2*d], w[2*d:]
    a[q + "attention.q_proj.bias"] = np.zeros(d, w.dtype); a[q + "attention.v_proj.bias"] = np.zeros(d, w.dtype)
    a[q + "attention.o_proj.weight"], a[q + "attention.o_proj.bias"] = b[p + "attn.proj.weight"], b[p + "attn.proj.bias"]
    a[q + "layer_scale1.lambda1"], a[q + "layer_scale2.lambda1"] = b[p + "gamma_1"], b[p + "gamma_2"]
    a[q + "mlp.up_proj.weight"], a[q + "mlp.up_proj.bias"] = b[p + "mlp.fc1.weight"], b[p + "mlp.fc1.bias"]
    a[q + "mlp.down_proj.weight"], a[q + "mlp.down_proj.bias"] = b[p + "mlp.fc2.weight"], b[p + "mlp.fc2.bias"]
    a[q + "norm1.weight"], a[q + "norm1.bias"] = b[p + "norm1.weight"], b[p + "norm1.bias"]
    a[q + "norm2.weight"], a[q + "norm2.bias"] = b[p + "norm2.weight"], b[p + "norm2.bias"]
dst.mkdir(parents=True, exist_ok=True)
save_file({k: np.ascontiguousarray(v) for k, v in a.items()}, dst / "model.safetensors", metadata={"format": "pt"})
shutil.copy(src / "LICENSE.md", dst / "LICENSE.md")
print("converti :", len(a), "tenseurs")

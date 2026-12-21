"""CuMesh/src/io.cu : cudaMemcpy2D -> copie_lignes(). Sous HIP (gfx1201), hipMemcpy2D perd les lignes au-delà
d'environ 2^19 (maillage coupé en deux sans erreur). Pas égaux = copie contiguë ; sinon tranches de 2^18 lignes."""
import sys, re
from pathlib import Path
p = Path(sys.argv[1]) / "src" / "io.cu"; s = p.read_text()
if "copie_lignes" in s:
    print("déjà corrigé"); sys.exit()
aide = '''
// Correctif atelier (ROCm gfx1201) : hipMemcpy2D perd les lignes au-delà d'environ 2^19.
static cudaError_t copie_lignes(void* dst, size_t dpitch, const void* src, size_t spitch, size_t width, size_t height,
                                cudaMemcpyKind kind) {
    if (dpitch == width && spitch == width) return cudaMemcpy(dst, src, width * height, kind);
    const size_t TRANCHE = 1 << 18;
    for (size_t i = 0; i < height; i += TRANCHE) {
        size_t h = height - i < TRANCHE ? height - i : TRANCHE;
        cudaError_t e = cudaMemcpy2D((char*)dst + i * dpitch, dpitch, (const char*)src + i * spitch, spitch, width, h, kind);
        if (e != cudaSuccess) return e;
    }
    return cudaSuccess;
}
'''
s = s.replace("namespace cumesh {\n", "namespace cumesh {\n" + aide, 1)
n = s.count("cudaMemcpy2D(") - 1   # celle de l'aide
s = re.sub(r"CUDA_CHECK\(cudaMemcpy2D\(", "CUDA_CHECK(copie_lignes(", s)
p.write_text(s); print("io.cu corrigé :", n, "copies 2D remplacées")

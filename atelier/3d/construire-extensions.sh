#!/usr/bin/env bash
# Compile pour la R9700 (gfx1201, HIP) les extensions natives de TRELLIS.2 : CuMesh (+cubvh, xatlas), FlexGEMM, o-voxel.
# Sans nvdiffrast (licence NVIDIA « recherche seulement ») : remplacé par trame_uv.py (PyTorch pur).
# Correctifs HIP repris de github.com/egore/comfyui-trellis2-gguf-rocm (MIT).
#   construire-extensions.sh PYTHON SOURCES   (SOURCES contient CuMesh/ (avec third_party/cubvh/third_party/eigen),
#   FlexGEMM/ et TRELLIS.2/ (avec o-voxel/third_party/eigen), extraits des archives figées par l'installeur)
set -eo pipefail
PY=$1; SRC=$2
export ROCM_HOME=/usr HIP_PATH=/usr CUDA_HOME=/usr FORCE_CUDA=1
export PYTORCH_ROCM_ARCH=gfx1201 HCC_AMDGPU_TARGET=gfx1201 AMDGPU_TARGETS=gfx1201
export GPU_ARCHS=gfx1201
export MAX_JOBS=${MAX_JOBS:-$(nproc)}
SP=$("$PY" -c 'import sysconfig;print(sysconfig.get_paths()["purelib"])')
"$PY" -m pip install -q setuptools wheel ninja

# --- CuMesh
C=$SRC/CuMesh
sed -i 's/::cuda::std::tuple/CUMESH_TUPLE/g' $C/src/clean_up.cu
grep -q CUMESH_TUPLE_DEF $C/src/clean_up.cu || sed -i '/#include <cub\/cub.cuh>/a \
// CUMESH_TUPLE_DEF\
#ifdef __HIP_PLATFORM_AMD__\
#include <rocprim/types/tuple.hpp>\
#define CUMESH_TUPLE rocprim::tuple\
#else\
#define CUMESH_TUPLE ::cuda::std::tuple\
#endif' $C/src/clean_up.cu
sed -i 's/return {key\.x, key\.y, key\.z};/return CUMESH_TUPLE<int\&, int\&, int\&>(key.x, key.y, key.z);/' $C/src/clean_up.cu
sed -i 's/^__device__ __forceinline__ Vec3f();/__host__ __device__ __forceinline__ Vec3f();/; s/^\(\s*\)__device__ __forceinline__ Vec3f();/\1__host__ __device__ __forceinline__ Vec3f();/; s/^__device__ __forceinline__ Vec3f::Vec3f() {/__host__ __device__ __forceinline__ Vec3f::Vec3f() {/' $C/src/dtypes.cuh
sed -i '/"--extended-lambda",/d; /"--expt-relaxed-constexpr",/d; /"-U__CUDA_NO_HALF_OPERATORS__",/d; /"-U__CUDA_NO_HALF_CONVERSIONS__",/d; /"-U__CUDA_NO_HALF2_OPERATORS__",/d' $C/setup.py
python3 "$(dirname "$(readlink -f "$0")")/corriger_cumesh_io.py" $C   # hipMemcpy2D > 2^19 lignes
rm -f $C/src/io.hip   # régénéré par hipify depuis io.cu corrigé
[ -f $C/third_party/cubvh/third_party/eigen/Eigen/Dense ] || { echo "✖ Eigen absent de cubvh" >&2; exit 1; }
time "$PY" -m pip install -q --no-build-isolation --no-deps $C

# --- FlexGEMM (son setup.py écrit un cache d'autoréglage dans ~/.flex_gemm en dur : même variable que la bibliothèque)
sed -i 's|^os.makedirs(os.path.expanduser("~/.flex_gemm"), exist_ok=True)$|dst_cache_path = os.environ.get("FLEX_GEMM_AUTOTUNE_CACHE_PATH", os.path.expanduser("~/.flex_gemm/autotune_cache.json")); os.makedirs(os.path.dirname(dst_cache_path), exist_ok=True)|; s|^dst_cache_path = os.path.expanduser("~/.flex_gemm/autotune_cache.json")$|pass|' $SRC/FlexGEMM/setup.py
grep -q 'FLEX_GEMM_AUTOTUNE_CACHE_PATH' $SRC/FlexGEMM/setup.py || { echo "✖ correctif setup.py FlexGEMM inapplicable" >&2; exit 1; }
time "$PY" -m pip install -q --no-build-isolation --no-deps $SRC/FlexGEMM
CFG=$SP/flex_gemm/kernels/triton/spconv/config.py
if [ -f $CFG ] && ! grep -q 'torch.version, "hip"' $CFG; then
  sed -i '1s/^/import torch\n/' $CFG
  sed -i 's/^allow_tf32 = True$/allow_tf32 = not getattr(torch.version, "hip", None)/' $CFG
fi

# --- o-voxel (sans dépendance git vers CuMesh : déjà compilé)
T=$SRC/TRELLIS.2
[ -f $T/o-voxel/third_party/eigen/Eigen/Dense ] || { echo "✖ Eigen absent de o-voxel" >&2; exit 1; }
sed -i '/cumesh.*git+/d; /flex_gemm.*git+/d' $T/o-voxel/pyproject.toml
time "$PY" -m pip install -q --no-build-isolation --no-deps $T/o-voxel

# --- sans nvdiffrast : rastérisation UV en PyTorch pur (trame_uv.py, MIT)
ICI=$(dirname "$(readlink -f "$0")")
cp "$ICI/trame_uv.py" "$SP/"
"$PY" "$ICI/sans_nvdiffrast.py" "$SP/o_voxel/postprocess.py"
"$PY" -c "import cumesh, flex_gemm, o_voxel, o_voxel.postprocess; print('extensions OK')"

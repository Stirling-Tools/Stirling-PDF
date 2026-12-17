"""ONNX sessions, loaded once per process."""
import threading

import onnxruntime as ort

from ..config import THREADS, USE_CUDA

_cache = {}
_lock = threading.RLock()


def session(path):
    with _lock:
        if path not in _cache:
            so = ort.SessionOptions(); so.intra_op_num_threads = THREADS; so.inter_op_num_threads = 1
            prov = ["CPUExecutionProvider"]
            if USE_CUDA and "CUDAExecutionProvider" in ort.get_available_providers():
                prov.insert(0, "CUDAExecutionProvider")
            _cache[path] = ort.InferenceSession(str(path), so, providers=prov)
        return _cache[path]


def runtime_label():
    return "onnx cuda" if USE_CUDA and "CUDAExecutionProvider" in ort.get_available_providers() else "onnx cpu"


def cached(key, factory):
    with _lock:
        if key not in _cache:
            _cache[key] = factory()
        return _cache[key]

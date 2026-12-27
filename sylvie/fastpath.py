"""Hot path with an optional Rust backend (rust/sylvie-fast) and a pure-Python fallback.

The Rust library is loaded once through ctypes (no pyo3/maturin needed). Set
SYLVIE_FAST_LIB=/path/to/libsylvie_fast.so to point at a build, or let the loader try
the conventional build locations. If the library is missing or its ABI version differs,
the identical pure-Python implementation is used and `BACKEND` records what is active.
"""
from __future__ import annotations

import ctypes
import math
import os
import re
from pathlib import Path

ABI_VERSION = 1
_TRANS = str.maketrans({"ي": "ی", "ك": "ک", "ة": "ه", "\u200c": " ", "ـ": "",
                        **{a: str(i) for i, a in enumerate("۰۱۲۳۴۵۶۷۸۹")}})
STOP = set("the a an of to and or in is are for on with what how does do it this that be "
           "از به در را که و یا این آن است هست با برای چه چی کجا چطور می".split())
_CAMEL = re.compile(r"([a-z0-9])([A-Z])")
_MARKS = re.compile(r"[_\u064b-\u0652]")
_WORD = re.compile(r"\w+")

BACKEND = "python"


# --- pure-Python reference implementation -------------------------------------------
def py_normalize(text: str) -> str:
    text = _CAMEL.sub(r"\1 \2", text)
    return _MARKS.sub(" ", text.translate(_TRANS)).lower()


def py_terms(text: str) -> list[str]:
    return [t for t in _WORD.findall(py_normalize(text)) if len(t) > 1 and t not in STOP]


def py_cosine(a, b) -> float:
    if len(a) != len(b):  # match the Rust backend: mismatched vectors score 0.0, never a truncated-prefix score
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    norm = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    return dot / norm if norm else 0.0


# --- optional Rust backend -----------------------------------------------------------
_lib = None
env = os.environ.get("SYLVIE_FAST_LIB", "")
here = Path(__file__).resolve().parent.parent
candidates = [Path(env)] if env else []
for base in (here / "lib", here / "rust" / "sylvie-fast" / "target" / "release"):
    for name in ("libsylvie_fast.so", "libsylvie_fast.dylib", "sylvie_fast.dll"):
        candidates.append(base / name)

for path in candidates:
    try:
        if not path.is_file():
            continue
        lib = ctypes.CDLL(str(path))
        if lib.sylvie_abi_version() != ABI_VERSION:
            continue
        lib.sylvie_normalize.restype = ctypes.c_void_p
        lib.sylvie_normalize.argtypes = [ctypes.c_char_p]
        lib.sylvie_terms.restype = ctypes.c_void_p
        lib.sylvie_terms.argtypes = [ctypes.c_char_p]
        lib.sylvie_cosine.restype = ctypes.c_double
        lib.sylvie_cosine.argtypes = [ctypes.POINTER(ctypes.c_double),
                                      ctypes.POINTER(ctypes.c_double), ctypes.c_int]
        lib.sylvie_free.argtypes = [ctypes.c_void_p]
        _lib = lib
        BACKEND = "rust"
        break
    except (OSError, AttributeError, ValueError):
        continue

if _lib is not None:  # pragma: no cover - needs a compiled library
    def _take(func, arg: str) -> str:
        raw = func(arg.encode("utf-8"))
        if not raw:
            raise MemoryError("rust library returned null")
        try:
            return ctypes.string_at(raw).decode("utf-8")
        finally:
            _lib.sylvie_free(raw)

    def normalize(text: str) -> str:  # type: ignore[misc]
        try:
            return _take(_lib.sylvie_normalize, text)
        except MemoryError:
            return py_normalize(text)

    def terms(text: str) -> list[str]:  # type: ignore[misc]
        try:
            return [t for t in _take(_lib.sylvie_terms, text).split("\t") if t]
        except MemoryError:
            return py_terms(text)

    def cosine(a, b) -> float:  # type: ignore[misc]
        if len(a) != len(b):
            # The C ABI takes a single n for both buffers, so a mismatched
            # vector must never reach it: ctypes would zero-fill/truncate
            # the other buffer into a bogus score. Match cosine_impl and
            # py_cosine instead: mismatched lengths score 0.0.
            return 0.0
        n = len(a)
        arr_a = (ctypes.c_double * n)(*a)
        arr_b = (ctypes.c_double * n)(*b)
        return _lib.sylvie_cosine(arr_a, arr_b, n)
else:
    normalize, terms, cosine = py_normalize, py_terms, py_cosine

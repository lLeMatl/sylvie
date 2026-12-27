"""Small authenticated encryption vault for at-rest secrets (phone numbers, OAuth tokens).

Key: PBKDF2-HMAC-SHA256 (200k iters) over SYLVIE_VAULT_KEY (or SYLVIE_BACKUP_PASSPHRASE).
Cipher: HMAC-SHA256 in counter mode (stdlib-only stream) + HMAC tag, so tampering and
wrong passphrases are detected. Not a substitute for a real KMS; it keeps casual DB
reads from revealing phone numbers or tokens.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets

VERSION = b"v1"
ITERATIONS = 200_000


class VaultError(ValueError):
    pass


def _passphrase() -> str:
    secret = os.environ.get("SYLVIE_VAULT_KEY") or os.environ.get("SYLVIE_BACKUP_PASSPHRASE", "")
    if not secret:
        raise VaultError("no vault key: set SYLVIE_VAULT_KEY (or SYLVIE_BACKUP_PASSPHRASE)")
    return secret


def _key(salt: bytes) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", _passphrase().encode(), salt, ITERATIONS)


def _keystream(key: bytes, nonce: bytes, length: int) -> bytes:
    out = bytearray()
    counter = 0
    while len(out) < length:
        out.extend(hmac.new(key, nonce + counter.to_bytes(8, "big"), hashlib.sha256).digest())
        counter += 1
    return bytes(out[:length])


def _tag(key: bytes, nonce: bytes, ciphertext: bytes) -> bytes:
    return hmac.new(key, VERSION + nonce + ciphertext, hashlib.sha256).digest()[:32]


def encrypt(text: str) -> str:
    salt = secrets.token_bytes(16)
    key = _key(salt)
    nonce = secrets.token_bytes(16)
    plain = text.encode("utf-8")
    cipher = bytes(a ^ b for a, b in zip(plain, _keystream(key, nonce, len(plain))))
    b64 = base64.urlsafe_b64encode
    return "v1." + b64(salt).decode().rstrip("=") + "." + b64(nonce).decode().rstrip("=") + "." + \
        b64(cipher).decode().rstrip("=") + "." + b64(_tag(key, nonce, cipher)).decode().rstrip("=")


def decrypt(token: str) -> str:
    try:
        version, salt_b, nonce_b, ct_b, tag_b = token.split(".")
        if version != VERSION.decode():
            raise VaultError("unknown vault version")
        pad = lambda s: s + "=" * (-len(s) % 4)
        salt, nonce = base64.urlsafe_b64decode(pad(salt_b)), base64.urlsafe_b64decode(pad(nonce_b))
        ciphertext, tag = base64.urlsafe_b64decode(pad(ct_b)), base64.urlsafe_b64decode(pad(tag_b))
        key = _key(salt)
        expected = _tag(key, nonce, ciphertext)
        if not hmac.compare_digest(expected, tag):
            raise VaultError("vault tag mismatch (wrong key or tampered data)")
        stream = _keystream(key, nonce, len(ciphertext))
        return bytes(a ^ b for a, b in zip(ciphertext, stream)).decode("utf-8")
    except VaultError:
        raise
    except Exception as exc:
        raise VaultError(f"malformed vault token: {type(exc).__name__}") from None

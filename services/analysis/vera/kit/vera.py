"""Small offline helpers for code written in VERA Solver."""

import os


def rol(x, n, width=8):
    if width not in (8, 16, 32, 64):
        raise ValueError("Expected a width of 8, 16, 32 or 64")
    mask = (1 << width) - 1
    n %= width
    x &= mask
    return ((x << n) | (x >> ((width - n) % width))) & mask


def ror(x, n, width=8):
    return rol(x, -n, width)


def xor_bytes(data, key):
    if isinstance(key, int):
        key = bytes([key])
    if not key:
        raise ValueError("An empty XOR mask is undefined")
    return bytes(v ^ key[i % len(key)] for i, v in enumerate(data))


def add8(data, n):
    return bytes((v + n) & 255 for v in data)


def sub8(data, n):
    return add8(data, -n)


def rol8(data, n):
    return bytes(rol(v, n) for v in data)


def ror8(data, n):
    return rol8(data, -n)


def aes_gcm_encrypt(data, key):
    """Return nonce (12 bytes) + ciphertext + tag (16 bytes). No AAD."""
    from Crypto.Cipher import AES

    nonce = os.urandom(12)
    text, tag = AES.new(key, AES.MODE_GCM, nonce=nonce).encrypt_and_digest(data)
    return nonce + text + tag


def aes_gcm_decrypt(data, key):
    from Crypto.Cipher import AES

    if len(data) < 28:
        raise ValueError("Expected 12 nonce bytes, ciphertext and 16 tag bytes")
    try:
        return AES.new(key, AES.MODE_GCM, nonce=data[:12]).decrypt_and_verify(data[12:-16], data[-16:])
    except ValueError as exc:
        raise ValueError("AES-GCM authentication failed. Check the key, tag and data.") from exc

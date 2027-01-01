"""Known constant tables and scalar constants, generated from their public definitions.

A match states that these exact bytes are present. It does not prove that a
program uses them, or how. Tables are derived here instead of pasted so that a
typo cannot silently turn into a missed or false identification.
"""

import math
import struct
from functools import lru_cache


def _primes(count):
    found = []
    value = 2
    while len(found) < count:
        if all(value % p for p in found if p * p <= value):
            found.append(value)
        value += 1
    return found


def _integer_root(value, degree):
    low, high = 0, 1 << (value.bit_length() // degree + 1)
    while low < high:
        middle = (low + high + 1) // 2
        if middle**degree <= value:
            low = middle
        else:
            high = middle - 1
    return low


def _root_fraction(prime, degree, bits):
    """First `bits` fractional bits of the square or cube root of a prime."""
    return _integer_root(prime << (degree * bits), degree) & ((1 << bits) - 1)


def _aes_sbox():
    sbox = [0] * 256
    p = q = 1
    while True:
        p = p ^ ((p << 1) & 0xFF) ^ (0x1B if p & 0x80 else 0)
        q ^= (q << 1) & 0xFF
        q ^= (q << 2) & 0xFF
        q ^= (q << 4) & 0xFF
        if q & 0x80:
            q ^= 0x09
        rotated = q
        value = q
        for _ in range(4):
            rotated = ((rotated << 1) | (rotated >> 7)) & 0xFF
            value ^= rotated
        sbox[p] = value ^ 0x63
        if p == 1:
            break
    sbox[0] = 0x63
    return bytes(sbox)


def _aes_te0(sbox):
    words = []
    for value in sbox:
        double = ((value << 1) ^ (0x1B if value & 0x80 else 0)) & 0xFF
        words.append((double << 24) | (value << 16) | (value << 8) | (double ^ value))
    return words


def _crc_table(polynomial):
    table = []
    for value in range(256):
        for _ in range(8):
            value = (value >> 1) ^ (polynomial if value & 1 else 0)
        table.append(value)
    return table


@lru_cache(maxsize=1)
def tables():
    """(name, family, [(endianness, bytes)]) with the shortest unambiguous leading bytes."""
    sbox = _aes_sbox()
    inverse = bytearray(256)
    for index, value in enumerate(sbox):
        inverse[value] = index
    primes = _primes(80)

    def words(values, code):
        return [
            ("little", struct.pack(f"<{len(values)}{code}", *values)),
            ("big", struct.pack(f">{len(values)}{code}", *values)),
        ]

    md5 = [int(abs(math.sin(i + 1)) * 2**32) & 0xFFFFFFFF for i in range(64)]
    base64 = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
    return [
        ("AES S-box", "AES", [("bytes", sbox)]),
        ("AES inverse S-box", "AES", [("bytes", bytes(inverse))]),
        ("AES encryption table Te0", "AES", words(_aes_te0(sbox), "I")),
        ("SHA-256 round constants", "SHA-2", words([_root_fraction(p, 3, 32) for p in primes[:64]], "I")),
        ("SHA-256 initial state", "SHA-2", words([_root_fraction(p, 2, 32) for p in primes[:8]], "I")),
        ("SHA-512 round constants", "SHA-2", words([_root_fraction(p, 3, 64) for p in primes[:80]], "Q")),
        ("SHA-512 initial state", "SHA-2", words([_root_fraction(p, 2, 64) for p in primes[:8]], "Q")),
        ("MD5 sine table", "MD5", words(md5, "I")),
        (
            "MD5 / SHA-1 initial state",
            "MD5 / SHA-1",
            words([0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476], "I"),
        ),
        ("CRC-32 table", "CRC-32", words(_crc_table(0xEDB88320), "I")),
        ("CRC-32C table", "CRC-32C", words(_crc_table(0x82F63B78), "I")),
        ("Blowfish P-array", "Blowfish", words([0x243F6A88, 0x85A308D3, 0x13198A2E, 0x03707344], "I")),
        ("ChaCha / Salsa20 256-bit constant", "ChaCha / Salsa20", [("bytes", b"expand 32-byte k")]),
        ("ChaCha / Salsa20 128-bit constant", "ChaCha / Salsa20", [("bytes", b"expand 16-byte k")]),
        ("SipHash initial state", "SipHash", words([0x736F6D6570736575, 0x646F72616E646F6D], "Q")),
        ("Base64 alphabet", "Base64", [("bytes", base64 + b"+/")]),
        ("Base64URL alphabet", "Base64", [("bytes", base64 + b"-_")]),
        (
            "Base58 alphabet",
            "Base58",
            [("bytes", b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz")],
        ),
        ("Base32 alphabet", "Base32", [("bytes", b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")]),
    ]


# Scalars that appear as instruction operands. Each is distinctive on its own.
SCALARS = {
    0x9E3779B9: ("TEA / XTEA delta (2^32 / golden ratio)", "TEA or hash mixing"),
    0x61C88647: ("Negated TEA delta", "TEA or hash mixing"),
    0x9E3779B97F4A7C15: ("2^64 / golden ratio", "Hash mixing"),
    0xEDB88320: ("Reflected CRC-32 polynomial", "CRC-32"),
    0x04C11DB7: ("CRC-32 polynomial", "CRC-32"),
    0x82F63B78: ("Reflected CRC-32C polynomial", "CRC-32C"),
    0x811C9DC5: ("FNV-1 32-bit offset basis", "FNV"),
    0x01000193: ("FNV 32-bit prime", "FNV"),
    0xCBF29CE484222325: ("FNV-1 64-bit offset basis", "FNV"),
    0x100000001B3: ("FNV 64-bit prime", "FNV"),
    0x5BD1E995: ("MurmurHash2 multiplier", "MurmurHash"),
    0xCC9E2D51: ("MurmurHash3 c1", "MurmurHash"),
    0x1B873593: ("MurmurHash3 c2", "MurmurHash"),
    0x9E3779B1: ("xxHash32 prime 1", "xxHash"),
    0x85EBCA77: ("xxHash32 prime 2", "xxHash"),
    0x67452301: ("MD5 / SHA-1 state word A", "MD5 / SHA-1"),
    0xEFCDAB89: ("MD5 / SHA-1 state word B", "MD5 / SHA-1"),
    0xC3D2E1F0: ("SHA-1 state word E", "SHA-1"),
    0x5A827999: ("SHA-1 round constant", "SHA-1"),
    0x6A09E667: ("SHA-256 state word A", "SHA-2"),
    0x41C64E6D: ("ANSI C LCG multiplier", "Linear congruential generator"),
    0x343FD: ("Microsoft C LCG multiplier", "Linear congruential generator"),
    0x9908B0DF: ("Mersenne Twister matrix A", "MT19937"),
    0x6C078965: ("Mersenne Twister seed multiplier", "MT19937"),
}

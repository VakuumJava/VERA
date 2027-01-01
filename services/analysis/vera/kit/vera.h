#ifndef VERA_SOLVER_H
#define VERA_SOLVER_H
#include <stdint.h>
#include <stddef.h>
static inline uint8_t rol8(uint8_t v, unsigned n) {
    n &= 7u;
    return (uint8_t)((v << n) | (v >> ((8u - n) & 7u)));
}
static inline uint8_t ror8(uint8_t v, unsigned n) {
    return rol8(v, 0u - n);
}
static inline void xor_bytes(uint8_t *data, size_t n, uint8_t mask) {
    for (size_t i = 0; i < n; ++i) data[i] ^= mask;
}
#endif

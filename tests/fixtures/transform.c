#include <stdint.h>
#include <stdio.h>
#include <string.h>

__attribute__((noinline)) uint8_t transform_byte(uint8_t x) {
    return (uint8_t)((x ^ 0x53) + 17);
}
__attribute__((noinline)) void transform_buffer(uint8_t *out, const uint8_t *in, unsigned n) {
    for (unsigned i=0; i<n; ++i) out[i] = transform_byte(in[i]);
}
__attribute__((noinline)) void decoy_stdout(const char *input) {
    unsigned x = 7;
    for (unsigned i=0; input[i]; ++i) x = (x * 33) ^ input[i];
    printf("checksum: %u\n", x);
}
__attribute__((noinline)) int write_result(const char *input) {
    uint8_t output[128];
    unsigned n = (unsigned)strlen(input);
    if (n > sizeof(output)) return -1;
    transform_buffer(output, (const uint8_t*)input, n);
    FILE *f = fopen("encflag.txt", "wb");
    if (!f) return -2;
    fwrite(output, 1, n, f);
    return fclose(f);
}
__attribute__((noinline)) uint8_t irreversible(uint8_t x) { return x & 15; }
__attribute__((noinline)) uint32_t opaque(uint32_t x) {
    if ((x * (x + 1)) & 1) return 0xdead;
    return (x ^ 42) + 9;
}
int main(int argc, char **argv) {
    if (argc != 2) { puts("usage: transform <input>"); return 1; }
    decoy_stdout(argv[1]);
    return write_result(argv[1]);
}

/* Kept as separate exported functions for real High P-code recovery tests. */
__attribute__((noinline)) void inline_buffer(uint8_t *out, const uint8_t *in, unsigned n) {
    for (unsigned i = 0; i < n; ++i) {
        uint8_t x = (uint8_t)(in[i] ^ 0xa7);
        x = (uint8_t)(x + 251);
        out[i] = (uint8_t)(7 - x);
    }
}
__attribute__((noinline)) void lossy_buffer(uint8_t *out, const uint8_t *in, unsigned n) {
    for (unsigned i = 0; i < n; ++i) out[i] = in[i] & 15;
}
__attribute__((noinline)) void keyed_buffer(uint8_t *out, const uint8_t *in, const uint8_t *key, unsigned n) {
    for (unsigned i = 0; i < n; ++i) out[i] = in[i] ^ key[i];
}

#include <stdint.h>

/* Compact fixtures for deobfuscation passes. They are never executed by tests. */
__attribute__((noinline)) uint32_t mba_add(uint32_t x, uint32_t y) {
    return (x ^ y) + 2 * (x & y);
}
__attribute__((noinline)) uint32_t mba_alt(uint32_t x, uint32_t y) {
    return 2 * (x | y) - (x ^ y);
}
__attribute__((noinline)) uint32_t opaque2(uint32_t x) {
    uint32_t y = (x * x + x) & 1;
    if (y != 0) return 0xbad;
    return x + 3;
}
__attribute__((noinline)) int flattened(int x) {
    int state = 0, acc = x;
    while (state != 4) {
        switch (state) {
            case 0: acc += 7; state = 1; break;
            case 1: acc ^= 0x55; state = 2; break;
            case 2: acc = acc * 3 + 1; state = 3; break;
            case 3: acc -= 9; state = 4; break;
            default: return -1;
        }
    }
    return acc;
}
int main(int argc, char **argv) {
    return mba_add((uint32_t)argc, 2) + opaque2((uint32_t)argc) + flattened(argc);
}
/* Built twice by tests/integration/test_compare_ida.py. REVISION selects the edited copy. */
#include <stdint.h>
#include <stdio.h>
#include <string.h>

static const uint8_t alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

uint32_t fnv(const uint8_t *data, unsigned n) {
  uint32_t hash = 0x811c9dc5u;
  for (unsigned i = 0; i < n; i++) {
    hash ^= data[i];
    hash *= 0x01000193u;
  }
  return hash;
}

int check_limit(int value) {
#if REVISION == 2
  if (value < 0)
    return -1;
#endif
  if (value > 64)
    return 0;
  return value * 3 + 1;
}

void encode(uint8_t *out, const uint8_t *in, unsigned n) {
  for (unsigned i = 0; i < n; i++)
    out[i] = alphabet[in[i] & 63] ^ 0x21;
}

#if REVISION == 2
int audit(const char *name) { return printf("audit %s\n", name); }
#else
int legacy(int a, int b) { return (a << 3) - b * 7 + (a ^ b); }
#endif

int main(int argc, char **argv) {
  uint8_t buffer[64] = {0};
  const char *text = argc > 1 ? argv[1] : "https://example.invalid/update";
  unsigned n = (unsigned)strlen(text);
  if (n > sizeof buffer)
    n = sizeof buffer;
  encode(buffer, (const uint8_t *)text, n);
#if REVISION == 2
  audit(text);
#else
  printf("%d\n", legacy(argc, 2));
#endif
  printf("%u %d\n", fnv(buffer, n), check_limit((int)n));
  return 0;
}

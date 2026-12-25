#include <stdint.h>

#define FN(a, t) ((t)((uint32_t)(a) | 1u))

#define read_key   FN(0x26ea2, int (*)(int slot, uint8_t *rec))
#define shell_log  FN(0x7714,  void (*)(const char *file, int line, const char *fn, int level, const char *fmt, ...))
#define str_ncpy   FN(0x1c884, void (*)(char *dst, const char *src, unsigned n))
#define shell_help FN(0x27744, void (*)(const char *usage, const char *text))
#define task_sleep FN(0x29f64, void (*)(int ticks))

#define RAW 8

static const char NAME[] = "dump";
static const char USAGE[] = "dump keys";
static const char HELP[] = "print the valid key slots";
static const char FILE_[] = "nfs/keydump.c";
static const char FUNC[] = "nfs_dump";
static const char FMT[] = "Key 0x%02x: %.4s %08x%08x%08x%08x %08x %08x CRC %08x\r\n";
static const char BAD[] = "usage: dump keys\r\n";

static uint32_t le32(const uint8_t *p) { return p[0] | p[1] << 8 | p[2] << 16 | (uint32_t)p[3] << 24; }
static uint32_t be32(const uint8_t *p) { return (uint32_t)p[0] << 24 | p[1] << 16 | p[2] << 8 | p[3]; }

static int has_keys(const char *s) {
    for (; *s; s++)
        if (s[0] == 'k' && s[1] == 'e' && s[2] == 'y' && s[3] == 's') return 1;
    return 0;
}

__attribute__((section(".text.entry"), used))
int nfs_dump(int op, char *buf) {
    if (op == 1) { str_ncpy(buf, NAME, 16); return 0; }
    if (op == 0) { shell_help(USAGE, HELP); return 0; }
    if (op != 2) return 1;
    if (!has_keys(buf)) { shell_log(FILE_, __LINE__, FUNC, RAW, BAD); return 2; }

    uint8_t rec[32];
    for (int slot = 0; slot < 128; slot++) {
        if (read_key(slot, rec) != 1) continue;
        shell_log(FILE_, __LINE__, FUNC, RAW, FMT, slot, (const char *)rec + 24,
                  be32(rec), be32(rec + 4), be32(rec + 8), be32(rec + 12), le32(rec + 16), le32(rec + 20), le32(rec + 28));
        task_sleep(4);
    }
    return 0;
}

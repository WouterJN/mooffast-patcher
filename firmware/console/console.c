#include <stdint.h>

#define CTX     (*(uint8_t *volatile *)0x200037f0)
#define PRINTF  (*(int (*volatile *)(const char *, ...))0x2000348c)
typedef struct { uint32_t w[0xd0 / 4]; } settings_t;
#define SAVE    ((void (*)(settings_t))0x0802da91)
#define SOUND   ((void (*)(uint32_t))0x08026735)
#define REGION_CHANGED ((void (*)(void))0x0802ca35)
#define MATRIX  ((void (*)(const void *))0x0802f4f1)
#define SPEED_TABLE ((void (*)(void *, unsigned, unsigned))0x0803ece9)
#define POWER_CHANGED ((void (*)(void))0x0802ca91)
#define MATRIX_DIGIT ((void (*)(unsigned, unsigned))0x0802fcfd)
#define BLE_SET ((int (*)(unsigned, unsigned, const void *, unsigned))0x0803c481)

static const uint16_t POWER_354[5] = { 0, 180, 120, 60, 30 };
static const uint8_t POWER_SOUND[5] = { 5, 8, 9, 0x13, 0x1a };

static const uint32_t ANIM[4] = { 0x0804a66c, 0x0804a690, 0x0804a6b4, 0x0804a6d8 };

void *memcpy(void *dst, const void *src, unsigned n) {
  uint8_t *d = dst; const uint8_t *s = src;
  while (n--) *d++ = *s++;
  return dst;
}

static const char *skip(const char *p) { while (*p == ' ' || *p == '\t') p++; return p; }

static int word(const char *p, const char *w) {
  while (*w) if (*p++ != *w++) return 0;
  return *p == 0 || *p == ' ' || *p == '\t' || *p == '\r' || *p == '\n';
}

static int num(const char **pp, int *out) {
  const char *p = skip(*pp);
  int v = 0, n = 0;
  while (*p >= '0' && *p <= '9' && n < 3) { v = v * 10 + (*p++ - '0'); n++; }
  if (!n || (*p >= '0' && *p <= '9')) return 0;
  *out = v; *pp = p; return 1;
}

static void show(void) {
  uint8_t *c = CTX;
  unsigned r = c[0x109];
  uint16_t *u = (uint16_t *)(c + 0x10e + r * 6), *d = (uint16_t *)(c + 0x126 + r * 6);
  PRINTF("MFSHIFT r%u %u %u %u %u %u %u\r\n", r, u[0] / 10, u[1] / 10, u[2] / 10, d[0] / 10, d[1] / 10, d[2] / 10);
}

static int err(const char *what) { PRINTF("MFSHIFT ERR %s\r\n", what); return 1; }
static int rerr(const char *what) { PRINTF("MFREGION ERR %s\r\n", what); return 1; }

static int region(const char *p) {
  int n;
  if (!num(&p, &n) || n > 2) return rerr("0-2");
  p = skip(p);
  if (*p && *p != '\r' && *p != '\n') return rerr("0-2");
  uint8_t *c = CTX;
  if (c[0x144] == 2) return rerr("locked");
  SOUND(1);
  c[0x109] = (uint8_t)n;
  SAVE(*(const settings_t *)(c + 0xf4));
  REGION_CHANGED();
  c = CTX;
  MATRIX((const void *)ANIM[c[0x109] & 3]);
  SPEED_TABLE(c + 0x2c6, c[0x109], c[0x145] & 1);
  PRINTF("MFREGION r%u\r\n", (unsigned)c[0x109]);
  return 1;
}

static int perr(const char *what) { PRINTF("MFPOWER ERR %s\r\n", what); return 1; }

static int power(const char *p) {
  uint8_t *c = CTX;
  p = skip(p);
  if (!*p || *p == '\r' || *p == '\n') { PRINTF("MFPOWER %u %u\r\n", (unsigned)c[0x3d1], (unsigned)c[0x3d3]); return 1; }
  int lv, rc;
  if (!num(&p, &lv) || !num(&p, &rc) || lv > 4 || rc > 1) return perr("0-4 0|1");
  p = skip(p);
  if (*p && *p != '\r' && *p != '\n') return perr("0-4 0|1");
  c[0x3d3] = (uint8_t)rc;
  unsigned snd = 5;
  if (c[0x3d1] != lv) {
    c[0x3d1] = (uint8_t)lv; c[0x3d2] = (uint8_t)lv;
    POWER_CHANGED();
    c = CTX;
    unsigned l = c[0x3d1];
    if (l > 4) l = 0;
    *(uint16_t *)(c + 0x354) = POWER_354[l];
    snd = POWER_SOUND[l];
    MATRIX_DIGIT(c[0x3d1], 0xb);
    c = CTX;
  }
  SOUND((c[0x145] & 1) ? snd : 1);
  uint8_t v[2] = { c[0x3d1], c[0x3d3] };
  BLE_SET(0x5534, 2, v, 0);
  PRINTF("MFPOWER %u %u\r\n", (unsigned)c[0x3d1], (unsigned)c[0x3d3]);
  return 1;
}

int mf_console(const char *line) {
  const char *p = skip(line);
  if (word(p, "mfpower")) return power(p + 7);
  if (word(p, "mfregion")) return region(p + 8);
  if (!word(p, "mfshift")) return 0;
  p = skip(p + 7);
  if (!*p || *p == '\r' || *p == '\n') { show(); return 1; }
  int v[6];
  for (int i = 0; i < 6; i++) if (!num(&p, &v[i])) return err("need 6 whole km/h");
  p = skip(p);
  if (*p && *p != '\r' && *p != '\n') return err("need 6 whole km/h");
  for (int i = 0; i < 6; i++) if (v[i] < 1 || v[i] > 50) return err("1-50 km/h");
  for (int i = 0; i < 3; i++) if (v[i + 3] >= v[i]) return err("down below up");
  if (v[0] >= v[1] || v[1] >= v[2] || v[3] >= v[4] || v[4] >= v[5]) return err("rising");
  uint8_t *c = CTX;
  if (c[0x109] > 3) return err("region");
  unsigned r = c[0x109];
  uint16_t *u = (uint16_t *)(c + 0x10e + r * 6), *d = (uint16_t *)(c + 0x126 + r * 6);
  for (int i = 0; i < 3; i++) { u[i] = (uint16_t)(v[i] * 10); d[i] = (uint16_t)(v[i + 3] * 10); }
  SAVE(*(const settings_t *)(c + 0xf4));
  SOUND(1);
  show();
  return 1;
}

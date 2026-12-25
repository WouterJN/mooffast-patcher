#include <stdint.h>

/* Button shortcuts, walk assist and thumb throttle for mainware 1.9.3.
   Written into the image only when one of them is on. The builder fills in mf_cfg. */

typedef struct {
  uint8_t drive;        /* 0 off, 1 walk assist, 2 thumb throttle */
  uint8_t boost2;       /* double press boost: 0 stock, 1 bell, 2 flash */
  uint8_t horn2;        /* double press horn:  0 stock, 1 bell, 2 flash */
  uint8_t limit4;       /* the stock top speed: 0 off, 1 four presses boost toggle it, 2 four presses horn toggle it,
                           3 four presses boost turn it on, 4 four presses horn turn it on, the sequence turns it off */
  uint16_t cap[4];      /* stock top speed per region, 0.1 km/h */
  uint8_t boost3;       /* triple press boost: 0 stock, 1 bell, 2 flash */
  uint8_t horn3;        /* triple press horn:  0 stock, 1 bell, 2 flash */
  uint8_t seq_len;      /* presses in the sequence, 1-8 */
  uint8_t seq;          /* bit n is press n: 0 boost, 1 horn */
} cfg_t;
__attribute__((section(".cfg"), used)) const volatile cfg_t mf_cfg = { 0, 0, 0, 0, { 275, 320, 265, 380 }, 0, 0, 0, 0 };

#define TAP_MS      500u   /* a press this long is a hold, the stock limit */
#define GAP_MS      400u   /* longest pause between presses of one series */
#define SEQ_GAP_MS  700u   /* the same for the sequence, which can change buttons */
#define DEBOUNCE_MS 20u
#define SETTLE_MS   500u   /* zero output after a stop; the motor needs 300 ms to forget the pedalling */
#define REPEAT_MS   100u
#define STALL_MS    2500u  /* no wheel movement for this long stops until release */
#define HOLD_MAX_MS 60000u /* longest single hold, for a stuck button */
#define WALK_PCT    10u
#define WALK_CAP    75u    /* motor side cap, 0.1 km/h: fades from 5.0 */
#define WALK_ON     50u    /* starts at or below 5.0 km/h */
#define WALK_OFF    60u    /* stops at 6.0 km/h */
#define FLASH_MS    900u   /* full, off, full, off at 150 ms each, then full for 300 ms */
#define FLASH_STEP  150u
#define LAMP_MIN_MV 30000u /* stock keeps the lamps off below this pack voltage */

#define RIDING      12u
#define MOTOR_FAULT 0xa71cu
#define OPT_PEDAL   0x8000u
#define FIELD_OFF   0xf000u

#define CTX         (*(uint8_t *volatile *)0x20000300)
#define U8(p, o)    (*(volatile uint8_t *)((p) + (o)))
#define U16(p, o)   (*(volatile uint16_t *)((p) + (o)))
#define EVENTS      ((volatile uint8_t *)0x2000042a)
#define LAST_BOOST  (*(volatile uint8_t *)0x20000316)
#define LEVEL_MENU  (*(volatile uint8_t *)0x200002f2)
#define FIELD_LAST  (*(volatile uint16_t *)0x2004fda0)

#define TICK        ((uint32_t (*)(void))0x08020ee5)
#define BUTTONS     ((void (*)(void))0x0802cba9)
#define CLEAR       ((void (*)(unsigned))0x0802cb29)
#define HORN        ((unsigned (*)(void))0x0802cb79)
#define BOOST       ((unsigned (*)(void))0x0802cb91)
#define STATE       ((unsigned (*)(void))0x08026141)
#define LOCKED      ((unsigned (*)(void))0x08026b41)
#define POWER       ((unsigned (*)(void))0x0802b145)
#define ERRORS      ((unsigned (*)(uint32_t, uint32_t))0x080266d5)
#define SOUND       ((void (*)(unsigned))0x08026735)
#define LAMP0       ((void (*)(unsigned))0x0803d5f5)
#define LAMP1       ((void (*)(unsigned))0x0803d5e9)
#define LAMP2       ((void (*)(unsigned))0x0803d601)
#define LEVEL0      (*(volatile uint16_t *)0x20000946)   /* the brightness each lamp has now, 0-100 */
#define LEVEL1      (*(volatile uint16_t *)0x2000095a)
#define LEVEL2      (*(volatile uint16_t *)0x20000972)
#define SEND        ((unsigned (*)(unsigned, unsigned, const void *, unsigned))0x0803c5ed)

typedef struct { uint32_t t_raw, t_down, t_up; uint8_t raw, down, taps, series; } btn_t;
enum { OFF, DRIVE, SETTLE };
typedef struct {
  uint32_t magic, last, t_mode, t_send, t_move, t_flash;
  btn_t horn, boost;
  uint8_t mode, blocked, flash, idle, riding, limit, limit_inv;
  uint8_t seq_n, seq_ok;  /* presses since the last pause, and whether all of them fit the sequence */
  uint32_t t_seq;
} ram_t;
#define R           (*(volatile ram_t *)0x2004fe00)
#define MAGIC       0x4d465344u

static void send_options(unsigned v) { uint16_t o = (uint16_t)v; SEND(0x14, 2, &o, 0); }

static void motor_zero(void) {
  uint16_t z[2] = { 0, 0 };
  send_options(0);
  SEND(0x15, 4, z, 0);
}

/* Limited unless the RAM holds a valid "unlocked": lost or damaged memory after a reset never unlocks the bike. */
static int limited(void) { return mf_cfg.limit4 && !(R.magic == MAGIC && R.limit == 0 && R.limit_inv == 0xff); }

static void init(uint32_t now) {
  uint8_t keep = R.limit, inv = R.limit_inv;
  int known = R.magic == MAGIC && (uint8_t)(keep ^ inv) == 0xff && keep <= 1;
  volatile uint32_t *p = (volatile uint32_t *)&R;
  for (unsigned i = 0; i < sizeof(ram_t) / 4; i++) p[i] = 0;
  R.limit = known ? keep : 1;
  R.limit_inv = (uint8_t)~R.limit;
  /* a button that is already held does not count until it is released */
  R.horn.raw = R.boost.raw = R.horn.down = R.boost.down = 1;
  R.horn.series = R.boost.series = 1;
  R.horn.t_raw = R.horn.t_down = R.boost.t_raw = R.boost.t_down = now - TAP_MS;
  R.mode = SETTLE; R.t_mode = R.t_send = now;
  R.magic = MAGIC;
}

/* Debounces one button and counts short presses. Returns 1 on a debounced release after a short press. */
static int track(volatile btn_t *b, unsigned raw, uint32_t now) {
  if (raw != b->raw) { b->raw = (uint8_t)raw; b->t_raw = now; }
  if (b->raw == b->down || now - b->t_raw < DEBOUNCE_MS) return 0;
  b->down = b->raw;
  if (b->down) {
    b->series = b->taps != 0 || (b->series && now - b->t_up < GAP_MS);
    b->t_down = b->t_raw;
    return 0;
  }
  b->t_up = now;
  if (b->t_raw - b->t_down >= TAP_MS) { b->taps = 0; b->series = 0; return 0; }
  b->series = 1;
  if (b->taps < 200) b->taps++;
  return 1;
}

static void act(uint8_t *c, unsigned what, uint32_t now) {
  if (what == 1) SOUND(U8(c, 0x318));
  if (what == 2) { R.flash = 1; R.t_flash = now; }
}

/* Holds all lamps at full or off, whatever the light mode, speed or battery saving asks for. Only the present
   brightness is written, not the wanted one: afterwards the stock fade goes on from full to what is wanted then. */
static void flash(uint8_t *c, uint32_t now) {
  if (!R.flash) return;
  uint32_t t = now - R.t_flash;
  if (t >= FLASH_MS || U16(c, 0x3b8) < LAMP_MIN_MV || POWER() < 2) { R.flash = 0; return; }
  unsigned v = t < 4 * FLASH_STEP && (t / FLASH_STEP & 1) ? 0 : 100;
  LEVEL0 = LEVEL1 = LEVEL2 = (uint16_t)v;
  LAMP0(v); LAMP1(v); LAMP2(v);
}

static void set_limit(unsigned on) {
  R.limit = on != 0; R.limit_inv = (uint8_t)~R.limit;
  FIELD_LAST = 0;          /* send the field current again */
  LAST_BOOST = 0xff;       /* and the speed cap */
  SOUND(R.limit ? 2 : 3);
}

/* With a sequence four presses only ever turn the limit on. Presses that follow at once do not start the sequence. */
static void four_presses(uint32_t now) {
  if (mf_cfg.limit4 < 3) { set_limit(!R.limit); return; }
  set_limit(1);
  R.seq_n = 1; R.seq_ok = 0; R.t_seq = now;
}

/* The highest count in use acts on its release, a lower one once no further press follows. */
static void presses(uint8_t *c, volatile btn_t *b, int released, unsigned twice, unsigned thrice, unsigned four, uint32_t now) {
  unsigned n = b->taps, most = four ? 4 : thrice ? 3 : twice ? 2 : 0;
  if (!(released && n && n == most) && (b->down || b->raw || !n || now - b->t_up < GAP_MS)) return;
  b->taps = 0;
  if (n == 4 && four) four_presses(now);
  else if (n == 3) act(c, thrice, now);
  else if (n == 2) act(c, twice, now);
}

static int seq_next(unsigned horn) {
  return R.seq_ok && R.seq_n < mf_cfg.seq_len && (mf_cfg.seq >> R.seq_n & 1) == horn;
}

static int seq_soon(uint32_t t) { return R.seq_n && (int32_t)(t - R.t_seq) < (int32_t)SEQ_GAP_MS; }

/* One short press. It has to fit from the first press after a pause, so extra presses never complete the sequence. */
static void seq_press(volatile btn_t *b, unsigned horn) {
  if (!seq_soon(b->t_down)) { R.seq_n = 0; R.seq_ok = 1; }
  R.seq_ok = (uint8_t)seq_next(horn);
  if (R.seq_n < 200) R.seq_n++;
  R.t_seq = b->t_up;
  if (!R.seq_ok || R.seq_n != mf_cfg.seq_len) return;
  R.seq_ok = 0;
  R.horn.taps = R.boost.taps = 0;   /* its presses are no double or triple press */
  set_limit(0);
}

static int held(volatile btn_t *b, uint32_t now) { return b->down && now - b->t_down >= TAP_MS; }

/* Returns 1 while the presses so far may still become the sequence: double and triple presses wait for that. */
static int sequence(int h, int b, int boost_free, uint32_t now) {
  if (mf_cfg.limit4 < 3 || !limited()) return 0;
  if (held(&R.horn, now) || held(&R.boost, now) || (!boost_free && R.boost.down)) R.seq_n = 0;
  if (b && boost_free) seq_press(&R.boost, 0);
  if (h) seq_press(&R.horn, 1);
  return R.seq_n && R.seq_ok && (seq_soon(now) || R.horn.down || R.boost.down);
}

static unsigned speed(uint8_t *c) {
  unsigned mean = U16(c, 0x3ca), last = U16(c, 0x3c8);
  last = last > 5 ? last - 5 : 0;
  return last > mean ? last : mean;
}

static int allowed(uint8_t *c) {
  unsigned region = U8(c, 0x109);
  return U16(c, 0x412) == 1 && POWER() > 2 && region <= 3 && region != 2 && !LEVEL_MENU &&
    !ERRORS(0, 0x07400200) && !(U16(c, 0x364) & MOTOR_FAULT) && !LOCKED();
}

static void stop(uint32_t now) {
  motor_zero();
  R.mode = SETTLE; R.t_mode = R.t_send = now;
}

static void drive(uint8_t *c, unsigned raw, uint32_t now) {
  volatile btn_t *b = &R.boost;
  unsigned kind = mf_cfg.drive;
  if (!b->down) R.blocked = 0;
  if (R.mode == DRIVE) {
    if (U16(c, 0x3c8) || U16(c, 0x3ca)) R.t_move = now;
    int stuck = now - R.t_mode >= HOLD_MAX_MS || now - R.t_move >= STALL_MS;
    if (stuck) R.blocked = 1;
    if (EVENTS[1]) CLEAR(2);   /* a long hold must not switch the bike off */
    if (!raw || stuck || !allowed(c) || (kind == 1 && speed(c) >= WALK_OFF)) stop(now);
    return;
  }
  if (R.mode == SETTLE) {
    /* done only once the motor no longer reports the 240 rpm it makes up in this mode */
    if (now - R.t_mode >= SETTLE_MS && U16(c, 0x372) < 200) { R.mode = OFF; LAST_BOOST = 0xff; }
    else if (now - R.t_send >= REPEAT_MS) { R.t_send = now; motor_zero(); }
    return;
  }
  if (!raw || !b->down || b->series || R.blocked || now - b->t_down < TAP_MS) return;
  if (U16(c, 0x372) || !allowed(c)) return;
  if (kind == 1 ? speed(c) > WALK_ON : !U8(c, 0x3d1)) return;   /* level 0 stays without assist */
  R.mode = DRIVE; R.t_mode = R.t_move = now;
  LAST_BOOST = 0xff;           /* send now, not at the next 200 ms */
}

/* Replaces the call to the button routine, once per main loop pass. */
void mf_tick(void) {
  BUTTONS();
  uint32_t now = TICK();
  uint8_t *c = CTX;
  if (R.magic != MAGIC || now < R.last || R.mode > SETTLE) init(now);
  R.last = now;
  unsigned horn = HORN() != 0, boost = BOOST() != 0, riding = STATE() == RIDING;
  if (R.boost.down && !R.boost.raw && boost) R.boost.t_down = now;  /* a gap in a hold starts it again */
  int h = track(&R.horn, horn, now), b = track(&R.boost, boost, now);
  if (!riding) {
    R.flash = 0;
    R.horn.taps = R.boost.taps = 0; R.seq_n = 0;
    if (R.riding && mf_cfg.drive) motor_zero();
    R.riding = 0; R.mode = OFF; R.blocked = R.boost.down;
    return;
  }
  if (!R.riding) { R.riding = 1; R.mode = SETTLE; R.t_mode = R.t_send = now; }
  /* the horn press that completes a shortcut gets the chosen action instead of its own bell */
  if (EVENTS[0] == 1 && R.horn.series && R.horn.t_down - R.horn.t_up < 0x80000000u &&
      ((R.horn.taps == 1 && mf_cfg.horn2) || (R.horn.taps == 2 && mf_cfg.horn3))) CLEAR(1);
  if (EVENTS[0] == 1 && mf_cfg.limit4 >= 3 && R.horn.t_down - R.horn.t_up < 0x80000000u && R.seq_n + 1 == mf_cfg.seq_len &&
      seq_next(1) && seq_soon(R.horn.t_down)) CLEAR(1);
  int boost_free = !U8(c, 0x108) && !LEVEL_MENU && R.mode != DRIVE;
  int wait = sequence(h, b, boost_free, now);
  if (!wait) presses(c, &R.horn, h, mf_cfg.horn2, mf_cfg.horn3, mf_cfg.limit4 == 2 || mf_cfg.limit4 == 4, now);
  if (!boost_free) R.boost.taps = 0;
  else if (!wait) presses(c, &R.boost, b, mf_cfg.boost2, mf_cfg.boost3, mf_cfg.limit4 == 1 || mf_cfg.limit4 == 3, now);
  flash(c, now);
  if (mf_cfg.drive) drive(c, boost, now);
}

/* Boost as the assist sender sees it: not pressed while the module has the motor. */
unsigned mf_boost(void) {
  unsigned v = BOOST();
  return mf_cfg.drive && R.magic == MAGIC && R.mode != OFF ? 0 : v;
}

/* Replaces the call that queues message 0x15 {percent, cap}. */
unsigned mf_send(unsigned id, unsigned len, uint16_t *p, unsigned flag) {
  uint8_t *c = CTX;
  if (R.magic == MAGIC) {
    if (mf_cfg.drive) {
      if (R.mode == DRIVE) {
        send_options(OPT_PEDAL);
        if (mf_cfg.drive == 1) { p[0] = WALK_PCT; p[1] = WALK_CAP; }
      } else if (R.mode == SETTLE) { send_options(0); p[0] = 0; p[1] = 0; }
      else if (R.idle == 0) send_options(0);
      R.idle = R.idle >= 4 ? 0 : R.idle + 1;
    }
  }
  unsigned region = U8(c, 0x109);
  if (limited() && region <= 3 && p[1] > mf_cfg.cap[region]) p[1] = mf_cfg.cap[region];
  return SEND(id, len, p, flag);
}

/* Replaces the call that queues the field current: none at the stock top speed. */
unsigned mf_field(unsigned id, unsigned len, uint16_t *p, unsigned flag) {
  if (limited()) p[0] = FIELD_OFF;
  return SEND(id, len, p, flag);
}

#pragma once
// Shared 1-bit renderer, compiled for both ESP32 and the HTML simulator.
// No allocation, floating point or external dependencies. XBM row-major LSB
// pixels.
namespace FaceArt {
enum Mode {
  Boot,
  Connect,
  Idle,
  Listen,
  Process,
  Think,
  Search,
  Voice,
  Speak,
  Error
};
enum Character { Mochi, Cat, Astro };
enum Expression { Auto, Happy, Wink, Love, Sleepy };
inline int fmin(int a, int b) { return a < b ? a : b; }
inline int fmax(int a, int b) { return a > b ? a : b; }
inline int fabs(int a) { return a < 0 ? -a : a; }
inline int clamp(int a, int l, int h) { return fmax(l, fmin(h, a)); }
inline int tri(unsigned t, int period, int amplitude) {
  int p = t % period;
  return (p < period / 2 ? p : period - p) * amplitude / (period / 2);
}
struct Canvas {
  unsigned char pixels[1024];
  void clear() {
    for (int i = 0; i < 1024; i++)
      pixels[i] = 0;
  }
  void p(int x, int y, bool on = true) {
    if (x < 0 || x >= 128 || y < 0 || y >= 64)
      return;
    unsigned char &v = pixels[y * 16 + x / 8];
    unsigned char m = 1u << (x & 7);
    if (on)
      v |= m;
    else
      v &= ~m;
  }
  void line(int x, int y, int X, int Y, bool on = true) {
    int dx = fabs(X - x), sx = x < X ? 1 : -1, dy = -fabs(Y - y),
        sy = y < Y ? 1 : -1, e = dx + dy;
    for (;;) {
      p(x, y, on);
      if (x == X && y == Y)
        break;
      int a = 2 * e;
      if (a >= dy) {
        e += dy;
        x += sx;
      }
      if (a <= dx) {
        e += dx;
        y += sy;
      }
    }
  }
  void box(int x, int y, int w, int h, bool on = true) {
    for (int j = 0; j < h; j++)
      for (int i = 0; i < w; i++)
        p(x + i, y + j, on);
  }
  void rect(int x, int y, int w, int h) {
    line(x, y, x + w - 1, y);
    line(x, y + h - 1, x + w - 1, y + h - 1);
    line(x, y, x, y + h - 1);
    line(x + w - 1, y, x + w - 1, y + h - 1);
  }
  void oval(int x, int y, int rx, int ry, bool fill = true, bool on = true) {
    if (rx < 1 || ry < 1)
      return;
    int r = rx * rx * ry * ry;
    for (int j = -ry; j <= ry; j++)
      for (int i = -rx; i <= rx; i++) {
        int v = i * i * ry * ry + j * j * rx * rx;
        if (v <= r &&
            (fill ||
             ((fabs(i) + 1) * (fabs(i) + 1) * ry * ry + j * j * rx * rx > r) ||
             (i * i * ry * ry + (fabs(j) + 1) * (fabs(j) + 1) * rx * rx > r)))
          p(x + i, y + j, on);
      }
  }
  template <unsigned N> void path(const int (&a)[N]) {
    static_assert(N % 2 == 0);
    for (unsigned i = 1; i < N / 2; i++)
      line(a[2 * i - 2], a[2 * i - 1], a[2 * i], a[2 * i + 1]);
  }
  void roundedRect(int x, int y, int w, int h, int r) {
    line(x + r, y, x + w - r - 1, y);
    line(x + r, y + h - 1, x + w - r - 1, y + h - 1);
    line(x, y + r, x, y + h - r - 1);
    line(x + w - 1, y + r, x + w - 1, y + h - r - 1);
    line(x, y + r, x + r, y);
    line(x + w - r - 1, y, x + w - 1, y + r);
    line(x, y + h - r - 1, x + r, y + h - 1);
    line(x + w - r - 1, y + h - 1, x + w - 1, y + h - r - 1);
  }
};
// 3x5 glyphs, row-major 3-bit rows. Unknown glyphs are rendered as '?'.
inline unsigned glyph(char c) {
  if (c >= 'a' && c <= 'z')
    c -= 32;
  switch (c) {
#define G(ch, a, b, c, d, e)                                                   \
  case ch:                                                                     \
    return ((a) << 12) | ((b) << 9) | ((c) << 6) | ((d) << 3) | (e)
    G('A', 2, 5, 7, 5, 5);
    G('B', 6, 5, 6, 5, 6);
    G('C', 3, 4, 4, 4, 3);
    G('D', 6, 5, 5, 5, 6);
    G('E', 7, 4, 6, 4, 7);
    G('F', 7, 4, 6, 4, 4);
    G('G', 3, 4, 5, 5, 3);
    G('H', 5, 5, 7, 5, 5);
    G('I', 7, 2, 2, 2, 7);
    G('J', 1, 1, 1, 5, 2);
    G('K', 5, 5, 6, 5, 5);
    G('L', 4, 4, 4, 4, 7);
    G('M', 5, 7, 7, 5, 5);
    G('N', 5, 7, 7, 7, 5);
    G('O', 2, 5, 5, 5, 2);
    G('P', 6, 5, 6, 4, 4);
    G('Q', 2, 5, 5, 7, 3);
    G('R', 6, 5, 6, 5, 5);
    G('S', 3, 4, 2, 1, 6);
    G('T', 7, 2, 2, 2, 2);
    G('U', 5, 5, 5, 5, 7);
    G('V', 5, 5, 5, 5, 2);
    G('W', 5, 5, 7, 7, 5);
    G('X', 5, 5, 2, 5, 5);
    G('Y', 5, 5, 2, 2, 2);
    G('Z', 7, 1, 2, 4, 7);
    G('0', 7, 5, 5, 5, 7);
    G('1', 2, 6, 2, 2, 7);
    G('2', 6, 1, 7, 4, 7);
    G('3', 6, 1, 6, 1, 6);
    G('4', 5, 5, 7, 1, 1);
    G('5', 7, 4, 6, 1, 6);
    G('6', 3, 4, 7, 5, 7);
    G('7', 7, 1, 2, 2, 2);
    G('8', 7, 5, 7, 5, 7);
    G('9', 7, 5, 7, 1, 6);
    G(' ', 0, 0, 0, 0, 0);
    G(':', 0, 2, 0, 2, 0);
    G('.', 0, 0, 0, 0, 2);
    G(',', 0, 0, 0, 2, 4);
    G('-', 0, 0, 7, 0, 0);
    G('!', 2, 2, 2, 0, 2);
    G('?', 6, 1, 2, 0, 2);
    G('%', 5, 1, 2, 4, 5);
    G('/', 1, 1, 2, 4, 4);
    G('\'', 2, 2, 0, 0, 0);
#undef G
  default:
    return 0x62a2;
  }
}
inline int len(const char *s, int cap = 31) {
  int n = 0;
  while (s && n < cap && s[n])
    n++;
  return n;
}
inline void text(Canvas &c, int x, int y, const char *s, int cap = 31) {
  for (int k = 0; k < len(s, cap); k++) {
    unsigned g = glyph(s[k]);
    for (int j = 0; j < 5; j++)
      for (int i = 0; i < 3; i++)
        if (g & (1u << (14 - j * 3 - i)))
          c.p(x + k * 4 + i, y + j);
  }
}
inline void center(Canvas &c, int y, const char *s) {
  text(c, (128 - 4 * len(s) + 1) / 2, y, s);
}
inline void sparkle(Canvas &c, int x, int y, int r) {
  c.line(x - r, y, x + r, y);
  c.line(x, y - r, x, y + r);
}
inline void heart(Canvas &c, int x, int y) {
  c.oval(x - 3, y - 2, 3, 3);
  c.oval(x + 3, y - 2, 3, 3);
  for (int j = 0; j < 6; j++)
    c.line(x - 5 + j, y + j, x + 5 - j, y + j);
}
inline void smile(Canvas &c, int x, int y) {
  const int a[] = {x - 7, y - 2, x - 4, y + 1, x + 4, y + 1, x + 7, y - 2};
  c.path(a);
  c.line(x - 4, y + 2, x + 4, y + 2);
}
inline void arcEye(Canvas &c, int x, int y) {
  const int a[] = {x - 7, y + 3, x - 4, y - 1, x,
                   y - 3, x + 4, y - 1, x + 7, y + 3};
  c.path(a);
  for (int i = 1; i < 5; i++)
    c.line(a[2 * i - 2], a[2 * i - 1] + 1, a[2 * i], a[2 * i + 1] + 1);
}
inline const char *modeName(int mode) {
  const char *a[] = {"BOOT",  "WIFI",   "IDLE",  "LISTEN", "PROCESS",
                     "THINK", "SEARCH", "VOICE", "SPEAK",  "ERROR"};
  return a[clamp(mode, 0, 9)];
}
inline const char *footer(int mode) {
  const char *a[] = {"HELLO WORLD!",   "FINDING WIFI",     "READY TO CHAT",
                     "I'M ALL EARS!",  "JUST A SEC...",    "BIG BRAIN TIME",
                     "ON THE CASE!",   "FINDING MY VOICE", "TALKING TO YOU",
                     "OOPS! TRY AGAIN"};
  return a[clamp(mode, 0, 9)];
}
inline const char *issueName(int issue) {
  const char *a[] = {"", "!KEY", "!QTA", "!API", "!TTS", "!WEB"};
  return a[clamp(issue, 0, 5)];
}
struct Input {
  int character, mode, expression, level;
  unsigned t;
  bool wifi, muted;
  int issue, bars;
  const char *clock;
  const char *subtitle;
  int volume;
  bool popup;
  bool wifiLost;
};
inline void render(Canvas &c, const Input &v) {
  c.clear();
  int m = clamp(v.mode, 0, 9), ch = clamp(v.character, 0, 2),
      a = clamp(v.level, 0, 100);
  unsigned t = v.t;
  int expr = v.expression;
  if (m != Idle)
    expr = Auto;
  bool lost = v.wifiLost && m == Idle;
  bool worried = lost && expr == Auto;
  // HUD occupies only rows 0..8. It never overlaps the character.
  if (v.wifi) {
    for (int i = 0; i < 4; i++) {
      if (i < v.bars)
        c.box(1 + 3 * i, 7 - 2 * i, 2, 2 + 2 * i);
      else
        c.p(1 + 3 * i, 8);
    }
  } else
    text(c, 0, 2, "!W");
  c.box(15, 3, 2, 4);
  c.line(17, 3, 20, 1);
  c.line(17, 6, 20, 8);
  c.line(20, 1, 20, 8);
  if (v.muted) {
    c.line(22, 2, 26, 7);
    c.line(26, 2, 22, 7);
  } else if (m == Speak && a > 12) {
    c.p(23, 2);
    c.p(25, 4);
    c.p(23, 7);
  }
  text(c, 30, 2, issueName(v.issue));
  text(c, 54, 2, lost ? "NO WIFI" : modeName(m));
  text(c, 108, 2, v.clock, 5);
  c.line(0, 10, 14, 10);
  c.line(113, 10, 127, 10);
  // Face is bounded to rows 12..53; the footer starts at row 58.
  int bob = (m == Idle || m == Speak) ? tri(t, 1800, 2) - 1 : 0;
  int cy = 32 + bob;
  if (ch == Mochi) {
    const int a1[] = {34,  cy + 15, 28, cy + 11, 26,  cy + 4,  27,  cy - 5,
                      33,  cy - 13, 43, cy - 18, 53,  cy - 19, 75,  cy - 19,
                      85,  cy - 18, 95, cy - 13, 101, cy - 5,  102, cy + 4,
                      100, cy + 11, 94, cy + 15, 84,  cy + 18, 44,  cy + 18,
                      34,  cy + 15};
    c.path(a1);
    c.line(40, cy + 18, 38, cy + 20);
    c.line(38, cy + 20, 46, cy + 20);
    c.line(82, cy + 20, 90, cy + 20);
    c.line(90, cy + 20, 88, cy + 18);
  } else if (ch == Cat) {
    const int a1[] = {28,  cy - 4,  28,  cy - 19, 32,  cy - 19, 45,  cy - 12,
                      83,  cy - 12, 96,  cy - 19, 100, cy - 19, 100, cy - 4,
                      104, cy + 4,  101, cy + 12, 94,  cy + 17, 34,  cy + 17,
                      27,  cy + 12, 24,  cy + 4,  28,  cy - 4};
    c.path(a1);
    c.line(33, cy - 15, 40, cy - 11);
    c.line(95, cy - 15, 88, cy - 11);
    for (int i = 0; i < 2; i++) {
      c.line(20, cy + 5 + i * 5, 34, cy + 7 + i * 3);
      c.line(108, cy + 5 + i * 5, 94, cy + 7 + i * 3);
    }
  } else {
    c.roundedRect(27, cy - 17, 74, 36, 7);
    c.roundedRect(32, cy - 13, 64, 28, 4);
    c.roundedRect(21, cy - 5, 7, 14, 2);
    c.roundedRect(100, cy - 5, 7, 14, 2);
    c.line(64, cy - 17, 64, cy - 20);
    c.oval(64, cy - 20, 2, 2);
  }
  int eyeY = cy - 3, shift = 0, up = 0;
  if (m == Think) {
    shift = 4;
    up = -2;
  } else if (m == Search)
    shift = tri(t, 850, 10) - 5;
  else if (m == Idle)
    shift = tri(t, 4800, 6) - 3;
  else if (m == Process)
    shift = tri(t, 1200, 4) - 2;
  bool blink = (t % 3900 >= 3730);
  if (m == Listen || m == Error)
    blink = false;
  for (int i = 0; i < 2; i++) {
    int x = 47 + i * 34;
    int y = eyeY + (m == Think && i == 1 ? -2 : 0);
    if (m == Error) {
      c.line(x - 6, y - 5, x + 6, y + 5);
      c.line(x - 6, y - 4, x + 6, y + 6);
      c.line(x + 6, y - 5, x - 6, y + 5);
      c.line(x + 6, y - 4, x - 6, y + 6);
    } else if (expr == Love) {
      heart(c, x, y);
    } else if (expr == Happy || (expr == Wink && i == 1)) {
      arcEye(c, x, y);
    } else if (expr == Sleepy || blink) {
      c.line(x - 7, y, x + 7, y);
      c.line(x - 5, y + 1, x + 5, y + 1);
    } else {
      int rx = m == Listen ? 9 : 8, ry = m == Listen ? 10 : 7;
      if (m == Process)
        ry = 5;
      if (m == Connect || m == Boot)
        ry = 6;
      c.oval(x, y, rx, ry);
      c.oval(x + clamp(shift, -4, 4), y + up, 3, 4, true, false);
      c.p(x + clamp(shift, -4, 4) - 1, y + up - 2);
      if (worried)
        c.line(x - 7, y - 7, x + 4, y - 4);
    }
  }
  int my = cy + (ch == Astro ? 8 : 11);
  if (m == Speak && !v.muted && a >= 7) {
    int h = 2 + a / 19, w = 5 + a / 13;
    c.oval(64, my - 1, w, h);
    if (h >= 4)
      c.line(61, my - 2, 67, my - 2, false);
  } else if (m == Listen || m == Voice) {
    c.oval(64, my - 1, 3, 3, false);
  } else if (m == Error || worried) {
    const int p[] = {57, my + 1, 61, my - 2, 67, my - 2, 71, my + 1};
    c.path(p);
  } else if (m == Think) {
    c.line(61, my, 68, my);
    c.p(69, my - 1);
  } else if (expr == Sleepy) {
    c.oval(64, my, 3, 2, false);
  } else if (ch == Cat) {
    const int p[] = {57,     my - 1, 60,     my + 1, 64,
                     my - 1, 68,     my + 1, 71,     my - 1};
    c.path(p);
    c.p(64, my - 4);
  } else
    smile(c, 64, my - 1);
  if (ch != Cat && (expr == Love || expr == Happy || m == Speak || m == Idle)) {
    for (int i = 0; i < 3; i++) {
      c.line(34 + i * 3, cy + 6, 35 + i * 3, cy + 4);
      c.line(86 + i * 3, cy + 6, 87 + i * 3, cy + 4);
    }
  }
  // Side props encode activity and fit outside the face silhouette.
  if (m == Listen || m == Speak) {
    int energy = (m == Speak && v.muted) ? 0 : a;
    for (int i = 0; i < 3; i++) {
      int h = 2 + (energy * (3 - i) * (4 + tri(t + i * 80, 300, 5))) / 225;
      c.line(4 + i * 5, cy - h / 2, 4 + i * 5, cy + h / 2);
      c.line(123 - i * 5, cy - h / 2, 123 - i * 5, cy + h / 2);
    }
  } else if (m == Think) {
    c.oval(111, cy - 7, 2, 2, false);
    c.oval(117, cy - 13, 3, 3, false);
    text(c, 121, cy - 19, "?");
  } else if (m == Search) {
    c.oval(114, cy - 5, 6, 6, false);
    c.line(118, cy, 124, cy + 6);
    c.line(119, cy, 125, cy + 6);
  } else if (m == Process || m == Boot || m == Connect) {
    for (int i = 0; i < 3; i++) {
      int r = ((t / 150) % 3 == unsigned(i)) ? 2 : 1;
      c.oval(10, cy - 9 + i * 9, r, r);
      c.oval(117, cy - 9 + i * 9, r, r);
    }
  } else if (m == Voice) {
    c.line(111, cy - 8, 111, cy + 5);
    c.line(111, cy - 8, 122, cy - 11);
    c.line(122, cy - 11, 122, cy + 2);
    c.oval(108, cy + 5, 3, 2);
    c.oval(119, cy + 2, 3, 2);
  } else if (m == Error || worried) {
    text(c, 8, cy - 5, "!");
    text(c, 117, cy - 5, "!");
  } else if (expr == Love || expr == Happy) {
    sparkle(c, 12, cy - 6, 3);
    sparkle(c, 117, cy + 3, 4);
  } else if (expr == Sleepy) {
    text(c, 111, cy - 7, "Z");
    text(c, 119, cy - 15, "Z");
  } else if (m == Idle && expr == Wink) {
    sparkle(c, 115, cy - 7, 4);
  }
  // Footer: ASCII only, caller filters non-ASCII subtitles.
  const char *f = footer(m);
  if (lost)
    f = "WIFI LOST - RETRYING";
  else if (m == Idle && v.issue) {
    const char *hints[] = {"",
                           "CHECK API KEY",
                           "API QUOTA LIMIT",
                           "API NET/BUSY",
                           "TTS VOICE ERROR",
                           "WEB SEARCH ERROR"};
    f = hints[clamp(v.issue, 0, 5)];
  } else if (m == Idle && expr == Sleepy)
    f = "DREAMING OF COOKIES";
  else if (m == Idle && expr == Love)
    f = "YOU'RE AWESOME!";
  else if (m == Idle && expr == Wink)
    f = "HEY, FRIEND!";
  else if (m == Idle && expr == Happy)
    f = "HAPPY TO SEE YOU";
  if (!lost && !(m == Idle && v.issue) && v.subtitle && v.subtitle[0])
    f = v.subtitle;
  center(c, 58, f);
  if (v.popup) {
    c.box(14, 17, 100, 35, false);
    c.roundedRect(14, 17, 100, 35, 4);
    char label[] = "VOLUME 000%";
    int vol = clamp(v.volume, 0, 100);
    label[7] = '0' + vol / 100;
    label[8] = '0' + vol / 10 % 10;
    label[9] = '0' + vol % 10;
    center(c, 23, v.muted ? "SPEAKER MUTED" : label);
    c.rect(24, 36, 80, 8);
    if (!v.muted)
      c.box(26, 38, 76 * vol / 100, 4);
  }
}
} // namespace FaceArt

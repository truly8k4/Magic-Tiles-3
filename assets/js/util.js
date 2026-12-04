/* =============================================================================
 * Cloud Tiles – util.js
 * Shared helpers: math, color, noise, glow sprites, quality settings.
 * ========================================================================== */
(function () {
  const MT = (window.MT = window.MT || {});
  const TAU = Math.PI * 2;

  MT.TAU = TAU;
  MT.$ = (s, r = document) => r.querySelector(s);
  MT.$$ = (s, r = document) => [...r.querySelectorAll(s)];
  MT.clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  MT.lerp = (a, b, t) => a + (b - a) * t;
  MT.rand = (a = 0, b = 1) => a + Math.random() * (b - a);
  MT.pick = (arr) => arr[(Math.random() * arr.length) | 0];

  /* easing */
  MT.ease = {
    outCubic: (t) => 1 - Math.pow(1 - t, 3),
    outQuart: (t) => 1 - Math.pow(1 - t, 4),
    inOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
    outBack: (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
  };

  /* Seeded PRNG – keeps the cover art & mountain range identical on every run */
  MT.rng = function (seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  /* Smooth 1D value noise (for mountain lines, water waves) */
  MT.noise1D = function (seed) {
    const r = MT.rng(seed), p = Array.from({ length: 256 }, r);
    const sm = (t) => t * t * (3 - 2 * t);
    return function (x) {
      const i = Math.floor(x), f = x - i;
      return MT.lerp(p[i & 255], p[(i + 1) & 255], sm(f));
    };
  };
  MT.fbm = function (noise, x, oct = 4) {
    let v = 0, a = 0.5, f = 1;
    for (let i = 0; i < oct; i++) { v += a * noise(x * f + i * 17.3); a *= 0.5; f *= 2.03; }
    return v;
  };

  /* color */
  MT.hex = (h) => {
    h = h.replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  };
  MT.toHex = (c) => '#' + c.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');
  MT.rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  MT.mix = (a, b, t) => [MT.lerp(a[0], b[0], t), MT.lerp(a[1], b[1], t), MT.lerp(a[2], b[2], t)];
  MT.mixHex = (a, b, t, al = 1) => MT.rgb(MT.mix(MT.hex(a), MT.hex(b), t), al);
  MT.lighten = (c, t) => MT.mix(c, [255, 255, 255], t);
  MT.darken = (c, t) => MT.mix(c, [0, 0, 8], t);

  /* create an offscreen canvas */
  MT.canvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
    return c;
  };

  /* radial glow sprite – use with globalCompositeOperation = 'lighter' */
  const glowCache = {};
  MT.glow = function (color, size = 64) {
    const key = color + size;
    if (glowCache[key]) return glowCache[key];
    const c = MT.canvas(size, size), g = c.getContext('2d'), r = size / 2;
    const rg = g.createRadialGradient(r, r, 0, r, r, r);
    const col = MT.hex(color);
    rg.addColorStop(0, MT.rgb(MT.lighten(col, 0.7), 1));
    rg.addColorStop(0.18, MT.rgb(MT.lighten(col, 0.25), 0.85));
    rg.addColorStop(0.5, MT.rgb(col, 0.25));
    rg.addColorStop(1, MT.rgb(col, 0));
    g.fillStyle = rg; g.fillRect(0, 0, size, size);
    return (glowCache[key] = c);
  };

  /* 4-point sparkle sprite */
  const sparkCache = {};
  MT.sparkle = function (color = '#ffffff', size = 64) {
    const key = color + size;
    if (sparkCache[key]) return sparkCache[key];
    const c = MT.canvas(size, size), g = c.getContext('2d'), r = size / 2, col = MT.hex(color);
    g.translate(r, r);
    for (let k = 0; k < 2; k++) {
      g.save(); g.rotate(k * Math.PI / 2);
      const lg = g.createLinearGradient(-r, 0, r, 0);
      lg.addColorStop(0, MT.rgb(col, 0)); lg.addColorStop(0.5, 'rgba(255,255,255,1)'); lg.addColorStop(1, MT.rgb(col, 0));
      g.fillStyle = lg; g.beginPath();
      g.moveTo(-r, 0); g.quadraticCurveTo(0, -r * 0.09, r, 0); g.quadraticCurveTo(0, r * 0.09, -r, 0); g.fill();
      g.restore();
    }
    const rg = g.createRadialGradient(0, 0, 0, 0, 0, r * 0.35);
    rg.addColorStop(0, 'rgba(255,255,255,.95)'); rg.addColorStop(1, MT.rgb(col, 0));
    g.fillStyle = rg; g.beginPath(); g.arc(0, 0, r * 0.35, 0, TAU); g.fill();
    return (sparkCache[key] = c);
  };

  /* rounded-corner path (native roundRect exists in newer browsers; this is the fallback) */
  MT.rr = function (g, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  };

  /* 5-point rounded star */
  MT.starPath = function (g, cx, cy, R, r = R * 0.5, rot = -Math.PI / 2) {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = rot + (i * Math.PI) / 5, rad = i % 2 ? r : R;
      g[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
    }
    g.closePath();
  };

  /* auto quality: tier 2 = high, 1 = medium, 0 = low */
  MT.Q = { tier: 2, dpr: Math.min(window.devicePixelRatio || 1, 2), frames: 0, acc: 0, locked: false };
  MT.Q.tick = function (dt, onChange) {
    if (this.locked) return;
    this.frames++; this.acc += dt;
    if (this.frames >= 90) {
      const avg = this.acc / this.frames;
      this.frames = 0; this.acc = 0;
      if (avg > 0.026 && this.tier > 0) {
        this.tier--; this.dpr = Math.max(1, this.dpr * 0.78); onChange && onChange();
      }
    }
  };
})();

/* =============================================================================
 * Mây Tiles – art.js
 * Ảnh bìa bài hát vẽ bằng code (không dùng emoji / ảnh ngoài): mỗi bài là một cảnh nhỏ
 * theo cùng một phong cách – bầu trời gradient, vầng sáng, núi/đồi nhiều lớp, hạt phim.
 * ========================================================================== */
(function () {
  const { TAU, rgb, hex, mix, lighten, darken, canvas, glow, rng, noise1D, fbm } = MT;
  const Art = (MT.Art = {});

  function sky(g, s, p) {
    const gr = g.createLinearGradient(0, 0, 0, s);
    gr.addColorStop(0, rgb(p.top)); gr.addColorStop(0.45, rgb(p.mid)); gr.addColorStop(0.75, rgb(p.low)); gr.addColorStop(1, rgb(p.hor));
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  }
  function stars(g, s, n, seed, maxY = 0.6) {
    const r = rng(seed); g.fillStyle = '#fff';
    for (let i = 0; i < n; i++) { g.globalAlpha = 0.3 + r() * 0.7; const z = 0.5 + r() * 1.3; g.fillRect(r() * s, r() * s * maxY, z, z); }
    g.globalAlpha = 1;
  }
  function orb(g, x, y, R, col, halo = 3.2) {
    g.save(); g.globalCompositeOperation = 'lighter';
    const h = g.createRadialGradient(x, y, R * 0.5, x, y, R * halo);
    h.addColorStop(0, rgb(col, 0.55)); h.addColorStop(1, rgb(col, 0));
    g.fillStyle = h; g.fillRect(x - R * halo, y - R * halo, R * halo * 2, R * halo * 2); g.restore();
    const d = g.createRadialGradient(x - R * 0.3, y - R * 0.3, R * 0.1, x, y, R);
    d.addColorStop(0, rgb(lighten(col, 0.55))); d.addColorStop(1, rgb(col));
    g.fillStyle = d; g.beginPath(); g.arc(x, y, R, 0, TAU); g.fill();
  }
  function cloud(g, x, y, w, col, a = 0.9) {
    g.save(); g.globalAlpha = a;
    const r = rng(Math.round(x * 7 + y));
    for (let i = 0; i < 7; i++) {
      const u = i / 6, hump = Math.sin(u * Math.PI), rad = w * (0.1 + 0.16 * hump) * (0.8 + r() * 0.4);
      const cx = x + w * (u - 0.5), cy = y - hump * w * 0.1;
      const rg = g.createRadialGradient(cx, cy, 0, cx, cy, rad);
      rg.addColorStop(0, rgb(lighten(col, 0.5))); rg.addColorStop(0.7, rgb(col, 0.9)); rg.addColorStop(1, rgb(col, 0));
      g.fillStyle = rg; g.beginPath(); g.arc(cx, cy, rad, 0, TAU); g.fill();
    }
    g.restore();
  }
  function hills(g, s, layers, seed) {
    layers.forEach((L, i) => {
      const n = noise1D(seed + i * 9);
      g.beginPath(); g.moveTo(0, s);
      for (let x = 0; x <= s; x += 3) g.lineTo(x, s * L.y - fbm(n, (x / s) * L.f, 4) * s * L.a);
      g.lineTo(s, s); g.closePath();
      const gr = g.createLinearGradient(0, s * (L.y - L.a), 0, s);
      gr.addColorStop(0, rgb(L.c0)); gr.addColorStop(1, rgb(L.c1));
      g.fillStyle = gr; g.fill();
      g.strokeStyle = rgb(lighten(L.c0, 0.5), 0.35); g.lineWidth = 1; g.stroke();
    });
  }
  function bird(g, x, y, s, col = '#fff') {
    g.strokeStyle = col; g.fillStyle = col; g.lineWidth = s * 0.14; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x - s, y - s * 0.28); g.quadraticCurveTo(x - s * 0.45, y - s * 0.7, x, y);
    g.quadraticCurveTo(x + s * 0.45, y - s * 0.7, x + s, y - s * 0.28); g.stroke();
    g.beginPath(); g.ellipse(x, y + s * 0.02, s * 0.2, s * 0.1, 0, 0, TAU); g.fill();
  }
  function kite(g, x, y, s, col, rot) {
    g.save(); g.translate(x, y); g.rotate(rot);
    const gr = g.createLinearGradient(-s, -s, s, s); gr.addColorStop(0, rgb(lighten(col, 0.5))); gr.addColorStop(1, rgb(col));
    g.fillStyle = gr; g.beginPath(); g.moveTo(0, -s * 1.1); g.lineTo(s * 0.7, 0); g.lineTo(0, s * 1.3); g.lineTo(-s * 0.7, 0); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, -s * 1.1); g.lineTo(0, s * 1.3); g.moveTo(-s * 0.7, 0); g.lineTo(s * 0.7, 0); g.stroke();
    g.strokeStyle = rgb(col, 0.9); g.lineWidth = 1.3; g.beginPath(); g.moveTo(0, s * 1.3);
    for (let i = 1; i < 9; i++) g.lineTo(Math.sin(i * 1.3) * s * 0.35, s * 1.3 + i * s * 0.28); g.stroke();
    for (let i = 2; i < 9; i += 2) { g.fillStyle = i % 4 ? '#ffe27a' : '#ff9ad0'; g.beginPath(); g.arc(Math.sin(i * 1.3) * s * 0.35, s * 1.3 + i * s * 0.28, s * 0.09, 0, TAU); g.fill(); }
    g.restore();
  }
  function lantern(g, x, y, s, c) {
    g.save(); g.globalCompositeOperation = 'lighter'; g.drawImage(glow(MT.toHex(c), 64), x - s * 2, y - s * 2, s * 4, s * 4); g.restore();
    const gr = g.createLinearGradient(0, y - s, 0, y + s); gr.addColorStop(0, rgb(lighten(c, 0.6))); gr.addColorStop(1, rgb(c));
    g.fillStyle = gr; g.beginPath(); g.moveTo(x - s * 0.55, y - s * 0.7); g.quadraticCurveTo(x, y - s * 0.95, x + s * 0.55, y - s * 0.7);
    g.lineTo(x + s * 0.7, y + s * 0.8); g.quadraticCurveTo(x, y + s, x - s * 0.7, y + s * 0.8); g.closePath(); g.fill();
  }
  function water(g, s, y0, p, seed) {
    const gr = g.createLinearGradient(0, y0, 0, s); gr.addColorStop(0, rgb(mix(p.hor, p.low, 0.5))); gr.addColorStop(1, rgb(darken(p.mid, 0.35)));
    g.fillStyle = gr; g.fillRect(0, y0, s, s - y0);
    const r = rng(seed); g.fillStyle = rgb(p.moon, 0.28);
    for (let i = 0; i < 16; i++) g.fillRect(s * (0.2 + r() * 0.6), y0 + 4 + r() * (s - y0 - 6), 10 + r() * 28, 1.2);
  }

  const SCENES = {
    may(g, s, p) {
      sky(g, s, p); stars(g, s, 40, 1);
      orb(g, s * 0.64, s * 0.34, s * 0.17, p.moon);
      cloud(g, s * 0.3, s * 0.52, s * 0.75, lighten(p.low, 0.4), 0.85); cloud(g, s * 0.78, s * 0.62, s * 0.6, lighten(p.hor, 0.2), 0.8);
      lantern(g, s * 0.22, s * 0.3, s * 0.045, hex('#ffc65a')); lantern(g, s * 0.36, s * 0.18, s * 0.03, hex('#ff9ab8'));
      hills(g, s, [{ y: 0.84, a: 0.22, f: 2, c0: mix(p.mid, p.low, 0.4), c1: mix(p.mid, p.top, 0.6) }, { y: 0.96, a: 0.2, f: 1.6, c0: mix(p.top, p.mid, 0.4), c1: darken(p.top, 0.4) }], 5);
    },
    co(g, s, p) {
      sky(g, s, p); orb(g, s * 0.5, s * 0.62, s * 0.22, p.moon, 2.6);
      hills(g, s, [{ y: 0.78, a: 0.16, f: 2.4, c0: mix(p.mid, p.low, 0.5), c1: mix(p.mid, p.top, 0.4) }], 8);
      water(g, s, s * 0.78, p, 3);
      [[0.3, 0.3, 14], [0.46, 0.22, 17], [0.62, 0.3, 13], [0.76, 0.19, 11], [0.2, 0.42, 9], [0.55, 0.42, 10]].forEach(([x, y, z]) => bird(g, x * s, y * s, z * (s / 256)));
      g.strokeStyle = rgb(p.moon, 0.6); g.lineWidth = 2;
      for (let i = 0; i < 6; i++) { const x = s * (0.1 + i * 0.16); g.beginPath(); g.moveTo(x, s); g.quadraticCurveTo(x - 4, s * 0.9, x + 3, s * 0.84); g.stroke(); }
    },
    do(g, s, p) {
      sky(g, s, p); orb(g, s * 0.5, s * 0.5, s * 0.25, p.moon, 2.2);
      water(g, s, s * 0.62, p, 4);
      g.fillStyle = rgb(darken(p.top, 0.2), 0.95);
      g.beginPath(); g.moveTo(s * 0.18, s * 0.7); g.quadraticCurveTo(s * 0.5, s * 0.84, s * 0.82, s * 0.7); g.lineTo(s * 0.74, s * 0.76); g.quadraticCurveTo(s * 0.5, s * 0.86, s * 0.26, s * 0.76); g.closePath(); g.fill();
      g.fillStyle = rgb(darken(p.top, 0.2)); g.fillRect(s * 0.495, s * 0.3, 3, s * 0.4);
      g.beginPath(); g.moveTo(s * 0.51, s * 0.32); g.quadraticCurveTo(s * 0.72, s * 0.46, s * 0.68, s * 0.67); g.lineTo(s * 0.51, s * 0.67); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(s * 0.485, s * 0.38); g.quadraticCurveTo(s * 0.34, s * 0.5, s * 0.34, s * 0.67); g.lineTo(s * 0.485, s * 0.67); g.closePath(); g.fill();
      hills(g, s, [{ y: 0.62, a: 0.1, f: 3, c0: darken(p.mid, 0.3), c1: darken(p.mid, 0.4) }], 12);
    },
    dieu(g, s, p) {
      sky(g, s, p); orb(g, s * 0.2, s * 0.8, s * 0.2, p.moon, 2.8); cloud(g, s * 0.7, s * 0.7, s * 0.7, lighten(p.hor, 0.2), 0.7);
      kite(g, s * 0.35, s * 0.3, s * 0.13, hex('#ff5f9e'), -0.3); kite(g, s * 0.72, s * 0.22, s * 0.1, hex('#ffd23f'), 0.35); kite(g, s * 0.6, s * 0.5, s * 0.07, hex('#3de6ff'), 0.1);
      hills(g, s, [{ y: 0.9, a: 0.18, f: 2, c0: mix(p.mid, p.low, 0.3), c1: mix(p.mid, p.top, 0.7) }], 21);
    },
    sao(g, s, p) {
      sky(g, s, p); stars(g, s, 120, 5, 0.8);
      g.save(); g.globalCompositeOperation = 'lighter'; g.drawImage(MT.sparkle('#cfd8ff', 96), s * 0.18, s * 0.14, s * 0.3, s * 0.3); g.drawImage(MT.sparkle('#ffd0ff', 96), s * 0.66, s * 0.38, s * 0.22, s * 0.22); g.restore();
      const m = hex('#f3eeff'); orb(g, s * 0.66, s * 0.3, s * 0.14, m, 3);
      g.fillStyle = rgb(p.top); g.beginPath(); g.arc(s * 0.7, s * 0.27, s * 0.13, 0, TAU); g.fill();            // lưỡi liềm
      const tg = g.createLinearGradient(s * 0.1, s * 0.12, s * 0.5, s * 0.32); tg.addColorStop(0, 'rgba(255,255,255,0)'); tg.addColorStop(1, 'rgba(255,255,255,.9)');
      g.strokeStyle = tg; g.lineWidth = 2; g.beginPath(); g.moveTo(s * 0.1, s * 0.12); g.lineTo(s * 0.5, s * 0.32); g.stroke();
      hills(g, s, [{ y: 0.88, a: 0.24, f: 2.2, c0: mix(p.mid, p.low, 0.3), c1: darken(p.top, 0.2) }, { y: 0.99, a: 0.2, f: 1.6, c0: darken(p.top, 0.2), c1: darken(p.top, 0.6) }], 31);
    },
    mua(g, s, p) {
      sky(g, s, p); orb(g, s * 0.3, s * 0.3, s * 0.12, p.moon, 3); cloud(g, s * 0.45, s * 0.32, s * 0.95, lighten(p.mid, 0.25), 0.95); cloud(g, s * 0.7, s * 0.2, s * 0.7, lighten(p.low, 0.2), 0.9);
      g.strokeStyle = 'rgba(210,235,255,.5)'; g.lineWidth = 1.2; const r = rng(8);
      for (let i = 0; i < 46; i++) { const x = r() * s, y = s * (0.3 + r() * 0.55); g.beginPath(); g.moveTo(x, y); g.lineTo(x - 5, y + 14); g.stroke(); }
      const ry = s * 0.78; g.fillStyle = rgb(darken(p.top, 0.35)); g.beginPath(); g.moveTo(0, s); g.lineTo(0, ry + 14); g.lineTo(s, ry - 10); g.lineTo(s, s); g.fill();
      g.strokeStyle = rgb(lighten(p.low, 0.3), 0.45); g.lineWidth = 1.2;
      for (let row = 0; row < 4; row++) for (let i = 0; i < 14; i++) { const x = i * 20 + (row % 2) * 10, y = ry + 18 + row * 12 - (x / s) * 24; g.beginPath(); g.arc(x, y, 9, 0.1, Math.PI - 0.1); g.stroke(); }
      lantern(g, s * 0.8, s * 0.72, s * 0.04, hex('#ffe9a0'));
    },
  };

  const cache = {};
  Art.cover = function (key, size = 256) {
    const id = key + size; if (cache[id]) return cache[id];
    const c = canvas(size, size), g = c.getContext('2d'), p = {};
    const P = MT.Scene.PALS[key]; for (const k of ['top', 'mid', 'low', 'hor', 'moon']) p[k] = hex(P[k]);
    SCENES[key](g, size, p);
    const v = g.createRadialGradient(size / 2, size / 2, size * 0.3, size / 2, size / 2, size * 0.78);
    v.addColorStop(0, 'rgba(10,5,40,0)'); v.addColorStop(1, 'rgba(10,5,40,.5)'); g.fillStyle = v; g.fillRect(0, 0, size, size);
    const gl = g.createLinearGradient(0, 0, size, size * 0.8);
    gl.addColorStop(0, 'rgba(255,255,255,.28)'); gl.addColorStop(0.35, 'rgba(255,255,255,0)'); g.fillStyle = gl; g.fillRect(0, 0, size, size);
    return (cache[id] = c);
  };
  Art.coverURL = (key, size = 256) => { const c = Art.cover(key, size); return c.toDataURL ? c.toDataURL('image/jpeg', 0.9) : ''; };
})();

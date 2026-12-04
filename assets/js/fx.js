/* =============================================================================
 * Cloud Tiles – fx.js
 * Particle system shared by all 3 screens (additive 'lighter' drawing on a canvas floating above the UI):
 * sparks, ripple rings, 4-point flares, confetti, rising sky lanterns, falling-star trails.
 * ========================================================================== */
(function () {
  const { TAU, rand, glow, sparkle, hex, rgb, lighten } = MT;
  const FX = (MT.FX = {});
  let cv, g, W = 390, H = 844, dpr = 1;
  const P = [];
  const CAP = () => [140, 260, 420][MT.Q.tier];

  FX.init = (c) => { cv = c; g = c.getContext('2d'); };
  FX.resize = (w, h, d) => { W = w; H = h; dpr = d; cv.width = Math.round(w * d); cv.height = Math.round(h * d); };
  FX.clear = () => { P.length = 0; };
  const add = (p) => { if (P.length < CAP()) P.push(p); };

  /* radial burst of light rays */
  FX.burst = function (x, y, o = {}) {
    const n = Math.round((o.n || 14) * (MT.Q.tier === 0 ? 0.5 : 1)), col = o.color || '#ffffff', sp = o.speed || 260;
    for (let i = 0; i < n; i++) {
      const a = o.dir != null ? o.dir + rand(-(o.spread || 0.6), o.spread || 0.6) : rand(0, TAU), v = rand(0.25, 1) * sp;
      add({ k: 's', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (o.up || 0), g: o.grav == null ? 380 : o.grav, l: 1, d: rand(0.45, 0.9) * (o.life || 1), r: rand(5, 13) * (o.size || 1), c: Array.isArray(col) ? col[i % col.length] : col, drag: 2.2 });
    }
  };
  /* expanding ripple ring */
  FX.ring = (x, y, color = '#fff', max = 90, life = 0.5, w = 3) => add({ k: 'r', x, y, l: 1, d: life, c: color, max, w });
  /* twinkling 4-point star */
  FX.flare = (x, y, color = '#fff', size = 60, life = 0.5, rot = 0) => add({ k: 'f', x, y, l: 1, d: life, c: color, size, rot });
  /* vertical light pillar */
  FX.pillar = (x, y, color, w = 40, h = 300, life = 0.4) => add({ k: 'p', x, y, l: 1, d: life, c: color, w, h });
  /* rising sky lantern (combo reward) */
  FX.lantern = function (x, y, k = 0, scale = 1) {
    const S = MT.Scene.getLantern && MT.Scene.getLantern(k); if (!S) return;
    add({ k: 'l', x, y, vx: rand(-14, 14), vy: -rand(70, 120), l: 1, d: rand(4.5, 6.5), s: rand(26, 40) * scale, sp: S, ph: rand(0, TAU) });
  };
  /* confetti */
  FX.confetti = function (x, y, n = 40, spread = 1) {
    const cols = ['#ffd35a', '#ff62e8', '#35e6ff', '#9a72ff', '#ffffff', '#ff9a7a'];
    for (let i = 0; i < n * (MT.Q.tier === 0 ? 0.5 : 1); i++) {
      const a = -Math.PI / 2 + rand(-1.1, 1.1) * spread, v = rand(260, 680);
      add({ k: 'c', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 520, l: 1, d: rand(2, 3.6), c: cols[i % cols.length], w: rand(5, 10), h: rand(8, 15), rot: rand(0, TAU), vr: rand(-9, 9), fl: rand(0, TAU) });
    }
  };
  /* shower of stars falling from the top (result screen) */
  FX.starfall = function (n = 30) { for (let i = 0; i < n; i++) add({ k: 's', x: rand(0, W), y: rand(-H * 0.2, 0), vx: rand(-20, 20), vy: rand(80, 260), g: 20, l: 1, d: rand(1.4, 2.6), r: rand(4, 9), c: ['#fff', '#ffe27a', '#ffd0ff', '#bfe9ff'][i % 4], drag: 0.2 }); };

  FX.draw = function (dt) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    for (let i = P.length - 1; i >= 0; i--) {
      const p = P[i]; p.l -= dt / p.d;
      if (p.l <= 0 || p.y > H + 60) { P.splice(i, 1); continue; }
      const a = Math.max(0, Math.min(1, p.l * 1.6));
      if (p.k === 's') {
        p.vx *= Math.exp(-p.drag * dt); p.vy = p.vy * Math.exp(-p.drag * dt) + p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
        const r = p.r * (0.3 + p.l * 0.7);
        g.globalCompositeOperation = 'lighter'; g.globalAlpha = a; g.drawImage(glow(p.c, 32), p.x - r, p.y - r, r * 2, r * 2);
      } else if (p.k === 'r') {
        const e = 1 - p.l, r = p.max * (1 - Math.pow(1 - e, 3));
        g.globalCompositeOperation = 'lighter'; g.globalAlpha = a * 0.9; g.strokeStyle = p.c; g.lineWidth = p.w * p.l + 0.5;
        g.beginPath(); g.arc(p.x, p.y, r, 0, TAU); g.stroke();
      } else if (p.k === 'f') {
        const e = 1 - p.l, sz = p.size * (0.4 + Math.sin(Math.min(1, e * 1.6) * Math.PI * 0.5) * 0.8) * (0.4 + p.l * 0.6);
        g.globalCompositeOperation = 'lighter'; g.globalAlpha = a;
        g.save(); g.translate(p.x, p.y); g.rotate(p.rot + e * 0.8); g.drawImage(sparkle(p.c, 64), -sz, -sz, sz * 2, sz * 2); g.restore();
      } else if (p.k === 'p') {
        const gr = g.createLinearGradient(0, p.y, 0, p.y - p.h);
        gr.addColorStop(0, rgb(hex(p.c), 0.75 * p.l)); gr.addColorStop(1, rgb(hex(p.c), 0));
        g.globalCompositeOperation = 'lighter'; g.globalAlpha = 1; g.fillStyle = gr; g.fillRect(p.x - p.w / 2, p.y - p.h, p.w, p.h);
      } else if (p.k === 'l') {
        p.x += (p.vx + Math.sin(p.ph + (1 - p.l) * 5) * 18) * dt; p.y += p.vy * dt; p.vy *= Math.exp(-0.18 * dt);
        const s = p.s * (0.9 + 0.1 * Math.sin(p.ph + (1 - p.l) * 9));
        g.globalCompositeOperation = 'source-over'; g.globalAlpha = Math.min(1, p.l * 2.5, (1 - p.l) * 6) * 0.95;
        g.drawImage(p.sp, p.x - s / 2, p.y - s * 0.65, s, s * 1.31);
      } else if (p.k === 'c') {
        p.vx *= Math.exp(-1.3 * dt); p.vy = p.vy * Math.exp(-1.1 * dt) + p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.fl += dt * 9;
        g.globalCompositeOperation = 'source-over'; g.globalAlpha = Math.min(1, p.l * 3);
        g.save(); g.translate(p.x, p.y); g.rotate(p.rot); g.scale(1, Math.cos(p.fl)); g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); g.restore();
      }
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  };
})();

/* =============================================================================
 * Cloud Tiles – scene.js
 * Animated background drawn entirely in code: sunset sky, moon, aurora, clouds,
 * 3 mountain layers, reflective lake, sky lanterns, light dust. Each song has its own palette
 * (switching songs blends the whole background smoothly).
 *
 * Static layers (mountains, clouds, moon) are pre-"baked" into offscreen canvases; each frame only composites them
 * and draws the moving parts (aurora, stars, lanterns, light particles), so it runs smoothly on weak devices.
 * ========================================================================== */
(function () {
  const { TAU, clamp, lerp, hex, rgb, mix, lighten, darken, canvas, glow, sparkle, rng, noise1D, fbm } = MT;
  const Scene = (MT.Scene = {});

  /* ----- per-song palettes ----------------------------------------------------------------- */
  const PALS = {
    may:  { top: '#0a0830', mid: '#34178f', low: '#a63bb5', hor: '#ff9aa6', moon: '#fff0d6', a: ['#35e6ff', '#9a72ff', '#ff62d8'], lant: ['#ffc65a', '#ff8fb0'] },
    co:   { top: '#04243a', mid: '#0b6283', low: '#2fb7b0', hor: '#ffe2a6', moon: '#fffbe0', a: ['#5dffc0', '#35d8ff', '#b6ff7a'], lant: ['#fff0a0', '#8ff0d0'] },
    do:   { top: '#240a3a', mid: '#7e1c6c', low: '#f2506a', hor: '#ffc477', moon: '#ffe9b0', a: ['#ff9a5c', '#ff4f9a', '#ffd45c'], lant: ['#ffb04a', '#ff6a7a'] },
    dieu: { top: '#1d2a78', mid: '#b04cb0', low: '#ff7f8a', hor: '#ffe0a0', moon: '#fff4d8', a: ['#ffe27a', '#ff7ac8', '#7ad8ff'], lant: ['#ffd25a', '#ff7ac0'] },
    sao:  { top: '#03021c', mid: '#150c5c', low: '#4426a8', hor: '#8d70ff', moon: '#e3dcff', a: ['#7a8cff', '#c06bff', '#35e6ff'], lant: ['#b9a6ff', '#7ad8ff'] },
    mua:  { top: '#081a38', mid: '#1b4a96', low: '#5a8cdc', hor: '#c4e4ff', moon: '#eaf4ff', a: ['#5ae0ff', '#7a9cff', '#a6ffe8'], lant: ['#bfe6ff', '#ffe9a0'] },
  };
  Scene.PALS = PALS;

  const HY = 0.765; // horizon / lake position (fraction of height)
  const MODES = {
    home:   { dim: 0.0,  aur: 1.0,  lant: 1.0,  moon: 1.0 },
    game:   { dim: 0.30, aur: 0.8,  lant: 0.55, moon: 0.85 },
    result: { dim: 0.12, aur: 1.15, lant: 1.2,  moon: 1.1 },
  };

  let cv, g, W = 390, H = 844, dpr = 1, t = 0;
  let palKey = 'may', cur = null, tgt = null, bake = null, prevBake = null, bakeFade = 1;
  const M = { dim: 0, aur: 1, lant: 1, moon: 1 };
  let modeKey = 'home', pulseV = 0, fever = 0, feverT = 0, shoot = null, shootT = 6;
  let stars = [], lanterns = [], dust = [], ac, ag, auroraSprites = [], vig = null, grain = null, grainPat = null;

  const toPal = (p) => ({
    top: hex(p.top), mid: hex(p.mid), low: hex(p.low), hor: hex(p.hor), moon: hex(p.moon),
    a: p.a.map(hex), lant: p.lant.map(hex),
  });
  const tweenPal = (a, b, k) => {
    for (const key of ['top', 'mid', 'low', 'hor', 'moon']) for (let i = 0; i < 3; i++) a[key][i] += (b[key][i] - a[key][i]) * k;
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) a.a[j][i] += (b.a[j][i] - a.a[j][i]) * k;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 3; i++) a.lant[j][i] += (b.lant[j][i] - a.lant[j][i]) * k;
  };
  const clonePal = (p) => JSON.parse(JSON.stringify(p));

  /* ----- BAKE the static layers ------------------------------------------------------------ */
  function bakeCloud(w, h, seed, pal, warm) {
    const r = rng(seed), c = canvas(w, h), x = c.getContext('2d');
    const n = 22;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n, hump = Math.pow(Math.sin(u * Math.PI), 0.8);
      const rad = h * (0.16 + 0.3 * hump) * (0.7 + r() * 0.6);
      const cx = w * (0.08 + 0.84 * u), cy = h * (0.8 - 0.46 * hump * (0.35 + r() * 0.65));
      const rg = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
      rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(0.62, 'rgba(255,255,255,.92)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = rg; x.beginPath(); x.arc(cx, cy, rad, 0, TAU); x.fill();
    }
    x.globalCompositeOperation = 'source-in';                       // flat bottom, fading out
    const cut = x.createLinearGradient(0, h * 0.72, 0, h * 0.9);
    cut.addColorStop(0, 'rgba(0,0,0,1)'); cut.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = cut; x.fillRect(0, 0, w, h);
    x.globalCompositeOperation = 'source-atop';                     // volume: bright top (moonlight) – purple at the base
    const g2 = x.createLinearGradient(0, h * 0.1, 0, h * 0.85);
    g2.addColorStop(0, rgb(lighten(mix(pal.moon, pal.hor, 0.3), 0.3)));
    g2.addColorStop(0.5, rgb(mix(lighten(pal.low, 0.5), pal.hor, 0.35)));
    g2.addColorStop(1, rgb(mix(pal.mid, warm ? pal.low : pal.top, 0.5)));
    x.fillStyle = g2; x.fillRect(0, 0, w, h);
    const sh = x.createRadialGradient(w * 0.7, h * 0.05, 0, w * 0.7, h * 0.05, w * 0.55);
    sh.addColorStop(0, rgb(lighten(pal.moon, 0.4), 0.7)); sh.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = sh; x.fillRect(0, 0, w, h);
    return c;
  }

  function bakeMoon(R, pal) {
    const S = Math.ceil(R * 5), c = canvas(S, S), x = c.getContext('2d'), m = pal.moon, cx = S / 2;
    x.globalCompositeOperation = 'lighter';
    const halo = x.createRadialGradient(cx, cx, R * 0.6, cx, cx, S / 2);
    halo.addColorStop(0, rgb(m, 0.55)); halo.addColorStop(0.18, rgb(m, 0.22)); halo.addColorStop(0.5, rgb(lighten(pal.low, 0.2), 0.08)); halo.addColorStop(1, rgb(m, 0));
    x.fillStyle = halo; x.fillRect(0, 0, S, S);
    x.globalCompositeOperation = 'source-over';
    const d = x.createRadialGradient(cx - R * 0.3, cx - R * 0.32, R * 0.1, cx, cx, R);
    d.addColorStop(0, rgb(lighten(m, 0.3))); d.addColorStop(0.6, rgb(m)); d.addColorStop(1, rgb(mix(m, pal.hor, 0.6)));
    x.fillStyle = d; x.beginPath(); x.arc(cx, cx, R, 0, TAU); x.fill();
    x.save(); x.beginPath(); x.arc(cx, cx, R, 0, TAU); x.clip();
    const r = rng(7);
    const maria = mix(pal.low, pal.hor, 0.4);
    for (let i = 0; i < 12; i++) {                          // dark "seas" + faint craters
      const a = r() * TAU, dd = r() * R * 0.7, rr = R * (0.06 + r() * 0.13);
      const px = cx + Math.cos(a) * dd, py = cx + Math.sin(a) * dd;
      const cg = x.createRadialGradient(px, py, 0, px, py, rr);
      cg.addColorStop(0, rgb(maria, 0.26)); cg.addColorStop(0.7, rgb(maria, 0.14)); cg.addColorStop(1, rgb(maria, 0));
      x.fillStyle = cg; x.beginPath(); x.arc(px, py, rr, 0, TAU); x.fill();
    }
    const limb = x.createRadialGradient(cx - R * 0.2, cx - R * 0.25, R * 0.4, cx, cx, R);
    limb.addColorStop(0, 'rgba(255,255,255,0)'); limb.addColorStop(1, rgb(mix(pal.low, pal.hor, 0.5), 0.45));
    x.fillStyle = limb; x.fillRect(0, 0, S, S);
    x.restore();
    return c;
  }

  function ridgeLayer(w, h, o, pal, seed) {
    // o: {base, amp, scale, ridged, c0, c1, lights}
    const c = canvas(w, h), x = c.getContext('2d'), n = noise1D(seed), step = 3;
    const ys = [];
    for (let px = 0; px <= w + step; px += step) {
      let v = fbm(n, (px / w) * o.scale, o.oct || 3);
      if (o.ridged) v = 1 - Math.abs(2 * fbm(n, (px / w) * o.scale, o.oct || 3) - 1) * 1.1;
      ys.push(h * o.base - (v - 0.35) * h * o.amp);
    }
    const top = Math.min(...ys);
    const lg = x.createLinearGradient(0, top, 0, h);
    lg.addColorStop(0, rgb(o.c0)); lg.addColorStop(0.55, rgb(o.c1)); lg.addColorStop(1, rgb(darken(o.c1, 0.35)));
    x.fillStyle = lg; x.beginPath(); x.moveTo(0, h);
    ys.forEach((y, i) => x.lineTo(i * step, y));
    x.lineTo(w + step, h); x.closePath(); x.fill();
    // facets (light low-poly): shade the right slope, brighten the left slope of each peak
    x.save(); x.clip();
    for (let i = 4; o.facet > 0 && i < ys.length - 4; i++) {
      if (ys[i] < ys[i - 1] && ys[i] <= ys[i + 1] && ys[i] < ys[i - 3] - 3 && ys[i] < ys[i + 3] - 3) {
        const px = i * step, py = ys[i], wd = 26 * (w / 600) * (0.6 + (i % 5) * 0.2);
        x.fillStyle = rgb(darken(o.c1, 0.6), o.facet * 1.7);
        x.beginPath(); x.moveTo(px, py); x.lineTo(px + wd, py + wd * 1.3); x.lineTo(px + wd * 0.1, py + wd * 1.9); x.closePath(); x.fill();
        x.fillStyle = rgb(lighten(o.c0, 0.35), o.facet);
        x.beginPath(); x.moveTo(px, py); x.lineTo(px - wd * 0.9, py + wd * 1.2); x.lineTo(px - wd * 0.05, py + wd * 1.6); x.closePath(); x.fill();
      }
    }
    x.restore();
    // bright rim along the mountain ridge
    x.strokeStyle = rgb(lighten(o.c0, 0.5), o.rim); x.lineWidth = Math.max(1, w / 520);
    x.beginPath(); ys.forEach((y, i) => x[i ? 'lineTo' : 'moveTo'](i * step, y)); x.stroke();
    // mist at the foot of the mountains
    const fg = x.createLinearGradient(0, h * 0.8, 0, h);
    fg.addColorStop(0, rgb(pal.hor, 0)); fg.addColorStop(1, rgb(mix(pal.hor, pal.low, 0.3), o.fog * 0.75));
    x.fillStyle = fg; x.fillRect(0, h * 0.8, w, h * 0.2);
    // village lights
    if (o.lights) {
      x.globalCompositeOperation = 'lighter';
      const r = rng(seed + 5), gl = glow('#ffcf7a', 24);
      for (let i = 0; i < o.lights; i++) {
        const idx = (r() * (ys.length - 2)) | 0, px = idx * step, py = ys[idx] + 12 + r() * h * 0.1;
        x.globalAlpha = 0.45 + r() * 0.5; const s = (5 + r() * 9) * (w / 900);
        x.drawImage(gl, px - s, py - s, s * 2, s * 2);
      }
    }
    return c;
  }

  function bakeAll(pal) {
    const Wd = Math.ceil(W * dpr * 1.3), Hd = Math.ceil(H * dpr * HY);
    const B = { mtn: [], clouds: [], moonR: W * 0.105 * dpr };
    B.mtn.push(ridgeLayer(Wd, Hd, { base: 0.9, amp: 0.46, scale: 1.7, oct: 3, ridged: true, c0: mix(pal.mid, pal.low, 0.5), c1: mix(pal.mid, pal.top, 0.3), rim: 0.7, fog: 0.85, facet: 0.0 }, pal, 11));
    B.mtn.push(ridgeLayer(Wd, Hd, { base: 0.955, amp: 0.42, scale: 1.5, oct: 3, ridged: false, c0: mix(pal.mid, pal.top, 0.35), c1: mix(pal.top, pal.mid, 0.4), rim: 0.5, fog: 0.62, lights: 18, facet: 0.12 }, pal, 23));
    B.mtn.push(ridgeLayer(Wd, Hd, { base: 1.02, amp: 0.36, scale: 1.25, oct: 3, ridged: false, c0: mix(pal.mid, pal.top, 0.7), c1: darken(mix(pal.top, pal.mid, 0.2), 0.4), rim: 0.3, fog: 0.4, lights: 10, facet: 0.16 }, pal, 37));
    const sizes = [0.62, 0.9, 0.5, 0.75, 1.1, 0.7];
    sizes.forEach((s, i) => B.clouds.push(bakeCloud(Math.ceil(W * s * dpr), Math.ceil(W * s * 0.34 * dpr), 100 + i, pal, i % 2)));
    B.moon = bakeMoon(B.moonR, pal);
    return B;
  }

  function bakeAuroraSprites(pal) {
    auroraSprites = pal.a.map((col) => {
      const c = canvas(1, 64), x = c.getContext('2d'), gr = x.createLinearGradient(0, 0, 0, 64);
      gr.addColorStop(0, rgb(col, 0)); gr.addColorStop(0.55, rgb(col, 0.22)); gr.addColorStop(0.9, rgb(lighten(col, 0.35), 0.95)); gr.addColorStop(1, rgb(col, 0));
      x.fillStyle = gr; x.fillRect(0, 0, 1, 64);
      return c;
    });
  }

  function bakeStatic() {
    vig = canvas(W * 0.5, H * 0.5);
    const x = vig.getContext('2d'), rg = x.createRadialGradient(vig.width / 2, vig.height * 0.5, vig.width * 0.25, vig.width / 2, vig.height * 0.5, vig.height * 0.72);
    rg.addColorStop(0, 'rgba(6,3,28,0)'); rg.addColorStop(1, 'rgba(6,3,28,.62)');
    x.fillStyle = rg; x.fillRect(0, 0, vig.width, vig.height);
    grain = canvas(128, 128);
    const gx = grain.getContext('2d'), id = gx.createImageData(128, 128), r = rng(3);
    for (let i = 0; i < id.data.length; i += 4) { const v = r() * 255; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 255; }
    gx.putImageData(id, 0, 0);
  }

  function initParticles() {
    const r = rng(99);
    stars = Array.from({ length: 170 }, () => ({ x: r(), y: Math.pow(r(), 1.25) * 0.62, r: 0.4 + r() * 1.1, ph: r() * TAU, sp: 0.6 + r() * 2.2, big: r() < 0.07 }));
    lanterns = Array.from({ length: 14 }, (_, i) => ({ x: r(), y: r(), d: 0.3 + r() * 0.7, ph: r() * TAU, k: i % 2, v: 0.5 + r() * 0.8 }));
    dust = Array.from({ length: 38 }, () => ({ x: r(), y: r(), s: 4 + r() * 38, a: 0.05 + r() * 0.2, vy: 0.004 + r() * 0.012, ph: r() * TAU, c: r() < 0.5 ? '#ffd8f4' : '#c8e4ff' }));
  }

  function bakeLanternSprite(c0, c1) {
    const w = 64, h = 84, c = canvas(w, h), x = c.getContext('2d');
    x.globalCompositeOperation = 'lighter';
    x.drawImage(glow(MT.toHex(c0), 64), 0, 10, 64, 64);      // halo fits inside the sprite so its edge is never cut
    x.globalCompositeOperation = 'source-over';
    const body = x.createLinearGradient(0, 14, 0, 70);
    body.addColorStop(0, rgb(lighten(c1, 0.55))); body.addColorStop(0.45, rgb(lighten(c0, 0.25))); body.addColorStop(1, rgb(mix(c0, c1, 0.7)));
    x.fillStyle = body; x.beginPath();
    x.moveTo(20, 18); x.quadraticCurveTo(32, 10, 44, 18); x.lineTo(50, 62); x.quadraticCurveTo(32, 70, 14, 62); x.closePath(); x.fill();
    x.strokeStyle = 'rgba(120,40,40,.22)'; x.lineWidth = 1.2;
    for (const px of [26, 32, 38]) { x.beginPath(); x.moveTo(px - (px - 32) * 0.4, 14); x.quadraticCurveTo(px, 40, px + (px - 32) * 0.5, 66); x.stroke(); }
    x.fillStyle = 'rgba(80,30,40,.55)'; x.fillRect(19, 15, 26, 3); x.fillRect(15, 62, 34, 3.5);
    const fl = x.createRadialGradient(32, 56, 0, 32, 56, 20);
    fl.addColorStop(0, 'rgba(255,250,220,.95)'); fl.addColorStop(1, 'rgba(255,200,120,0)');
    x.globalCompositeOperation = 'lighter'; x.fillStyle = fl; x.fillRect(8, 30, 48, 50);
    return c;
  }
  let lanternSprites = [];

  /* ----- API ------------------------------------------------------------------------------- */
  Scene.init = function (canvasEl) {
    cv = canvasEl; g = cv.getContext('2d');
    cur = clonePal(toPal(PALS.may)); tgt = clonePal(cur);
    ac = canvas(80, 100); ag = ac.getContext('2d');
    initParticles(); Object.assign(M, MODES.home);
  };

  Scene.resize = function (w, h, d) {
    W = w; H = h; dpr = d; cv.width = Math.round(w * d); cv.height = Math.round(h * d);
    ac.width = Math.max(40, Math.round(w / 5)); ac.height = Math.max(40, Math.round(h * 0.52 / 5));
    bakeStatic(); rebake(true);
  };

  function rebake(instant) {
    const p = clonePal(tgt), nb = bakeAll(p);
    prevBake = instant ? null : bake; bake = nb; bakeFade = instant ? 1 : 0;
    bakeAuroraSprites(p);
    lanternSprites = [bakeLanternSprite(p.lant[0], p.lant[1]), bakeLanternSprite(p.lant[1], p.lant[0])];
  }

  /* Bake one palette's static layers (mountains, clouds, moon, lanterns) on their own, for sprite export.
   * Does not touch the live scene. w/h = frame size in design px, d = pixel ratio. */
  Scene.exportLayers = function (key, w, h, d) {
    const p = clonePal(toPal(PALS[key])), o = { W, H, dpr };
    W = w; H = h; dpr = d;
    try {
      const B = bakeAll(p);
      return { mtn: B.mtn, clouds: B.clouds, moon: B.moon, lanterns: [bakeLanternSprite(p.lant[0], p.lant[1]), bakeLanternSprite(p.lant[1], p.lant[0])], horizon: HY };
    } finally { W = o.W; H = o.H; dpr = o.dpr; }
  };

  Scene.setPalette = function (key) {
    if (!PALS[key] || key === palKey) return;
    palKey = key; tgt = toPal(PALS[key]); rebake(false);
  };
  Scene.setMode = (m) => { modeKey = m; };
  Scene.pulse = (v = 1) => { pulseV = Math.max(pulseV, v); };
  Scene.setFever = (v) => { fever = v; };
  Scene.shoot = () => { shootT = 0; };
  Scene.getPalette = () => cur;
  Scene.horizon = () => H * HY;
  Scene.getLantern = (k) => lanternSprites[k % 2];

  /* ----- per-frame drawing ---------------------------------------------------------------- */
  function drawAurora(inten) {
    const aw = ac.width, ah = ac.height;
    ag.globalCompositeOperation = 'source-over'; ag.clearRect(0, 0, aw, ah); ag.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {
      const col = auroraSprites[i];
      for (let x = 0; x < aw; x += 1.6) {
        const u = x / aw;
        const wave = Math.sin(u * 5.2 + t * 0.33 * (1 + i * 0.3) + i * 2.1) * 0.18 + Math.sin(u * 11 - t * 0.55 + i) * 0.07 + Math.sin(u * 2.1 + t * 0.12 + i * 1.7) * 0.22;
        const yb = ah * (0.52 + i * 0.13 + wave * 0.55);
        const hh = ah * (0.42 + 0.2 * Math.sin(u * 7 + t * 0.7 + i * 3) + 0.08 * Math.sin(u * 17 + t * 1.3));
        const a = (0.62 + 0.38 * Math.max(0, Math.sin(u * 23 + t * 0.9 + i * 5) * 0.5 + 0.5)) * (0.5 + 0.5 * Math.sin(u * 3.3 + t * 0.25 + i)) * inten;
        ag.globalAlpha = clamp(a * 1.05, 0, 1);
        ag.drawImage(col, 0, 0, 1, 64, x, yb - hh, 3.4, hh * 1.15);
      }
    }
    ag.globalAlpha = 1;
    g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = clamp(0.72 * M.aur * (1 - M.dim * 0.4) + fever * 0.3, 0, 1);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(ac, 0, H * 0.02, W, H * 0.52); g.restore();
  }

  function drawCloudLayer(list, y, speed, alpha, scale, off) {
    for (let i = 0; i < list.length; i++) {
      const sp = bake.clouds[(i + off) % bake.clouds.length], w = (sp.width / dpr) * scale, h = (sp.height / dpr) * scale;
      const span = W + w * 1.4, x = (((i / list.length) * span + t * speed * (1 + (i % 3) * 0.25)) % span) - w * 0.7;
      g.globalAlpha = alpha * (0.75 + 0.25 * Math.sin(t * 0.2 + i)); g.drawImage(sp, x, y + list[i] * H - h * 0.5, w, h);
    }
  }

  Scene.draw = function (dt) {
    t += dt;
    const k = Math.min(1, dt * 2.6);
    tweenPal(cur, tgt, k);
    const mt = MODES[modeKey], kk = Math.min(1, dt * 3);
    for (const key in M) M[key] += (mt[key] - M[key]) * kk;
    pulseV *= Math.pow(0.0016, dt); feverT += ((fever > 0) - feverT) * Math.min(1, dt * 3);
    bakeFade = Math.min(1, bakeFade + dt * 1.6);
    const tier = MT.Q.tier, P = cur;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';

    // 1. sky
    const sg = g.createLinearGradient(0, 0, 0, H * HY);
    sg.addColorStop(0, rgb(P.top)); sg.addColorStop(0.36, rgb(P.mid)); sg.addColorStop(0.62, rgb(P.low)); sg.addColorStop(1, rgb(P.hor));
    g.fillStyle = sg; g.fillRect(0, 0, W, H);

    // 2. stars
    const sa = 0.95 - M.dim * 0.15;
    for (const s of stars) {
      const tw = 0.45 + 0.55 * Math.sin(t * s.sp + s.ph), fade = clamp(1 - s.y / 0.6, 0, 1) * sa;
      g.globalAlpha = clamp(tw * fade, 0, 1);
      if (s.big && tier > 0) { const z = 10 + tw * 8; g.globalCompositeOperation = 'lighter'; g.drawImage(sparkle('#cfe4ff', 48), s.x * W - z, s.y * H - z, z * 2, z * 2); g.globalCompositeOperation = 'source-over'; }
      else { g.fillStyle = '#fff'; g.fillRect(s.x * W, s.y * H, s.r, s.r); }
    }
    g.globalAlpha = 1;

    // 3. moon + light rays
    const mx = W * (0.7 + 0.01 * Math.sin(t * 0.1)), my = H * 0.205, ms = (1 + pulseV * 0.035 + feverT * 0.05) * M.moon;
    g.globalCompositeOperation = 'lighter';
    if (tier > 0) {
      const rays = 16, L = H * 0.9;
      for (let i = 0; i < rays; i++) {
        const a = (i / rays) * TAU + t * 0.018, w = 0.022 + 0.014 * Math.sin(t * 0.3 + i * 2);
        const gr = g.createRadialGradient(mx, my, 0, mx, my, L);
        gr.addColorStop(0, rgb(P.moon, 0.075 + pulseV * 0.04 + feverT * 0.05)); gr.addColorStop(1, rgb(P.moon, 0));
        g.fillStyle = gr; g.beginPath(); g.moveTo(mx, my);
        g.lineTo(mx + Math.cos(a - w) * L, my + Math.sin(a - w) * L); g.lineTo(mx + Math.cos(a + w) * L, my + Math.sin(a + w) * L); g.fill();
      }
    }
    g.globalCompositeOperation = 'source-over';
    const MS = (bake.moon.width / dpr) * ms;
    g.drawImage(bake.moon, mx - MS / 2, my - MS / 2, MS, MS);

    // 4. aurora
    if (tier > 0 || true) drawAurora(1 + pulseV * 0.25 + feverT * 0.5);

    // 5. distant clouds
    g.globalCompositeOperation = 'source-over';
    drawCloudLayer([0.1, 0.2, 0.15, 0.3, 0.06, 0.25], 0, 4, 0.55, 0.55, 0);

    // 6. mountains (3 layers) + clouds in front of the mountains
    const layers = [bake, prevBake];
    const mw = W * 1.3, mh = H * HY;
    for (let i = 0; i < 3; i++) {
      const ox = -W * 0.15 + Math.sin(t * 0.05 + i * 1.3) * W * 0.012 * (i + 1);
      if (prevBake && bakeFade < 1) { g.globalAlpha = 1; g.drawImage(prevBake.mtn[i], ox, 0, mw, mh); }
      g.globalAlpha = prevBake ? bakeFade : 1; g.drawImage(bake.mtn[i], ox, 0, mw, mh); g.globalAlpha = 1;
      if (i === 0) drawCloudLayer([0.5, 0.55, 0.52], 0, 7, 0.55, 0.8, 2);
      if (i === 1) drawCloudLayer([0.64, 0.68], 0, 11, 0.62, 1.05, 4);
    }
    if (bakeFade >= 1) prevBake = null;

    // 7. lake surface
    const hy = H * HY;
    const lg = g.createLinearGradient(0, hy, 0, H);
    lg.addColorStop(0, rgb(mix(P.hor, P.low, 0.45))); lg.addColorStop(0.18, rgb(mix(P.low, P.mid, 0.6))); lg.addColorStop(1, rgb(darken(P.top, 0.2)));
    g.fillStyle = lg; g.fillRect(0, hy, W, H - hy);
    // mountain reflection (flipped vertically, faded)
    g.save(); g.beginPath(); g.rect(0, hy, W, H - hy); g.clip();
    g.translate(0, hy * 2); g.scale(1, -1); g.globalAlpha = 0.5;
    for (let i = 1; i < 3; i++) g.drawImage(bake.mtn[i], -W * 0.15 + Math.sin(t * 0.05 + i * 1.3) * W * 0.012 * (i + 1), 0, mw, mh);
    g.restore(); g.globalAlpha = 1;
    const wl = g.createLinearGradient(0, hy, 0, H);
    wl.addColorStop(0, rgb(mix(P.hor, P.low, 0.4), 0.0)); wl.addColorStop(0.12, rgb(mix(P.low, P.mid, 0.5), 0.35)); wl.addColorStop(1, rgb(darken(P.top, 0.2), 0.7));
    g.fillStyle = wl; g.fillRect(0, hy, W, H - hy);
    // moonlight column on the water
    g.globalCompositeOperation = 'lighter';
    const hg = g.createLinearGradient(0, hy - H * 0.02, 0, hy + H * 0.09);
    hg.addColorStop(0, rgb(P.hor, 0)); hg.addColorStop(0.28, rgb(lighten(P.hor, 0.25), 0.4 + pulseV * 0.2)); hg.addColorStop(1, rgb(P.hor, 0));
    g.fillStyle = hg; g.fillRect(0, hy - H * 0.02, W, H * 0.11);
    const n = tier > 0 ? 26 : 12;
    for (let i = 0; i < n; i++) {
      const u = i / n, y = hy + 3 + u * u * (H - hy) * 0.92, wd = W * (0.05 + u * 0.16) * (0.7 + 0.3 * Math.sin(t * 2.2 + i * 1.7)), ox = Math.sin(t * 1.1 + i * 0.9) * W * 0.012 * (1 + u * 2);
      g.fillStyle = rgb(P.moon, (1 - u) * 0.42 * M.moon * (0.6 + 0.4 * Math.sin(t * 3 + i)));
      g.fillRect(mx - wd / 2 + ox, y, wd, 1.6 + u * 2.4);
    }
    g.fillStyle = rgb(lighten(P.a[0], 0.2), 0.07);
    for (let i = 0; i < 12; i++) { const y = hy + 10 + i * i * 2.6 + (H * 0.04), x = (Math.sin(t * 0.6 + i * 2.1) * 0.5 + 0.5) * W; g.fillRect(x - 40, y, 80 + i * 6, 1); }

    // 8. sky lanterns + light dust
    const LN = Math.min(lanterns.length, Math.round(lanterns.length * (tier === 0 ? 0.4 : 1) * clamp(M.lant, 0.4, 1.2)));
    g.globalCompositeOperation = 'source-over';
    for (let i = 0; i < LN; i++) {
      const L = lanterns[i], sp = lanternSprites[L.k], sz = (13 + L.d * 28) * (W / 390);
      L.y -= (0.006 + L.d * 0.009) * L.v * dt * 1.2;
      if (L.y < -0.12) { L.y = 1.05; L.x = Math.random(); }
      const x = L.x * W + Math.sin(t * 0.5 * L.v + L.ph) * 14 * L.d, y = L.y * H;
      const fl = 0.78 + 0.22 * Math.sin(t * 7 * L.v + L.ph * 3) * Math.sin(t * 2.3 + L.ph);
      g.globalAlpha = clamp((0.35 + L.d * 0.6) * fl * (y > hy ? clamp(1 - (y - hy) / (H * 0.25), 0, 1) : 1), 0, 1);
      g.drawImage(sp, x - sz / 2, y - sz * 0.65, sz, sz * 1.31);
    }
    g.globalCompositeOperation = 'lighter';
    for (const d of dust) {
      d.y -= d.vy * dt; if (d.y < -0.1) d.y = 1.1;
      const x = d.x * W + Math.sin(t * 0.3 + d.ph) * 18, y = d.y * H;
      g.globalAlpha = d.a * (0.6 + 0.4 * Math.sin(t * 0.8 + d.ph)) * (1 + pulseV * 0.4);
      g.drawImage(glow(d.c, 48), x - d.s, y - d.s, d.s * 2, d.s * 2);
    }
    g.globalAlpha = 1;

    // shooting star
    shootT += dt;
    if (shootT > 11 + Math.random() * 6 && !shoot && modeKey !== 'game') { shoot = { x: W * (0.15 + Math.random() * 0.5), y: H * (0.04 + Math.random() * 0.15), l: 0 }; shootT = 0; }
    if (shoot) {
      shoot.l += dt * 1.4; const p = shoot.l, x = shoot.x + p * W * 0.5, y = shoot.y + p * H * 0.16;
      const tg = g.createLinearGradient(x, y, x - W * 0.22, y - H * 0.07);
      tg.addColorStop(0, `rgba(255,255,255,${0.95 * (1 - p)})`); tg.addColorStop(1, 'rgba(255,255,255,0)');
      g.strokeStyle = tg; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x - W * 0.22, y - H * 0.07); g.stroke();
      if (p >= 1) shoot = null;
    }

    // beat: light rising from the lake
    if (pulseV > 0.01 || feverT > 0.01) {
      const pg = g.createRadialGradient(W / 2, H * 0.92, 0, W / 2, H * 0.92, W * 1.1);
      pg.addColorStop(0, rgb(lighten(P.a[1], 0.3), 0.2 * pulseV + 0.1 * feverT)); pg.addColorStop(1, rgb(P.a[1], 0));
      g.fillStyle = pg; g.fillRect(0, 0, W, H);
    }

    // 9. dim the background in gameplay + vignette + film grain
    g.globalCompositeOperation = 'source-over';
    if (M.dim > 0.005) { g.fillStyle = rgb(darken(P.top, 0.2), M.dim); g.fillRect(0, 0, W, H); }
    g.globalAlpha = 1; g.drawImage(vig, 0, 0, W, H);
    if (tier > 1) {
      if (!grainPat) grainPat = g.createPattern(grain, 'repeat');
      g.save(); g.globalCompositeOperation = 'overlay'; g.globalAlpha = 0.1; g.fillStyle = grainPat;
      g.translate((t * 977) % 128, (t * 613) % 128); g.fillRect(-128, -128, W + 256, H + 256); g.restore();
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  };
})();

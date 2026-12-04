/* =============================================================================
 * Cloud Tiles – game.js
 * Gameplay: lanes, crystal tiles (tap / hold / double / gold note), scoring, combo,
 * Aurora mode (fever), 3-star + crown progress bar, and all hit effects.
 * Clock: taken from the AudioContext (A.songTimeAt), so notes stay in sync with the music even when FPS drops.
 * ========================================================================== */
(function () {
  const { TAU, clamp, lerp, rand, rgb, hex, lighten, rr, starPath, glow, sparkle, ease } = MT;
  const A = MT.Audio, FX = MT.FX, Scene = MT.Scene;
  const Gm = (MT.Game = {});

  /* per-lane colors: aurora band cyan -> blue-violet -> pink -> peach */
  const LC = [
    { a: '#a6f7ff', b: '#1d93ff', glow: '#35e6ff' },
    { a: '#cdd3ff', b: '#6552ff', glow: '#8a7cff' },
    { a: '#ffc0f4', b: '#cf37ff', glow: '#ff62e8' },
    { a: '#ffe6bd', b: '#ff5f95', glow: '#ff9a7a' },
  ];
  const GOLD = { a: '#fff6c2', b: '#ffae1f', glow: '#ffd35a' };
  const KEYS = { KeyD: 0, KeyF: 1, KeyJ: 2, KeyK: 3 };
  const WIN_PERFECT = 0.07, WIN_GOOD = 0.14, LEAD = 1.5, START_DELAY = 3.6;
  const MILESTONES = [0.4, 0.65, 0.85, 0.96];

  let cv, g, W = 390, H = 844, dpr = 1, lw = 97, hy = 670, sp = 440, tapH = 74;
  let chart = null, levelKey = 'normal', tiles = [], lo = 0, T = -START_DELAY, state = 'idle', t = 0;
  let S = null, beatIdx = 0, beatGlow = 0, shake = 0, flash = 0, endAt = 0, endTimer = 0, finished = false;
  const down = [false, false, false, false], padP = [0, 0, 0, 0], pillar = [0, 0, 0, 0], laneFlash = [0, 0, 0, 0];
  const ptr = new Map(); let streaks = [], hud = {}, lastCount = 99, dispScore = 0, ready = false;
  Gm.bot = false; Gm.onFinish = null; Gm.onPause = null;

  /* ---------- init ---------- */
  Gm.init = function (canvas) {
    cv = canvas; g = cv.getContext('2d');
    const $ = (id) => document.getElementById(id);
    hud = { score: $('hudScore'), fill: $('pgFill'), ms: [0, 1, 2, 3].map((i) => $('ms' + i)), jd: $('jd'), cb: $('cb'), cbNum: $('cbNum'), cd: $('cd'), gauge: $('gaugeArc'), gaugeBox: $('gauge'), gaugeLbl: $('gaugeLbl'), banner: $('feverBanner'), bar: $('hudBar'), screen: $('game') };
    for (let i = 0; i < 26; i++) streaks.push({ l: (Math.random() * 4) | 0, x: Math.random(), y: Math.random(), v: rand(0.25, 0.7), len: rand(40, 140), a: rand(0.03, 0.1) });
    // input
    const lane = (e) => clamp(Math.floor(((e.clientX - cv.getBoundingClientRect().left) / cv.getBoundingClientRect().width) * 4), 0, 3);
    hud.screen.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button') || state === 'idle') return;
      e.preventDefault(); const l = lane(e); ptr.set(e.pointerId, l); Gm.press(l, e.timeStamp);
    });
    const up = (e) => { if (!ptr.has(e.pointerId)) return; const l = ptr.get(e.pointerId); ptr.delete(e.pointerId); Gm.release(l, e.timeStamp); };
    window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    window.addEventListener('keydown', (e) => { if (e.repeat) return; if (e.code in KEYS && state !== 'idle') { Gm.press(KEYS[e.code], e.timeStamp); } else if (e.code === 'Escape' || e.code === 'Space') { if (state === 'play' || state === 'count') Gm.pause(); } });
    window.addEventListener('keyup', (e) => { if (e.code in KEYS) Gm.release(KEYS[e.code], e.timeStamp); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && (state === 'play' || state === 'count')) Gm.pause(); });
    ready = true;
  };

  Gm.resize = function (w, h, d) {
    W = w; H = h; dpr = d; cv.width = Math.round(w * d); cv.height = Math.round(h * d);
    lw = W / 4; hy = H * 0.795; sp = hy / LEAD; tapH = Math.min(lw * 0.92, sp * 0.165);
  };
  Gm.laneX = (l) => (l + 0.5) * lw;
  Gm.hitY = () => hy;
  Gm.state = () => state;
  Gm.colors = LC;

  /* ---------- start / stop ---------- */
  function buildTiles(notes) {
    const out = [];
    notes.forEach((n, i) => {
      const base = { t: n.t, p: n.p, gold: !!n.g, state: 'wait', id: i };
      if (n.l2 != null) {
        out.push({ ...base, l: n.l, d: 0, kind: 'double', pair: i }, { ...base, l: n.l2, d: 0, kind: 'double', pair: i, second: true });
      } else out.push({ ...base, l: n.l, d: n.d || 0, kind: n.d ? 'hold' : 'tap' });
    });
    return out.sort((a, b) => a.t - b.t);
  }

  Gm.begin = function (level = 'normal') {
    chart = window.CHART; levelKey = level;
    tiles = buildTiles(chart.levels[level].notes); lo = 0; beatIdx = 0; finished = false;
    let max = 0;
    tiles.forEach((n) => { max += n.gold ? 150 : 100; if (n.kind === 'hold') max += 100; });
    S = { score: 0, combo: 0, maxCombo: 0, perfect: 0, good: 0, miss: 0, pts: 0, maxPts: max, meter: 0, feverOn: false, feverLeft: 0, ms: [false, false, false, false], holds: 0, holdsOk: 0 };
    const last = tiles[tiles.length - 1]; endAt = Math.min(last.t + last.d + 1.8, A.duration() - 0.05);
    dispScore = 0; lastCount = 99; shake = 0; flash = 0; down.fill(false); padP.fill(0); pillar.fill(0); ptr.clear();
    FX.clear(); Scene.setFever(0);
    hud.score.textContent = '0'; hud.fill.style.width = '0%'; hud.ms.forEach((m) => m.classList.remove('lit')); hud.cb.classList.remove('on'); hud.jd.className = 'jd';
    hud.gaugeBox.classList.remove('full'); hud.gauge.style.strokeDashoffset = 1; hud.banner.classList.remove('on'); hud.screen.classList.remove('fever');
    hud.gaugeLbl.textContent = '';
    T = -START_DELAY; state = 'count'; A.songStart(START_DELAY);
  };
  Gm.stop = function () { state = 'idle'; A.songStop(); A.holdStop(); clearTimeout(endTimer); FX.clear(); };

  Gm.pause = function () {
    if (state !== 'play' && state !== 'count') return;
    state = 'pause'; A.suspend(); A.holdStop(); Gm.onPause && Gm.onPause();
  };
  Gm.resumeReady = function () { state = lastResume; A.resume(); };
  let lastResume = 'play';
  Gm.prepareResume = function () { lastResume = T < 0 ? 'count' : 'play'; };
  Gm.resumeNow = function () { state = lastResume; A.resume(); };

  /* ---------- scoring ---------- */
  const stars = () => (S.pts / S.maxPts);
  function addScore(base, perfectHit) {
    const mult = 1 + Math.min(S.combo, 100) / 50;
    S.score += Math.round(base * mult * (S.feverOn ? 2 : 1));
  }
  function showJudge(kind) {
    const el = hud.jd; el.className = 'jd'; void el.offsetWidth; el.className = 'jd ' + kind; el.textContent = kind === 'perfect' ? 'PERFECT' : kind === 'good' ? 'GOOD' : 'MISS';
  }
  function setCombo(n) {
    hud.cbNum.textContent = n;
    if (n >= 2) { hud.cb.classList.add('on'); hud.cb.classList.remove('bump'); void hud.cb.offsetWidth; hud.cb.classList.add('bump'); } else hud.cb.classList.remove('on');
  }
  function gainMeter(v) {
    if (S.feverOn) return;
    S.meter = Math.min(1, S.meter + v);
    if (S.meter >= 1) {
      S.feverOn = true; S.feverLeft = 9; Scene.setFever(1); A.fever(); flash = 1;
      hud.screen.classList.add('fever'); hud.gaugeBox.classList.add('full'); hud.banner.classList.remove('on'); void hud.banner.offsetWidth; hud.banner.classList.add('on');
      FX.confetti(W / 2, hy, 24, 1.3);
    }
  }
  function hitFx(tile, perfect, big) {
    const x = Gm.laneX(tile.l), c = tile.gold ? GOLD : LC[tile.l];
    FX.ring(x, hy, c.glow, lw * (perfect ? 0.95 : 0.65), perfect ? 0.55 : 0.4, perfect ? 4 : 3);
    FX.burst(x, hy, { n: perfect ? 18 : 9, color: [c.glow, '#ffffff', c.a], speed: perfect ? 330 : 220, dir: -Math.PI / 2, spread: 1.5, grav: 420, up: 40 });
    if (perfect) { FX.flare(x, hy, '#ffffff', lw * 0.75, 0.45); FX.ring(x, hy, '#ffffff', lw * 0.5, 0.35, 2); }
    FX.pillar(x, hy, c.glow, lw * 0.85, H * 0.42, 0.38); pillar[tile.l] = 1;
    if (tile.gold) { FX.burst(x, hy, { n: 16, color: ['#ffe27a', '#fff6c2'], speed: 420, dir: -Math.PI / 2, spread: 2, grav: 300 }); FX.flare(x, hy - 20, '#ffe27a', lw * 1.1, 0.7); }
  }
  function judgeHead(tile, dt) {
    const perfect = Math.abs(dt) <= WIN_PERFECT;
    const base = (perfect ? 100 : 60) * (tile.gold ? 1.5 : 1);
    S.pts += base; addScore(base * (tile.gold ? 1.5 : 1) / 1, perfect); S.combo++; S.maxCombo = Math.max(S.maxCombo, S.combo);
    perfect ? S.perfect++ : S.good++;
    gainMeter(perfect ? 0.04 : 0.022);
    showJudge(perfect ? 'perfect' : 'good'); setCombo(S.combo);
    A.hit(tile.p, perfect, tile.l); hitFx(tile, perfect);
    if (S.combo % 25 === 0 || S.combo === 10) comboMilestone();
    if (tile.kind === 'double') {
      const mate = tiles.find((o) => o !== tile && o.pair === tile.pair);
      if (mate && mate.state !== 'wait' && mate.state !== 'miss') { S.score += 50; FX.flare((Gm.laneX(tile.l) + Gm.laneX(mate.l)) / 2, hy - 30, '#ffffff', lw * 1.1, 0.5); }
    }
    laneFlash[tile.l] = 1;
  }
  function comboMilestone() {
    A.combo(S.combo); flash = Math.max(flash, 0.6);
    for (let i = 0; i < 3; i++) setTimeout(() => FX.lantern(rand(W * 0.15, W * 0.85), hy + 10, (Math.random() * 2) | 0), i * 140);
    FX.burst(W / 2, H * 0.3, { n: 14, color: ['#ffe27a', '#ff62e8', '#35e6ff'], speed: 260, grav: 120 });
  }
  function missTile(tile) {
    tile.state = 'miss'; S.miss++; S.combo = 0; setCombo(0); showJudge('miss'); A.miss(); A.holdStop();
    shake = 1; if (S.feverOn) { S.feverLeft = Math.min(S.feverLeft, 2); }
    S.meter = S.feverOn ? S.meter : Math.max(0, S.meter - 0.18);
    FX.burst(Gm.laneX(tile.l), hy + 8, { n: 6, color: ['#7c6fb0', '#a99be0'], speed: 140, dir: Math.PI / 2, spread: 1.1, grav: 200, size: 0.8 });
  }

  /* ---------- input ---------- */
  Gm.press = function (l, perf) {
    if (state !== 'play' && state !== 'count') return;
    if (down[l] && !Gm.bot) { /* lane already held */ }
    down[l] = true; padP[l] = 1;
    const now = A.songTimeAt(perf || performance.now());
    let best = null, bd = 9;
    for (let i = lo; i < tiles.length; i++) {
      const n = tiles[i]; if (n.t - now > WIN_GOOD + 0.02) break;
      if (n.l !== l || n.state !== 'wait') continue;
      const d = Math.abs(n.t - now); if (d < bd) { bd = d; best = n; }
    }
    if (best && bd <= WIN_GOOD) {
      const dt = now - best.t; judgeHead(best, dt);
      if (best.kind === 'hold') { best.state = 'holding'; best.tickT = now; S.holds++; A.holdStart(best.p); }
      else best.state = 'hit';
    } else { A.soft(); FX.ring(Gm.laneX(l), hy, LC[l].glow, lw * 0.45, 0.3, 2); pillar[l] = Math.max(pillar[l], 0.5); }
  };
  Gm.release = function (l, perf) {
    if (!down[l]) return; down[l] = false;
    if (state !== 'play') return;
    const now = A.songTimeAt(perf || performance.now());
    for (let i = lo; i < tiles.length; i++) {
      const n = tiles[i]; if (n.l !== l || n.state !== 'holding') continue;
      if (now >= n.t + n.d - 0.22) completeHold(n); else { n.state = 'broken'; S.combo = Math.max(0, S.combo); A.holdStop(); FX.burst(Gm.laneX(l), hy, { n: 8, color: ['#8e82c8', '#b9aef0'], speed: 160, dir: -Math.PI / 2, spread: 1.2 }); }
    }
  };
  function completeHold(n) {
    n.state = 'done'; S.pts += 100; addScore(100); S.holdsOk++; gainMeter(0.03); A.holdDone(n.p);
    const x = Gm.laneX(n.l); FX.ring(x, hy, '#ffffff', lw, 0.6, 4); FX.burst(x, hy, { n: 20, color: [LC[n.l].glow, '#ffffff'], speed: 360, dir: -Math.PI / 2, spread: 1.6 }); FX.flare(x, hy, LC[n.l].glow, lw * 1.0, 0.6);
    showJudge('perfect');
  }

  /* ---------- update ---------- */
  function updateHud(dt) {
    dispScore += (S.score - dispScore) * Math.min(1, dt * 9); const v = Math.round(dispScore); if (hud.score.textContent !== String(v)) hud.score.textContent = v;
    const ratio = clamp(S.pts / S.maxPts, 0, 1); hud.fill.style.width = (ratio * 100).toFixed(2) + '%';
    MILESTONES.forEach((m, i) => {
      if (!S.ms[i] && ratio >= m) {
        S.ms[i] = true; const el = hud.ms[i]; el.classList.add('lit'); A.star(Math.min(i, 2));
        const r = el.getBoundingClientRect(), a = cv.getBoundingClientRect();
        const x = (r.left + r.width / 2 - a.left) / a.width * W, y = (r.top + r.height / 2 - a.top) / a.height * H;
        FX.burst(x, y, { n: 22, color: ['#ffe27a', '#fff6c2', '#ff9ad0'], speed: 300, grav: 100 }); FX.flare(x, y, '#ffe27a', 90, 0.8); FX.ring(x, y, '#ffe27a', 60, 0.6, 3);
      }
    });
    const C = 2 * Math.PI * 17; hud.gauge.style.strokeDashoffset = (1 - (S.feverOn ? S.feverLeft / 9 : S.meter)).toFixed(3);
  }

  Gm.update = function (dt) {
    if (!ready || !S) return;
    t += dt;
    for (let l = 0; l < 4; l++) { padP[l] = Math.max(0, padP[l] - dt * 4.2); pillar[l] = Math.max(0, pillar[l] - dt * 3.2); laneFlash[l] = Math.max(0, laneFlash[l] - dt * 3); }
    beatGlow = Math.max(0, beatGlow - dt * 3.4); shake = Math.max(0, shake - dt * 3.2); flash = Math.max(0, flash - dt * 2.2);
    if (state === 'idle' || state === 'pause') return;
    T = A.songTimeAtFrame();

    // countdown
    if (T < 0.2) {
      const c = T < -2.6 ? 3 : T < -1.6 ? 2 : T < -0.6 ? 1 : 0;
      if (c !== lastCount) { lastCount = c; showCount(c); }
    } else if (lastCount !== -1) { lastCount = -1; hud.cd.className = 'cd'; }

    // beat (bg + lane)
    const beats = chart.beats;
    while (beatIdx < beats.length && beats[beatIdx] <= T) { const down4 = beatIdx % 4 === 0; Scene.pulse(down4 ? 1.1 : 0.55); beatGlow = down4 ? 1 : 0.6; beatIdx++; }

    // bot
    if (Gm.bot) botTick();

    // hold ticks + end of hold
    for (let i = lo; i < tiles.length; i++) {
      const n = tiles[i]; if (n.t - T > LEAD + 0.5) break;
      if (n.state === 'holding') {
        if (T >= n.t + n.d) { completeHold(n); if (!Gm.bot) { /* player is still holding: ignore */ } }
        else {
          while (T - n.tickT >= 0.16) { n.tickT += 0.16; S.score += Math.round(14 * (S.feverOn ? 2 : 1)); gainMeter(0.004); pillar[n.l] = Math.max(pillar[n.l], 0.7); FX.burst(Gm.laneX(n.l), hy, { n: 3, color: [LC[n.l].glow, '#fff'], speed: 160, dir: -Math.PI / 2, spread: 0.9, grav: 200, size: 0.8 }); }
          if (!down[n.l] && !Gm.bot) { n.state = 'broken'; A.holdStop(); }
        }
      } else if (n.state === 'wait' && T > n.t + WIN_GOOD) missTile(n);
    }
    while (lo < tiles.length && tiles[lo].t + tiles[lo].d < T - 0.9) lo++;

    // fever
    if (S.feverOn) {
      S.feverLeft -= dt;
      if (Math.random() < dt * 22) FX.burst(rand(0, W), H * 0.85, { n: 1, color: ['#ffe27a', '#ff62e8', '#35e6ff'][(Math.random() * 3) | 0], speed: 60, dir: -Math.PI / 2, spread: 0.4, grav: -120, size: 1.2, life: 2 });
      if (S.feverLeft <= 0) { S.feverOn = false; S.meter = 0; Scene.setFever(0); hud.screen.classList.remove('fever'); hud.gaugeBox.classList.remove('full'); A.whoosh(-1); }
    }
    // gold note sparkle
    for (let i = lo; i < tiles.length && tiles[i].t - T < LEAD; i++) {
      const n = tiles[i]; if (n.gold && n.state === 'wait' && Math.random() < dt * 9) { const y = hy - (n.t - T) * sp; FX.burst(Gm.laneX(n.l) + rand(-lw * 0.35, lw * 0.35), y + rand(-tapH * 0.4, tapH * 0.4), { n: 1, color: '#ffe27a', speed: 30, grav: 40, size: 0.9, life: 1.2 }); }
    }
    updateHud(dt);

    // end of song
    if (!finished && T >= endAt) { finished = true; finish(); }
  };

  function showCount(c) {
    const el = hud.cd; el.className = 'cd'; void el.offsetWidth;
    if (c === 0) { el.textContent = 'GO!'; el.className = 'cd go'; A.count(true); }
    else { el.textContent = c; el.className = 'cd n'; A.count(false); }
  }

  function botTick() {
    for (let i = lo; i < tiles.length; i++) {
      const n = tiles[i]; if (n.t - T > 0.05) break;
      if (n.state === 'wait') {
        if (!n.bj) n.bj = (Math.random() < 0.9 ? rand(-0.03, 0.03) : rand(-0.1, 0.1)) + (Math.random() < 0.012 ? 1 : 0);
        if (T >= n.t + n.bj && n.bj < 0.5) { const l = n.l; padP[l] = 1; down[l] = true; Gm.press(l, performance.now() - (T - n.t - n.bj) * 1000); if (n.kind !== 'hold') setTimeout(() => { down[l] = false; }, 60); }
      }
    }
  }

  function finish() {
    A.holdStop();
    const ratio = clamp(S.pts / S.maxPts, 0, 1);
    const stars = ratio >= 0.85 ? 3 : ratio >= 0.65 ? 2 : ratio >= 0.4 ? 1 : 0;
    const rank = ratio >= 0.95 ? 'S' : ratio >= 0.85 ? 'A' : ratio >= 0.7 ? 'B' : ratio >= 0.5 ? 'C' : 'D';
    const total = tiles.length;
    const res = { level: levelKey, score: Math.round(S.score), perfect: S.perfect, good: S.good, miss: S.miss, maxCombo: S.maxCombo, ratio, stars, crown: ratio >= 0.96, rank, total, accuracy: total ? (S.perfect + S.good * 0.6) / total : 0 };
    hud.banner.classList.remove('on'); hud.cd.textContent = 'COMPLETE'; hud.cd.className = 'cd done';
    FX.confetti(W / 2, H * 0.55, 30);
    state = 'end';
    endTimer = setTimeout(() => { Gm.onFinish && Gm.onFinish(res); }, 1500);
  }
  Gm.debugFinish = (res) => Gm.onFinish && Gm.onFinish(res);

  /* ---------- DRAW ---------- */
  function field(dt) {
    const fv = S.feverOn ? 1 : 0;
    let gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, 'rgba(8,4,34,.58)'); gr.addColorStop(0.72, 'rgba(10,5,42,.36)'); gr.addColorStop(1, 'rgba(8,4,34,.55)');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    for (let l = 0; l < 4; l++) {                                    // each lane gets a faint tint of its own color
      const c = LC[l], lg = g.createLinearGradient(0, 0, 0, H);
      lg.addColorStop(0, rgb(hex(c.glow), 0)); lg.addColorStop(0.7, rgb(hex(c.glow), 0.07 + laneFlash[l] * 0.12 + fv * 0.05)); lg.addColorStop(1, rgb(hex(c.glow), 0.02));
      g.fillStyle = lg; g.fillRect(l * lw, 0, lw, H);
    }
    // light streaks running down (sense of speed)
    g.globalCompositeOperation = 'lighter';
    for (const s of streaks) {
      s.y += s.v * dt * (0.6 + fv * 0.6); if (s.y > 1.1) { s.y = -0.1; s.l = (Math.random() * 4) | 0; s.x = Math.random(); }
      const x = s.l * lw + lw * (0.15 + s.x * 0.7), y = s.y * H, lg = g.createLinearGradient(0, y - s.len, 0, y);
      lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(1, rgb(hex(LC[s.l].glow), s.a * (1 + fv)));
      g.fillStyle = lg; g.fillRect(x, y - s.len, 1.4, s.len);
    }
    // lane dividers
    for (let i = 0; i <= 4; i++) {
      const x = i * lw, a = 0.16 + beatGlow * 0.22 + fv * 0.15;
      const lg = g.createLinearGradient(0, 0, 0, H);
      lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(0.55, `rgba(214,200,255,${a * 0.6})`); lg.addColorStop(0.8, `rgba(255,255,255,${a})`); lg.addColorStop(1, 'rgba(255,255,255,.05)');
      g.fillStyle = lg; g.fillRect(x - 0.75, 0, 1.5, H);
      if (i > 0 && i < 4) { const w2 = g.createLinearGradient(x - 8, 0, x + 8, 0); w2.addColorStop(0, 'rgba(160,140,255,0)'); w2.addColorStop(0.5, `rgba(180,160,255,${0.07 + beatGlow * 0.12})`); w2.addColorStop(1, 'rgba(160,140,255,0)'); g.fillStyle = w2; g.fillRect(x - 8, hy - H * 0.5, 16, H * 0.5 + 40); }
    }
    // hit line: multicolor light band
    const bh = 54, bar = g.createLinearGradient(0, hy - bh, 0, hy + bh);
    bar.addColorStop(0, 'rgba(255,255,255,0)'); bar.addColorStop(0.5, `rgba(255,255,255,${0.1 + beatGlow * 0.1})`); bar.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = bar; g.fillRect(0, hy - bh, W, bh * 2);
    for (let l = 0; l < 4; l++) {
      const c = LC[l], hg = g.createLinearGradient(l * lw, 0, (l + 1) * lw, 0);
      hg.addColorStop(0, rgb(hex(c.glow), 0.0)); hg.addColorStop(0.5, rgb(hex(c.glow), 0.85 + laneFlash[l] * 0.15)); hg.addColorStop(1, rgb(hex(c.glow), 0));
      g.fillStyle = hg; g.fillRect(l * lw, hy - 1.5, lw, 3);
    }
    g.globalCompositeOperation = 'source-over';
  }

  function pads(only) {
    g.globalCompositeOperation = 'lighter';
    for (let l = 0; l < 4; l++) {
      if (only != null && l !== only) continue;
      const c = LC[l], x = Gm.laneX(l), R = lw * 0.335 * (1 + padP[l] * 0.14 + beatGlow * 0.03), p = padP[l];
      // light pillar on hit
      if (pillar[l] > 0.01) {
        const pg = g.createLinearGradient(0, hy, 0, hy - H * 0.5);
        pg.addColorStop(0, rgb(hex(c.glow), 0.5 * pillar[l])); pg.addColorStop(1, rgb(hex(c.glow), 0));
        g.fillStyle = pg; g.fillRect(l * lw + 3, hy - H * 0.5, lw - 6, H * 0.5);
      }
      const rg = g.createRadialGradient(x, hy, 0, x, hy, R * 1.5);
      rg.addColorStop(0, rgb(hex(c.glow), 0.18 + p * 0.5)); rg.addColorStop(0.6, rgb(hex(c.glow), 0.08 + p * 0.2)); rg.addColorStop(1, rgb(hex(c.glow), 0));
      g.fillStyle = rg; g.beginPath(); g.arc(x, hy, R * 1.5, 0, TAU); g.fill();
      g.strokeStyle = rgb(hex(lighten(hex(c.glow), 0.35).map(Math.round).reduce((s, n) => s + n.toString(16).padStart(2, '0'), '#')), 0.55 + p * 0.45);
      g.lineWidth = 2.4 + p * 1.5; g.beginPath(); g.arc(x, hy, R, 0, TAU); g.stroke();
      g.strokeStyle = rgb(hex(c.glow), 0.25 + p * 0.3); g.lineWidth = 1; g.beginPath(); g.arc(x, hy, R * 0.72, 0, TAU); g.stroke();
      // small diamond at the center
      const d = R * 0.2 * (1 + p * 0.4); g.fillStyle = `rgba(255,255,255,${0.35 + p * 0.5})`;
      g.beginPath(); g.moveTo(x, hy - d * 1.3); g.lineTo(x + d, hy); g.lineTo(x, hy + d * 1.3); g.lineTo(x - d, hy); g.closePath(); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
  }

  function glassTile(x, y, w, h, c, o) {
    const r = Math.min(w * 0.17, h * 0.42), al = o.alpha == null ? 1 : o.alpha;
    g.save(); g.globalAlpha = al;
    // outer halo
    g.globalCompositeOperation = 'lighter';
    for (const [lwid, a] of [[14, 0.06], [8, 0.1], [3.5, 0.2]]) { g.strokeStyle = rgb(hex(c.glow), a * (o.glowMul || 1)); g.lineWidth = lwid; rr(g, x, y, w, h, r); g.stroke(); }
    g.globalCompositeOperation = 'source-over';
    // body
    let gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, c.a); gr.addColorStop(1, c.b);
    g.fillStyle = gr; rr(g, x, y, w, h, r); g.fill();
    // translucent dark core
    g.save(); rr(g, x, y, w, h, r); g.clip();
    gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, rgb(hex(c.b), 0.0)); gr.addColorStop(0.55, rgb(hex(c.b), 0.55)); gr.addColorStop(1, rgb(hex(c.b), 0.15));
    g.fillStyle = gr; rr(g, x + w * 0.07, y + h * 0.1, w * 0.86, h * 0.84, r * 0.75); g.fill();
    // diagonal light streak
    const dg = g.createLinearGradient(x, y, x + w, y + h * 0.9);
    dg.addColorStop(0, 'rgba(255,255,255,.0)'); dg.addColorStop(0.18, 'rgba(255,255,255,.34)'); dg.addColorStop(0.3, 'rgba(255,255,255,0)');
    g.fillStyle = dg; g.fillRect(x, y, w, h);
    // gloss on the upper half
    const gl = g.createLinearGradient(0, y, 0, y + h * 0.5); gl.addColorStop(0, 'rgba(255,255,255,.7)'); gl.addColorStop(1, 'rgba(255,255,255,.04)');
    g.fillStyle = gl; rr(g, x + w * 0.05, y + h * 0.05, w * 0.9, Math.min(h * 0.4, tapH * 0.42), r * 0.8); g.fill();
    g.restore();
    // border
    const eg = g.createLinearGradient(0, y, 0, y + h); eg.addColorStop(0, 'rgba(255,255,255,.95)'); eg.addColorStop(1, rgb(hex(c.a), 0.6));
    g.strokeStyle = eg; g.lineWidth = 1.8; rr(g, x, y, w, h, r); g.stroke();
    g.restore();
  }

  function drawTiles() {
    const tw = lw * 0.9;
    // draw from far to near
    for (let i = tiles.length - 1; i >= lo; i--) {
      const n = tiles[i]; const dtn = n.t - T; if (dtn > LEAD + 0.3) continue;
      if (n.state === 'hit' || n.state === 'done') continue;
      const x = n.l * lw + (lw - tw) / 2, c = n.gold ? GOLD : LC[n.l];
      const dead = n.state === 'miss' || n.state === 'broken';
      const col = dead ? { a: '#8f86b4', b: '#4a4278', glow: '#6a5fa0' } : c;
      if (n.kind === 'hold') drawHold(n, x, tw, col, dead);
      else {
        const yc = hy - dtn * sp, y = yc - tapH / 2;
        if (y > H + 20) continue;
        glassTile(x, y, tw, tapH, col, { alpha: dead ? 0.5 : 1 });
        if (!dead) emblem(x + tw / 2, yc, tapH * 0.2, n);
        if (n.kind === 'double' && !n.second) {                       // bridge joining the 2 tiles of a double note
          const mate = tiles.find((o) => o.pair === n.pair && o !== n);
          if (mate) { const x2 = mate.l * lw + lw / 2, x1 = n.l * lw + lw / 2, a = Math.min(x1, x2), b = Math.max(x1, x2);
            g.globalCompositeOperation = 'lighter'; const bg = g.createLinearGradient(a, 0, b, 0); bg.addColorStop(0, rgb(hex(LC[Math.min(n.l, mate.l)].glow), 0.9)); bg.addColorStop(1, rgb(hex(LC[Math.max(n.l, mate.l)].glow), 0.9));
            g.fillStyle = bg; g.fillRect(a, yc - 3, b - a, 6); g.fillStyle = 'rgba(255,255,255,.8)'; g.fillRect(a, yc - 1, b - a, 2); g.globalCompositeOperation = 'source-over'; }
        }
      }
    }
  }
  function emblem(cx, cy, r, n) {
    g.save(); g.translate(cx, cy);
    if (n.gold) {
      const pulse = 1 + 0.08 * Math.sin(t * 6);
      g.globalCompositeOperation = 'lighter'; g.drawImage(glow('#ffd35a', 64), -r * 3.2, -r * 3.2, r * 6.4, r * 6.4); g.globalCompositeOperation = 'source-over';
      starPath(g, 0, 0, r * 1.45 * pulse, r * 0.62 * pulse); g.fillStyle = '#fff'; g.shadowColor = '#ff9a1f'; g.shadowBlur = 8; g.fill(); g.shadowBlur = 0;
    } else {
      g.globalCompositeOperation = 'lighter';
      g.drawImage(sparkle('#ffffff', 48), -r * 1.5, -r * 1.5, r * 3, r * 3);
    }
    g.restore();
  }

  function drawHold(n, x, tw, col, dead) {
    const holding = n.state === 'holding';
    const yTop = hy - (n.t + n.d - T) * sp - tapH * 0.5;
    let yBot = hy - (n.t - T) * sp + tapH * 0.5;
    if (holding) yBot = Math.min(yBot, hy + tapH * 0.5);
    const h = yBot - yTop; if (h < 6 || yTop > H) return;
    const al = dead ? 0.5 : 1, r = tw * 0.2;
    g.save(); g.globalAlpha = al;
    g.globalCompositeOperation = 'lighter';
    for (const [lwid, a] of [[16, 0.05], [9, 0.09], [4, holding ? 0.34 : 0.18]]) { g.strokeStyle = rgb(hex(col.glow), a); g.lineWidth = lwid; rr(g, x, yTop, tw, h, r); g.stroke(); }
    g.globalCompositeOperation = 'source-over';
    let gr = g.createLinearGradient(0, yTop, 0, yBot); gr.addColorStop(0, col.a); gr.addColorStop(0.5, col.b); gr.addColorStop(1, col.a);
    g.fillStyle = gr; rr(g, x, yTop, tw, h, r); g.fill();
    g.save(); rr(g, x, yTop, tw, h, r); g.clip();
    // energy channel inside
    const cw = tw * 0.46, cx = x + (tw - cw) / 2;
    gr = g.createLinearGradient(cx, 0, cx + cw, 0); gr.addColorStop(0, rgb(hex(col.b), 0.0)); gr.addColorStop(0.5, rgba(holding ? '#ffffff' : col.a, holding ? 0.8 : 0.4)); gr.addColorStop(1, rgb(hex(col.b), 0.0));
    g.fillStyle = gr; g.fillRect(cx, yTop, cw, h);
    // chevrons flowing toward the pad
    g.strokeStyle = rgba('#ffffff', holding ? 0.9 : 0.5); g.lineWidth = 2.4; g.lineCap = 'round'; g.lineJoin = 'round';
    const gap = 54, off = ((t * (holding ? 240 : 130)) % gap);
    for (let y = yTop - gap + off; y < yBot; y += gap) { if (y < yTop - 8) continue; g.beginPath(); g.moveTo(x + tw / 2 - tw * 0.16, y); g.lineTo(x + tw / 2, y + tw * 0.14); g.lineTo(x + tw / 2 + tw * 0.16, y); g.stroke(); }
    // light edge on the left
    const sg = g.createLinearGradient(x, 0, x + tw, 0); sg.addColorStop(0, 'rgba(255,255,255,.5)'); sg.addColorStop(0.18, 'rgba(255,255,255,0)'); sg.addColorStop(0.9, 'rgba(255,255,255,0)'); sg.addColorStop(1, 'rgba(255,255,255,.18)');
    g.fillStyle = sg; g.fillRect(x, yTop, tw, h);
    if (holding) { g.fillStyle = `rgba(255,255,255,${0.14 + 0.1 * Math.sin(t * 18)})`; g.fillRect(x, yTop, tw, h); }
    g.restore();
    // head cap (bottom) – glowing orb
    if (!holding && !dead) { g.globalCompositeOperation = 'lighter'; g.drawImage(glow(col.glow, 64), x + tw / 2 - tw * 0.5, yBot - tw * 0.5 - tapH * 0.35, tw, tw); g.globalCompositeOperation = 'source-over'; }
    // gloss + border
    const eg = g.createLinearGradient(0, yTop, 0, yBot); eg.addColorStop(0, 'rgba(255,255,255,.95)'); eg.addColorStop(1, rgb(hex(col.a), 0.7));
    g.strokeStyle = eg; g.lineWidth = 1.8; rr(g, x, yTop, tw, h, r); g.stroke();
    // top: end marker
    g.fillStyle = 'rgba(255,255,255,.9)'; rr(g, x + tw * 0.28, yTop + 6, tw * 0.44, 4, 2); g.fill();
    g.restore();
    if (holding) { g.globalCompositeOperation = 'lighter'; const gl2 = glow(col.glow, 96), s = tw * 2; g.globalAlpha = 0.9; g.drawImage(gl2, x + tw / 2 - s / 2, hy - s / 2, s, s); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; }
  }
  const rgba = (h, a) => rgb(hex(h), a);

  Gm.draw = function (dt) {
    if (!S) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    g.save();
    if (shake > 0.01) g.translate(rand(-1, 1) * shake * 5, rand(-1, 1) * shake * 4);
    field(dt); pads(); drawTiles();
    g.restore();
    if (flash > 0.01) { g.fillStyle = `rgba(255,255,255,${flash * 0.16})`; g.fillRect(0, 0, W, H); }
  };

  /* ---------- sprite export: renders the real tile / hold / pad art to a transparent canvas ----------
   * Used by tools/export_sprites.js. Draws at design size (88 x 74 tile) x `scale`, plus a margin for the halo.
   * kind: 'tile' {lane|gold|dead}  ·  'hold' {lane|gold|dead, h, active}  ·  'pad' {lane, pressed} */
  Gm.exportSprite = function (kind, o) {
    o = o || {};
    const sc = o.scale || 4, M = o.margin == null ? 26 : o.margin, tw = 88;
    const keep = { g, tapH, hy, sp, T, t, lw, H, W, ph: padP.slice(), bg: beatGlow, pl: pillar.slice() };
    const make = (w, h) => {
      const c = document.createElement('canvas'); c.width = Math.ceil((w + M * 2) * sc); c.height = Math.ceil((h + M * 2) * sc);
      const x = c.getContext('2d'); x.scale(sc, sc); x.translate(M, M); return [c, x];
    };
    const col = o.gold ? GOLD : o.dead ? { a: '#8f86b4', b: '#4a4278', glow: '#6a5fa0' } : LC[o.lane || 0];
    let out;
    try {
      tapH = 74; t = 0; T = 0; sp = 100; beatGlow = 0;
      if (kind === 'tile') {
        const [c, x] = make(tw, tapH); g = x; out = c;
        glassTile(0, 0, tw, tapH, col, { alpha: o.dead ? 0.5 : 1 });
        if (!o.dead) emblem(tw / 2, tapH / 2, tapH * 0.2, { gold: !!o.gold });
      } else if (kind === 'hold') {
        const h = o.h || 300, nd = (h - tapH) / sp;
        const [c, x] = make(tw, h); g = x; out = c; hy = nd * sp + tapH / 2;
        drawHold({ t: 0, d: nd, state: o.active ? 'holding' : 'wait' }, 0, tw, col, !!o.dead);
      } else if (kind === 'pad') {
        lw = 97; hy = lw / 2; H = lw; W = lw * 4;
        padP.fill(0); pillar.fill(0); if (o.pressed) padP[o.lane || 0] = 1;
        const [c, x] = make(lw, lw); g = x; out = c;
        x.translate(-(o.lane || 0) * lw, 0); pads(o.lane || 0);
      }
    } finally {
      g = keep.g; tapH = keep.tapH; hy = keep.hy; sp = keep.sp; T = keep.T; t = keep.t; lw = keep.lw; H = keep.H; W = keep.W;
      for (let i = 0; i < 4; i++) { padP[i] = keep.ph[i]; pillar[i] = keep.pl[i]; } beatGlow = keep.bg;
    }
    return out;
  };

  /* info for the UI */
  Gm.getChartLevel = () => levelKey;
  Gm.T = () => T;
})();

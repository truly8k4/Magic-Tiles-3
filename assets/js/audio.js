/* =============================================================================
 * Cloud Tiles – audio.js
 *  - Home music: a LIGHT "slowed + reverb" loop. The slowed hook (0.86x tempo, ORIGINAL PITCH) is
 *    time-stretched offline with Rubber Band (assets/music/lobby.mp3), so it is not pitched down.
 *    A short generated reverb is added with no feedback delay, so there is no ringing.
 *  - In-game playback uses the sample-accurate audio clock (ctx.currentTime) so notes stay in sync.
 *  - All SFX are synthesized in code (glass bells on the melody's own pitch, whoosh, risers...).
 * ========================================================================== */
(function () {
  const A = (MT.Audio = {});
  let ctx, master, comp, sfxBus, convolver, revSend, revWet, analyser;
  let buf = null, lobbyBuf = null, lobby = null, song = null, holdVoice = null;
  let fCtx = 0, fPerf = 0, lat = 0;
  const LOBBY_XFADE = 1.6;      // seconds of crossfade between two loop passes
  A.offset = +(localStorage.getItem('mt_off') || 0);
  A.volume = 1;

  /* ---------- init ---------- */
  function makeIR(sec) {
    // "Light" reverb: short tail that darkens over time, 22 ms pre-delay, unit-energy normalised
    const sr = ctx.sampleRate, n = Math.floor(sec * sr), ir = ctx.createBuffer(2, n, sr), pre = Math.floor(0.022 * sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch); let lp = 0, e = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr, k = 0.62 * Math.exp(-t * 1.6) + 0.07;
        lp += ((Math.random() * 2 - 1) - lp) * k;
        const v = i < pre ? 0 : lp * Math.exp(-t * (6.9 / sec)) * (1 - Math.exp(-(t - 0.022) * 55));
        d[i] = v; e += v * v;
      }
      const norm = 1 / Math.sqrt(e);
      for (let i = 0; i < n; i++) d[i] *= norm;
    }
    return ir;
  }

  A.init = async function () {
    if (ctx) { if (ctx.state === 'suspended') await ctx.resume(); return; }
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    master = ctx.createGain(); master.gain.value = 0.92;
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 20; comp.ratio.value = 3; comp.attack.value = 0.004; comp.release.value = 0.22;
    master.connect(comp); comp.connect(ctx.destination);
    convolver = ctx.createConvolver(); convolver.buffer = makeIR(1.9);
    revSend = ctx.createGain(); revSend.gain.value = 1;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 220;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 6200;
    revWet = ctx.createGain(); revWet.gain.value = 0.9;
    revSend.connect(hp); hp.connect(convolver); convolver.connect(lp); lp.connect(revWet); revWet.connect(master);
    sfxBus = ctx.createGain(); sfxBus.gain.value = 0.9; sfxBus.connect(master);
    analyser = ctx.createAnalyser(); analyser.fftSize = 128; analyser.smoothingTimeConstant = 0.78;
    lat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    A.ctx = ctx;
  };

  A.loadSong = async function () {
    if (buf) return buf;
    let ab;
    if (window.SONG_B64) {
      const b = atob(window.SONG_B64), u = new Uint8Array(b.length);
      for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
      ab = u.buffer;
    } else {
      ab = await (await fetch('assets/music/song.mp3')).arrayBuffer();
    }
    buf = await ctx.decodeAudioData(ab);
    return buf;
  };
  /* pre-stretched lobby loop (0.86x tempo, same pitch) */
  A.loadLobby = async function () {
    if (lobbyBuf) return lobbyBuf;
    try {
      let ab;
      if (window.LOBBY_B64) {
        const b = atob(window.LOBBY_B64), u = new Uint8Array(b.length);
        for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
        ab = u.buffer;
      } else {
        ab = await (await fetch('assets/music/lobby.mp3')).arrayBuffer();
      }
      lobbyBuf = await ctx.decodeAudioData(ab);
    } catch (e) { console.warn('lobby loop unavailable', e); }
    return lobbyBuf;
  };
  A.duration = () => (buf ? buf.duration : 0);
  A.ready = () => !!buf;

  /* every frame: snapshot (ctx time, perf time) to convert a touch event's timestamp -> song time */
  A.frame = function () { if (ctx) { fCtx = ctx.currentTime; fPerf = performance.now(); lat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0); } };

  /* ---------- Home music (slowed + light reverb) ---------- */
  A.startLobby = function (hook, vol = 0.9) {
    if (!lobbyBuf || lobby) { if (lobby) A.duckLobby(vol, 0.8); return; }
    const bus = ctx.createGain(); bus.gain.value = 0;
    const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 7400; tone.Q.value = 0.4;
    const warm = ctx.createBiquadFilter(); warm.type = 'lowshelf'; warm.frequency.value = 220; warm.gain.value = 2.5;
    const dry = ctx.createGain(); dry.gain.value = 1;
    const send = ctx.createGain(); send.gain.value = 0.30;               // reverb amount: light
    bus.connect(warm); warm.connect(tone); tone.connect(dry); dry.connect(analyser); analyser.connect(master); tone.connect(send); send.connect(revSend);
    lobby = { bus, hook, timer: 0, segs: [], vol };
    bus.gain.setTargetAtTime(vol, ctx.currentTime, 0.9);
    const len = lobbyBuf.duration;
    const seg = (when) => {
      if (!lobby) return;
      const src = ctx.createBufferSource(), env = ctx.createGain();
      src.buffer = lobbyBuf;                                           // already slowed, pitch untouched
      env.gain.setValueAtTime(0.0001, when); env.gain.linearRampToValueAtTime(1, when + LOBBY_XFADE);
      env.gain.setValueAtTime(1, when + len - LOBBY_XFADE); env.gain.linearRampToValueAtTime(0.0001, when + len);
      src.connect(env); env.connect(bus); src.start(when, 0); src.stop(when + len + 0.1);
      lobby.segs.push(src);
      const next = when + len - LOBBY_XFADE;
      lobby.timer = setTimeout(() => seg(next), Math.max(50, (next - ctx.currentTime - 0.5) * 1000));
    };
    seg(ctx.currentTime + 0.05);
  };
  A.duckLobby = function (v, tc = 0.4) { if (lobby) { lobby.vol = v; lobby.bus.gain.setTargetAtTime(v, ctx.currentTime, tc); } };
  A.stopLobby = function (fade = 0.5) {
    if (!lobby) return;
    const L = lobby; lobby = null; clearTimeout(L.timer);
    L.bus.gain.cancelScheduledValues(ctx.currentTime); L.bus.gain.setTargetAtTime(0, ctx.currentTime, fade / 3);
    setTimeout(() => { L.segs.forEach((s) => { try { s.stop(); } catch (e) {} }); try { L.bus.disconnect(); } catch (e) {} }, fade * 1000 + 300);
  };
  A.lobbyOn = () => !!lobby;
  A.spectrum = function (arr) { if (analyser) analyser.getByteFrequencyData(arr); };

  /* ---------- song playback during play ---------- */
  A.songStart = function (delay = 3.6) {
    A.songStop();
    const src = ctx.createBufferSource(), gain = ctx.createGain();
    src.buffer = buf; gain.gain.value = 0.95; src.connect(gain); gain.connect(master);
    const at = ctx.currentTime + delay; src.start(at);
    song = { src, gain, at };
    return at;
  };
  A.songStop = function () { if (song) { try { song.src.stop(); } catch (e) {} try { song.gain.disconnect(); } catch (e) {} song = null; } };
  A.songDuck = function (v, tc = 0.03) { if (song) song.gain.gain.setTargetAtTime(v, ctx.currentTime, tc); };
  A.songTimeAtFrame = () => (song ? fCtx - lat - song.at + A.offset : -9);
  A.songTimeAt = (perfMs) => (song ? fCtx - lat - song.at + A.offset + (perfMs - fPerf) / 1000 : -9);
  A.suspend = () => ctx && ctx.suspend();
  A.resume = () => ctx && ctx.resume();
  A.setOffset = (v) => { A.offset = v; try { localStorage.setItem('mt_off', v); } catch (e) {} };

  /* ---------- synthesized SFX ---------- */
  const now = () => ctx.currentTime;
  function tone({ f, f2, type = 'sine', dur = 0.3, vol = 0.1, att = 0.004, send = 0.2, when = 0, bus = sfxBus, q }) {
    const t = now() + when, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + att); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(sfxBus);
    if (send) { const s = ctx.createGain(); s.gain.value = send; g.connect(s); s.connect(revSend); }
    o.start(t); o.stop(t + dur + 0.05);
  }
  function noise({ dur = 0.2, vol = 0.1, hp = 800, lp = 8000, f2, send = 0.3, when = 0, att = 0.01 }) {
    const t = now() + when, n = Math.floor(ctx.sampleRate * dur), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const s = ctx.createBufferSource(); s.buffer = b;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.9; f.frequency.setValueAtTime(hp, t); if (f2) f.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + att); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(sfxBus);
    if (send) { const r = ctx.createGain(); r.gain.value = send; g.connect(r); r.connect(revSend); }
    s.start(t);
  }
  const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
  function bellFreq(midi) { let f = hz(midi); while (f < 520) f *= 2; while (f > 1250) f /= 2; return f; }

  /* glass bell: hits the melody's exact pitch -> the player feels like they're "playing" the song */
  A.hit = function (midi, perfect, lane) {
    if (!ctx) return;
    const f = bellFreq(midi || 60 + lane * 2), v = perfect ? 0.1 : 0.06;
    tone({ f, type: 'sine', dur: perfect ? 0.55 : 0.32, vol: v, send: perfect ? 0.45 : 0.25 });
    tone({ f: f * 2.01, type: 'sine', dur: 0.25, vol: v * 0.38, send: 0.3 });
    if (perfect) tone({ f: f * 3.99, type: 'triangle', dur: 0.14, vol: v * 0.16, send: 0.4 });
    noise({ dur: 0.04, vol: perfect ? 0.05 : 0.03, hp: 5200, f2: 3000, send: 0.1 });
  };
  A.miss = function () {
    if (!ctx) return;
    tone({ f: 150, f2: 62, type: 'sine', dur: 0.28, vol: 0.14, send: 0.1 });
    noise({ dur: 0.18, vol: 0.05, hp: 500, f2: 150, send: 0.05 });
    A.songDuck(0.55); setTimeout(() => A.songDuck(0.95, 0.12), 140);
  };
  A.ui = function (up = true) { if (!ctx) return; tone({ f: up ? 760 : 560, f2: up ? 1140 : 420, type: 'sine', dur: 0.09, vol: 0.06, send: 0.15 }); };
  A.soft = function () { if (!ctx) return; tone({ f: 980, type: 'sine', dur: 0.07, vol: 0.035, send: 0.1 }); };
  A.whoosh = function (dir = 1) {
    if (!ctx) return;
    noise({ dur: 0.7, vol: 0.12, hp: dir > 0 ? 260 : 3200, f2: dir > 0 ? 3600 : 260, send: 0.5, att: 0.2 });
    tone({ f: dir > 0 ? 220 : 660, f2: dir > 0 ? 660 : 220, type: 'sine', dur: 0.6, vol: 0.04, send: 0.4 });
  };
  A.count = function (go) {
    if (!ctx) return;
    if (go) { [72, 79, 84].forEach((m, i) => tone({ f: hz(m + 12), type: 'sine', dur: 0.7, vol: 0.09, send: 0.4, when: i * 0.02 })); }
    else tone({ f: 660, type: 'triangle', dur: 0.2, vol: 0.08, send: 0.3 });
  };
  A.star = function (i) {
    if (!ctx) return;
    const m = [72, 76, 79][i] || 84;
    tone({ f: hz(m + 12), type: 'sine', dur: 1.2, vol: 0.1, send: 0.7 }); tone({ f: hz(m + 24), type: 'sine', dur: 0.8, vol: 0.04, send: 0.7 });
    tone({ f: hz(m), type: 'triangle', dur: 0.9, vol: 0.05, send: 0.5 });
    noise({ dur: 0.9, vol: 0.05, hp: 6000, f2: 9000, send: 0.8, att: 0.05 });
  };
  A.rank = function () { if (!ctx) return; [60, 64, 67, 72].forEach((m, i) => tone({ f: hz(m + 12), type: 'sine', dur: 1.6, vol: 0.07, send: 0.8, when: i * 0.07 })); tone({ f: hz(48), type: 'triangle', dur: 1.5, vol: 0.12, send: 0.4 }); };
  A.tick = function (k = 0) { if (!ctx) return; tone({ f: 900 + k * 500, type: 'triangle', dur: 0.04, vol: 0.03, send: 0.05 }); };
  A.fever = function () {
    if (!ctx) return;
    noise({ dur: 0.9, vol: 0.14, hp: 300, f2: 7000, send: 0.6, att: 0.5 });
    tone({ f: 180, f2: 1400, type: 'sawtooth', dur: 0.9, vol: 0.035, att: 0.6, send: 0.5 });
    [76, 83, 88].forEach((m, i) => tone({ f: hz(m), type: 'sine', dur: 1.2, vol: 0.05, send: 0.7, when: 0.8 + i * 0.05 }));
  };
  A.combo = function (n) {
    if (!ctx) return;
    const base = n >= 100 ? 79 : n >= 50 ? 76 : 72;
    [0, 4, 7, 12].forEach((d, i) => tone({ f: hz(base + d + 12), type: 'sine', dur: 0.7, vol: 0.06, send: 0.6, when: i * 0.05 }));
  };
  A.holdStart = function (midi) {
    if (!ctx) return; A.holdStop();
    const t = now(), f = bellFreq(midi) / 2, g = ctx.createGain(), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05, t + 0.08);
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(); o1.type = 'triangle'; o2.type = 'sine'; o1.frequency.value = f; o2.frequency.value = f * 1.005;
    o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(sfxBus); const s = ctx.createGain(); s.gain.value = 0.4; g.connect(s); s.connect(revSend);
    o1.start(t); o2.start(t); holdVoice = { o1, o2, g };
  };
  A.holdStop = function () {
    if (!holdVoice || !ctx) return; const { o1, o2, g } = holdVoice, t = now(); holdVoice = null;
    g.gain.cancelScheduledValues(t); g.gain.setTargetAtTime(0.0001, t, 0.06); o1.stop(t + 0.4); o2.stop(t + 0.4);
  };
  A.holdDone = function (midi) { A.holdStop(); if (!ctx) return; const f = bellFreq(midi) * 2; tone({ f, type: 'sine', dur: 0.7, vol: 0.08, send: 0.6 }); tone({ f: f * 1.5, type: 'sine', dur: 0.6, vol: 0.04, send: 0.6 }); };
})();

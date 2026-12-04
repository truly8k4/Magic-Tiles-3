/* =============================================================================
 * Cloud Tiles – ui.js
 * Home screen (hero + song list), Result (stars, rank, score count-up), Pause,
 * "iris" transitions and toast. All text is DOM, so it always stays sharp.
 * ========================================================================== */
(function () {
  const { $, $$, clamp, ease, hex, rgb } = MT;
  const A = MT.Audio, Scene = MT.Scene, FX = MT.FX, Game = MT.Game, Art = MT.Art;
  const UI = (MT.UI = {});

  /* ----- song data (only the first song has real music – the rest are UI mocks) ----- */
  const SONGS = [
    { id: 'may',  key: 'may',  title: 'We Are Clouds in the Sky', artist: 'Original · demo', diff: 'normal',  dl: 'Normal',  tag: 'hot', g: 'pop',  play: true,  acc: ['#ff62e8', '#7a5cff'] },
    { id: 'co',   key: 'co',   title: 'Heron Drifting Home', artist: 'Countryside Lofi',    diff: 'easy',    dl: 'Easy',     tag: 'new', g: 'folk', play: false, acc: ['#3ff0c0', '#2aa8ff'] },
    { id: 'do',   key: 'do',   title: 'Old Ferry Landing',   artist: 'Riverside Band',      diff: 'hard',    dl: 'Hard',    tag: '',    g: 'folk', play: false, acc: ['#ff9a5c', '#ff4f9a'] },
    { id: 'dieu', key: 'dieu', title: 'Childhood Kite',      artist: 'Wind & Sun',          diff: 'easy',    dl: 'Easy',     tag: '',    g: 'pop',  play: false, acc: ['#ffd23f', '#ff6ab8'] },
    { id: 'sao',  key: 'sao',  title: 'Free Star Night',     artist: 'Moonlight Duo',       diff: 'extreme', dl: 'Extreme', tag: 'vip', g: 'pop',  play: false, acc: ['#9a8cff', '#35e6ff'] },
    { id: 'mua',  key: 'mua',  title: 'Rain on Clay Roofs',  artist: 'Chill Village',       diff: 'normal',  dl: 'Normal',    tag: '',    g: 'lofi', play: false, acc: ['#5ae0ff', '#7a9cff'] },
  ];
  const LEVEL_VN = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };
  UI.songs = SONGS;

  /* ----- save scores ----- */
  let save = { best: {}, stars: {}, crown: {} };
  try { Object.assign(save, JSON.parse(localStorage.getItem('mt_save') || '{}')); } catch (e) {}
  const persist = () => { try { localStorage.setItem('mt_save', JSON.stringify(save)); } catch (e) {} };

  let cur = 'splash', sel = 0, level = 'normal', genre = 'all', eqArr = new Uint8Array(64), eqT = 0, lastRes = null;
  const app = () => $('#app');
  const u = () => parseFloat(getComputedStyle(document.documentElement).fontSize);
  const starSVG = (on, cls = '') => `<svg class="ic ${cls}" ${on ? 'fill="url(#gGold)" stroke="#c97a14"' : 'fill="url(#gStarOff)" stroke="#7a6cc4"'}><use href="#i-star"/></svg>`;
  const crownSVG = (on) => `<svg class="ic" ${on ? 'fill="url(#gCrown)" stroke="#c97a14"' : 'fill="url(#gStarOff)" stroke="#7a6cc4"'}><use href="#i-crown"/></svg>`;
  const rateHTML = (id) => { const s = save.stars[id] || 0; return starSVG(s >= 1) + starSVG(s >= 2) + starSVG(s >= 3) + crownSVG(!!save.crown[id]); };
  const nf = (n) => Math.round(n).toLocaleString('en-US');

  UI.toast = function (msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(UI._tt); UI._tt = setTimeout(() => t.classList.remove('on'), 2400);
  };

  /* ----- iris transition ----- */
  UI.go = function (name, o = {}) {
    const from = $('#' + cur), to = $('#' + name); if (!to || cur === name) return;
    const r = app().getBoundingClientRect(), x = o.x != null ? o.x : r.width / 2, y = o.y != null ? o.y : r.height * 0.6;
    const R = Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y)) + 40, dur = o.dur || 780;
    to.classList.add('on'); to.style.zIndex = 8;
    const ease_ = 'cubic-bezier(.3,.7,.1,1)';
    const a = to.animate([{ clipPath: `circle(0px at ${x}px ${y}px)` }, { clipPath: `circle(${R}px at ${x}px ${y}px)` }], { duration: dur, easing: ease_ });
    const ir = $('#iris'); ir.style.left = x + 'px'; ir.style.top = y + 'px';
    ir.animate([{ opacity: 1, transform: 'scale(.15)' }, { opacity: 0.9, transform: `scale(${(R / (10 * u())) * 0.7})`, offset: 0.6 }, { opacity: 0, transform: `scale(${R / (10 * u())})` }], { duration: dur, easing: ease_ });
    ir.style.opacity = 0; ir.style.setProperty('--acc', SONGS[sel].acc[0]);
    const prev = cur; cur = name;
    a.onfinish = () => { if (prev !== name) from && from.classList.remove('on'); to.style.zIndex = ''; };
    A.whoosh(1);
  };
  const centerOf = (el) => { const r = el.getBoundingClientRect(), a = app().getBoundingClientRect(); return { x: r.left + r.width / 2 - a.left, y: r.top + r.height / 2 - a.top }; };

  /* ----- HOME ----- */
  function setAccent(s) {
    const st = app().style; st.setProperty('--acc', s.acc[0]); st.setProperty('--acc2', s.acc[1]);
    document.documentElement.style.setProperty('--acc', s.acc[0]); document.documentElement.style.setProperty('--acc2', s.acc[1]);
  }
  function renderHero(animate) {
    const s = SONGS[sel], hero = $('#hero');
    $('#heroArt').src = Art.coverURL(s.key, 320); $('#heroTitle').textContent = s.title; $('#heroArtist').textContent = s.artist;
    const tg = $('#heroTag'); tg.style.display = s.tag ? '' : 'none'; tg.className = 'tag ' + (s.tag === 'vip' ? 'vipt' : s.tag); tg.textContent = s.tag.toUpperCase();
    $('#heroRate').innerHTML = rateHTML(s.id);
    const b = (save.best[s.id] || {})[level] || 0; $('#heroBest').textContent = 'Best ' + nf(b);
    $$('#levelSeg button').forEach((x) => x.classList.toggle('on', x.dataset.lv === level));
    $('#btnPlay').classList.toggle('locked', !s.play);
    if (animate) { hero.classList.remove('swap'); void hero.offsetWidth; hero.classList.add('swap'); }
  }
  function renderList() {
    const list = $('#list'); list.innerHTML = '';
    SONGS.forEach((s, i) => {
      if (genre !== 'all' && s.g !== genre) return;
      const row = document.createElement('div'); row.className = 'row' + (i === sel ? ' on' : ''); row.dataset.i = i;
      const tg = s.tag ? `<span class="tag ${s.tag === 'vip' ? 'vipt' : s.tag}">${s.tag.toUpperCase()}</span>` : '';
      const btn = s.tag === 'vip' ? `<button class="btn vip sm" type="button"><svg class="ic" fill="url(#gCrown)" stroke="#a85a0a"><use href="#i-crown"/></svg><span>VIP</span></button>`
        : `<button class="btn ${s.play ? 'play' : 'dim'} sm" type="button"><span>PLAY</span></button>`;
      row.innerHTML = `<div class="corner">${tg}</div><div class="art"><img alt="" src="${Art.coverURL(s.key, 200)}"><i class="spk"><svg fill="#fff"><use href="#i-spk"/></svg></i><span class="eqb"><i></i><i></i><i></i><i></i></span></div>
        <div class="info"><div class="ttl">${s.title}</div><div class="art2">${s.artist}</div><div class="line"><span class="diff ${s.diff}">${s.dl}</span><span class="rate">${rateHTML(s.id)}</span></div></div>${btn}`;
      row.style.setProperty('--rc', s.acc[0]);
      row.addEventListener('click', (e) => { if (e.target.closest('.btn')) { select(i, true); onPlay(e.target.closest('.btn')); } else select(i, true); });
      list.appendChild(row);
    });
  }
  function select(i, sound) {
    if (i === sel && !sound) return;
    const changed = i !== sel; sel = i; const s = SONGS[i];
    if (changed) { setAccent(s); Scene.setPalette(s.key); renderHero(true); sound && A.ui(); }
    $$('#list .row').forEach((r) => r.classList.toggle('on', +r.dataset.i === sel));
  }
  function onPlay(btn) {
    const s = SONGS[sel];
    if (s.tag === 'vip') { UI.toast('VIP song – unlocked in the full version'); A.soft(); return; }
    if (!s.play) { UI.toast('Demo: only “We Are Clouds in the Sky” is playable'); A.soft(); return; }
    const p = centerOf(btn || $('#btnPlay')); UI.startGame(p);
  }

  /* ----- enter / leave gameplay ----- */
  UI.startGame = function (origin) {
    if (!A.ready()) { UI.toast('Loading music…'); return; }
    A.stopLobby(0.7); Scene.setMode('game'); A.ui();
    Game.begin(level);
    UI.go('game', origin || {});
  };
  UI.toHome = function (origin) {
    Game.stop(); A.resume(); Scene.setMode('home'); Scene.setFever(0); FX.clear();
    $('#pause').classList.remove('on'); $('#result').classList.remove('show');
    UI.go('home', origin || {}); renderHero(false); renderList();
    setTimeout(() => A.startLobby(window.CHART.hook, 0.9), 450);
  };

  /* ----- RESULT ----- */
  const timers = [];
  const later = (fn, ms) => timers.push(setTimeout(fn, ms));
  UI.showResult = function (res) {
    lastRes = res; timers.forEach(clearTimeout); timers.length = 0;
    const s = SONGS[sel], R = $('#result');
    // save
    const bestOld = (save.best[s.id] || {})[res.level] || 0, isNew = res.score > bestOld;
    save.best[s.id] = save.best[s.id] || {}; if (isNew) save.best[s.id][res.level] = res.score;
    save.stars[s.id] = Math.max(save.stars[s.id] || 0, res.stars); if (res.crown) save.crown[s.id] = 1; persist();
    // fill in data
    $('#rTitle').textContent = s.title; $('#rArtist').textContent = s.artist.split(' · ')[0]; $('#rLevel').textContent = LEVEL_VN[res.level];
    $('#rScore').textContent = '0'; $('#rBest').textContent = 'Best ' + nf(isNew ? res.score : bestOld);
    $('#rRank span').textContent = res.rank; $('#rRank').classList.remove('in'); $('#rNew').classList.remove('on');
    $$('#rStars .rs').forEach((x) => x.setAttribute('class', x.getAttribute('class').split(' ')[0] + ' ' + x.getAttribute('class').split(' ')[1]));
    $$('.st').forEach((x) => x.classList.remove('in')); $$('.rw').forEach((x) => x.classList.remove('in'));
    $('#accFill').style.width = '0%'; $('.acc').classList.remove('in'); $('#rNext').classList.remove('in');
    ['stPerfect', 'stGood', 'stMiss', 'stCombo'].forEach((id) => ($('#' + id).textContent = '0'));
    $('#accVal').textContent = '0%';
    const gems = 10 + res.stars * 10 + (res.crown ? 30 : 0);
    $('#rwStar').textContent = '+' + res.stars; $('#rwGem').textContent = '+' + gems; $('#rwCrownBox').classList.toggle('off', !res.crown);
    $('#rNext').innerHTML = '<h4>Up next</h4>' + SONGS.filter((x) => x.id !== s.id).slice(0, 2).map((x) =>
      `<div class="nrow"><img alt="" src="${Art.coverURL(x.key, 160)}"><div class="t"><b>${x.title}</b><small>${x.artist}</small></div><span class="diff ${x.diff}">${x.dl}</span></div>`).join('');
    // transition + soft background music
    FX.clear(); Scene.setMode('result'); A.songStop();
    UI.go('result', { x: app().getBoundingClientRect().width / 2, y: app().getBoundingClientRect().height * 0.4, dur: 900 });
    A.startLobby(window.CHART.hook, 0.45);
    // animation sequence
    const a = app().getBoundingClientRect(), U = u();
    later(() => R.classList.add('show'), 500);
    const starEls = $$('#rStars .rs');
    starEls.forEach((el, i) => later(() => { el.classList.add('pop'); }, 700 + i * 200));
    for (let i = 0; i < res.stars; i++) later(() => {
      const el = starEls[i]; el.classList.add('lit'); A.star(i);
      const r = el.getBoundingClientRect(), x = r.left + r.width / 2 - a.left, y = r.top + r.height / 2 - a.top;
      FX.burst(x, y, { n: 26, color: ['#ffe27a', '#fff6c2', '#ff9ad0'], speed: 360, grav: 160 }); FX.flare(x, y, '#ffe27a', 150, 0.9); FX.ring(x, y, '#ffe27a', 110, 0.7, 4);
    }, 1500 + i * 520);
    const tCount = 1500 + Math.max(0, res.stars) * 520 + 200;
    later(() => countUp($('#rScore'), res.score, 1500), tCount);
    later(() => {
      $('#rRank').classList.add('in'); A.rank();
      const r = $('#rRank').getBoundingClientRect(), x = r.left + r.width / 2 - a.left, y = r.top + r.height / 2 - a.top;
      FX.ring(x, y, '#ffffff', 190, 0.8, 5); FX.burst(x, y, { n: 30, color: ['#ffe27a', '#ff9ad0', '#9a72ff', '#35e6ff'], speed: 420, grav: 120 });
      if (res.stars >= 2) FX.confetti(a.width / 2, a.height * 0.5, 60, 1.4);
      if (res.stars >= 1) for (let k = 0; k < 4; k++) later(() => FX.lantern(a.width * (0.15 + k * 0.23), a.height * 0.95, k % 2, 1.2), k * 220);
      if (isNew) { later(() => { $('#rNew').classList.add('on'); A.combo(50); }, 500); }
    }, tCount + 1500);
    const t2 = tCount + 1900;
    [['stPerfect', res.perfect], ['stGood', res.good], ['stMiss', res.miss], ['stCombo', res.maxCombo]].forEach(([id, v], i) => later(() => {
      $$('.st')[i].classList.add('in'); A.tick(i); countUp($('#' + id), v, 600, true);
    }, t2 + i * 140));
    later(() => { $('.acc').classList.add('in'); const p = Math.round(res.accuracy * 1000) / 10; $('#accFill').style.width = p + '%'; countUp($('#accVal'), p, 800, false, '%', 1); }, t2 + 600);
    $$('.rw').forEach((el, i) => later(() => { if (!el.classList.contains('off')) { el.classList.add('in'); A.soft(); } }, t2 + 900 + i * 180));
    later(() => $('#rNext').classList.add('in'), t2 + 1300);
  };
  function countUp(el, to, ms, tick, suffix = '', dec = 0) {
    const t0 = performance.now(); let lastTick = 0;
    (function f(now) {
      const k = clamp((now - t0) / ms), v = to * ease.outCubic(k);
      el.textContent = (dec ? v.toFixed(dec) : nf(v)) + suffix;
      if (!tick && now - lastTick > 70 && k < 1) { lastTick = now; A.tick(k); }
      if (k < 1) requestAnimationFrame(f);
    })(t0);
  }

  /* ----- PAUSE ----- */
  function updOff() { $('#offVal').textContent = Math.round(A.offset * 1000) + ' ms'; }
  UI.showPause = function () { updOff(); $('#botSw').classList.toggle('on', Game.bot); $('#pause').classList.add('on'); };
  function resumeCountdown() {
    $('#pause').classList.remove('on'); Game.prepareResume();
    const cd = $('#cd'); let n = 3;
    (function step() {
      if (n === 0) { cd.className = 'cd'; Game.resumeNow(); return; }
      cd.className = 'cd'; void cd.offsetWidth; cd.textContent = n; cd.className = 'cd n'; A.count(false); n--; setTimeout(step, 900);
    })();
  }

  /* ----- EQ on the hero ----- */
  function drawEQ(dt) {
    const c = $('#eq'), g = c.getContext('2d'), w = c.width, h = c.height, n = 36; eqT += dt;
    g.clearRect(0, 0, w, h); A.spectrum(eqArr);
    const col = SONGS[sel].acc, gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, col[0]); gr.addColorStop(1, col[1]);
    g.fillStyle = gr; const bw = w / n;
    for (let i = 0; i < n; i++) {
      const bin = eqArr[Math.min(63, Math.floor(Math.pow(i / n, 1.35) * 40) + 1)] / 255, idle = 0.12 + 0.1 * Math.sin(eqT * 2 + i * 0.7);
      const v = Math.max(idle, bin * 1.15), bh = Math.max(3, v * h);
      g.globalAlpha = 0.45 + v * 0.55; g.beginPath(); g.roundRect ? g.roundRect(i * bw + bw * 0.2, h - bh, bw * 0.6, bh, bw * 0.3) : g.rect(i * bw + bw * 0.2, h - bh, bw * 0.6, bh); g.fill();
    }
    g.globalAlpha = 1;
  }
  UI.tick = function (dt) { if (cur === 'home') drawEQ(dt); };

  /* ----- init ----- */
  UI.init = function () {
    setAccent(SONGS[0]); renderHero(false); renderList();
    $('#btnPlay').addEventListener('click', () => onPlay($('#btnPlay')));
    $('#btnVip').addEventListener('click', () => { UI.toast('VIP is part of the full version'); A.soft(); });
    $$('#levelSeg button').forEach((b) => b.addEventListener('click', () => { level = b.dataset.lv; A.ui(); renderHero(false); }));
    $$('#tabs button[data-g]').forEach((b) => b.addEventListener('click', () => { genre = b.dataset.g; $$('#tabs button[data-g]').forEach((x) => x.classList.toggle('on', x === b)); A.soft(); renderList(); }));
    $('#tabs .srch').addEventListener('click', () => { UI.toast('Search is part of the full version'); A.soft(); });
    $$('#dock button').forEach((b, i) => b.addEventListener('click', () => {
      if (b.dataset.t !== 'home') { UI.toast('This tab is part of the full version'); A.soft(); return; }
    }));
    $('#btnPause').addEventListener('click', () => Game.pause());
    $('#btnResume').addEventListener('click', () => { A.ui(); resumeCountdown(); });
    $('#btnRestart').addEventListener('click', () => { $('#pause').classList.remove('on'); Game.stop(); A.resume(); Game.begin(level); });
    $('#btnQuit').addEventListener('click', (e) => { UI.toHome(centerOf(e.currentTarget)); });
    $('#offMinus').addEventListener('click', () => { A.setOffset(clamp(A.offset - 0.01, -0.3, 0.3)); updOff(); A.soft(); });
    $('#offPlus').addEventListener('click', () => { A.setOffset(clamp(A.offset + 0.01, -0.3, 0.3)); updOff(); A.soft(); });
    $('#botSw').addEventListener('click', (e) => { Game.bot = !Game.bot; e.currentTarget.classList.toggle('on', Game.bot); A.soft(); });
    $('#btnRHome').addEventListener('click', (e) => UI.toHome(centerOf(e.currentTarget)));
    $('#btnRReplay').addEventListener('click', (e) => { const p = centerOf(e.currentTarget); $('#result').classList.remove('show'); UI.startGame(p); });
    $('#btnRNext').addEventListener('click', (e) => {
      const p = centerOf(e.currentTarget); sel = (sel + 1) % SONGS.length; setAccent(SONGS[sel]); Scene.setPalette(SONGS[sel].key); UI.toHome(p); renderHero(true); renderList();
    });
    Game.onPause = () => { UI.showPause(); };
    Game.onFinish = (res) => UI.showResult(res);
  };
  UI.setCur = (c) => { cur = c; };
  UI.cur = () => cur;
  UI.selected = () => SONGS[sel];
})();

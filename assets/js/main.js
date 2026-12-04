/* =============================================================================
 * Cloud Tiles – main.js : startup, 9:19.5 frame layout, render loop, audio unlock.
 * ========================================================================== */
(function () {
  const { $ } = MT;
  const A = MT.Audio, Scene = MT.Scene, FX = MT.FX, Game = MT.Game, UI = MT.UI, Q = MT.Q;
  const app = $('#app');
  let vw = 0, vh = 0;

  function layout() {
    vw = window.innerWidth; vh = window.innerHeight;
    const ratio = 9 / 19.5; let w, h;
    if (vw / vh > ratio) { h = vh; w = h * ratio; } else { w = vw; h = vh; }       // devices taller than 19.5:9 fill the screen
    if (h / w < 19.5 / 9 - 0.001 && vw / vh <= ratio) { /* 16:9 screen – keep the frame aspect ratio */ h = Math.min(h, w * 19.5 / 9); w = Math.min(w, h * ratio); }
    app.style.width = Math.round(w) + 'px'; app.style.height = Math.round(h) + 'px';
    document.documentElement.style.fontSize = (w / 100) + 'px';
    const d = Q.dpr;
    Scene.resize(w, h, d); FX.resize(w, h, d); Game.resize(w, h, d);
    $('#lane').style.width = '100%'; $('#lane').style.height = '100%';
  }

  Scene.init($('#bg')); FX.init($('#fx')); Game.init($('#lane'));
  UI.init(); layout();
  window.addEventListener('resize', layout);

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    A.frame();
    const inGame = UI.cur() === 'game';
    if (inGame) Game.update(dt);
    Scene.draw(dt);
    if (inGame) Game.draw(dt);
    FX.draw(dt); UI.tick(dt);
    Q.tick(dt, layout);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  /* tap to start (browsers require a user gesture to unlock audio) */
  const start = $('#btnStart');
  start.addEventListener('click', async () => {
    if (start.dataset.busy) return; start.dataset.busy = 1;
    start.querySelector('span').textContent = 'Loading music…';
    try { await A.init(); await Promise.all([A.loadSong(), A.loadLobby()]); } catch (e) { console.error(e); start.querySelector('span').textContent = 'Couldn’t load the music – tap to retry'; delete start.dataset.busy; return; }
    A.whoosh(1); A.startLobby(window.CHART.hook, 0.9);
    const sp = $('#splash'); sp.classList.add('out');
    const home = $('#home'); home.classList.add('on'); UI.setCur('home');
    home.animate([{ opacity: 0, transform: 'scale(1.04)' }, { opacity: 1, transform: 'none' }], { duration: 700, easing: 'cubic-bezier(.2,.8,.2,1)' });
    setTimeout(() => { sp.classList.remove('on', 'out'); }, 720);
  });

  /* debug hook for screenshots / demo recording: ?bot=1 */
  window.MTDBG = { go: UI.go, Game, UI, A, Scene, FX };
})();

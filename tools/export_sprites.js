/* =============================================================================
 * Cloud Tiles – export_sprites.js
 * Renders the game's own art (tiles, holds, pads, FX textures, background layers/plates, covers,
 * UI icons / buttons / tags / judgement text) into transparent PNGs.
 *
 *   node tools/export_sprites.js [outDir]        (needs `playwright` + Chromium; default outDir = ./sprites)
 *   python3 tools/pack_atlas.py [outDir]         (then: trims + packs atlases, writes JSON + preview sheet)
 *
 * Scale convention: the layout is 390 x 844 "design px". Canvas sprites are exported at @4x
 * (1 design px = 4 px). DOM sprites (buttons, text…) are rendered at device scale 4 as well.
 * ========================================================================== */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'sprites'));
const URL = 'file://' + path.join(ROOT, 'index.html');
const PALS = ['may', 'co', 'do', 'dieu', 'sao', 'mua'];
const LANE_GLOW = ['#35e6ff', '#8a7cff', '#ff62e8', '#ff9a7a'];
let count = 0;

function save(rel, buf) {
  const f = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, buf); count++;
}
const saveData = (rel, d) => save(rel, Buffer.from(d.split(',')[1], 'base64'));

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  const browser = await chromium.launch();
  const errs = [];

  /* ---------------------------------------------------------------- 1. canvas sprites (the game's real drawing code) */
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(URL); await page.waitForTimeout(1200);
    await page.evaluate(() => { MT.Q.tick = () => {}; });

    // gameplay: tiles, holds, pads
    const gp = await page.evaluate(() => {
      const G = MT.Game, o = [], u = (c) => c.toDataURL('image/png');
      for (let l = 0; l < 4; l++) {
        o.push([`gameplay/tile_lane${l + 1}.png`, u(G.exportSprite('tile', { lane: l }))]);
        o.push([`gameplay/hold_lane${l + 1}.png`, u(G.exportSprite('hold', { lane: l, h: 240 }))]);
        o.push([`gameplay/hold_lane${l + 1}_active.png`, u(G.exportSprite('hold', { lane: l, h: 240, active: true }))]);
        o.push([`gameplay/pad_lane${l + 1}_idle.png`, u(G.exportSprite('pad', { lane: l }))]);
        o.push([`gameplay/pad_lane${l + 1}_pressed.png`, u(G.exportSprite('pad', { lane: l, pressed: true }))]);
      }
      o.push(['gameplay/tile_gold.png', u(G.exportSprite('tile', { gold: true }))]);
      o.push(['gameplay/hold_gold.png', u(G.exportSprite('hold', { gold: true, h: 240 }))]);
      o.push(['gameplay/tile_missed.png', u(G.exportSprite('tile', { dead: true }))]);
      o.push(['gameplay/hold_broken.png', u(G.exportSprite('hold', { dead: true, h: 240 }))]);
      return o;
    });
    gp.forEach(([n, d]) => saveData(n, d));

    // FX textures
    const fx = await page.evaluate((LANE_GLOW) => {
      const o = [], u = (c) => c.toDataURL('image/png'), TAU = Math.PI * 2;
      const cvs = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
      o.push(['fx/glow_white.png', u(MT.glow('#ffffff', 256))]);
      o.push(['fx/glow_gold.png', u(MT.glow('#ffd35a', 256))]);
      LANE_GLOW.forEach((c, i) => o.push([`fx/glow_lane${i + 1}.png`, u(MT.glow(c, 256))]));
      o.push(['fx/sparkle_white.png', u(MT.sparkle('#ffffff', 256))]);
      o.push(['fx/sparkle_gold.png', u(MT.sparkle('#ffd35a', 256))]);
      LANE_GLOW.forEach((c, i) => o.push([`fx/sparkle_lane${i + 1}.png`, u(MT.sparkle(c, 256))]));
      { // soft ring (tint + scale it for hit ripples)
        const [c, g] = cvs(256, 256), rg = g.createRadialGradient(128, 128, 0, 128, 128, 128);
        rg.addColorStop(0, 'rgba(255,255,255,0)'); rg.addColorStop(0.74, 'rgba(255,255,255,0)'); rg.addColorStop(0.9, 'rgba(255,255,255,.95)'); rg.addColorStop(0.95, 'rgba(255,255,255,.35)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = rg; g.fillRect(0, 0, 256, 256); o.push(['fx/ring.png', u(c)]);
      }
      { // vertical light pillar (hit feedback)
        const [c, g] = cvs(128, 512), lg = g.createLinearGradient(0, 512, 0, 0);
        lg.addColorStop(0, 'rgba(255,255,255,.9)'); lg.addColorStop(0.35, 'rgba(255,255,255,.28)'); lg.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = lg; g.fillRect(0, 0, 128, 512);
        g.globalCompositeOperation = 'destination-in'; const hg = g.createLinearGradient(0, 0, 128, 0);
        hg.addColorStop(0, 'rgba(0,0,0,0)'); hg.addColorStop(0.5, 'rgba(0,0,0,1)'); hg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = hg; g.fillRect(0, 0, 128, 512);
        o.push(['fx/light_pillar.png', u(c)]);
      }
      { // god rays
        const [c, g] = cvs(1024, 1024);
        for (let i = 0; i < 18; i++) { const a0 = (i / 18) * TAU, a1 = a0 + TAU / 36; g.fillStyle = 'rgba(255,255,255,.8)'; g.beginPath(); g.moveTo(512, 512); g.arc(512, 512, 520, a0, a1); g.closePath(); g.fill(); }
        g.globalCompositeOperation = 'destination-in'; const rg = g.createRadialGradient(512, 512, 0, 512, 512, 512);
        rg.addColorStop(0, 'rgba(0,0,0,1)'); rg.addColorStop(0.5, 'rgba(0,0,0,.35)'); rg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = rg; g.fillRect(0, 0, 1024, 1024);
        o.push(['fx/god_rays.png', u(c)]);
      }
      { // bokeh disc
        const [c, g] = cvs(256, 256), rg = g.createRadialGradient(128, 128, 0, 128, 128, 128);
        rg.addColorStop(0, 'rgba(255,255,255,.35)'); rg.addColorStop(0.8, 'rgba(255,255,255,.5)'); rg.addColorStop(0.92, 'rgba(255,255,255,.9)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = rg; g.fillRect(0, 0, 256, 256); o.push(['fx/bokeh.png', u(c)]);
      }
      { // gold star particle
        const [c, g] = cvs(256, 256); g.translate(128, 128);
        MT.starPath(g, 0, 0, 110, 46); const sg = g.createLinearGradient(0, -110, 0, 110);
        sg.addColorStop(0, '#fff6c2'); sg.addColorStop(0.5, '#ffd35a'); sg.addColorStop(1, '#ff9d1f'); g.fillStyle = sg; g.fill();
        g.strokeStyle = '#e08a14'; g.lineWidth = 5; g.lineJoin = 'round'; g.stroke(); o.push(['fx/star_particle.png', u(c)]);
      }
      ['#ff62e8', '#35e6ff', '#ffd35a', '#9a72ff', '#ff9a7a', '#7affc0'].forEach((col, i) => { // confetti
        const [c, g] = cvs(64, 40), lg = g.createLinearGradient(0, 0, 0, 40);
        lg.addColorStop(0, '#fff'); lg.addColorStop(0.35, col); lg.addColorStop(1, col);
        g.fillStyle = lg; MT.rr(g, 4, 6, 56, 28, 6); g.fill(); o.push([`fx/confetti_${i + 1}.png`, u(c)]);
      });
      { // vignette + grain
        const [c, g] = cvs(512, 1024), rg = g.createRadialGradient(256, 512, 130, 256, 512, 600);
        rg.addColorStop(0, 'rgba(6,3,28,0)'); rg.addColorStop(1, 'rgba(6,3,28,.7)'); g.fillStyle = rg; g.fillRect(0, 0, 512, 1024); o.push(['textures/vignette.png', u(c)]);
        const [n, ng] = cvs(256, 256), id = ng.createImageData(256, 256); let s = 12345;
        const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
        for (let i = 0; i < id.data.length; i += 4) { id.data[i] = id.data[i + 1] = id.data[i + 2] = 255; id.data[i + 3] = rnd() * 70; }
        ng.putImageData(id, 0, 0); o.push(['textures/grain_tile_256.png', u(n)]);
      }
      return o;
    }, LANE_GLOW);
    fx.forEach(([n, d]) => saveData(n, d));

    // album covers
    const cov = await page.evaluate((P) => P.map((k) => [`covers/cover_${k}.png`, MT.Art.cover(k, 512).toDataURL('image/png')]), PALS);
    cov.forEach(([n, d]) => saveData(n, d));

    // baked scenery layers per palette (transparent): mountains, clouds, moon, lanterns
    for (const k of PALS) {
      const L = await page.evaluate((k) => {
        const B = MT.Scene.exportLayers(k, 390, 844, 2), u = (c) => c.toDataURL('image/png'), o = [];
        B.mtn.forEach((c, i) => o.push([`background/layers/${k}/mountain_${i + 1}.png`, u(c)]));
        B.clouds.forEach((c, i) => o.push([`background/layers/${k}/cloud_${i + 1}.png`, u(c)]));
        o.push([`background/layers/${k}/moon.png`, u(B.moon)]);
        B.lanterns.forEach((c, i) => o.push([`background/layers/${k}/lantern_${i + 1}.png`, u(c)]));
        return o;
      }, k);
      L.forEach(([n, d]) => saveData(n, d));
    }

    // full background plates (live scene, no UI) – JPEG, opaque
    for (const [k, m] of [...PALS.map((k) => [k, 'home']), ['may', 'game'], ['may', 'result']]) {
      const d = await page.evaluate(([k, m]) => {
        const S = MT.Scene; S.setMode(m); S.setPalette(k);
        for (let i = 0; i < 220; i++) S.draw(0.05);
        return document.getElementById('bg').toDataURL('image/jpeg', 0.93);
      }, [k, m]);
      saveData(`background/plates/bg_${k}_${m}.jpg`, d);
    }
    await ctx.close();
  }

  /* ---------------------------------------------------------------- 2. DOM sprites (real CSS: buttons, tags, text…) */
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 4 });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(URL); await page.waitForTimeout(1200);
    await page.evaluate(() => {
      MT.Q.tick = () => {};
      const st = document.createElement('style');
      st.textContent = `*{animation:none!important;transition:none!important}
        html,body{background:transparent!important} #stage{visibility:hidden!important}
        #sx{position:fixed;left:0;top:0;z-index:99999} #sx .w{display:inline-block;padding:7rem;background:transparent}`;
      document.head.appendChild(st);
      const sx = document.createElement('div'); sx.id = 'sx'; document.body.appendChild(sx);
    });

    const ic = (id, fill, stroke, px = 96) => `<svg class="ic" style="width:${px}px;height:${px}px;color:#fff" ${fill ? `fill="${fill}"` : ''} ${stroke ? `stroke="${stroke}"` : ''}><use href="#i-${id}"/></svg>`;
    const jd = (cls, txt) => `<div class="jd ${cls}" style="position:static;opacity:1;display:inline-block;padding:0 2rem 1rem">${txt}</div>`;
    const DOM = [];
    const add = (name, html, pad) => DOM.push({ name, html, pad });

    // icons (white = tint in engine) + coloured set
    ['home', 'user', 'board', 'gift', 'search', 'play', 'pause', 'replay', 'next', 'spk', 'lock', 'spark', 'gear', 'flame', 'star', 'crown', 'gem']
      .forEach((n) => add(`ui/icons/icon_${n}.png`, ic(n), '1.5rem'));
    add('ui/icons/star_lit.png', ic('star', 'url(#gGold)', '#e08a14'), '3rem');
    add('ui/icons/star_off.png', ic('star', 'url(#gStarOff)', '#7a6cc4'), '3rem');
    add('ui/icons/crown_lit.png', ic('crown', 'url(#gCrown)', '#c97a14'), '3rem');
    add('ui/icons/crown_off.png', ic('crown', 'url(#gStarOff)', '#7a6cc4'), '3rem');
    add('ui/icons/gem.png', ic('gem', 'url(#gGem)', '#2e6fd8'), '3rem');
    add('ui/icons/star_big_lit.png', ic('star', 'url(#gGold)', '#e08a14', 220), '5rem');
    add('ui/icons/star_big_off.png', ic('star', 'url(#gStarOff)', '#7a6cc4', 220), '5rem');
    add('ui/icons/medal_3_stars.png',
      `<div style="position:relative;width:380px;height:230px">
        <svg class="rs lit" style="position:absolute;left:0;top:70px;width:150px;height:150px;transform:rotate(-14deg)"><use href="#i-star"/></svg>
        <svg class="rs lit" style="position:absolute;left:120px;top:0;width:190px;height:190px"><use href="#i-star"/></svg>
        <svg class="rs lit" style="position:absolute;left:230px;top:70px;width:150px;height:150px;transform:rotate(14deg)"><use href="#i-star"/></svg></div>`, '4rem');
    add('ui/icons/medal_0_stars.png',
      `<div style="position:relative;width:380px;height:230px">
        <svg class="rs" style="position:absolute;left:0;top:70px;width:150px;height:150px;transform:rotate(-14deg)"><use href="#i-star"/></svg>
        <svg class="rs" style="position:absolute;left:120px;top:0;width:190px;height:190px"><use href="#i-star"/></svg>
        <svg class="rs" style="position:absolute;left:230px;top:70px;width:150px;height:150px;transform:rotate(14deg)"><use href="#i-star"/></svg></div>`, '4rem');

    // buttons (exact CSS from the game)
    const btn = (cls, icon, label, iconAfter) => `<button class="btn ${cls}">${!iconAfter && icon ? ic(icon, null, null, 56) : ''}<span>${label}</span>${iconAfter && icon ? ic(icon, null, null, 56) : ''}</button>`;
    add('ui/buttons/btn_play_big.png', btn('play big', 'play', 'PLAY'));
    add('ui/buttons/btn_play_wide.png', `<div style="width:300px">${btn('play wide', 'play', 'Resume')}</div>`);
    add('ui/buttons/btn_play_small.png', btn('play sm', null, 'PLAY'));
    add('ui/buttons/btn_next.png', btn('next-btn', 'next', 'NEXT', true));
    add('ui/buttons/btn_ghost.png', btn('ghost', 'replay', 'Restart'));
    add('ui/buttons/btn_dim_small.png', btn('dim sm', null, 'PLAY'));
    add('ui/buttons/btn_locked_small.png', btn('locked sm', 'lock', 'VIP'));
    add('ui/buttons/btn_vip.png', `<button class="btn vip">${ic('crown', 'url(#gCrown)', '#a85a0a', 70)}<span>Unlock<br>VIP songs</span></button>`);
    add('ui/buttons/btn_vip_small.png', `<button class="btn vip sm">${ic('crown', 'url(#gCrown)', '#a85a0a', 48)}<span>VIP</span></button>`);
    add('ui/buttons/btn_pause_round.png', `<button class="pbtn" style="position:static">${ic('pause', null, null, 48)}</button>`);
    add('ui/buttons/level_switch.png', `<div class="seg"><button>Easy</button><button class="on">Normal</button><button>Hard</button></div>`);
    add('ui/buttons/currency_chips.png', `<div class="chips" style="position:static;display:flex;gap:8px"><span class="chip">${ic('star', 'url(#gGold)', '#c97a14', 40)}<b>246</b></span><span class="chip">${ic('crown', 'url(#gCrown)', '#c97a14', 40)}<b>420</b></span></div>`);

    // tags
    add('ui/tags/tag_hot.png', '<span class="tag hot">HOT</span>');
    add('ui/tags/tag_new.png', '<span class="tag new">NEW</span>');
    add('ui/tags/tag_vip.png', '<span class="tag vipt">VIP</span>');
    add('ui/tags/tag_new_best.png', '<em class="newbest on" style="animation:none;display:inline-block">New best!</em>');

    // judgement words + combo digits + rank
    add('ui/judge/judge_perfect.png', jd('perfect', 'PERFECT'));
    add('ui/judge/judge_good.png', jd('good', 'GOOD'));
    add('ui/judge/judge_miss.png', jd('miss', 'MISS'));
    for (let i = 0; i < 10; i++) add(`ui/combo/combo_${i}.png`, `<div class="cb on" style="position:static;opacity:1;display:inline-block"><b style="display:inline-block;padding:0 1rem">${i}</b></div>`);
    add('ui/combo/combo_label.png', `<div class="cb on" style="position:static;opacity:1;display:inline-block"><small style="margin:0">COMBO</small></div>`);
    ['S', 'A', 'B', 'C'].forEach((r) => add(`ui/rank/rank_${r}.png`, `<div class="rank" style="transform:none;opacity:1"><span>${r}</span></div>`, '4rem'));
    add('ui/hud/fever_banner.png', `<div class="fever-banner on" style="position:static;opacity:1;transform:none;display:inline-block"><span>AURORA</span><em>score ×2</em></div>`);

    for (const d of DOM) {
      const ok = await page.evaluate(({ html, pad }) => {
        const sx = document.getElementById('sx'); sx.innerHTML = `<div class="w" style="${pad ? 'padding:' + pad : ''}">${html}</div>`;
        return true;
      }, d);
      const el = await page.$('#sx .w');
      save(d.name, await el.screenshot({ omitBackground: true }));
    }
    await ctx.close();
  }

  await browser.close();
  console.log(`exported ${count} files to ${OUT}`);
  if (errs.length) console.log('page errors:\n' + errs.join('\n'));
})();

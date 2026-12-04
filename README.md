# Cloud Tiles – Magic Tiles–style rhythm game demo

Open `index.html` in Chrome / Edge / Safari (no server needed – the song is embedded). Best viewed on a phone or in a mobile-sized window; the game locks itself to a 9:19.5 frame.

**Controls:** tap / multi-touch the four lanes, or use keys **D F J K** on desktop.
**Pause menu:** audio-offset adjustment and an **Autoplay demo** switch (a bot plays so you can preview the effects).

## What's in the demo
- Splash → Home (hero card, level switch Easy / Normal / Hard, song list with HOT / NEW / VIP tags, dock) → Gameplay → Pause → Result (3 stars, rank, count-up score, new best, rewards, up next).
- Only **"We Are Clouds in the Sky"** is playable; the other songs are UI mock-ups (they show a toast).
- Note types: tap, **hold**, **double**, **golden** notes; Aurora fever (×2 score), combo lanterns, 3 stars + crown progress bar.
- Home music: the song's hook, slowed to 0.86× tempo with the ORIGINAL pitch (time-stretched offline with Rubber Band, `assets/music/lobby.mp3`) plus a light, short reverb (no feedback delay).
- Melody-based chart generated from the song (`tools/make_chart.py`): vocal separation → pitch tracking → beat-grid snapping → lane mapping, in 3 difficulty levels.

## Art direction – "Lantern dusk"
Everything is drawn procedurally in code (no emoji, no external images): dusk sky, moon with god rays, aurora, baked cloud / mountain layers, reflective lake, sky lanterns, bokeh dust, grain + vignette; every song has its own palette and cover. UI uses frosted glass, neon pink / violet and lantern-gold accents.

## Structure
```
index.html          screens + SVG icon sprite
assets/css/         style.css (rem-based, 1rem = 1% of frame width), fonts.css (embedded)
assets/js/          scene (background) · art (covers) · fx (particles) · game · ui · audio · main
assets/chart.js     generated chart (beats, sections, 3 levels)
assets/music/       song.mp3 (+ song.js, base64 copy so it works from file://)
tools/make_chart.py chart generator
screens/            screenshots of each screen
sprites/            exported 2D sprite / texture pack (see sprites/README.txt)
tools/export_sprites.js, tools/pack_atlas.py   sprite exporter + atlas packer
```

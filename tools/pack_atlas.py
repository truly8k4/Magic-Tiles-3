#!/usr/bin/env python3
"""
Cloud Tiles - pack_atlas.py
Takes the @4x PNGs written by export_sprites.js and builds:
  atlas/gameplay@2x.png + .json   (tiles, holds, pads, FX particles)
  atlas/ui@2x.png       + .json   (icons, buttons, tags, judgement words, combo digits, ranks, HUD)
  overview_*.png                  (contact sheets for a quick visual review)
JSON uses the common "hash" layout (PixiJS / Phaser): frames{name:{frame,spriteSourceSize,sourceSize,trimmed}}.
Transparent margins are trimmed in the atlas (the original files keep their margins; offsets are in JSON).

  python3 tools/pack_atlas.py [spritesDir]
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', 'sprites'))
SCALE = 0.5            # @4x -> @2x
PAD = 4                # px gap between frames
MAX_W = 2048


def load(path):
    return Image.open(path).convert('RGBA')


def collect(prefixes, skip=()):
    out = []
    for pre in prefixes:
        base = os.path.join(ROOT, pre)
        for dp, _, fs in os.walk(base):
            for f in sorted(fs):
                if not f.endswith('.png') or f in skip:
                    continue
                full = os.path.join(dp, f)
                out.append((os.path.relpath(full, ROOT).replace(os.sep, '/'), full))
    return sorted(out)


def pack(items, name):
    frames, tiles = {}, []
    for rel, full in items:
        im = load(full)
        w, h = max(1, round(im.width * SCALE)), max(1, round(im.height * SCALE))
        im = im.resize((w, h), Image.LANCZOS)
        bb = im.getchannel('A').point(lambda v: 255 if v > 3 else 0).getbbox() or (0, 0, 1, 1)
        tiles.append((rel, im.crop(bb), bb, (w, h)))
    tiles.sort(key=lambda t: -t[1].height)
    # shelf packing
    x = y = shelf_h = 0
    placed = []
    for rel, im, bb, src in tiles:
        if x + im.width > MAX_W:
            x, y, shelf_h = 0, y + shelf_h + PAD, 0
        placed.append((rel, im, bb, src, x, y))
        x += im.width + PAD
        shelf_h = max(shelf_h, im.height)
    H = 1
    while H < y + shelf_h:
        H *= 2
    sheet = Image.new('RGBA', (MAX_W, H), (0, 0, 0, 0))
    for rel, im, bb, src, px, py in placed:
        sheet.paste(im, (px, py))
        key = os.path.splitext(rel)[0]
        frames[key] = {
            'frame': {'x': px, 'y': py, 'w': im.width, 'h': im.height},
            'rotated': False,
            'trimmed': True,
            'spriteSourceSize': {'x': bb[0], 'y': bb[1], 'w': im.width, 'h': im.height},
            'sourceSize': {'w': src[0], 'h': src[1]},
            'pivot': {'x': 0.5, 'y': 0.5},
        }
    os.makedirs(os.path.join(ROOT, 'atlas'), exist_ok=True)
    png = f'{name}@2x.png'
    sheet.save(os.path.join(ROOT, 'atlas', png), optimize=True)
    with open(os.path.join(ROOT, 'atlas', f'{name}@2x.json'), 'w') as f:
        json.dump({'frames': frames, 'meta': {'app': 'cloud-tiles/pack_atlas.py', 'image': png, 'format': 'RGBA8888',
                                              'size': {'w': MAX_W, 'h': H}, 'scale': '2',
                                              'note': '@2x = 1 design px is 2 atlas px (layout is 390x844 design px)'}}, f, indent=1)
    print(f'{name}: {len(frames)} frames -> {MAX_W}x{H}')


# ----------------------------------------------------------------------------- contact sheets
FONT = ImageFont.load_default(size=15)
FONT_B = ImageFont.load_default(size=22)


def backdrop(w, h):
    bg = Image.new('RGBA', (w, h))
    px = bg.load()
    top, bot = (22, 12, 70), (78, 34, 130)
    for yy in range(h):
        t = yy / max(1, h - 1)
        c = tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3)) + (255,)
        for xx in range(w):
            px[xx, yy] = c
    return bg


def sheet(title, groups, out, cell=(230, 230), cols=7):
    """groups: list of (heading, [paths])"""
    rows = []
    for head, paths in groups:
        rows.append(('h', head))
        for i in range(0, len(paths), cols):
            rows.append(('r', paths[i:i + cols]))
    W = cols * cell[0] + 40
    H = 70 + sum(46 if k == 'h' else cell[1] + 28 for k, _ in rows) + 20
    img = backdrop(W, H)
    d = ImageDraw.Draw(img)
    d.text((20, 18), title, font=FONT_B, fill=(255, 255, 255, 255))
    y = 70
    for kind, data in rows:
        if kind == 'h':
            d.text((20, y + 10), data, font=FONT_B, fill=(255, 214, 120, 255))
            y += 46
            continue
        for i, p in enumerate(data):
            im = load(p)
            bb = im.getchannel('A').point(lambda v: 255 if v > 3 else 0).getbbox()
            if bb:
                im = im.crop(bb)
            s = min((cell[0] - 20) / im.width, (cell[1] - 20) / im.height, 1.0)
            if s < 1 or max(im.size) < 140:
                s = min((cell[0] - 20) / im.width, (cell[1] - 20) / im.height)
                s = min(s, 2.0 if max(im.size) < 140 else s)
            im = im.resize((max(1, int(im.width * s)), max(1, int(im.height * s))), Image.LANCZOS)
            x0 = 20 + i * cell[0]
            # checker tile behind each sprite so transparency is visible
            ov = Image.new('RGBA', img.size, (0, 0, 0, 0))
            ImageDraw.Draw(ov).rectangle([x0 + 4, y + 4, x0 + cell[0] - 8, y + cell[1] - 8], fill=(8, 4, 30, 150), outline=(255, 255, 255, 40))
            img.alpha_composite(ov)
            img.alpha_composite(im, (x0 + (cell[0] - im.width) // 2, y + (cell[1] - im.height) // 2))
            d.text((x0 + 6, y + cell[1] - 6), os.path.splitext(os.path.basename(p))[0][:30], font=FONT, fill=(230, 220, 255, 255))
        y += cell[1] + 28
    img.convert('RGB').save(os.path.join(ROOT, out), optimize=True)
    print('wrote', out, img.size)


def files(sub, exts=('.png',), skip=()):
    base = os.path.join(ROOT, sub)
    out = []
    for dp, _, fs in os.walk(base):
        for f in sorted(fs):
            if f.lower().endswith(exts) and f not in skip:
                out.append(os.path.join(dp, f))
    return sorted(out)


if __name__ == '__main__':
    pack(collect(['gameplay', 'fx'], skip=('god_rays.png',)), 'gameplay')
    pack(collect(['ui']), 'ui')

    sheet('Gameplay sprites (@4x originals)', [
        ('Tiles', [p for p in files('gameplay') if '/tile_' in p.replace(os.sep, '/')]),
        ('Hold notes', [p for p in files('gameplay') if '/hold_' in p.replace(os.sep, '/')]),
        ('Pads', [p for p in files('gameplay') if '/pad_' in p.replace(os.sep, '/')]),
        ('FX particles', files('fx', skip=('god_rays.png',))),
    ], 'overview_gameplay.png', cell=(230, 250), cols=6)
    sheet('UI sprites', [
        ('Icons', files('ui/icons')),
        ('Buttons / tags', files('ui/buttons') + files('ui/tags')),
        ('Judgement / combo / rank / HUD', files('ui/judge') + files('ui/rank') + files('ui/hud') + files('ui/combo')),
    ], 'overview_ui.png', cell=(230, 170), cols=6)
    sheet('Backgrounds - layers (palette "may") + covers', [
        ('Mountains / moon / lanterns', [p for p in files('background/layers/may') if 'cloud' not in p]),
        ('Clouds', [p for p in files('background/layers/may') if 'cloud' in p]),
        ('Album covers', files('covers')),
    ], 'overview_background_layers.png', cell=(230, 260), cols=6)

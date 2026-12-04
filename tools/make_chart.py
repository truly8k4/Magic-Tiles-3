#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
make_chart.py  -  Generates charts (easy / normal / hard) that follow the song's REAL MELODY.

Pipeline (each step is cached in the --cache directory, so reruns are very fast):

  1. decode      ffmpeg -> 44.1 kHz stereo wav. (Verified: Chromium decodeAudioData
                 is sample-exact like ffmpeg, 0-sample offset -> chart time = browser time.)
  2. separate    Separate the VOCALS with UVR-MDX-NET-Voc_FT (ONNX, run with onnxruntime + numpy).
                 This keeps the vocal pitch contour very clean, not swamped by guitar/bass.
  3. pitch       pyin (librosa) on the vocal stem  ->  F0 contour -> cleanup (octave, median)
  4. melody      Cut the F0 contour into NOTES (pitch change / silence / re-articulation at the same pitch),
                 merge melismatic tails, refine onset times using the vocal spectral flux.
  5. grid        Find the BPM + phase of the beat grid from accompaniment onsets (this song is 130.00 BPM, a very tight grid),
                 find the downbeat from chord novelty.
  6. rhythm      Find rhythm events (guitar/kick/snare...) in the accompaniment stem (= mix - vocals).
  7. sections    Split into sections (verse/chorus...) and sung phrases, pick the hook section for the Home screen.
  8. levels      For each difficulty: choose notes (melody first, rhythm fills the gaps), hold, double, gold,
                 assign lanes by melodic contour, avoid monotony, auto-tune density to the target.
  9. export      chart.js (window.CHART=...), chart.json, and (optional --verify) images + REPORT.md

Run:
    python3 make_chart.py --song song.mp3 --out ./chart --cache ./cache [--verify]

Libraries: numpy scipy librosa soundfile onnxruntime matplotlib (+ optional basic-pitch for cross-checking).
The vocal-separation model is downloaded automatically from GitHub (UVR-MDX-NET-Voc_FT.onnx, ~67 MB) if missing.
"""
import argparse, json, math, os, subprocess, sys, time, urllib.request, warnings
from pathlib import Path

import numpy as np

warnings.filterwarnings("ignore")

# ----------------------------------------------------------------------------------------------
# Shared constants
# ----------------------------------------------------------------------------------------------
SR = 44100                    # analysis sample rate
HOP = 256                     # 5.805 ms / frame  (pitch contour, energy, vocal flux)
FR = HOP / SR                 # seconds / frame
HOP_FINE = 128                # 2.9 ms / frame (accompaniment onsets, more precise)
FR_FINE = HOP_FINE / SR
MODEL_URL = ("https://github.com/TRvlvr/model_repo/releases/download/"
             "all_public_uvr_models/UVR-MDX-NET-Voc_FT.onnx")

# Bias (seconds) of the onset detector, measured with synthetic signals (calib): flux peaks EARLIER than
# the true attack by ~ 6.7 ms for plucked strings (n_fft 1024 / hop 128); ~ 0 for vocals.
BIAS_STRUM = 0.0067
BIAS_VOCAL = 0.0010

LEVEL_CFG = {
    #            min spacing (any lane / same lane), target notes/sec, hold ratio, double, gold count
    "easy":   dict(min_gap=0.28, min_same=0.26, target=(2.0, 2.5), hold=(0.07, 0.09), dbl=(0.000, 0.008),
                   gold=8,  fill_gap=0.95, q_mel=0.42, hold_min=0.55),
    "normal": dict(min_gap=0.16, min_same=0.20, target=(3.2, 3.8), hold=(0.09, 0.12), dbl=(0.045, 0.065),
                   gold=13, fill_gap=0.60, q_mel=0.00, hold_min=0.50, densify=0.50),
    "hard":   dict(min_gap=0.112, min_same=0.17, target=(4.4, 5.2), hold=(0.08, 0.10), dbl=(0.085, 0.115),
                   gold=16, fill_gap=0.40, q_mel=0.00, hold_min=0.50, densify=0.45),
}


def log(*a):
    print(*a, flush=True)


# ----------------------------------------------------------------------------------------------
# 1. decode + 2. vocal separation
# ----------------------------------------------------------------------------------------------
def decode(song, cache):
    out = cache / "song44.wav"
    if not out.exists():
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(song), "-ar", str(SR), "-ac", "2",
                        "-c:a", "pcm_f32le", str(out)], check=True)
    return out


def _mdx_stft(x, n_fft, hop, win):
    xp = np.pad(x, ((0, 0), (n_fft // 2, n_fft // 2)), mode="reflect")
    T = 1 + (xp.shape[1] - n_fft) // hop
    idx = np.arange(n_fft)[None, :] + hop * np.arange(T)[:, None]
    return np.fft.rfft(xp[:, idx] * win, axis=-1).transpose(0, 2, 1)


def _mdx_istft(X, length, n_fft, hop, win):
    fr = np.fft.irfft(X.transpose(0, 2, 1), n=n_fft, axis=-1) * win
    C, T, _ = fr.shape
    out = np.zeros((C, n_fft + hop * (T - 1)), np.float32)
    nrm = np.zeros(out.shape[1], np.float32)
    for i in range(T):
        out[:, i * hop:i * hop + n_fft] += fr[:, i]
        nrm[i * hop:i * hop + n_fft] += win ** 2
    return (out / np.maximum(nrm, 1e-8))[:, n_fft // 2:n_fft // 2 + length]


def separate(wav, cache, model_path):
    """UVR-MDX-NET-Voc_FT: n_fft 7680, hop 1024, dim_f 3072, dim_t 256 (44.1 kHz stereo)."""
    import onnxruntime as ort
    import soundfile as sf
    voc, ins = cache / "vocals.wav", cache / "instrumental.wav"
    if voc.exists() and ins.exists():
        return voc, ins
    if not Path(model_path).exists():
        log("  tải mô hình tách giọng ...")
        urllib.request.urlretrieve(MODEL_URL, model_path)
    n_fft, hop, dim_f, dim_t = 7680, 1024, 3072, 256
    chunk = hop * (dim_t - 1)
    trim = n_fft // 2
    gen = chunk - n_fft
    win = np.hanning(n_fft + 1)[:-1].astype(np.float32)
    mix, sr = sf.read(str(wav), dtype="float32")
    mix = mix.T
    n = mix.shape[1]
    pad = gen - (n % gen)
    mp = np.concatenate([np.zeros((2, trim), np.float32), mix, np.zeros((2, pad + trim), np.float32)], 1)
    sess = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
    outs = []
    for i in range(0, n + pad, gen):
        ch = mp[:, i:i + chunk]
        if ch.shape[1] < chunk:
            ch = np.pad(ch, ((0, 0), (0, chunk - ch.shape[1])))
        S = _mdx_stft(ch, n_fft, hop, win)
        x = np.stack([S[0].real, S[0].imag, S[1].real, S[1].imag])[:, :dim_f]
        y = sess.run(None, {"input": x[None].astype(np.float32)})[0][0]
        full = np.zeros((4, n_fft // 2 + 1, dim_t), np.float32)
        full[:, :dim_f] = y
        Y = np.stack([full[0] + 1j * full[1], full[2] + 1j * full[3]])
        outs.append(_mdx_istft(Y, chunk, n_fft, hop, win)[:, trim:chunk - trim])
        log(f"    tách giọng {i // gen + 1}/{(n + pad) // gen}")
    v = np.concatenate(outs, 1)[:, :n] * 1.021
    sf.write(str(voc), v.T, sr)
    sf.write(str(ins), (mix - v).T, sr)
    return voc, ins


# ----------------------------------------------------------------------------------------------
# 3. features
# ----------------------------------------------------------------------------------------------
def load_mono(path):
    import soundfile as sf
    y, sr = sf.read(str(path), dtype="float32")
    return y.mean(1)


def log_flux(y, hop, n_fft, fmin, fmax, n_mels):
    """Spectral flux (log-mel, half-wave rectified) - the basis for onset detection."""
    import librosa
    S = librosa.feature.melspectrogram(y=y, sr=SR, n_fft=n_fft, hop_length=hop, n_mels=n_mels,
                                       fmin=fmin, fmax=fmax, power=2.0)
    L = np.log1p(S * 1e3)
    return np.maximum(0, np.diff(L, axis=1, prepend=L[:, :1])).sum(0)


def rms_db(y, hop):
    import librosa
    r = librosa.feature.rms(y=y, frame_length=2048, hop_length=hop, center=True)[0]
    return 20 * np.log10(r + 1e-7)


def parabolic(f, i):
    """Parabolic interpolation around the peak -> fractional frame index."""
    if i <= 0 or i >= len(f) - 1:
        return float(i)
    a, b, c = f[i - 1], f[i], f[i + 1]
    den = a - 2 * b + c
    return i + (0.5 * (a - c) / den if den != 0 else 0.0)


def extract_pitch(vocals, cache):
    import librosa
    fn = cache / "pyin.npz"
    if fn.exists():
        z = np.load(fn)
        return z["f0"], z["vf"]
    y = librosa.resample(vocals, orig_sr=SR, target_sr=22050)
    f0, vf, _ = librosa.pyin(y, fmin=librosa.note_to_hz("C3"), fmax=librosa.note_to_hz("C6"), sr=22050,
                             frame_length=1024, hop_length=128, fill_na=np.nan, resolution=0.1,
                             switch_prob=0.05)
    np.savez(fn, f0=f0, vf=vf)
    return f0, vf


# ----------------------------------------------------------------------------------------------
# 4. melody: clean pitch contour -> notes
# ----------------------------------------------------------------------------------------------
def clean_pitch(f0, vf, rv):
    """Returns midi (nan where there is no sound) and a boolean voiced array."""
    import librosa
    from scipy.ndimage import median_filter
    n = len(rv)
    f0, vf = f0[:n], vf[:n]
    active = rv > np.percentile(rv, 95) - 34                       # real vocals present (drops the reverb tail)
    m = np.where(np.isfinite(f0), librosa.hz_to_midi(np.where(np.isfinite(f0), f0, 100.0)), np.nan)
    ok = np.isfinite(m) & vf & active
    m2 = np.full(n, np.nan)
    m2[ok] = m[ok]
    idx = np.where(ok)[0]
    for a, b in zip(idx[:-1], idx[1:]):                            # patch gaps <= 4 frames (23 ms)
        if 1 < b - a <= 5:
            m2[a:b + 1] = np.interp(np.arange(a, b + 1), [a, b], [m2[a], m2[b]])
    voiced = np.isfinite(m2)
    # fix octave jumps: compare with the sliding median over ±1 s
    W = int(1.0 / FR)
    for i in np.where(voiced)[0]:
        s = m2[max(0, i - W):i + W + 1]
        s = s[np.isfinite(s)]
        if len(s) < 8:
            continue
        med = np.median(s)
        for sh in (-12, 12, -24, 24):
            if abs(m2[i] - med) > 7 and abs(m2[i] + sh - med) < 5:
                m2[i] += sh
                break
    mf = m2.copy()                                                 # 7-frame (40 ms) median within each voiced run
    runs = np.split(np.arange(n), np.where(np.diff(voiced.astype(int)) != 0)[0] + 1)
    for r in runs:
        if voiced[r[0]] and len(r) >= 7:
            mf[r] = median_filter(m2[r], size=7, mode="nearest")
    return mf, voiced


def vocal_onset_candidates(fv, rv):
    """Vocal flux peaks with 'rise' (energy increase) and 'dip' (the trough before it)."""
    from scipy.signal import find_peaks
    k = np.ones(3) / 3
    fs = np.convolve(fv, k, mode="same")
    thr = np.median(fs) + 0.8 * np.std(fs)
    pk, _ = find_peaks(fs, height=thr, distance=int(0.05 / FR))
    out = []
    w = int(0.07 / FR)
    for p in pk:
        a = max(0, p - w)
        dip = rv[a:p + 1].min()
        rise = rv[p:min(len(rv), p + int(0.03 / FR))].max() - dip
        before = rv[a:p].max() - dip if p > a else 0
        out.append(dict(i=int(p), h=float(fs[p]), rise=float(rise), dip=float(before)))
    return out, fs


def segment_notes(m, voiced, onset_c):
    """State machine: start a new note when (a) the voice stops, (b) pitch deviates >=0.8 semitone for >= 5 frames,
    (c) the same pitch is re-articulated (flux peak after an energy dip)."""
    n = len(m)
    re_art = set(c["i"] for c in onset_c if c["rise"] >= 4.0 and c["dip"] >= 2.5)
    min_part = int(0.035 / FR)
    gap_tol = int(0.040 / FR)
    segs = []
    i = 0
    while i < n:
        if not voiced[i]:
            i += 1
            continue
        s, buf, j, dev, split = i, [m[i]], i + 1, 0, None
        while j < n:
            if not voiced[j]:
                k = j
                while k < n and not voiced[k] and k - j <= gap_tol:
                    k += 1
                if k < n and voiced[k] and k - j <= gap_tol:
                    j = k
                    continue
                break
            if j - s >= min_part and any((j - d) in re_art for d in (0, 1, 2, 3)):
                split = j
                break
            cur = np.median(buf[-int(0.07 / FR):])
            if abs(m[j] - cur) >= 0.8:
                dev += 1
                if dev >= 5:
                    split = j - dev + 1
                    break
            else:
                dev = 0
            buf.append(m[j])
            j += 1
        e = split if split is not None else j
        e = max(e, s + 1)
        segs.append([s, e])
        i = e
    return segs


def build_melody(m, voiced, onset_c, fv_fine_peaks, rv, fv):
    """From segments -> list of melody notes, merging tails, refining onsets."""
    segs = segment_notes(m, voiced, onset_c)
    min_len = int(0.080 / FR)
    notes = []
    for s, e in segs:
        v = m[s:e]
        v = v[np.isfinite(v)]
        if len(v) < min_len:
            continue
        core = v[int(0.02 / FR):-int(0.02 / FR)] if len(v) > 12 else v
        notes.append(dict(i0=s, i1=e, p=float(np.median(core))))

    # merge: (1) short tails with no onset, (2) adjacent same-pitch notes with no onset / silence between them
    onset_idx = np.array(sorted(c["i"] for c in onset_c if c["rise"] >= 4.0))
    def has_onset(a, b):
        return bool(len(onset_idx) and np.any((onset_idx >= a - 2) & (onset_idx <= b + 2)))
    merged = []
    for nt in notes:
        if merged:
            pv = merged[-1]
            gap = (nt["i0"] - pv["i1"]) * FR
            dur_prev = (pv["i1"] - pv["i0"]) * FR
            dur_cur = (nt["i1"] - nt["i0"]) * FR
            same = abs(nt["p"] - pv["p"]) < 0.6
            tail = dur_cur < 0.20 and dur_prev >= 0.30 and abs(nt["p"] - pv["p"]) < 3.5
            if gap < 0.05 and not has_onset(nt["i0"], nt["i0"]) and (same or tail):
                pv["i1"] = nt["i1"]
                continue
        merged.append(nt)
    notes = merged

    # refine onset: find the vocal flux peak near i0 (±50 ms), not passing the previous note
    out = []
    for k, nt in enumerate(notes):
        i0 = nt["i0"]
        lo = max(0, i0 - int(0.05 / FR))
        if out:
            lo = max(lo, int(out[-1]["i0f"] + 0.04 / FR))
        hi = min(len(fv) - 1, i0 + int(0.05 / FR))
        t_on = None
        strength = 0.0
        if hi > lo + 2:
            seg = fv[lo:hi + 1]
            j = int(np.argmax(seg)) + lo
            floor = np.median(fv) + 0.5 * np.std(fv)
            if fv[j] > floor:
                t_on = (parabolic(fv, j) * FR) + BIAS_VOCAL
                strength = float(fv[j])
        if t_on is None:
            t_on = i0 * FR
        nt2 = dict(nt)
        nt2["i0f"] = t_on / FR
        nt2["t"] = float(t_on)
        # end: when energy drops 12 dB below the peak within the note, or at the end of the segment
        a, b = nt["i0"], nt["i1"]
        pk = rv[a:b].max() if b > a else rv[a]
        below = np.where(rv[a:b] < pk - 12)[0]
        below = below[below > int(0.15 / FR)]
        i_end = a + int(below[0]) if len(below) else b
        nt2["t_end"] = float(max(min(b, i_end) * FR, t_on + 0.06))
        nt2["on_strength"] = strength
        out.append(nt2)
    return out


# ----------------------------------------------------------------------------------------------
# 5. beat grid
# ----------------------------------------------------------------------------------------------
def detect_inst_events(inst):
    """Rhythm events in the accompaniment: flux peaks with prominence, strength normalized by the local neighborhood."""
    from scipy.signal import find_peaks
    f = log_flux(inst, HOP_FINE, 1024, 30, 12000, 96)
    fs = np.convolve(f, np.ones(3) / 3, mode="same")
    win = int(1.5 / FR_FINE)
    pk, pr = find_peaks(fs, prominence=np.percentile(fs, 55) * 0.4, distance=int(0.045 / FR_FINE))
    ev = []
    for p, prom in zip(pk, pr["prominences"]):
        a, b = max(0, p - win), min(len(fs), p + win)
        loc = fs[a:b]
        med, p90 = np.median(loc), np.percentile(loc, 92)
        s = (fs[p] - med) / max(p90 - med, 1e-6)
        ev.append(dict(t=float(parabolic(fs, p) * FR_FINE + BIAS_STRUM), s=float(max(0.0, s)), prom=float(prom)))
    return ev, f


def fit_grid(events):
    """Find the BPM + 1/8-grid phase from strong events. Returns (bpm, off8) for the 1/8 grid: off8 + k*E."""
    t = np.array([e["t"] for e in events])
    s = np.array([e["s"] for e in events])
    keep = s >= np.percentile(s, 50)
    t, s = t[keep], s[keep]
    best = None
    for bpm in np.arange(100.0, 160.0, 0.05):
        E = 60.0 / bpm / 2
        z = np.sum(s * np.exp(2j * np.pi * t / E))
        r = abs(z) / s.sum()
        if best is None or r > best[0]:
            best = (r, bpm, np.angle(z))
    r, bpm, ph = best
    E = 60.0 / bpm / 2
    off = ph / (2 * np.pi) * E
    # linear-regression refinement on events lying close to the grid (<20 ms)
    for _ in range(3):
        k = np.round((t - off) / E)
        res = t - (off + k * E)
        ok = np.abs(res) < 0.020
        A = np.vstack([np.ones(ok.sum()), k[ok]]).T
        (a, b), *_ = np.linalg.lstsq(A, t[ok], rcond=None)
        off, E = a, b
    bpm = 60.0 / (2 * E)
    k = np.round((t - off) / E)
    res = t - (off + k * E)
    stats = dict(concentration=float(r), median_abs_res_ms=float(np.median(np.abs(res)) * 1000),
                 frac_within_15ms=float(np.mean(np.abs(res) < 0.015)))
    return float(bpm), float(off), stats


def find_downbeat(inst, off, E, dur):
    """Downbeat phase over 8 cells (0..7), based on chord (bass/chroma) novelty at each 1/8 cell."""
    import librosa
    C = librosa.feature.chroma_cqt(y=inst, sr=SR, hop_length=512, fmin=librosa.note_to_hz("C2"),
                                   n_octaves=4, n_chroma=12, bins_per_octave=36)
    C = C / (C.sum(0, keepdims=True) + 1e-6)
    t = np.arange(C.shape[1]) * 512 / SR
    K = int((dur - off) / E) - 1
    cells = np.zeros((K, 12))
    for k in range(K):
        a = off + k * E
        msk = (t >= a + 0.03) & (t < a + E - 0.01)
        if msk.any():
            cells[k] = C[:, msk].mean(1)
    nov = np.zeros(K)
    for i in range(2, K - 2):
        A, B = cells[i - 2:i].mean(0), cells[i:i + 2].mean(0)
        nov[i] = 1 - np.dot(A, B) / (np.linalg.norm(A) * np.linalg.norm(B) + 1e-9)
    k = np.arange(K)
    prof8 = np.array([nov[(k % 8) == r].sum() for r in range(8)])
    prof8 = prof8 / prof8.sum()
    return prof8


def make_grid(bpm, off, down_phase, dur):
    """beats (every beat) and downbeats (every 4/4 bar). down_phase = index of the 1/8 cell (0..7) that is the downbeat."""
    E = 60.0 / bpm / 2
    beats, downs = [], []
    k = -16
    while off + k * E < dur:
        t = off + k * E
        if t >= 0 and (k - down_phase) % 2 == 0:
            beats.append(round(t, 4))
            if (k - down_phase) % 8 == 0:
                downs.append(round(t, 4))
        k += 1
    return beats, downs


class Grid:
    """Query the sub-grid (1/8, 1/16 beat) around a given time."""

    def __init__(self, bpm, off):
        self.E = 60.0 / bpm / 2
        self.off = off

    def nearest(self, t, step_div=1):
        step = self.E / step_div
        k = round((t - self.off) / step)
        tg = self.off + k * step
        return tg, abs(tg - t), int(k)

    def snap(self, t, tol8=0.040, tol16=0.030):
        """Snap to the 1/8 grid if <= tol8, otherwise to 1/16 if <= tol16, otherwise leave as is."""
        t8, d8, _ = self.nearest(t, 1)
        if d8 <= tol8:
            return float(t8), "8"
        t16, d16, _ = self.nearest(t, 2)
        if d16 <= tol16:
            return float(t16), "16"
        return float(t), "raw"

    def beat_pos(self, t, down_phase):
        """(is_beat, is_downbeat, offset_s) of the nearest 1/8 cell."""
        tg, d, k = self.nearest(t, 1)
        is_beat = ((k - down_phase) % 2 == 0)
        is_down = ((k - down_phase) % 8 == 0)
        return is_beat, is_down, d


# ----------------------------------------------------------------------------------------------
# 7. sections, phrases, hook
# ----------------------------------------------------------------------------------------------
def analyse_sections(rm, rv, ri, bpm, down_t0, dur):
    from sklearn.cluster import AgglomerativeClustering
    bar = 8 * 60.0 / bpm / 2
    t = np.arange(len(rm)) * FR
    nb = int((dur - down_t0) / bar) + 1
    feats, spans = [], []
    vthr = np.percentile(rv, 95) - 30
    for b in range(nb):
        a, e = down_t0 + b * bar, min(dur, down_t0 + (b + 1) * bar)
        msk = (t >= a) & (t < e)
        if msk.sum() < 3:
            continue
        feats.append([rm[msk].mean(), ri[msk].mean(), rv[msk].mean(), float(np.mean(rv[msk] > vthr))])
        spans.append((a, e))
    feats = np.array(feats)
    Z = (feats - feats.mean(0)) / (feats.std(0) + 1e-6)
    # light smoothing, then cluster ONLY between adjacent bars (chain-shaped connectivity)
    Zs = np.array([Z[max(0, i - 1):i + 2].mean(0) for i in range(len(Z))])
    from scipy.sparse import diags
    n = len(Zs)
    conn = diags([np.ones(n - 1), np.ones(n - 1)], [-1, 1], shape=(n, n))
    K = 8
    lab = AgglomerativeClustering(n_clusters=K, connectivity=conn, linkage="ward").fit_predict(Zs)
    secs = []
    s0 = 0
    for i in range(1, n + 1):
        if i == n or lab[i] != lab[i - 1]:
            secs.append(dict(b0=s0, b1=i))
            s0 = i
    # merge sections that are too short (< 3 bars) into the most similar neighbor
    changed = True
    while changed and len(secs) > 3:
        changed = False
        for i, sc in enumerate(secs):
            if sc["b1"] - sc["b0"] < 3 and 0 < i < len(secs) - 1:
                L, Rr = secs[i - 1], secs[i + 1]
                f = Zs[sc["b0"]:sc["b1"]].mean(0)
                dl = np.linalg.norm(f - Zs[L["b0"]:L["b1"]].mean(0))
                dr = np.linalg.norm(f - Zs[Rr["b0"]:Rr["b1"]].mean(0))
                if dl <= dr:
                    L["b1"] = sc["b1"]
                else:
                    Rr["b0"] = sc["b0"]
                secs.pop(i)
                changed = True
                break
    en = np.array([feats[s["b0"]:s["b1"], 0].mean() for s in secs])
    vact = np.array([feats[s["b0"]:s["b1"], 3].mean() for s in secs])
    en01 = (en - en.min()) / max(en.max() - en.min(), 1e-6)
    order = np.argsort(-en01)
    out = []
    for i, s in enumerate(secs):
        if vact[i] < 0.35:
            label = "break" if 0 < i < len(secs) - 1 else ("intro" if i == 0 else "outro")
        elif en01[i] >= 0.72:
            label = "chorus"
        elif en01[i] >= 0.35:
            label = "pre-chorus"
        else:
            label = "verse"
        out.append(dict(t0=round(spans[s["b0"]][0], 3), t1=round(spans[s["b1"] - 1][1], 3),
                        energy=round(float(en01[i]), 3), label=label, vocal=round(float(vact[i]), 2)))
    out[0]["t0"] = 0.0
    out[-1]["t1"] = round(dur, 3)
    return out, bar


def section_at(sections, t):
    for s in sections:
        if s["t0"] <= t < s["t1"]:
            return s
    return sections[-1]


def split_phrases(mel, gap=0.42):
    """Phrase = a run of consecutive notes, split when the rest is >= gap seconds."""
    phr, cur = [], [0]
    for i in range(1, len(mel)):
        if mel[i]["t"] - mel[i - 1]["t_end"] >= gap:
            phr.append(cur)
            cur = []
        cur.append(i)
    phr.append(cur)
    for pi, idxs in enumerate(phr):
        for j, i in enumerate(idxs):
            mel[i]["phrase"] = pi
            mel[i]["phrase_first"] = (j == 0)
            mel[i]["phrase_last"] = (j == len(idxs) - 1)
    return [dict(t0=round(mel[ix[0]]["t"], 3), t1=round(mel[ix[-1]]["t_end"], 3), n=len(ix)) for ix in phr]


def choose_hook(sections, downs, mel, phrases, bar):
    """An 8-bar span (~14.8 s) inside the chorus, starting exactly on a downbeat close to the start of a sung phrase."""
    best = None
    ph_starts = np.array([p["t0"] for p in phrases])
    for i, d in enumerate(downs[:-9]):
        for nbar in (8, 9, 10):
            if i + nbar >= len(downs):
                continue
            a, b = d, downs[i + nbar]
            if not (14.0 <= b - a <= 20.0):
                continue
            nn = [x for x in mel if a <= x["t"] < b]
            if len(nn) < 10:
                continue
            sec = section_at(sections, (a + b) / 2)
            cover = sum(min(x["t_end"], b) - x["t"] for x in nn) / (b - a)           # how much of the span the vocals cover
            near = np.min(np.abs(ph_starts - a)) if len(ph_starts) else 9
            pstd = np.std([x["p"] for x in nn])
            score = (1.0 * (sec["label"] == "chorus") + 0.8 * sec["energy"] + 1.2 * cover + 0.15 * pstd
                     + (0.8 if near < 0.35 else 0) - 0.02 * abs(nbar - 8) * 10)
            if best is None or score > best[0]:
                best = (score, a, b)
    return dict(start=round(best[1], 3), end=round(best[2], 3))


# ----------------------------------------------------------------------------------------------
# 8. build the chart for each difficulty
# ----------------------------------------------------------------------------------------------
def pitch_bands(pitches):
    """Semitone thresholds that divide the pitches evenly into 4 lanes by the 25/50/75 percentiles (rounded to semitones -> same pitch = same lane)."""
    r = np.round(pitches)
    edges = []
    for q in (30, 52, 70):
        edges.append(np.percentile(r, q))
    # put the boundary between two whole semitones (x.5) so notes of the same pitch always fall in the same lane
    edges = [math.floor(e) + 0.5 if True else e for e in edges]
    for i in range(1, 3):
        if edges[i] <= edges[i - 1]:
            edges[i] = edges[i - 1] + 1
    return edges


def lane_of(p, edges):
    r = round(p)
    return int(sum(r > e for e in edges))


def build_candidates(mel, rhythm, grid, down_phase, sections, bpm):
    """Merge melody notes + rhythm events into one candidate list with priority scores."""
    cands = []
    ev_t = np.array([e["t"] for e in rhythm]) if rhythm else np.array([])
    for k, n in enumerate(mel):
        t, how = grid.snap(n["t"])
        shift = t - n["t"]
        acc = 0.0
        if len(ev_t):                                         # coincides with a strong accompaniment event?
            j = int(np.argmin(np.abs(ev_t - t)))
            if abs(ev_t[j] - t) <= 0.05:
                acc = rhythm[j]["s"]
        is_beat, is_down, _ = grid.beat_pos(t, down_phase)
        dur = n["t_end"] - n["t"]
        sc = (1.0 + 0.45 * min(1.0, n["on_strength"] / 25.0) + 0.35 * min(1.0, dur / 0.8)
              + 0.25 * n.get("phrase_first", False) + 0.3 * n.get("phrase_last", False)
              + 0.25 * min(1.0, acc) + 0.12 * is_beat)
        cands.append(dict(kind="mel", t=float(t), raw_t=n["t"], snap=how, shift=float(shift), p=n["p"],
                          dur=float(dur), score=float(sc), acc=float(acc), beat=is_beat, down=is_down,
                          phrase=n["phrase"], pfirst=n.get("phrase_first", False), plast=n.get("phrase_last", False),
                          src=k))
    mel_t = np.array([c["t"] for c in cands])
    mel_end = np.array([c["t"] + c["dur"] for c in cands])
    for e in rhythm:
        t, how = grid.snap(e["t"], tol8=0.030, tol16=0.025)
        is_beat, is_down, _ = grid.beat_pos(t, down_phase)
        # skip if it nearly coincides with a melody note (already counted in that note's 'acc')
        if len(mel_t) and np.min(np.abs(mel_t - t)) < 0.06:
            continue
        sc = 0.30 + 0.55 * min(1.0, e["s"]) + 0.14 * is_beat + 0.08 * is_down
        cands.append(dict(kind="rhy", t=float(t), raw_t=e["t"], snap=how, shift=float(t - e["t"]), p=float("nan"),
                          dur=0.0, score=float(sc), acc=float(e["s"]), beat=is_beat, down=is_down,
                          phrase=-1, pfirst=False, plast=False, s=e["s"]))
    cands.sort(key=lambda c: c["t"])
    # give rhythm notes the pitch of the melody note that is sounding / just sounded
    last_p, last_end = None, -9
    mi = 0
    for c in cands:
        if c["kind"] == "mel":
            last_p, last_end = c["p"], c["t"] + c["dur"]
        else:
            if last_p is not None and c["t"] - last_end < 1.5:
                c["p"] = last_p
    # rhythm notes at the start of the song have no pitch yet -> use the first melody note's pitch
    first_p = next((c["p"] for c in cands if c["kind"] == "mel"), 62.0)
    for c in cands:
        if not np.isfinite(c["p"]):
            nxt = next((x["p"] for x in cands if x["kind"] == "mel" and x["t"] > c["t"]), first_p)
            c["p"] = nxt
    return cands


def select_notes(cands, cfg, thr_mel, thr_rhy, dur_total):
    """Select notes: melody first (high -> low score), then rhythm events; respect the minimum spacing;
    finally fill long gaps with the remaining rhythm events."""
    gap = cfg["min_gap"]
    chosen = []
    times = []

    def free(t, g=gap):
        for x in times:
            if abs(x - t) < g:
                return False
        return True

    import bisect
    sel_t = []

    def can_add(t):
        i = bisect.bisect_left(sel_t, t)
        if i < len(sel_t) and sel_t[i] - t < gap:
            return False
        if i > 0 and t - sel_t[i - 1] < gap:
            return False
        return True

    def add(c):
        bisect.insort(sel_t, c["t"])
        chosen.append(c)

    mel = sorted([c for c in cands if c["kind"] == "mel" and c["score"] >= thr_mel], key=lambda c: -c["score"])
    for c in mel:
        if can_add(c["t"]):
            add(c)
    # prefer rhythm events ON the grid (snap != raw): evenly placed -> they block each other less, reaching higher density
    rhy = sorted([c for c in cands if c["kind"] == "rhy" and c["score"] >= thr_rhy],
                 key=lambda c: -(c["score"] + (0.35 if c["snap"] != "raw" else 0.0) + (0.2 if c["beat"] else 0.0)))
    for c in rhy:
        if can_add(c["t"]):
            add(c)
    # densify: fill the remaining empty 1/8 positions (with real music events) so the song isn't "sparse"
    if cfg.get("densify"):
        rest = sorted([c for c in cands if c["kind"] == "rhy" and c["snap"] == "8" and c["score"] >= max(thr_rhy, cfg["densify"])
                       and c not in chosen], key=lambda c: -c["score"])
        for c in rest:
            if can_add(c["t"]):
                add(c)
    # fill gaps: spacing between two adjacent notes > fill_gap -> add the strongest rhythm event lying between them
    pool = sorted([c for c in cands if c["kind"] == "rhy" and c not in chosen and c["score"] >= 0.45],
                  key=lambda c: -c["score"])
    for _ in range(3):
        chosen.sort(key=lambda c: c["t"])
        ends = [(c["t"], c["t"] + (c["dur"] if c.get("hold_cand") else 0)) for c in chosen]
        added = False
        for c in pool:
            if c in chosen:
                continue
            i = bisect.bisect_left(sel_t, c["t"])
            prev_t = sel_t[i - 1] if i > 0 else -9
            next_t = sel_t[i] if i < len(sel_t) else 1e9
            if next_t - prev_t > cfg["fill_gap"] and can_add(c["t"]) and min(c["t"] - prev_t, next_t - c["t"]) >= max(gap, 0.25 * (next_t - prev_t)):
                add(c)
                added = True
        if not added:
            break
    chosen.sort(key=lambda c: c["t"])
    return chosen


def build_level(level, cands, mel_pitches, sections, phrases, edges, bpm, dur_total, q_rhy, down_phase, grid, rhythm_all):
    cfg = LEVEL_CFG[level]
    mscores = np.array([c["score"] for c in cands if c["kind"] == "mel"])
    rscores = np.array([c["score"] for c in cands if c["kind"] == "rhy"])
    thr_mel = float(np.quantile(mscores, cfg["q_mel"])) if cfg["q_mel"] > 0 else -1
    thr_rhy = float(np.quantile(rscores, q_rhy))
    chosen = select_notes([dict(c) for c in cands], cfg, thr_mel, thr_rhy, dur_total)
    notes = [dict(c) for c in chosen]

    # --- hold: sustained melody notes ---------------------------------------------------------
    N = len(notes)
    lo, hi = cfg["hold"]
    want = int(round(N * (lo + hi) / 2))
    hc = [n for n in notes if n["kind"] == "mel" and n["dur"] >= cfg["hold_min"]]
    hc.sort(key=lambda n: -(n["dur"] * (1.0 + 0.3 * n["plast"]) + 0.2 * n["acc"]))
    holds = hc[:want]
    for n in holds:
        n["hold"] = True
        n["d"] = float(min(4.0, max(0.5, n["dur"] - 0.06)))
    # during a hold keep only a few clear rhythm notes (at most 2 on normal, 3 on hard), drop the rest
    drop = set()
    ordered = sorted(notes, key=lambda n: n["t"])
    for h in holds:
        inside = [x for x in ordered if h["t"] + 0.02 < x["t"] < h["t"] + h["d"] and x is not h]
        inside = [x for x in inside if id(x) not in drop]
        keep = []                                       # times of the notes kept during the hold
        rh = [x for x in inside if x["kind"] == "rhy" and x["score"] >= 0.5 and x["beat"] and not x.get("hold")]
        if level != "easy":
            # while one finger holds, the other finger still taps a few clear rhythm notes, >= 0.35 s apart
            quota = 2 if level == "normal" else 3
            for x in sorted(rh, key=lambda x: -x["score"]):
                if len(keep) >= quota:
                    break
                if all(abs(x["t"] - k) >= 0.35 for k in keep) and x["t"] - h["t"] > 0.25 and h["t"] + h["d"] - x["t"] > 0.2:
                    keep.append(x["t"])
        for x in inside:
            if x["t"] not in keep:
                if x.get("hold"):
                    x.pop("hold", None)
                    x.pop("d", None)
                drop.add(id(x))
    notes = [n for n in ordered if id(n) not in drop]
    return notes, cfg, edges


def assign_lanes(notes, edges, cfg):
    """Assign lanes by melodic contour + anti-monotony rules + avoiding overlapping holds."""
    notes.sort(key=lambda n: n["t"])
    mel_idx = [i for i, n in enumerate(notes) if n["kind"] == "mel"]
    nxt_mel_lane = [None] * len(notes)
    nxt_mel_p = [None] * len(notes)
    cur = None
    curp = None
    for i in range(len(notes) - 1, -1, -1):
        nxt_mel_lane[i] = cur
        nxt_mel_p[i] = curp
        if notes[i]["kind"] == "mel":
            cur = lane_of(notes[i]["p"], edges)
            curp = notes[i]["p"]
    hold_until = [-9.0] * 4          # time each lane becomes free again (while holding)
    last_t = [-9.0] * 4              # time of the latest note in each lane
    hist = []                        # (lane, t) history
    alt = 1
    min_same = cfg["min_same"]
    for i, n in enumerate(notes):
        t = n["t"]
        if n["kind"] == "mel":
            L = lane_of(n["p"], edges)
        else:
            prev = hist[-1][0] if hist else 1
            nl = nxt_mel_lane[i]
            if nl is not None and nl != prev:
                L = prev + (1 if nl > prev else -1)
            else:
                alt = -alt
                L = prev + alt
                if not 0 <= L <= 3:
                    L = prev - alt
            L = min(3, max(0, L))
        # anti-monotony: after 3 notes in the same lane, the 4th must change lane (toward the next pitch)
        if len(hist) >= 3 and all(h[0] == L for h in hist[-3:]):
            np_ = nxt_mel_p[i]
            d = 1 if (np_ is not None and np_ > n["p"]) else -1
            if np_ is None or abs(np_ - n["p"]) < 0.5:
                d = 1 if L <= 1 else -1
            L2 = L + d
            if not 0 <= L2 <= 3:
                L2 = L - d
            L = L2
        # avoid consecutive 3-lane jumps within < 0.25 s
        if len(hist) >= 2:
            (l1, t1), (l2, t2) = hist[-2], hist[-1]
            if abs(l2 - l1) == 3 and abs(L - l2) == 3 and t - t2 < 0.25 and t2 - t1 < 0.25:
                L = l2 + (2 if L > l2 else -2)
        # don't place in a lane that is being held, or too close to a note in the same lane
        def busy(l):
            return t < hold_until[l] - 1e-6 or t - last_t[l] < min_same - 1e-6
        if busy(L):
            order = sorted(range(4), key=lambda l: (abs(l - L), l))
            for l in order:
                if not busy(l):
                    L = l
                    break
        n["l"] = L
        last_t[L] = t
        if n.get("hold"):
            hold_until[L] = t + n["d"] + min_same
        hist.append((L, t))
    return notes


def add_doubles_and_gold(notes, cfg, sections, phrases, level):
    N = len(notes)
    lo, hi = cfg["dbl"]
    want = int(round(N * (lo + hi) / 2))
    if level == "easy":
        want = 1
    holds = [(n["t"], n["t"] + n["d"], n["l"]) for n in notes if n.get("hold")]
    hold_ends = sorted(e for _, e, _ in holds)

    def eligible(n):
        if n.get("hold") or n["kind"] == "mel" and n["dur"] > 0.9:
            return False
        for (a, b, l) in holds:                      # no doubles while a hold is active, nor for 0.35 s after it
            if a - 0.15 < n["t"] < b + 0.35:
                return False
        return True

    def dscore(n):
        sec = section_at(sections, n["t"])
        s = 0.5 * n["score"] + 0.8 * n["acc"]
        s *= (0.55 + 0.9 * sec["energy"])
        s *= 1.5 if n["down"] else (1.0 if n["beat"] else 0.55)
        if n["kind"] == "mel":
            s *= 1.15
        return s
    cand = sorted([n for n in notes if eligible(n)], key=lambda n: -dscore(n))
    chosen = []
    min_sep = 3.0 if level == "easy" else (1.1 if level == "normal" else 0.8)
    for n in cand:
        if len(chosen) >= want:
            break
        if all(abs(n["t"] - c["t"]) >= min_sep for c in chosen):
            chosen.append(n)
    pair = {0: 2, 1: 3, 2: 0, 3: 1}
    for n in chosen:
        l2 = pair[n["l"]]
        # if the paired lane is being held, use another lane that isn't adjacent
        for cand_l in (l2, 3 - n["l"], (n["l"] + 2) % 4):
            if cand_l != n["l"] and not any(a - 0.2 < n["t"] < b + 0.1 and l == cand_l for a, b, l in holds):
                n["l2"] = cand_l
                break
        else:
            continue
    # ---- gold: ~1 note per "worthwhile" phrase, >= 6 s apart ---------------------------------
    by_phrase = {}
    for n in notes:
        if n["kind"] == "mel" and n["phrase"] >= 0:
            by_phrase.setdefault(n["phrase"], []).append(n)
    pc = []
    for ph, ns in by_phrase.items():
        last = [x for x in ns if x["plast"]]
        top = max(ns, key=lambda x: (x["p"], x["dur"]))
        pick = last[-1] if last and (last[-1].get("hold") or last[-1]["dur"] >= 0.45) else top
        sec = section_at(sections, pick["t"])
        sc = (1.0 * bool(pick.get("hold")) + 0.6 * min(1.0, pick["dur"] / 1.0) + 0.9 * sec["energy"]
              + 0.01 * pick["p"] + 0.2 * (pick["plast"]))
        pc.append((sc, pick))
    pc.sort(key=lambda x: -x[0])
    gold = []
    sep = 7.5 if level != "hard" else 5.5
    for sc, n in pc:
        if len(gold) >= cfg["gold"]:
            break
        if all(abs(n["t"] - g["t"]) >= sep for g in gold):
            gold.append(n)
    for n in gold:
        n["g"] = 1
    return notes


def tune_level(level, cands, mel_pitches, sections, phrases, edges, bpm, dur_total, down_phase, grid, rhythm_all,
               t_first, t_last):
    cfg = LEVEL_CFG[level]
    lo, hi = cfg["target"]
    mid = (lo + hi) / 2
    active = max(1.0, t_last - t_first)
    best = None
    for q in np.linspace(0.0, 0.98, 50):
        notes, cfg_, _ = build_level(level, cands, mel_pitches, sections, phrases, edges, bpm, dur_total, float(q),
                                     down_phase, grid, None)
        dens = len(notes) / active
        # prefer a density inside the target range and close to its middle
        err = abs(dens - mid)
        if best is None or err < best[0]:
            best = (err, q, dens)
    return best[1], best[2]


# ----------------------------------------------------------------------------------------------
# main
# ----------------------------------------------------------------------------------------------
def run(song, out, cache, model):
    t00 = time.time()
    import librosa  # noqa
    out.mkdir(parents=True, exist_ok=True)
    cache.mkdir(parents=True, exist_ok=True)
    log("1/9 decode")
    wav = decode(song, cache)
    log("2/9 tách giọng (MDX-Net, ~2.5 phút lần đầu)")
    voc_p, ins_p = separate(wav, cache, model)
    vocals, inst, mix = load_mono(voc_p), load_mono(ins_p), load_mono(wav)
    dur = len(mix) / SR
    log("3/9 đặc trưng + pitch")
    rv, ri, rm = rms_db(vocals, HOP), rms_db(inst, HOP), rms_db(mix, HOP)
    fv = log_flux(vocals, HOP, 1024, 60, 8000, 80)
    f0, vf = extract_pitch(vocals, cache)
    n = min(len(rv), len(f0))
    rv, ri, rm, fv = rv[:n], ri[:n], rm[:n], fv[:n]
    log("4/9 giai điệu")
    m, voiced = clean_pitch(f0, vf, rv)
    onset_c, _ = vocal_onset_candidates(fv, rv)
    mel = build_melody(m, voiced, onset_c, None, rv, fv)
    phrases = split_phrases(mel)
    log(f"   {len(mel)} nốt giai điệu, {len(phrases)} câu hát")
    log("5/9 lưới nhịp")
    rhythm, _ = detect_inst_events(inst)
    bpm, off, gstats = fit_grid(rhythm)
    E = 60.0 / bpm / 2
    prof8 = find_downbeat(inst, off, E, dur)
    down_phase = int(np.argmax(prof8))
    beats, downs = make_grid(bpm, off, down_phase, dur)
    grid = Grid(bpm, off)
    log(f"   bpm={bpm:.3f} off8={off:.4f} downbeat phase={down_phase} {gstats}")
    log("6/9 đoạn bài + hook")
    sections, bar = analyse_sections(rm, rv, ri, bpm, downs[0], dur)
    hook = choose_hook(sections, downs, mel, phrases, bar)
    log("7/9 ứng viên nốt")
    cands = build_candidates(mel, rhythm, grid, down_phase, sections, bpm)
    pitches = np.array([c["p"] for c in cands if c["kind"] == "mel"])
    edges = pitch_bands(pitches)
    t_first = min(c["t"] for c in cands)
    t_last = max(c["t"] for c in cands)
    log("8/9 dựng 3 độ khó")
    levels = {}
    info = {}
    for lv in ("easy", "normal", "hard"):
        q, dens = tune_level(lv, cands, pitches, sections, phrases, edges, bpm, dur, down_phase, grid, rhythm,
                             t_first, t_last)
        notes, cfg, _ = build_level(lv, cands, pitches, sections, phrases, edges, bpm, dur, q, down_phase, grid, None)
        notes = [n for n in notes if n["t"] < dur - 0.6]            # no notes right at the end of the song (it has already faded out)
        lv_edges = pitch_bands(np.array([n["p"] for n in notes]))  # split lanes by the percentiles of the chosen notes THEMSELVES -> all 4 lanes used evenly
        notes = assign_lanes(notes, lv_edges, cfg)
        notes = add_doubles_and_gold(notes, cfg, sections, phrases, lv)
        levels[lv] = notes
        info[lv] = dict(q=q, dens=dens)
        log(f"   {lv}: {len(notes)} nốt, {len(notes) / (t_last - t_first):.2f}/s (q_rhy={q:.2f})")
    return dict(wav=wav, vocals=vocals, inst=inst, mix=mix, dur=dur, rv=rv, ri=ri, rm=rm, fv=fv, m=m, voiced=voiced,
                mel=mel, phrases=phrases, rhythm=rhythm, bpm=bpm, off=off, gstats=gstats, prof8=prof8,
                down_phase=down_phase, beats=beats, downs=downs, sections=sections, hook=hook, cands=cands,
                edges=edges, levels=levels, info=info, t_first=t_first, t_last=t_last)


def export(R, out):
    def note_json(n):
        o = dict(t=round(n["t"], 3), l=int(n["l"]), p=round(float(n["p"]), 1))
        if n.get("hold"):
            o["d"] = round(n["d"], 3)
        if n.get("l2") is not None:
            o["l2"] = int(n["l2"])
        if n.get("g"):
            o["g"] = 1
        return o
    chart = dict(version=1, bpm=round(R["bpm"], 3), duration=round(R["dur"], 3), firstBeat=R["beats"][0],
                 beats=R["beats"], downbeats=R["downs"], hook=R["hook"],
                 sections=[dict(t0=s["t0"], t1=s["t1"], energy=s["energy"], label=s["label"]) for s in R["sections"]],
                 phrases=R["phrases"],
                 levels={lv: dict(notes=[note_json(n) for n in ns]) for lv, ns in R["levels"].items()})
    (out / "chart.json").write_text(json.dumps(chart, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (out / "chart.js").write_text("window.CHART = " + json.dumps(chart, ensure_ascii=False, separators=(",", ":"))
                                  + ";\n", encoding="utf-8")
    return chart


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--song", required=True)
    ap.add_argument("--out", default="chart")
    ap.add_argument("--cache", default="cache")
    ap.add_argument("--model", default=None)
    ap.add_argument("--verify", action="store_true")
    a = ap.parse_args()
    cache = Path(a.cache)
    R = run(Path(a.song), Path(a.out), cache, a.model or str(cache / "UVR-MDX-NET-Voc_FT.onnx"))
    chart = export(R, Path(a.out))
    if a.verify:
        import verify
        verify.main(R, chart, Path(a.out))

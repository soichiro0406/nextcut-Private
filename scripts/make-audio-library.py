"""
NextCut の BGM・効果音を、プログラムで一から作る（S3b）。
他人の音源を使わないので、著作権・ライセンスの心配がない（自作＝自由に使える）。
公開前に、もっと質の高い商用可の音源サービスへの切り替えを検討する（docs/specs/editing-quality.md）。

使い方: python3 scripts/make-audio-library.py  （numpy と ffmpeg が必要）
出力: public/audio/bgm/*.m4a、public/audio/sfx/*.m4a
"""
import os
import subprocess
import tempfile
import wave

import numpy as np

SR = 44100
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "audio")
rng = np.random.default_rng(7)


def note(n):  # MIDI番号 → 周波数
    return 440.0 * 2 ** ((n - 69) / 12)


def env(length, a=0.005, d=0.1, s=0.6, r=0.1):
    n = int(length * SR)
    t = np.arange(n) / SR
    e = np.ones(n) * s
    e[t < a] = t[t < a] / a
    m = (t >= a) & (t < a + d)
    e[m] = 1 - (1 - s) * (t[m] - a) / d
    rel = t > length - r
    e[rel] *= np.clip((length - t[rel]) / r, 0, 1)
    return e


def tone(freq, length, kind="sine", **ek):
    t = np.arange(int(length * SR)) / SR
    if kind == "sine":
        w = np.sin(2 * np.pi * freq * t)
    elif kind == "epiano":
        w = np.sin(2 * np.pi * freq * t + 0.8 * np.sin(2 * np.pi * freq * 2 * t) * np.exp(-t * 3))
    elif kind == "pluck":
        w = sum(np.sin(2 * np.pi * freq * k * t) / k * np.exp(-t * (3 + k * 2)) for k in range(1, 6))
    elif kind == "pad":
        w = sum(np.sin(2 * np.pi * freq * (1 + det) * t) for det in (-0.004, 0, 0.004)) / 3
        w += 0.3 * np.sin(2 * np.pi * freq * 2 * t)
    else:
        raise ValueError(kind)
    return w * env(length, **ek)


def kick(length=0.35):
    t = np.arange(int(length * SR)) / SR
    f = 50 + 90 * np.exp(-t * 30)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 9)


def hat(length=0.06):
    n = rng.standard_normal(int(length * SR))
    n = np.diff(n, prepend=0)  # 高い音だけ残す
    return n * np.exp(-np.arange(len(n)) / SR * 60) * 0.3


def snare(length=0.2):
    t = np.arange(int(length * SR)) / SR
    return (rng.standard_normal(len(t)) * 0.6 + np.sin(2 * np.pi * 190 * t) * 0.5) * np.exp(-t * 18)


def place(buf, sig, at, gain=1.0):
    i = int(at * SR)
    j = min(len(buf), i + len(sig))
    if i < len(buf):
        buf[i:j] += sig[: j - i] * gain


def lowpass(x, alpha=0.15):
    y = np.empty_like(x)
    acc = 0.0
    for i in range(len(x)):  # 1次のローパス（やわらかい音にする）
        acc += alpha * (x[i] - acc)
        y[i] = acc
    return y


def song(bpm, chords, voice, drums, arp=None, length_bars=16, vinyl=False):
    beat = 60 / bpm
    total = length_bars * 4 * beat
    buf = np.zeros(int(total * SR) + SR)
    for bar in range(length_bars):
        root, kind3, ext = chords[bar % len(chords)]
        t0 = bar * 4 * beat
        triad = [root, root + kind3, root + 7] + ([root + ext] if ext else [])
        for n in triad:
            place(buf, tone(note(n), 4 * beat, voice, a=0.05 if voice == "pad" else 0.005, d=0.4, s=0.5, r=0.3), t0, 0.12)
        place(buf, tone(note(root - 12), 4 * beat * 0.95, "sine", a=0.01, d=0.2, s=0.7, r=0.1), t0, 0.22)
        if arp:
            for k in range(8):
                n = triad[k % len(triad)] + 12
                place(buf, tone(note(n), beat / 2, "pluck"), t0 + k * beat / 2, 0.08 * arp)
        for b in range(4):
            tb = t0 + b * beat
            if "kick" in drums and (b % 2 == 0 or drums == "four"):
                place(buf, kick(), tb, 0.55)
            if "kick" in drums or drums == "four":
                place(buf, hat(), tb + beat / 2, 0.25)
            if "snare" in drums and b % 2 == 1:
                place(buf, snare(), tb, 0.14)
            if drums == "four":
                place(buf, kick(), tb, 0.55)
                if b % 2 == 1:
                    place(buf, snare(), tb, 0.12)
    buf = buf[: int(total * SR)]
    if vinyl:
        buf += lowpass(rng.standard_normal(len(buf)) * 0.02, 0.3)
    buf /= max(1e-9, np.max(np.abs(buf)))
    return buf * 0.8


def write_m4a(path, x):
    x = np.clip(x, -1, 1)
    pcm = (x * 32767).astype(np.int16)
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
        tmp = f.name
    with wave.open(tmp, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", tmp, "-c:a", "aac", "-b:a", "96k", path], check=True)
    os.remove(tmp)


C, D, E, F, G, A = 60, 62, 64, 65, 67, 69
MAJ, MIN = 4, 3

BGM = {
    # 明るいポップ（ショートの標準）
    "light_pop": dict(bpm=112, chords=[(C, MAJ, 0), (G - 12, MAJ, 0), (A - 12, MIN, 0), (F - 12, MAJ, 0)], bars=16, voice="pluck", drums="kick+snare", arp=1.0),
    # ゆったりチル（ローファイ風）
    "chill": dict(bpm=84, chords=[(F - 12, MAJ, 11), (E - 12, MIN, 10), (D - 12, MIN, 10), (C - 12, MAJ, 11)], bars=12, voice="epiano", drums="kick+snare", vinyl=True),
    # はずむハウス風
    "bright": dict(bpm=122, chords=[(A - 12, MIN, 0), (F - 12, MAJ, 0), (C, MAJ, 0), (G - 12, MAJ, 0)], bars=16, voice="pluck", drums="four", arp=0.8),
    # 落ち着いた（長尺の標準）
    "calm": dict(bpm=72, chords=[(C, MAJ, 11), (A - 12, MIN, 10), (F - 12, MAJ, 11), (G - 12, MAJ, 10)], bars=8, voice="pad", drums=""),
}


def sfx():
    t = lambda L: np.arange(int(L * SR)) / SR
    out = {}
    tt = t(0.12)  # ポン
    out["pop"] = np.sin(2 * np.pi * (900 - 4000 * tt) * tt) * np.exp(-tt * 35)
    tt = t(0.6)  # キラッ
    s = np.zeros(len(tt))
    for k, f in enumerate([2093, 2637, 3136, 4186]):
        d = tt - k * 0.06
        m = d >= 0
        s[m] += np.sin(2 * np.pi * f * d[m]) * np.exp(-d[m] * 9)
    out["sparkle"] = s
    tt = t(0.45)  # シュッ
    n = rng.standard_normal(len(tt))
    a = np.clip(0.02 + 0.5 * (tt / 0.45), 0, 0.6)
    y = np.empty_like(n)
    acc = 0.0
    for i in range(len(n)):
        acc += a[i] * (n[i] - acc)
        y[i] = acc
    out["whoosh"] = y * np.sin(np.pi * tt / 0.45) ** 2
    tt = t(1.2)  # チーン
    out["ding"] = sum(np.sin(2 * np.pi * 1318 * h * tt) * np.exp(-tt * (2.5 + h)) / h for h in (1, 2.01, 3.2))
    tt = t(0.05)  # カチッ
    out["click"] = rng.standard_normal(len(tt)) * np.exp(-tt * 120)
    return {k: v / np.max(np.abs(v)) * 0.9 for k, v in out.items()}


if __name__ == "__main__":
    os.makedirs(os.path.join(OUT, "bgm"), exist_ok=True)
    os.makedirs(os.path.join(OUT, "sfx"), exist_ok=True)
    for name, spec in BGM.items():
        spec = dict(spec)
        bars = spec.pop("bars")
        write_m4a(os.path.join(OUT, "bgm", f"{name}.m4a"), song(length_bars=bars, **spec))
        print("bgm", name)
    for name, x in sfx().items():
        write_m4a(os.path.join(OUT, "sfx", f"{name}.m4a"), x)
        print("sfx", name)

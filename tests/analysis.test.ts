import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { TranscriptWord } from "@/lib/schemas/analysis";
import { detectFillers, detectRetakes, isFiller, observeFps, parseSilences, similarity, toSentences } from "../worker/analysis/cuts";
import { observeProxyArgs } from "../worker/jobs/analyze";
import { detectSilences, normalizeWords } from "../worker/jobs/transcribe";
import { probeFile, runFfmpeg } from "../worker/probe";

const w = (text: string, start: number, end: number, conf = 0.9): TranscriptWord => ({ text, start, end, conf });

describe("無音の検出", () => {
  it("silencedetect の出力を区間にする", () => {
    const stderr = [
      "[silencedetect @ 0x1] silence_start: 1.00213",
      "[silencedetect @ 0x1] silence_end: 2.5 | silence_duration: 1.49787",
      "[silencedetect @ 0x1] silence_start: 4.2",
    ].join("\n");
    expect(parseSilences(stderr, 5)).toEqual([
      { start: 1, end: 2.5 },
      { start: 4.2, end: 5 },
    ]);
  });
});

describe("言いよどみ（フィラー）の検出", () => {
  it("えー・あのー・えっと・うーん・まあ はフィラー", () => {
    for (const t of ["えー", "えーと", "えっと、", "あのー", "あの", "うーん", "まあ", "んー", "あー"]) expect(isFiller(t)).toBe(true);
  });
  it("普通の言葉は消さない", () => {
    for (const t of ["あの人", "このリップ", "まあまあ良い", "えらい", "その色"]) expect(isFiller(t)).toBe(false);
  });
  it("文字起こしからフィラーの区間を取り出す", () => {
    expect(detectFillers([w("えー", 0, 0.5), w("今日は", 0.6, 1.0), w("あのー", 1.1, 1.6), w("新作を", 1.7, 2.2)])).toEqual([
      { start: 0, end: 0.5, text: "えー" },
      { start: 1.1, end: 1.6, text: "あのー" },
    ]);
  });
});

describe("撮り直しの重複（素材をまたいで）", () => {
  it("文にまとめる（句点と間で区切り、フィラーは除く）", () => {
    const s = toSentences([w("えー", 0, 0.4), w("今日は", 0.5, 0.9), w("新作リップを", 1.0, 1.8), w("紹介します。", 1.9, 2.6), w("まず", 3.5, 3.8), w("色から", 3.9, 4.3)]);
    expect(s.map((x) => x.text)).toEqual(["今日は新作リップを紹介します。", "まず色から"]);
  });

  it("言い直した文は、最後のテイクを残して前を消す候補にする", () => {
    const a1 = [w("今日は", 0, 0.5), w("新作リップを", 0.6, 1.4), w("しょうかいしまっ", 1.5, 2.2), w("。", 2.2, 2.3)];
    const a2 = [w("今日は", 0, 0.5), w("新作リップを", 0.6, 1.4), w("紹介します。", 1.5, 2.3), w("色は", 3.2, 3.6), w("3色です。", 3.7, 4.4)];
    const retakes = detectRetakes([
      { asset: "a1", words: a1 },
      { asset: "a2", words: a2 },
    ]);
    expect(retakes).toHaveLength(1);
    expect(retakes[0].keep).toMatchObject({ asset: "a2", start: 0 });
    expect(retakes[0].drop[0]).toMatchObject({ asset: "a1", start: 0 });
  });

  it("違う内容の文は重複にしない", () => {
    expect(similarity("今日は新作リップを紹介します", "次に塗り心地を見ていきます")).toBeLessThan(0.3);
    expect(
      detectRetakes([{ asset: "a", words: [w("今日は新作リップを紹介します。", 0, 2), w("次に塗り心地を見ていきます。", 3, 5)] }]),
    ).toEqual([]);
  });
});

describe("文字起こしの整形", () => {
  it("時刻を素材の長さに収め、順番を整える", () => {
    expect(normalizeWords([w("b", 2, 3.5), w("a", -0.1, 1), w(" ", 1, 1.2)], 3)).toEqual([w("a", 0, 1), w("b", 2, 3)]);
  });
});

describe("AIに見せるコマ数", () => {
  it("長い動画ほど間引く", () => {
    expect(observeFps(60)).toBe(1);
    expect(observeFps(600)).toBe(0.5);
    expect(observeFps(1800)).toBe(0.2);
  });
});

describe.skipIf(!(() => { try { execFileSync("ffmpeg", ["-version"]); return true; } catch { return false; } })())("ffmpeg による実データの検査", () => {
  it("音声の中の無音を見つける", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nextcut-sil-"));
    try {
      const f = join(dir, "a.m4a");
      // 1秒の音 → 1秒の無音 → 1秒の音
      execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "sine=f=440:d=1", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=1", "-f", "lavfi", "-i", "sine=f=440:d=1",
        "-filter_complex", "[0][1][2]concat=n=3:v=0:a=1", "-c:a", "aac", f]);
      const silences = await detectSilences(f, 3);
      expect(silences).toHaveLength(1);
      expect(silences[0].start).toBeCloseTo(1, 0);
      expect(silences[0].end).toBeCloseTo(2, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("観察用の軽い映像（短い辺360px・音声なし）を作る", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nextcut-obs-"));
    try {
      const src = join(dir, "p.mp4");
      execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=30", "-f", "lavfi", "-i", "sine", "-t", "4", "-c:v", "libx264", "-c:a", "aac", "-shortest", src]);
      const out = join(dir, "o.mp4");
      await runFfmpeg(observeProxyArgs(src, out, 1));
      const info = await probeFile(out, "video");
      expect([info.width, info.height]).toEqual([360, 640]);
      expect(info.hasAudio).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

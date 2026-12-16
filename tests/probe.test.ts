import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { audioArgs, parseProbe, PermanentAssetError, previewPhotoArgs, previewVideoArgs, probeFile, runFfmpeg } from "../worker/probe";

describe("ffprobe 出力の解析", () => {
  it("縦向き（回転90°）の動画は幅と高さを入れ替える", () => {
    const info = parseProbe(
      {
        streams: [
          { codec_type: "video", codec_name: "hevc", width: 1920, height: 1080, avg_frame_rate: "30000/1001", side_data_list: [{ rotation: -90 }] },
          { codec_type: "audio", codec_name: "aac" },
        ],
        format: { duration: "61.234" },
      },
      "video",
    );
    expect(info).toEqual({ duration: 61.23, width: 1080, height: 1920, fps: 29.97, videoCodec: "hevc", hasAudio: true, rotation: 270 });
  });
  it("映像がなければ対応外として再試行しない", () => {
    expect(() => parseProbe({ streams: [{ codec_type: "audio" }] }, "video")).toThrow(PermanentAssetError);
  });
});

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"]);
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasFfmpeg)("ffmpeg による実ファイルの検査と変換", () => {
  let dir: string;
  const ff = (...args: string[]) => execFileSync("ffmpeg", ["-y", "-v", "error", ...args]);

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "nextcut-test-"));
    // 1080x1920 の縦型・音声あり 3秒
    ff("-f", "lavfi", "-i", "testsrc2=size=1080x1920:rate=30", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "3", "-c:v", "libx264", "-c:a", "aac", "-shortest", join(dir, "vertical.mp4"));
    // 1920x1080 の横型・音声なし 2秒
    ff("-f", "lavfi", "-i", "testsrc2=size=1920x1080:rate=25", "-t", "2", "-c:v", "libx264", join(dir, "silent.mov"));
    ff("-f", "lavfi", "-i", "testsrc2=size=4032x3024", "-frames:v", "1", join(dir, "photo.jpg"));
    writeFileSync(join(dir, "broken.mp4"), Buffer.from("this is not a video"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("縦型の動画を検査し、720pのプレビューと音声を作る", async () => {
    const info = await probeFile(join(dir, "vertical.mp4"), "video");
    expect(info).toMatchObject({ width: 1080, height: 1920, fps: 30, videoCodec: "h264", hasAudio: true });
    expect(info.duration).toBeCloseTo(3, 0);

    await runFfmpeg(previewVideoArgs(join(dir, "vertical.mp4"), join(dir, "p.mp4"), true));
    const preview = await probeFile(join(dir, "p.mp4"), "video");
    expect([preview.width, preview.height]).toEqual([720, 1280]);
    expect(preview.hasAudio).toBe(true);

    await runFfmpeg(audioArgs(join(dir, "vertical.mp4"), join(dir, "a.m4a")));
    const audio = await probeFile(join(dir, "a.m4a"), "audio");
    expect(audio.hasAudio).toBe(true);
  });

  it("音声のない横型の動画も変換できる", async () => {
    const info = await probeFile(join(dir, "silent.mov"), "video");
    expect(info.hasAudio).toBe(false);
    await runFfmpeg(previewVideoArgs(join(dir, "silent.mov"), join(dir, "s.mp4"), false));
    const preview = await probeFile(join(dir, "s.mp4"), "video");
    expect([preview.width, preview.height]).toEqual([1280, 720]);
  });

  it("写真は短い辺720pxのJPGにする", async () => {
    const info = await probeFile(join(dir, "photo.jpg"), "photo");
    expect(info.duration).toBeNull();
    await runFfmpeg(previewPhotoArgs(join(dir, "photo.jpg"), join(dir, "photo-preview.jpg")));
    const preview = await probeFile(join(dir, "photo-preview.jpg"), "photo");
    expect([preview.width, preview.height]).toEqual([960, 720]);
  });

  it("壊れたファイルは corrupt として扱う", async () => {
    await expect(probeFile(join(dir, "broken.mp4"), "video")).rejects.toMatchObject({ code: "corrupt" });
  });
});

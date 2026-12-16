import { describe, expect, it } from "vitest";
import { assetStoragePath, derivedStoragePath, detectKind, precheck } from "@/lib/upload/rules";
import { resumableEndpoint } from "@/lib/upload/tus-upload";

const MB = 1024 * 1024;

describe("素材の種類の判定", () => {
  it("MP4・MOV・HEIC（MIMEが空でも）を受け付ける", () => {
    expect(detectKind("a.mp4", "video/mp4")).toBe("video");
    expect(detectKind("IMG_0001.MOV", "video/quicktime")).toBe("video");
    expect(detectKind("IMG_0002.HEIC", "")).toBe("photo");
    expect(detectKind("a.png", "image/png")).toBe("photo");
  });
  it("対応外の形式は null", () => {
    expect(detectKind("a.avi", "video/x-msvideo")).toBeNull();
    expect(detectKind("a.gif", "image/gif")).toBeNull();
  });
});

describe("端末側の事前チェック", () => {
  it("問題がなければ ok", () => {
    const r = precheck([{ name: "a.mp4", mime: "video/mp4", size: 100 * MB, durationSec: 60 }], "short", 2048 * MB);
    expect(r.ok).toBe(true);
    expect(r.totalSeconds).toBe(60);
  });
  it("容量超過・対応外の形式・長さ超過を知らせる", () => {
    const r = precheck(
      [
        { name: "big.mp4", mime: "video/mp4", size: 60 * MB, durationSec: 100 },
        { name: "b.mp4", mime: "video/mp4", size: 10 * MB, durationSec: 100 },
        { name: "c.avi", mime: "video/x-msvideo", size: 1 * MB },
      ],
      "short",
      50 * MB,
    );
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.code).sort()).toEqual(["too_large", "too_long", "unsupported_format"]);
  });
  it("長尺は30分まで", () => {
    const files = [{ name: "a.mp4", mime: "video/mp4", size: MB, durationSec: 29 * 60 }];
    expect(precheck(files, "long", 2048 * MB).ok).toBe(true);
    expect(precheck(files, "short", 2048 * MB).ok).toBe(false);
  });
  it("長さを読めない動画（HEVC等）は通し、サーバーに任せる", () => {
    expect(precheck([{ name: "a.mov", mime: "video/quicktime", size: MB, durationSec: null }], "short", 2048 * MB).ok).toBe(true);
  });
  it("写真は30枚まで", () => {
    const photos = Array.from({ length: 31 }, (_, i) => ({ name: `${i}.jpg`, mime: "image/jpeg", size: MB }));
    expect(precheck(photos, "short", 2048 * MB).issues[0].code).toBe("too_many_photos");
  });
  it("何も選んでいなければ不可", () => {
    expect(precheck([], "short").ok).toBe(false);
  });
});

describe("保存先のパス", () => {
  it("先頭が user_id のフォルダになる", () => {
    expect(assetStoragePath("u1", "p1", "a1", "IMG_0001.MOV")).toBe("u1/p1/a1/original.mov");
    expect(assetStoragePath("u1", "p1", "a1", "noext")).toBe("u1/p1/a1/original.bin");
    expect(derivedStoragePath("u1/p1/a1/original.mov", "preview.mp4")).toBe("u1/p1/a1/preview.mp4");
  });
  it("再開可能アップロードは専用ホストに送る", () => {
    expect(resumableEndpoint("https://abcdefgh.supabase.co")).toBe("https://abcdefgh.storage.supabase.co/storage/v1/upload/resumable");
    expect(resumableEndpoint("http://127.0.0.1:54321")).toBe("http://127.0.0.1:54321/storage/v1/upload/resumable");
  });
});

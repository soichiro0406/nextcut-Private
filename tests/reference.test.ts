import { describe, expect, it } from "vitest";
import { z } from "zod";
import { CreateReferenceRequest, parseYouTubeUrl, ReferenceCard } from "@/lib/schemas/reference";
import { sampleCard } from "./fixtures";
import type { GeminiLike } from "../worker/ai/gateway";
import { analyzeReference, referenceFailureMessage } from "../worker/jobs/analyze-reference";


describe("お手本のURL", () => {
  it("YouTube のいろいろな形を、同じ形にそろえる", () => {
    const id = "dQw4w9WgXcQ";
    for (const u of [
      `https://www.youtube.com/watch?v=${id}&t=10s`,
      `youtube.com/watch?v=${id}`,
      `https://youtu.be/${id}?si=abc`,
      `https://youtube.com/shorts/${id}`,
      `https://m.youtube.com/watch?v=${id}`,
      `https://www.youtube.com/live/${id}`,
    ]) {
      expect(parseYouTubeUrl(u)).toEqual({ ok: true, url: `https://www.youtube.com/watch?v=${id}`, id });
    }
  });

  it("TikTok・チャンネル・ほかのサイトは理由を付けて断る", () => {
    const tiktok = parseYouTubeUrl("https://www.tiktok.com/@a/video/123");
    expect(tiktok.ok).toBe(false);
    if (!tiktok.ok) expect(tiktok.reason).toContain("TikTok");
    const channel = parseYouTubeUrl("https://www.youtube.com/@someone");
    expect(channel.ok).toBe(false);
    if (!channel.ok) expect(channel.reason).toContain("チャンネル");
    expect(parseYouTubeUrl("https://example.com/watch?v=dQw4w9WgXcQ").ok).toBe(false);
    expect(parseYouTubeUrl("https://youtu.be/short").ok).toBe(false);
  });

  it("URLは1〜5本", () => {
    expect(CreateReferenceRequest.safeParse({ urls: [] }).success).toBe(false);
    expect(CreateReferenceRequest.safeParse({ urls: Array(6).fill("https://youtu.be/dQw4w9WgXcQ") }).success).toBe(false);
  });
});

describe("お手本カード", () => {
  it("AIに渡すJSONスキーマを作れる", () => {
    const schema = z.toJSONSchema(ReferenceCard, { io: "input", unrepresentable: "any" }) as { properties: Record<string, unknown> };
    expect(Object.keys(schema.properties)).toContain("pacing");
    expect(ReferenceCard.parse(sampleCard).pacing.silence_trim).toBe("tight");
  });

  it("YouTube のURLをそのままAIに渡し（ダウンロードしない）、カードを保存する", async () => {
    const updates: Record<string, unknown>[] = [];
    const admin = {
      from: () => ({
        select: () => ({ eq: () => ({ single: async () => ({ data: { id: "r1", source_urls: ["https://www.youtube.com/watch?v=dQw4w9WgXcQ"] } }) }) }),
        update: (row: Record<string, unknown>) => {
          updates.push(row);
          return { eq: async () => ({ error: null }) };
        },
      }),
    };
    let sentParts: unknown[] = [];
    const gemini: GeminiLike = {
      async generate(req) {
        sentParts = req.parts;
        return { text: JSON.stringify(sampleCard), usage: { inputTokens: 1000, outputTokens: 500 } };
      },
      async uploadFile() {
        throw new Error("アップロードしてはいけない");
      },
      async deleteFile() {},
    };
    // @ts-expect-error テスト用の最小限の Supabase
    const r = await analyzeReference(admin, gemini, "r1");
    expect(r.videos).toBe(1);
    expect(sentParts[0]).toEqual({ fileData: { fileUri: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" } });
    expect(updates[0]).toMatchObject({ status: "analyzing" });
    expect(updates[1]).toMatchObject({ status: "ready", card: { hook: { seconds: 1.5 } } });
  });

  it("失敗の理由を分かる言葉にする", () => {
    expect(referenceFailureMessage("Video is private")).toContain("公開");
    expect(referenceFailureMessage("429 RESOURCE_EXHAUSTED")).toContain("上限");
  });
});

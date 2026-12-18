import { describe, expect, it } from "vitest";
import { ObservationOutput } from "@/lib/schemas/analysis";
import { AiOutputError, generateJson, type GeminiLike } from "../worker/ai/gateway";
import { costJpy } from "../worker/ai/pricing";

function fakeGemini(outputs: string[]): GeminiLike & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    calls,
    async generate(req) {
      calls.push(req.parts);
      return { text: outputs.shift() ?? "", usage: { inputTokens: 1_000_000, outputTokens: 100_000 } };
    },
    async uploadFile() {
      return { uri: "u", name: "n", mimeType: "video/mp4" };
    },
    async deleteFile() {},
  };
}

const good = JSON.stringify({
  summary: "リップを3色塗り比べている",
  scenes: [{ start: 0, end: 3, description: "顔のアップでリップを見せる", subject: "face", showcase: 0.8, face_visible: true, brightness: "ok", shaky: false, highlight: true }],
});

describe("AIゲートウェイ", () => {
  it("型に合う出力をそのまま返し、費用を計算する", async () => {
    const g = fakeGemini([good]);
    const r = await generateJson(g, { model: "gemini-3.8-flash", system: "s", parts: [{ text: "x" }], schema: ObservationOutput });
    expect(r.data.scenes[0].highlight).toBe(true);
    expect(r.data.issues).toEqual([]);
    // 入力100万×0.75ドル＋出力10万×3.75ドル＝1.125ドル×155円
    expect(r.costJpy).toBeCloseTo(174.38, 1);
  });

  it("型に合わなければ、理由を添えて作り直させる", async () => {
    const g = fakeGemini(['{"summary": 1}', good]);
    const r = await generateJson(g, { model: "gemini-3.8-flash", system: "s", parts: [{ text: "x" }], schema: ObservationOutput });
    expect(r.data.summary).toBe("リップを3色塗り比べている");
    expect(g.calls).toHaveLength(2);
    expect(JSON.stringify(g.calls[1])).toContain("形式に合いませんでした");
    expect(r.costJpy).toBeCloseTo(348.75, 1); // 2回分の費用
  });

  it("3回とも合わなければエラー", async () => {
    const g = fakeGemini(["not json", "{}", "{}"]);
    await expect(generateJson(g, { model: "x", system: "s", parts: [], schema: ObservationOutput })).rejects.toBeInstanceOf(AiOutputError);
  });

  it("音声の入力は音声の料金で計算する", () => {
    expect(costJpy("gemini-3.1-flash-lite", { inputTokens: 1_000_000, audioInputTokens: 1_000_000, outputTokens: 0 })).toBeCloseTo(77.5, 1);
    // 表にないモデルは高めに見積もる
    expect(costJpy("unknown", { inputTokens: 1_000_000, outputTokens: 0 })).toBeCloseTo(232.5, 1);
  });
});

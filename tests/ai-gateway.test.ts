import { describe, expect, it } from "vitest";
import { ObservationOutput } from "@/lib/schemas/analysis";
import { AiBusyError, AiOutputError, generateJson, isRetryableAiError, type GeminiLike } from "../worker/ai/gateway";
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

describe("混み合っているときの再試行と切り替え", () => {
  const busy = () => Object.assign(new Error('{"error":{"code":503,"message":"This model is currently experiencing high demand"}}'), { status: 503 });
  function flaky(failures: number, onlyModel?: string): GeminiLike & { models: string[] } {
    const models: string[] = [];
    let left = failures;
    return {
      models,
      async generate(req) {
        models.push(req.model);
        if ((!onlyModel || req.model === onlyModel) && left-- > 0) throw busy();
        return { text: good, usage: { inputTokens: 10, outputTokens: 10 } };
      },
      async uploadFile() {
        return { uri: "u", name: "n", mimeType: "video/mp4" };
      },
      async deleteFile() {},
    };
  }
  const noWait = async () => {};

  it("503 は待って同じモデルで試し直す", async () => {
    const g = flaky(2);
    const r = await generateJson(g, { model: "gemini-3.8-flash", system: "s", parts: [], schema: ObservationOutput, sleep: noWait });
    expect(g.models).toEqual(["gemini-3.8-flash", "gemini-3.8-flash", "gemini-3.8-flash"]);
    expect(r.model).toBe("gemini-3.8-flash");
  });

  it("3回とも混んでいたら別のモデルに切り替え、使ったモデルを返す", async () => {
    const g = flaky(99, "gemini-3.8-flash");
    const r = await generateJson(g, { model: "gemini-3.8-flash", system: "s", parts: [], schema: ObservationOutput, sleep: noWait });
    expect(g.models.slice(-1)).toEqual(["gemini-3.6-flash"]);
    expect(r.model).toBe("gemini-3.6-flash");
  });

  it("全部のモデルが混んでいたら AiBusyError。混雑以外のエラーはすぐ返す", async () => {
    await expect(generateJson(flaky(99), { model: "gemini-3.8-flash", system: "s", parts: [], schema: ObservationOutput, sleep: noWait })).rejects.toBeInstanceOf(AiBusyError);
    const broken: GeminiLike = { ...flaky(0), async generate() { throw Object.assign(new Error("API key not valid"), { status: 400 }); } };
    await expect(generateJson(broken, { model: "gemini-3.8-flash", system: "s", parts: [], schema: ObservationOutput, sleep: noWait })).rejects.toThrow(/API key/);
    expect(isRetryableAiError(new Error("got status: 503 UNAVAILABLE"))).toBe(true);
    expect(isRetryableAiError(new Error("invalid argument"))).toBe(false);
  });
});

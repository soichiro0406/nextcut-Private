/**
 * AIゲートウェイ: AIの呼び出しをここ1か所にまとめる（事業計画書 第07章）。
 * - モデルの切り替え（環境変数）
 * - 出力をZodの型で検証し、合わなければ理由を添えて作り直させる（2回まで）
 * - 使ったトークンと費用（円）を返す。呼び出し側が jobs 表に記録する
 */
import { GoogleGenAI, type Part } from "@google/genai";
import { z } from "zod";
import { costJpy, type Usage } from "./pricing";

export const MODELS = {
  transcribe: () => process.env.GEMINI_MODEL_TRANSCRIBE ?? "gemini-3.5-flash-lite",
  observe: () => process.env.GEMINI_MODEL_OBSERVE ?? "gemini-3.8-flash",
  /** 下書きの組み立て（話の流れ・テイク選び）。Claude に切り替えるときもここを変える */
  plan: () => process.env.GEMINI_MODEL_PLAN ?? "gemini-3.8-flash",
};

export type AiResult<T> = { data: T; model: string; tokens: number; costJpy: number };

/** テストで差し替えられるよう、Gemini への呼び出しを最小限の形にする */
export interface GeminiLike {
  generate(req: { model: string; system: string; parts: Part[]; jsonSchema?: unknown; timeoutMs?: number }): Promise<{ text: string; usage: Usage }>;
  uploadFile(path: string, mimeType: string): Promise<{ uri: string; name: string; mimeType: string }>;
  deleteFile(name: string): Promise<void>;
}

export class AiOutputError extends Error {}

/** AIが混み合っている・一時的に落ちているときのエラー（待てば通ることが多い） */
export function isRetryableAiError(e: unknown): boolean {
  const status = (e as { status?: number })?.status;
  if (status && [429, 500, 502, 503, 504].includes(status)) return true;
  const msg = e instanceof Error ? e.message : String(e);
  if (e instanceof AiTimeoutError) return true;
  return /\b(429|500|502|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|high demand|try again later|fetch failed|ECONNRESET|ETIMEDOUT/i.test(msg);
}

/** AIの応答が決まった時間内に返ってこなかった（混雑で止まったままになるのを防ぐ） */
export class AiTimeoutError extends Error {}

/** 1回の呼び出しを待つ上限。文字だけなら90秒、音声・動画を渡すときは10分（GEMINI_TIMEOUT_SEC で上書き） */
export function defaultTimeoutMs(parts: Part[]): number {
  const env = Number(process.env.GEMINI_TIMEOUT_SEC);
  if (env > 0) return env * 1000;
  return parts.some((p) => "inlineData" in p || "fileData" in p) ? 600_000 : 90_000;
}

/**
 * Gemini に渡す応答の形（JSON Schema）を軽くする。
 * 件数・長さ・数値の上下限が多いと Gemini が「状態が多すぎる」と400で断るため、それらは外し、
 * 細かい条件は受け取ったあとの Zod の検証（合わなければ作り直し）で守る。
 */
const HEAVY_KEYS = new Set(["maxItems", "minItems", "maxLength", "minLength", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "pattern", "format", "$schema"]);
export function simplifySchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(simplifySchema);
  if (!schema || typeof schema !== "object") return schema;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) if (!HEAVY_KEYS.has(k)) out[k] = simplifySchema(v);
  return out;
}

/** 応答の形が複雑すぎると断られたとき（形を渡さずに頼み直せば通る） */
export function isSchemaTooComplex(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /schema/i.test(msg) && /(constraint|too many states|too complex|nesting)/i.test(msg);
}

const log = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);

/** 混み合っているときに順に試すモデル（同じくらいの性能で、別の枠のもの）。GEMINI_FALLBACK_<MODEL> で上書きできる */
const FALLBACK_MODELS: Record<string, string[]> = {
  "gemini-3.8-flash": ["gemini-3.6-flash", "gemini-3.5-flash-lite"],
  "gemini-3.6-flash": ["gemini-3.8-flash", "gemini-3.5-flash-lite"],
  "gemini-3.5-flash-lite": ["gemini-3.1-flash-lite", "gemini-3.6-flash"],
};
export function fallbackModels(model: string): string[] {
  const env = process.env[`GEMINI_FALLBACK_${model.replace(/[^a-z0-9]/gi, "_").toUpperCase()}`];
  if (env !== undefined) return env.split(",").map((m) => m.trim()).filter(Boolean);
  return FALLBACK_MODELS[model] ?? [];
}

/** 混み合っていたら少し待って2回まで試し直し、それでもだめなら別のモデルに切り替える */
async function generateWithFallback(
  client: GeminiLike,
  req: { model: string; system: string; parts: Part[]; jsonSchema?: unknown; timeoutMs?: number },
  sleep: (ms: number) => Promise<void>,
): Promise<{ text: string; usage: Usage; model: string }> {
  const models = [req.model, ...fallbackModels(req.model)];
  const waits = [2000, 6000];
  let last: unknown;
  for (const model of models) {
    for (let i = 0; i <= waits.length; i++) {
      try {
        const r = await client.generate({ ...req, model });
        return { ...r, model };
      } catch (e) {
        if (isSchemaTooComplex(e) && req.jsonSchema !== undefined) {
          // 形を渡さずに同じモデルで頼み直す（出力は Zod で検証し、合わなければ作り直させる）
          log(`  AI(${model})が応答の形を受け付けなかったため、形の指定なしで頼み直します`);
          req = {
            ...req,
            jsonSchema: undefined,
            parts: [...req.parts, { text: `出力は次の JSON Schema に合う JSON だけにしてください。\n${JSON.stringify(req.jsonSchema)}` }],
          };
          i--;
          continue;
        }
        if (!isRetryableAiError(e)) throw e;
        last = e;
        // 時間切れは同じモデルで待っても返ってこないことが多いので、すぐ次のモデルへ
        if (e instanceof AiTimeoutError) {
          log(`  AI(${model})の応答が遅いため、別のモデルに切り替えます`);
          break;
        }
        const why = e instanceof Error ? e.message.slice(0, 60) : String(e).slice(0, 60);
        if (i < waits.length) {
          log(`  AI(${model})が混雑中。${waits[i] / 1000}秒後にやり直します（${why}）`);
          await sleep(waits[i]);
        } else log(`  AI(${model})は応答なし。別のモデルに切り替えます`);
      }
    }
  }
  throw new AiBusyError(`AIが混み合っていて、応答がありませんでした（${last instanceof Error ? last.message.slice(0, 80) : ""}）`);
}

export class AiBusyError extends Error {}

export function createGemini(apiKey = process.env.GEMINI_API_KEY): GeminiLike {
  if (!apiKey) throw new Error("GEMINI_API_KEY が設定されていません。docs/SETUP.md の「Gemini のキー」を参照してください。");
  const ai = new GoogleGenAI({ apiKey });
  return {
    async generate({ model, system, parts, jsonSchema, timeoutMs }) {
      const ms = timeoutMs ?? defaultTimeoutMs(parts);
      let res;
      try {
        res = await ai.models.generateContent({
          model,
          contents: [{ role: "user", parts }],
          config: {
            systemInstruction: system,
            responseMimeType: "application/json",
            ...(jsonSchema !== undefined && { responseJsonSchema: jsonSchema }),
            temperature: 0.2,
            abortSignal: AbortSignal.timeout(ms),
          },
        });
      } catch (e) {
        const name = (e as { name?: string })?.name;
        if (name === "AbortError" || name === "TimeoutError") throw new AiTimeoutError(`AIの応答が${Math.round(ms / 1000)}秒たっても返ってきませんでした`);
        throw e;
      }
      const m = res.usageMetadata;
      const audio = m?.promptTokensDetails?.filter((d) => String(d.modality) === "AUDIO").reduce((s, d) => s + (d.tokenCount ?? 0), 0) ?? 0;
      return {
        text: res.text ?? "",
        usage: {
          inputTokens: m?.promptTokenCount ?? 0,
          audioInputTokens: audio,
          outputTokens: (m?.candidatesTokenCount ?? 0) + (m?.thoughtsTokenCount ?? 0),
        },
      };
    },
    async uploadFile(path, mimeType) {
      let file = await ai.files.upload({ file: path, config: { mimeType } });
      // 動画はGoogle側の処理が終わる（ACTIVE）まで待つ。最大5分
      for (let i = 0; i < 100 && file.state === "PROCESSING"; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        file = await ai.files.get({ name: file.name! });
      }
      if (file.state !== "ACTIVE" || !file.uri) throw new Error(`動画をAIに渡せませんでした（状態: ${file.state}）`);
      return { uri: file.uri, name: file.name!, mimeType: file.mimeType ?? mimeType };
    },
    async deleteFile(name) {
      await ai.files.delete({ name }).catch(() => undefined);
    },
  };
}

/** Gemini に JSON を書かせ、Zod の型で検証して返す */
export async function generateJson<S extends z.ZodType>(
  client: GeminiLike,
  opts: { model: string; system: string; parts: Part[]; schema: S; maxRepairs?: number; sleep?: (ms: number) => Promise<void> },
): Promise<AiResult<z.infer<S>>> {
  const jsonSchema = simplifySchema(z.toJSONSchema(opts.schema, { io: "input", unrepresentable: "any" }));
  let tokens = 0;
  let cost = 0;
  let parts = opts.parts;
  const maxRepairs = opts.maxRepairs ?? 2;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let model = opts.model;

  for (let attempt = 0; attempt <= maxRepairs; attempt++) {
    const r = await generateWithFallback(client, { model, system: opts.system, parts, jsonSchema }, sleep);
    const { text, usage } = r;
    model = r.model; // 切り替えたモデルで続ける
    tokens += usage.inputTokens + usage.outputTokens;
    cost += costJpy(model, usage);

    let raw: unknown;
    let problem: string;
    try {
      raw = JSON.parse(text);
      const parsed = opts.schema.safeParse(raw);
      if (parsed.success) return { data: parsed.data, model, tokens, costJpy: Math.round(cost * 100) / 100 };
      problem = parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
    } catch {
      problem = "JSONとして読めませんでした";
    }
    // 検証エラーを添えて作り直させる（入力の素材はそのまま）
    parts = [...opts.parts, { text: `前回の出力は次の点で形式に合いませんでした。直して、JSONだけを出力してください。\n${problem}` }];
  }
  throw new AiOutputError(`AIの出力が${maxRepairs + 1}回とも形式に合いませんでした`);
}

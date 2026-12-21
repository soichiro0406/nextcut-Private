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
  generate(req: { model: string; system: string; parts: Part[]; jsonSchema: unknown }): Promise<{ text: string; usage: Usage }>;
  uploadFile(path: string, mimeType: string): Promise<{ uri: string; name: string; mimeType: string }>;
  deleteFile(name: string): Promise<void>;
}

export class AiOutputError extends Error {}

export function createGemini(apiKey = process.env.GEMINI_API_KEY): GeminiLike {
  if (!apiKey) throw new Error("GEMINI_API_KEY が設定されていません。docs/SETUP.md の「Gemini のキー」を参照してください。");
  const ai = new GoogleGenAI({ apiKey });
  return {
    async generate({ model, system, parts, jsonSchema }) {
      const res = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: { systemInstruction: system, responseMimeType: "application/json", responseJsonSchema: jsonSchema, temperature: 0.2 },
      });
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
  opts: { model: string; system: string; parts: Part[]; schema: S; maxRepairs?: number },
): Promise<AiResult<z.infer<S>>> {
  const jsonSchema = z.toJSONSchema(opts.schema, { io: "input", unrepresentable: "any" });
  let tokens = 0;
  let cost = 0;
  let parts = opts.parts;
  const maxRepairs = opts.maxRepairs ?? 2;

  for (let attempt = 0; attempt <= maxRepairs; attempt++) {
    const { text, usage } = await client.generate({ model: opts.model, system: opts.system, parts, jsonSchema });
    tokens += usage.inputTokens + usage.outputTokens;
    cost += costJpy(opts.model, usage);

    let raw: unknown;
    let problem: string;
    try {
      raw = JSON.parse(text);
      const parsed = opts.schema.safeParse(raw);
      if (parsed.success) return { data: parsed.data, model: opts.model, tokens, costJpy: Math.round(cost * 100) / 100 };
      problem = parsed.error.issues.slice(0, 10).map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
    } catch {
      problem = "JSONとして読めませんでした";
    }
    // 検証エラーを添えて作り直させる（入力の素材はそのまま）
    parts = [...opts.parts, { text: `前回の出力は次の点で形式に合いませんでした。直して、JSONだけを出力してください。\n${problem}` }];
  }
  throw new AiOutputError(`AIの出力が${maxRepairs + 1}回とも形式に合いませんでした`);
}

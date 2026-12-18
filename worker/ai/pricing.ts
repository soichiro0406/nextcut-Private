/**
 * AIの料金表（米ドル／100万トークン、有料枠）。2026-12-18 に Google AI Studio の料金ページで確認。
 * 料金が変わったらここだけ直す。1本あたりの費用は jobs.cost_jpy に記録される。
 */
type Price = { input: number; audioInput?: number; output: number };

export const PRICES: Record<string, Price> = {
  // 2027年1月から倍額（入力1.5・出力7.5ドル）になる予定。年が明けたら更新する
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "gemini-3.6-flash": { input: 0.75, output: 3.75 },
  "gemini-3-flash-preview": { input: 0.5, audioInput: 1.0, output: 3.0 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "gemini-3.1-flash-lite": { input: 0.25, audioInput: 0.5, output: 1.5 },
};

/** 表にないモデルは、高めの料金で見積もる（安く見積もって赤字にならないように） */
const FALLBACK: Price = { input: 1.5, output: 7.5 };

export const usdToJpy = () => Number(process.env.USD_JPY ?? 155);

export type Usage = { inputTokens: number; audioInputTokens?: number; outputTokens: number };

export function costJpy(model: string, u: Usage): number {
  const p = PRICES[model] ?? FALLBACK;
  const audio = u.audioInputTokens ?? 0;
  const text = Math.max(0, u.inputTokens - audio);
  const usd = (text * p.input + audio * (p.audioInput ?? p.input) + u.outputTokens * p.output) / 1_000_000;
  return Math.round(usd * usdToJpy() * 100) / 100;
}

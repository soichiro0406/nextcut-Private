import type { SupabaseClient } from "@supabase/supabase-js";
import { ReferenceCard } from "../../src/lib/schemas/reference";
import { generateJson, MODELS, type GeminiLike } from "../ai/gateway";
import { REFERENCE_SYSTEM, referenceUserText } from "../ai/prompts";

/**
 * analyze_reference ジョブ（F16）: YouTube の公開動画URLを Gemini に直接読ませて、お手本カードを作る。
 * 他人の動画はダウンロードしない（Gemini API の YouTube URL 入力を使う）。
 */
export async function analyzeReference(admin: SupabaseClient, gemini: GeminiLike, referenceId: string) {
  const { data: ref, error } = await admin.from("reference_styles").select("id, source_urls").eq("id", referenceId).single();
  if (error || !ref) throw new Error(`お手本が見つかりません: ${error?.message}`);
  const urls = (ref.source_urls as string[]) ?? [];
  if (!urls.length) throw new Error("お手本のURLがありません");

  await admin.from("reference_styles").update({ status: "analyzing", error: null }).eq("id", referenceId);
  const result = await generateJson(gemini, {
    model: MODELS.observe(),
    system: REFERENCE_SYSTEM,
    parts: [...urls.map((url) => ({ fileData: { fileUri: url } })), { text: referenceUserText(urls.length) }],
    schema: ReferenceCard,
  });
  const { error: saveError } = await admin
    .from("reference_styles")
    .update({ status: "ready", card: result.data, model: result.model, tokens: result.tokens, cost_jpy: result.costJpy, error: null })
    .eq("id", referenceId);
  if (saveError) throw new Error(`お手本カードを保存できませんでした: ${saveError.message}`);
  return { tokens: result.tokens, costJpy: result.costJpy, videos: urls.length };
}

/** 再試行もすべて失敗したとき、画面に出す理由を残す */
export function referenceFailureMessage(message: string): string {
  if (/private|unlisted|not (found|available)|permission|403|404/i.test(message)) {
    return "動画を読み込めませんでした。公開されている動画か確認してください（限定公開・非公開は読み込めません）";
  }
  if (/quota|rate|429|exhausted/i.test(message)) {
    return "AIの1日の利用上限に達しました。明日もう一度試すか、有料枠に切り替えてください";
  }
  return "お手本の分析に失敗しました。時間をおいてもう一度試してください";
}

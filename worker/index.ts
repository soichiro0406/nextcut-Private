/**
 * NextCut 処理ワーカー
 * jobs 表からジョブを1件ずつ取り出して処理する。手元では `npm run worker`、本番は Railway で動かす（開発中は本人のPC）。
 * 必要な環境変数: NEXT_PUBLIC_SUPABASE_URL（または SUPABASE_URL）、SUPABASE_SECRET_KEY
 */
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ASSET_BUCKET } from "../src/lib/upload/rules";
import { createGemini, type GeminiLike } from "./ai/gateway";
import { analyze } from "./jobs/analyze";
import { analyzeProject } from "./jobs/analyze-project";
import { analyzeReference, referenceFailureMessage } from "./jobs/analyze-reference";
import { planProject } from "./jobs/plan";
import { processInstruction } from "./jobs/instruct";
import { probeAsset } from "./jobs/probe-asset";
import { transcribe } from "./jobs/transcribe";
import { advancePipeline } from "./pipeline";
import { PermanentAssetError } from "./probe";
import { normalizeSupabaseUrl } from "../src/lib/env";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error("SUPABASE_URL（または NEXT_PUBLIC_SUPABASE_URL）と SUPABASE_SECRET_KEY を設定してください。docs/SETUP.md を参照。");
  process.exit(1);
}

const admin: SupabaseClient = createClient(normalizeSupabaseUrl(url), key, { auth: { persistSession: false, autoRefreshToken: false } });
const WORKER_ID = `${hostname()}-${process.pid}`;
/** Gemini のキーがない間は、検査（probe_asset）だけを行う。キーを入れると文字起こし・観察も動く */
const HAS_GEMINI = Boolean(process.env.GEMINI_API_KEY);
/** plan（AIなしの下書き）はキーがなくても動く */
const JOB_TYPES = HAS_GEMINI
  ? ["probe_asset", "transcribe", "analyze", "analyze_project", "plan", "analyze_reference", "instruct"]
  : ["probe_asset", "analyze_project", "plan"];
let gemini: GeminiLike | null = null;
const getGemini = () => (gemini ??= createGemini());
const IDLE_MS = Number(process.env.WORKER_IDLE_MS ?? 3000);
const PURGE_EVERY_MS = 60 * 60 * 1000;
/** Cloud Run Jobs 等で「キューが空になったら終了」したいときは WORKER_EXIT_WHEN_IDLE=1 */
const EXIT_WHEN_IDLE = process.env.WORKER_EXIT_WHEN_IDLE === "1";

type Job = { id: string; type: string; project_id: string | null; reference_id: string | null; asset_id: string | null; attempts: number; max_attempts: number };
type Usage = { tokens?: number; costJpy?: number };

let stopping = false;
process.on("SIGTERM", () => (stopping = true));
process.on("SIGINT", () => (stopping = true));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (...args: unknown[]) => console.log(new Date().toISOString(), ...args);

async function claim(): Promise<Job | null> {
  const { data, error } = await admin.rpc("claim_next_job", { p_worker: WORKER_ID, p_types: JOB_TYPES });
  if (error) throw new Error(`ジョブを取得できませんでした: ${error.message}`);
  return (data as Job[] | null)?.[0] ?? null;
}

async function succeed(job: Job, result: Usage & Record<string, unknown>) {
  await admin
    .from("jobs")
    .update({
      status: "succeeded",
      result,
      error: null,
      tokens: result.tokens ?? 0,
      cost_jpy: result.costJpy ?? 0,
      finished_at: new Date().toISOString(),
    })
    .eq("id", job.id);
}

async function fail(job: Job, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  const permanent = err instanceof PermanentAssetError;
  const retry = !permanent && job.attempts < job.max_attempts;

  if (retry) {
    // 自動で再試行（30秒・60秒後）
    const runAfter = new Date(Date.now() + 30_000 * job.attempts).toISOString();
    await admin.from("jobs").update({ status: "queued", run_after: runAfter, error: message, locked_at: null, locked_by: null }).eq("id", job.id);
    if (job.type === "probe_asset" && job.asset_id) await admin.from("assets").update({ status: "uploaded" }).eq("id", job.asset_id);
    log(`再試行を予約 job=${job.id} attempts=${job.attempts}: ${message}`);
    return;
  }

  await admin.from("jobs").update({ status: "failed", error: message, finished_at: new Date().toISOString() }).eq("id", job.id);
  if (job.type === "probe_asset" && job.asset_id) {
    await admin
      .from("assets")
      .update({ status: "failed", error_code: permanent ? err.code : "processing_failed", error_message: message })
      .eq("id", job.asset_id);
  }
  if (job.type === "analyze_reference" && job.reference_id) {
    await admin.from("reference_styles").update({ status: "failed", error: referenceFailureMessage(message) }).eq("id", job.reference_id);
  }
  // 文字起こし・観察の失敗は、その素材の情報が欠けるだけで先へ進める
  if (job.project_id) await advancePipeline(admin, job.project_id, log);
  log(`失敗 job=${job.id}: ${message}`);
}

async function handle(job: Job) {
  switch (job.type) {
    case "probe_asset": {
      if (!job.asset_id) throw new PermanentAssetError("processing_failed", "asset_id がありません");
      const { info } = await probeAsset(admin, job.asset_id);
      await succeed(job, info);
      break;
    }
    case "transcribe": {
      if (!job.asset_id) throw new PermanentAssetError("processing_failed", "asset_id がありません");
      await succeed(job, await transcribe(admin, getGemini(), job.asset_id));
      break;
    }
    case "analyze": {
      if (!job.asset_id) throw new PermanentAssetError("processing_failed", "asset_id がありません");
      await succeed(job, await analyze(admin, getGemini(), job.asset_id));
      break;
    }
    case "analyze_project":
      if (!job.project_id) throw new PermanentAssetError("processing_failed", "project_id がありません");
      await succeed(job, await analyzeProject(admin, job.project_id));
      break;
    case "plan":
      if (!job.project_id) throw new PermanentAssetError("processing_failed", "project_id がありません");
      await succeed(job, await planProject(admin, job.project_id, HAS_GEMINI ? getGemini() : undefined));
      break;
    case "instruct":
      if (!job.project_id) throw new PermanentAssetError("processing_failed", "project_id がありません");
      await succeed(job, await processInstruction(admin, getGemini(), job.project_id));
      break;
    case "analyze_reference":
      if (!job.reference_id) throw new PermanentAssetError("processing_failed", "reference_id がありません");
      await succeed(job, await analyzeReference(admin, getGemini(), job.reference_id));
      return;
    default:
      throw new PermanentAssetError("processing_failed", `未対応のジョブです: ${job.type}`);
  }
  if (job.project_id) await advancePipeline(admin, job.project_id, log);
}

/** 期限（30日）を過ぎた元素材とプレビュー用素材を削除する（下書き・書き出しは残す） */
async function purgeExpired() {
  const { data: assets, error } = await admin
    .from("assets")
    .select("id, path, preview_path, audio_path")
    .lt("expires_at", new Date().toISOString())
    .is("deleted_at", null)
    .limit(100);
  if (error || !assets?.length) return;
  const paths = assets.flatMap((a) => [a.path, a.preview_path, a.audio_path].filter(Boolean) as string[]);
  const { error: removeError } = await admin.storage.from(ASSET_BUCKET).remove(paths);
  if (removeError) {
    log(`期限切れ素材の削除に失敗: ${removeError.message}`);
    return;
  }
  await admin
    .from("assets")
    .update({ deleted_at: new Date().toISOString() })
    .in(
      "id",
      assets.map((a) => a.id),
    );
  log(`期限切れの素材を${assets.length}件削除しました`);
}

async function main() {
  log(`ワーカー起動 id=${WORKER_ID}${HAS_GEMINI ? "" : "（GEMINI_API_KEY が未設定のため、文字起こし・観察は止めています）"}`);
  let lastPurge = 0;
  while (!stopping) {
    if (Date.now() - lastPurge > PURGE_EVERY_MS) {
      lastPurge = Date.now();
      await purgeExpired().catch((e) => log("purge error", e));
    }
    let job: Job | null = null;
    try {
      job = await claim();
    } catch (e) {
      log(e instanceof Error ? e.message : e);
      await sleep(IDLE_MS * 3);
      continue;
    }
    if (!job) {
      if (EXIT_WHEN_IDLE) break;
      await sleep(IDLE_MS);
      continue;
    }
    log(`開始 job=${job.id} type=${job.type} attempt=${job.attempts}`);
    try {
      await handle(job);
      log(`完了 job=${job.id}`);
    } catch (e) {
      await fail(job, e);
    }
  }
  log("ワーカー終了");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

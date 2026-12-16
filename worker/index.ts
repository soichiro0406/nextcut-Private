/**
 * NextCut 処理ワーカー
 * jobs 表からジョブを1件ずつ取り出して処理する。手元では `npm run worker`、本番は Cloud Run で動かす。
 * 必要な環境変数: NEXT_PUBLIC_SUPABASE_URL（または SUPABASE_URL）、SUPABASE_SECRET_KEY
 */
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ASSET_BUCKET } from "../src/lib/upload/rules";
import { finalizeProjectIfSettled, probeAsset } from "./jobs/probe-asset";
import { PermanentAssetError } from "./probe";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error("SUPABASE_URL（または NEXT_PUBLIC_SUPABASE_URL）と SUPABASE_SECRET_KEY を設定してください。docs/SETUP.md を参照。");
  process.exit(1);
}

const admin: SupabaseClient = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const WORKER_ID = `${hostname()}-${process.pid}`;
const JOB_TYPES = ["probe_asset"];
const IDLE_MS = Number(process.env.WORKER_IDLE_MS ?? 3000);
const PURGE_EVERY_MS = 60 * 60 * 1000;
/** Cloud Run Jobs 等で「キューが空になったら終了」したいときは WORKER_EXIT_WHEN_IDLE=1 */
const EXIT_WHEN_IDLE = process.env.WORKER_EXIT_WHEN_IDLE === "1";

type Job = { id: string; type: string; project_id: string; asset_id: string | null; attempts: number; max_attempts: number };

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

async function succeed(job: Job, result: unknown) {
  await admin.from("jobs").update({ status: "succeeded", result, error: null, finished_at: new Date().toISOString() }).eq("id", job.id);
}

async function fail(job: Job, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  const permanent = err instanceof PermanentAssetError;
  const retry = !permanent && job.attempts < job.max_attempts;

  if (retry) {
    // 自動で再試行（30秒・60秒後）
    const runAfter = new Date(Date.now() + 30_000 * job.attempts).toISOString();
    await admin.from("jobs").update({ status: "queued", run_after: runAfter, error: message, locked_at: null, locked_by: null }).eq("id", job.id);
    if (job.asset_id) await admin.from("assets").update({ status: "uploaded" }).eq("id", job.asset_id);
    log(`再試行を予約 job=${job.id} attempts=${job.attempts}: ${message}`);
    return;
  }

  await admin.from("jobs").update({ status: "failed", error: message, finished_at: new Date().toISOString() }).eq("id", job.id);
  if (job.asset_id) {
    await admin
      .from("assets")
      .update({ status: "failed", error_code: permanent ? err.code : "processing_failed", error_message: message })
      .eq("id", job.asset_id);
    await finalizeProjectIfSettled(admin, job.project_id);
  }
  log(`失敗 job=${job.id}: ${message}`);
}

async function handle(job: Job) {
  switch (job.type) {
    case "probe_asset": {
      if (!job.asset_id) throw new PermanentAssetError("processing_failed", "asset_id がありません");
      const { projectId, info } = await probeAsset(admin, job.asset_id);
      await succeed(job, info);
      await finalizeProjectIfSettled(admin, projectId);
      return;
    }
    default:
      throw new PermanentAssetError("processing_failed", `未対応のジョブです: ${job.type}`);
  }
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
  log(`ワーカー起動 id=${WORKER_ID}`);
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

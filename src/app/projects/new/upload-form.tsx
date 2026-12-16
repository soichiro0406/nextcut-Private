"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import type { CreateProjectOutput } from "@/lib/schemas/api";
import type { Orientation, Platform } from "@/lib/schemas/status";
import { createClient } from "@/lib/supabase/client";
import { createResumableUpload, filesFingerprint, readVideoDuration, type UploadHandle } from "@/lib/upload/tus-upload";
import { detectKind, MAX_TOTAL_SECONDS, precheck } from "@/lib/upload/rules";

type Item = { key: string; file: File; duration: number | null };
type Progress = { sent: number; total: number; startedAt: number; updatedAt: number };
type Phase = "select" | "uploading" | "paused" | "finishing" | "error";

const fmtMB = (n: number) => `${(n / 1024 / 1024).toFixed(n > 100 * 1024 * 1024 ? 0 : 1)}MB`;

function fmtRemaining(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "";
  if (sec < 60) return `残り約${Math.ceil(sec)}秒`;
  return `残り約${Math.ceil(sec / 60)}分`;
}

export function UploadForm({ maxClipBytes }: { maxClipBytes: number }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [platform, setPlatform] = useState<Platform>("short");
  const [orientation, setOrientation] = useState<Orientation>("vertical");
  const [title, setTitle] = useState("");
  const [memo, setMemo] = useState("");
  const [phase, setPhase] = useState<Phase>("select");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [current, setCurrent] = useState<string | null>(null);
  const handleRef = useRef<UploadHandle | null>(null);
  const resumeRef = useRef<(() => void) | null>(null);

  const check = useMemo(
    () =>
      precheck(
        items.map((i) => ({ name: i.file.name, mime: i.file.type, size: i.file.size, durationSec: i.duration })),
        platform,
        maxClipBytes,
      ),
    [items, platform, maxClipBytes],
  );

  async function addFiles(list: FileList | null) {
    if (!list) return;
    const added = await Promise.all(
      Array.from(list).map(async (file) => ({
        key: `${file.name}-${file.size}-${file.lastModified}`,
        file,
        duration: detectKind(file.name, file.type) === "video" ? await readVideoDuration(file) : null,
      })),
    );
    setItems((prev) => {
      const keys = new Set(prev.map((p) => p.key));
      return [...prev, ...added.filter((a) => !keys.has(a.key))];
    });
    if (inputRef.current) inputRef.current.value = "";
  }

  function move(index: number, delta: number) {
    setItems((prev) => {
      const next = [...prev];
      const j = index + delta;
      if (j < 0 || j >= next.length) return prev;
      [next[index], next[j]] = [next[j], next[index]];
      return next;
    });
  }

  const totalBytes = items.reduce((s, i) => s + i.file.size, 0);
  const sentBytes = Object.values(progress).reduce((s, p) => s + p.sent, 0);
  // 残り時間は、進捗を受け取った時刻から計算する（描画中に現在時刻を読まない）
  const entries = Object.values(progress);
  const elapsed = entries.length
    ? (Math.max(...entries.map((p) => p.updatedAt)) - Math.min(...entries.map((p) => p.startedAt))) / 1000
    : 0;
  const rate = elapsed > 1 ? sentBytes / elapsed : 0;
  const remaining = rate > 0 ? (totalBytes - sentBytes) / rate : NaN;

  async function createOrResumeProject(files: File[]): Promise<CreateProjectOutput> {
    const key = filesFingerprint(files, platform);
    const saved = localStorage.getItem(key);
    if (saved) {
      try {
        const pending = JSON.parse(saved) as CreateProjectOutput;
        const res = await fetch(`/api/projects/${pending.projectId}`);
        if (res.ok) {
          const body = await res.json();
          if (body.project.status === "uploading" && body.assets.length === files.length) return pending;
        }
      } catch {
        /* 保存内容が壊れていれば作り直す */
      }
      localStorage.removeItem(key);
    }
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: title || undefined,
        memo: memo || undefined,
        platform,
        orientation,
        files: files.map((f) => ({ name: f.name, mime: f.type, size: f.size, kind: detectKind(f.name, f.type) })),
      }),
    });
    const body = await res.json();
    if (!res.ok) {
      const detail = typeof body?.error?.details === "string" ? `（詳細: ${body.error.details}）` : "";
      throw new Error((body?.error?.message ?? "プロジェクトを作成できませんでした") + detail);
    }
    localStorage.setItem(key, JSON.stringify(body));
    return body as CreateProjectOutput;
  }

  async function complete(projectId: string, assetId: string) {
    const res = await fetch(`/api/projects/${projectId}/assets/${assetId}/complete`, { method: "POST" });
    if (res.ok || res.status === 409) {
      const body = await res.json().catch(() => ({}));
      if (res.ok || body?.error?.code === "already_completed") return;
      throw new Error(body?.error?.message ?? "アップロードの完了を記録できませんでした");
    }
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error?.message ?? "アップロードの完了を記録できませんでした");
  }

  async function submit() {
    if (!check.ok) return;
    setError("");
    setPhase("uploading");
    const files = items.map((i) => i.file);
    try {
      const created = await createOrResumeProject(files);
      const supabase = createClient();
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const target = created.assets[i];
        const itemKey = items[i].key;
        setCurrent(itemKey);
        await new Promise<void>((resolve) => {
          const startUpload = () => {
            setPhase("uploading");
            const handle = createResumableUpload({
              supabase,
              supabaseUrl,
              bucket: created.bucket,
              path: target.path,
              file,
              onProgress: (sent, total) =>
                setProgress((p) => {
                  const now = Date.now();
                  return { ...p, [itemKey]: { sent, total, startedAt: p[itemKey]?.startedAt ?? now, updatedAt: now } };
                }),
              onSuccess: () => resolve(),
              onError: (err) => {
                // 自動再試行を使い切った。利用者が「再開」を押せば続きから送る
                console.error(err);
                resumeRef.current = startUpload;
                setPhase("paused");
                setError("通信が不安定なため一時停止しました。電波の良い場所で「続きから再開」を押してください。");
              },
            });
            handleRef.current = handle;
            handle.start();
          };
          startUpload();
        });
        await complete(created.projectId, target.assetId);
      }

      setPhase("finishing");
      localStorage.removeItem(filesFingerprint(files, platform));
      router.push(`/projects/${created.projectId}`);
    } catch (e) {
      setPhase("error");
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const busy = phase === "uploading" || phase === "paused" || phase === "finishing";

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="font-semibold">1. 素材を選ぶ</h2>
        <p className="text-xs text-slate-500">
          動画はMP4・MOV（1ファイル{fmtMB(maxClipBytes)}まで）、写真はJPG・PNG・HEIC（30枚まで）。複数選ぶと上から順につなぎます。
        </p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="video/mp4,video/quicktime,.mov,.mp4,.m4v,image/jpeg,image/png,image/heic,image/heif,.heic,.heif"
          onChange={(e) => addFiles(e.target.files)}
          disabled={busy}
          className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-4 file:py-2 file:font-semibold"
        />
        {items.length > 0 && (
          <ul className="divide-y divide-slate-100">
            {items.map((item, i) => {
              const p = progress[item.key];
              const pct = p ? Math.floor((p.sent / p.total) * 100) : 0;
              return (
                <li key={item.key} className="flex items-center gap-3 py-2 text-sm">
                  <span className="w-6 text-center text-slate-400">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{item.file.name}</p>
                    <p className="text-xs text-slate-500">
                      {fmtMB(item.file.size)}
                      {item.duration ? `・${Math.round(item.duration)}秒` : ""}
                      {busy && ` ・${current === item.key || pct === 100 ? `${pct}%` : "待機中"}`}
                    </p>
                    {busy && (
                      <div className="mt-1 h-1.5 rounded bg-slate-100">
                        <div className="h-1.5 rounded bg-brand transition-all" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </div>
                  {!busy && (
                    <div className="flex gap-1">
                      <button type="button" onClick={() => move(i, -1)} className="rounded px-2 py-1 hover:bg-slate-100" aria-label="上へ">
                        ↑
                      </button>
                      <button type="button" onClick={() => move(i, 1)} className="rounded px-2 py-1 hover:bg-slate-100" aria-label="下へ">
                        ↓
                      </button>
                      <button
                        type="button"
                        onClick={() => setItems((prev) => prev.filter((x) => x.key !== item.key))}
                        className="rounded px-2 py-1 text-red-600 hover:bg-red-50"
                        aria-label="削除"
                      >
                        ×
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="font-semibold">2. 作る動画</h2>
        <div className="grid grid-cols-2 gap-2">
          {(["short", "long"] as const).map((v) => (
            <button
              key={v}
              type="button"
              disabled={busy}
              onClick={() => {
                setPlatform(v);
                setOrientation(v === "short" ? "vertical" : "horizontal");
              }}
              className={`rounded-lg border px-3 py-3 text-sm font-semibold ${platform === v ? "border-brand bg-teal-50 text-brand" : "border-slate-300"}`}
            >
              {v === "short" ? "ショート（3分まで）" : "YouTube長尺（30分まで）"}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {(["vertical", "horizontal"] as const).map((v) => (
            <button
              key={v}
              type="button"
              disabled={busy}
              onClick={() => setOrientation(v)}
              className={`rounded-lg border px-3 py-2 text-sm ${orientation === v ? "border-brand bg-teal-50 text-brand" : "border-slate-300"}`}
            >
              {v === "vertical" ? "縦型 9:16" : "横型 16:9"}
            </button>
          ))}
        </div>
        <label className="block text-sm font-medium">
          タイトル（任意）
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={busy}
            maxLength={100}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
            placeholder="例: 新作リップ3色レビュー"
          />
        </label>
        <label className="block text-sm font-medium">
          メモ（任意）: 商品名・言いたいこと
          <textarea
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            disabled={busy}
            maxLength={500}
            rows={3}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
            placeholder="例: ○○リップ 03 ローズ。落ちにくさを一番伝えたい"
          />
          <span className="text-xs font-normal text-slate-500">テロップの商品名を正しく書くのに使います</span>
        </label>
      </section>

      {check.issues.length > 0 && items.length > 0 && (
        <ul className="space-y-1 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          {check.issues.map((issue, i) => (
            <li key={i}>・{issue.message}</li>
          ))}
        </ul>
      )}
      {check.totalSeconds > 0 && (
        <p className="text-xs text-slate-500">
          動画の合計: {Math.round(check.totalSeconds)}秒 / 上限 {MAX_TOTAL_SECONDS[platform] / 60}分
        </p>
      )}

      {busy && (
        <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex justify-between text-sm">
            <span className="font-semibold">{phase === "finishing" ? "取り込みを開始しています…" : "アップロード中"}</span>
            <span className="text-slate-500">
              {fmtMB(sentBytes)} / {fmtMB(totalBytes)} {fmtRemaining(remaining)}
            </span>
          </div>
          <div className="h-2 rounded bg-slate-100">
            <div className="h-2 rounded bg-brand transition-all" style={{ width: `${totalBytes ? (sentBytes / totalBytes) * 100 : 0}%` }} />
          </div>
          <p className="text-xs text-slate-500">通信が切れても続きから送ります。この画面を閉じずにお待ちください。</p>
        </div>
      )}

      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {phase === "paused" ? (
        <button
          type="button"
          onClick={() => {
            setError("");
            resumeRef.current?.();
          }}
          className="w-full rounded-xl bg-brand px-5 py-4 text-lg font-semibold text-white"
        >
          続きから再開
        </button>
      ) : (
        <button
          type="button"
          onClick={submit}
          disabled={!check.ok || busy}
          className="w-full rounded-xl bg-brand px-5 py-4 text-lg font-semibold text-white disabled:opacity-50"
        >
          {busy ? "アップロード中…" : phase === "error" ? "もう一度アップロード" : "アップロードして取り込む"}
        </button>
      )}
    </div>
  );
}

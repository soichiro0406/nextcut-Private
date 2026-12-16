# NextCut — 開発AI向けの要約

@AGENTS.md

YouTube長尺＋縦型ショート（TikTok・YouTubeショート）の投稿者向けAI編集アプリ。全ジャンル対応で、初期の売り出しは美容系。
仕様の正本は事業計画書 `NextCut_事業計画書_v1.pptx`。用語は計画書に合わせる。やりとり・UI・コメントは日本語。

## 価値の中心（MVP）
1. 素材から「投稿できる7割」の下書きを自動で作る（F03）
2. 8項目の診断と、理由付きの提案を最大3件（F05）
3. 提案を1タップで作り直す「反映ボタン」と前後比較（F06）
4. 美容・健康向けの薬機法・景品表示法チェック（F10）

## 機能一覧（ID で依頼される）
| ID | 機能 | 時期 |
| --- | --- | --- |
| F01 | オンボーディングとジャンル設定（7問、全部スキップ可。ジャンルは主1・サブ2） | MVP |
| F02 | 素材アップロード（tus再開可能、ffprobe検査、720pプレビュー） | MVP ✅S1 |
| F03 | 下書き自動編集（文字起こし→無音・フィラー検出→Gemini観察→Claudeが編集計画JSON→検証→Remotion描画） | MVP |
| F04 | 簡易エディタ（全操作を JSON Patch で保存、50手アンドゥ、版の復元） | MVP |
| F05 | AI診断レポート（8項目0〜5点、ジャンル別の重み、提案3件、confidence<0.6は出さない） | MVP |
| F06 | 反映ボタンとバージョン比較 | MVP |
| F07 | マイスタイル学習（スタイルカード） | v1.1 |
| F08 | ジャンル・トレンドフィード（週次トレンドノート） | MVP手動→v1.1自動 |
| F09 | 投稿後の振り返り（48時間後） | v1.1 |
| F10 | 投稿前チェック（規制・PR表記） | MVP（美容・健康） |
| F11 | タイトル・キャプション・ハッシュタグ・サムネ案 | MVP |
| F12 | 書き出し・共有（1080p） | MVP |
| F13 | 課金・プラン・クレジット（Stripe、全増減を credit_ledger に記帳） | MVP |
| F14 | 通知・リマインド | v1.1 |
| F15 | ビジネスプラン機能（チーム） | v2 |

## 開発計画（第12章）
S0 準備 ✅ → S1 取り込み ✅ → S2 下書き①（文字起こし・無音検出・Gemini観察）→ S3 下書き②（編集計画JSON・Remotion・簡易エディタ）→ S4 診断と反映 → S5 規制チェックと文字周り → S6 書き出しと課金。
各スプリントの終わりに、計画書の受け入れ基準と例外表をテスト観点にして確認する。

## 技術構成
- Next.js 16（App Router、`src/`）＋ Tailwind v4。**Next.js 16 は学習データと違う点がある**: `middleware` は `src/proxy.ts`、`params`/`searchParams` は Promise、型は `PageProps<"/path">` `RouteContext<"/path">`。迷ったら `node_modules/next/dist/docs/` を読む
- Supabase（Postgres・Auth・Storage・Realtime）。キーは新形式（`sb_publishable_` / `sb_secret_`）
- 処理ワーカー `worker/`（Node＋ffmpeg、`npm run worker`）。本番は Cloud Run。jobs 表から `claim_next_job()` で1件ずつ取り出す
- AI: Gemini 3 Flash（動画を見る・文字起こし）、Claude Sonnet 5.5（編集計画・提案・パッチ）、Claude Haiku 5.5（キャプション・規制の一次判定）。呼び出しは1か所（AIゲートウェイ）にまとめ、費用を jobs.tokens / cost_jpy に記録する
- 検証は Zod（`src/lib/schemas/`）。AIの出力もアプリの入力も同じ型で検証する

## ディレクトリ
```
src/proxy.ts                 ログイン情報の更新と保護ページのリダイレクト
src/lib/env.ts               環境変数（未設定なら日本語のエラー）
src/lib/supabase/            client（ブラウザ）/ server（RLSが効く）/ admin（シークレットキー、サーバー専用）
src/lib/schemas/             status.ts（状態・種類）、edit-plan.ts（編集計画JSONと検証ルール）、api.ts（APIの入出力）
src/lib/upload/              rules.ts（形式・容量・長さの規則、保存パス）、tus-upload.ts（再開可能アップロード）
src/app/api/projects/        POST 作成 / GET 取得 / POST assets/:assetId/complete（検査ジョブ登録）
src/app/projects/            一覧・新規アップロード・状態表示（Realtime）
worker/                      index.ts（ジョブループ・再試行・30日削除）、probe.ts（ffprobe/ffmpeg）、jobs/
supabase/migrations/         SQL（SQL Editor に貼って実行）
tests/                       vitest（ffmpeg があれば実ファイルで変換まで検証）
```

## データとルール
- 表: profiles / projects / assets / jobs（S1で作成）。以降 transcripts, observations, edit_plans, change_logs, renders, diagnoses, suggestions, compliance_findings, style_cards, genres, trend_notes, analytics_snapshots, subscriptions, credit_ledger, prompts を追加する（第07章）
- 全テーブルに RLS。本人は自分の行を読めるだけ。状態の更新・ジョブ登録はサーバー（admin）だけが行う。admin を使う前に必ず本人の権限で所有を確かめる
- Storage は非公開バケット `assets`、パスは `{user_id}/{project_id}/{asset_id}/original.{ext}`。派生物は同じフォルダに `preview.mp4` `audio.m4a` `preview.jpg`
- 元素材は30日、書き出しは7日で削除。ジョブは初回＋自動再試行2回。壊れた・非対応の素材は再試行せず、その素材だけ除外して続行
- プロジェクトの状態: uploading → uploaded → transcribing → analyzing → planning → rendering → draft_ready → diagnosing → diagnosed → exporting → exported（failed）
- 編集計画JSON: 時刻は秒・小数2桁、clips の並び＝再生順、テロップは1行16字・2行まで。AIは動画を直接いじらず JSON を書く。変更は JSON Patch（RFC 6902）で記録
- 規制チェックは点数に混ぜず、別の警告として必ず表示。「法的助言ではない」と明示
- AIへの禁止事項: 効果の断定（必ずバズる等）、外見への否定的な言及、薬機法に触れる言い回しの提案

## 守ること
- キーをコード・コミット・チャットに書かない。`.env.example` に項目名だけ足し、`docs/SETUP.md` に取得手順を書く
- 変更したら `npm run lint && npm run typecheck && npm test && npm run build` を通す
- DB を変えるときは `supabase/migrations/` に日付付きの新しい SQL を足す（既存のファイルは書き換えない）
- **新しい表には必ず GRANT を書く**。この Supabase プロジェクトは表が自動で Data API に公開されないため、`authenticated`（必要な操作だけ）と `service_role` に GRANT しないと、シークレットキーでも permission denied になる（例: `20261217000000_grant_data_api.sql`）

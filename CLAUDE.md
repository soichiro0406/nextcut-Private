# NextCut — 開発AI向けの要約

@AGENTS.md

YouTube長尺＋縦型ショート（TikTok・YouTubeショート）の投稿者向けAI編集アプリ。全ジャンル対応で、**特定のジャンルに絞らない**（2026-12-20 本人決定。美容は例の一つで、初期ターゲットではない。仕様・画面・文言で特定のジャンルを前提にしない）。
仕様の正本は事業計画書 `NextCut_事業計画書_v1.pptx`。用語は計画書に合わせる。やりとり・UI・コメントは日本語。

## 製品の軸（2026-12-16 本人決定）
**「使うほど学習する専属コンサルタント」**。キャッチコピーも開発もこれを軸にする。
学習はモデルの再学習ではなく、**利用者ごとの「カルテ」を育て、毎回AIの入力に入れる**方式で実現する。カルテに貯めるもの:
1. 過去の投稿から抽出した「伸びた型」（スタイルカード、F07）
2. 提案への反応: 採用／却下（理由を1タップで選択）／手直しして採用
3. 簡易エディタでの本人の修正の癖（JSON Patch の差分から集計）
4. 投稿後の数字（視聴維持率・再生数、F09）と、どの提案が効いたかの照合

必ず守ること:
- 学んだ内容は「あなたについて分かったこと」画面で根拠の動画と一緒に見せ、本人が「違う」で直せるようにする
- 提案の採用率の推移を週次で計測する（学習している証拠。広告で「使うほど伸びる」とうたう場合の裏付けにもなる）
- データが少ない最初の数本はジャンルの傾向中心。断定しない

## 力を入れる順番（2026-12-20 本人決定）
1. **編集の出来としやすさ**（クリエイターが一番気にしているところ）
2. **学習と自動インプット**（カルテ・お手本・指示で、本人に一番頼れる身近なパートナーになる）
3. それ以外（法令チェックなど）は軽く、編集の邪魔をしない

## 価値の中心（MVP）
1. 素材から「投稿できる7割」の下書きを自動で作る（F03）。**仕上がりは CapCut で丁寧に編集した動画と並べて見劣りしない水準**（アニメーション付きテロップ・自動の寄り・切り替え・色補正・ノイズ除去・BGM と効果音。詳細 `docs/specs/editing-quality.md`）
2. 8項目の診断と、理由付きの提案を最大3件（F05）
3. 提案を1タップで作り直す「反映ボタン」と前後比較（F06）
4. 全ジャンル共通の軽い投稿前チェック（誇大表現・PR表記・他人の曲など。止めずに小さく知らせ、1タップで言い換え。F10）
5. 使うほど本人に寄っていくカルテ（F07・F09の前倒し、上記）
6. お手本を指定して寄せる（F16）。優先順位は お手本 ＞ カルテ ＞ ジャンルの傾向
7. 言葉で自由に直せる指示チャット（F17）。指示もカルテの学習材料にする。優先順位は この動画での本人の指示 ＞ お手本 ＞ カルテ ＞ ジャンルの傾向

## 機能一覧（ID で依頼される）
| ID | 機能 | 時期 |
| --- | --- | --- |
| F01 | オンボーディングとジャンル設定（7問、全部スキップ可。ジャンルは主1・サブ2） | MVP |
| F02 | 素材アップロード（tus再開可能、ffprobe検査、720pプレビュー） | MVP ✅S1 |
| F03 | 下書き自動編集（文字起こし→無音・フィラー検出→Gemini観察→Claudeが編集計画JSON→検証→Remotion描画）。**複数素材（10本前後、最大60）を1本にまとめるのが基本**: 全素材を横断して良いテイクを選び、撮り直しの重複を除き、話の流れで並べ替える（アップロード時の並び順は初期値で、AIが変えてよい） | MVP |
| F04 | 簡易エディタ（全操作を JSON Patch で保存、50手アンドゥ、版の復元） | MVP |
| F05 | AI診断レポート（8項目0〜5点、ジャンル別の重み、提案3件、confidence<0.6は出さない） | MVP |
| F06 | 反映ボタンとバージョン比較 | MVP |
| F07 | マイスタイル学習（スタイルカード）＋カルテ画面 | **MVPに前倒し** |
| F08 | ジャンル・トレンドフィード（週次トレンドノート） | MVP手動→v1.1自動 |
| F09 | 投稿後の振り返り（48時間後） | **テスト版の後すぐ（前倒し）** |
| F10 | 投稿前チェック（全ジャンル共通・軽め。誇大・効能・PR表記・著作権・写り込み・中傷。詳細 `docs/specs/F10-content-check.md`） | MVP |
| F11 | タイトル・キャプション・ハッシュタグ・サムネ案 | MVP |
| F12 | 書き出し・共有（1080p） | MVP |
| F13 | 課金・プラン・クレジット（Stripe、全増減を credit_ledger に記帳） | MVP |
| F14 | 通知・リマインド | v1.1 |
| F15 | ビジネスプラン機能（チーム） | v2 |
| F16 | お手本インプット（YouTubeの動画・投稿者を指定して「この人みたいに」編集。型だけ真似し、内容はコピーしない。詳細 `docs/specs/F16-reference-style.md`） | MVP（S3a） |
| F17 | 指示チャット（「もっとテンポよく」など言葉で自由に下書きを直す。AIが編集計画JSONへの JSON Patch を作り、検証して新しい版に。指示と採用・取り消しをカルテに記録。詳細 `docs/specs/F17-instruction-chat.md`） | MVP（S3c） |

## 開発計画（第12章を2026-12-16に改訂）
S0 準備 ✅ → S1 取り込み ✅ → S2 下書き①（文字起こし・無音検出・Gemini観察・スマホ対応PWA）✅→ **S3a お手本カード（F16）** ✅ → S3 下書き②（編集計画JSON ✅AIなし版・AI版 ✅（Gemini が区間を選んで並べる `worker/plan/ai.ts`。Claude への切替は MODELS.plan）／お手本カードを入力に追加 ✅／Remotion Player で再生 ✅／簡易エディタ ✅（テロップ修正・削除、カット削除・並べ替え・寄り、見た目・BGM、50手アンドゥ、版の保存と復元）。**本人の修正を記録** ✅ change_logs に JSON Patch）→ **S3b 表現パック（CapCut並みの仕上がり: テロップ10種 ✅・寄り ✅・切り替え ✅・色 ✅・画面要素 ✅・音（ノイズ除去と音量そろえ・BGMの自動ダッキング・効果音）✅・顔追従 ✅（Gemini の観察の focus_x で切り出し位置を決める。クリップ内で動く追従はこれから）。BGM・効果音は自作（`scripts/make-audio-library.py` → `public/audio/`、一覧 `src/lib/audio-library.ts`）。部品は `src/remotion/`、自動で入れるのは `worker/plan/expressions.ts`）**→ **S3c 指示チャット（F17、言葉で直す。S4の反映ボタンもこの仕組みを使う）✅ 基本（edit_instructions、instruct ジョブ、AIは plan-edit の操作を選ぶだけ `src/lib/instruction-ops.ts`、画面 `instruction-chat.tsx`。カルテへの集計・ルールでの即時処理はこれから）** → S4 診断と反映（**採用・却下・手直しと却下理由を記録**）→ **S4.5 カルテ（スタイルカード作成、カルテ画面、採用率の計測、カルテをプロンプトに注入）** → S5 文字周り（タイトル・キャプション案）と軽い投稿前チェック → ここで**テスト版**（他の人に試してもらう）→ S6 書き出しと課金 → F09 振り返り。
テスト版までは約4〜4.5か月（週10時間）。各スプリントの終わりに、計画書の受け入れ基準と例外表をテスト観点にして確認する。

## 技術構成
- Next.js 16（App Router、`src/`）＋ Tailwind v4。**Next.js 16 は学習データと違う点がある**: `middleware` は `src/proxy.ts`、`params`/`searchParams` は Promise、型は `PageProps<"/path">` `RouteContext<"/path">`。迷ったら `node_modules/next/dist/docs/` を読む
- Supabase（Postgres・Auth・Storage・Realtime）。キーは新形式（`sb_publishable_` / `sb_secret_`）
- 処理ワーカー `worker/`（Node＋ffmpeg、`npm run worker`）。**本番は Railway で常時1台**。ただし開発中は本人のPCで `npm run worker`、Gemini も無料枠で動かす（お金をかけない方針。テスト版の前に有料枠と Railway へ切り替える）（`railway.json` → `worker/Dockerfile`。計画書の Cloud Run から変更: 常時動かすワーカーは Railway の方が安く、画面操作だけで設定できるため）。jobs 表から `claim_next_job()` で1件ずつ取り出し、`worker/pipeline.ts` の `advancePipeline()` が状態を進めて次のジョブを登録する。大きな素材はメモリに載せず、ディスク経由で扱う（`worker/storage.ts`）
- スマホ: ネイティブアプリは作らず、PWA（ホーム画面に追加）で提供する。反応が良ければストア公開を検討し、課金は Web で行う（2026-12-18 本人決定）
- AI: Gemini（文字起こしは gemini-3.5-flash-lite、映像の観察は gemini-3.8-flash。環境変数で切替。料金表は `worker/ai/pricing.ts`）、Claude Sonnet 5.5（編集計画・提案・パッチ）、Claude Haiku 5.5（キャプション・規制の一次判定）。呼び出しは1か所（AIゲートウェイ `worker/ai/gateway.ts`）にまとめ、出力は Zod で検証して合わなければ作り直させ、費用を jobs.tokens / cost_jpy に記録する。指示文は `worker/ai/prompts.ts`
- 検証は Zod（`src/lib/schemas/`）。AIの出力もアプリの入力も同じ型で検証する

## ディレクトリ
```
src/proxy.ts                 ログイン情報の更新と保護ページのリダイレクト
src/lib/env.ts               環境変数（未設定なら日本語のエラー）
src/lib/supabase/            client（ブラウザ）/ server（RLSが効く）/ admin（シークレットキー、サーバー専用）
src/lib/schemas/             status.ts（状態・種類）、edit-plan.ts（編集計画JSONと検証ルール）、api.ts（APIの入出力）
src/lib/upload/              rules.ts（形式・容量・長さの規則、保存パス）、tus-upload.ts（再開可能アップロード）
src/app/api/projects/        POST 作成 / GET 取得 / POST assets/:assetId/complete（検査ジョブ登録）
src/app/projects/            一覧・新規アップロード・状態表示（Realtime）・下書きの再生と簡易エディタ（draft-editor、操作は src/lib/plan-edit.ts、差分は src/lib/json-patch.ts、保存は api/projects/[id]/plans）・お手本の選択
src/app/references/          お手本ライブラリ（F16）。API は src/app/api/references/、選択は api/projects/[id]/reference
src/remotion/                DraftVideo.tsx（編集計画JSONを描く Remotion の部品。Player と書き出しで共通）
worker/                      index.ts（ジョブループ・再試行・30日削除）、pipeline.ts（状態の遷移）、probe.ts（ffprobe/ffmpeg）、storage.ts
worker/jobs/                 probe-asset / transcribe（文字起こし＋無音＋フィラー）/ analyze（Gemini観察）/ analyze-project（撮り直し重複）/ plan（下書き）/ analyze-reference（お手本カード、YouTube URLをGeminiに直接渡す）/ instruct（指示チャット）
worker/plan/rules.ts         AIなしで編集計画JSONを作る（AI版の予備・比較の基準）。assemblePlan は共通
worker/plan/ai.ts            AI版: 区間の候補から使う区間と順番だけをAIに選ばせ、assemblePlan で組み立てる
worker/ai/                   gateway.ts（AI呼び出し）、prompts.ts（指示文）、pricing.ts（料金表）
worker/analysis/cuts.ts      無音・フィラー・撮り直しの検出（AIを使わない部分）
supabase/migrations/         SQL（SQL Editor に貼って実行）
tests/                       vitest（ffmpeg があれば実ファイルで変換まで検証）
```

## データとルール
- 表: profiles / projects / assets / jobs（S1）、transcripts / observations / project_analyses（S2）、reference_styles / edit_plans / change_logs（S3。jobs は project_id か reference_id のどちらかを持つ）、edit_instructions（S3c）。以降 renders, diagnoses, suggestions, compliance_findings, style_cards, genres, trend_notes, analytics_snapshots, subscriptions, credit_ledger, prompts を追加する（第07章）
- 全テーブルに RLS。本人は自分の行を読めるだけ。状態の更新・ジョブ登録はサーバー（admin）だけが行う。admin を使う前に必ず本人の権限で所有を確かめる
- Storage は非公開バケット `assets`、パスは `{user_id}/{project_id}/{asset_id}/original.{ext}`。派生物は同じフォルダに `preview.mp4` `audio.m4a` `preview.jpg`
- 元素材は30日、書き出しは7日で削除。ジョブは初回＋自動再試行2回。壊れた・非対応の素材は再試行せず、その素材だけ除外して続行
- 分析の時刻はすべて「その素材の先頭からの秒」。transcripts.words は文節ごと。撮り直しは最後のテイクを残す候補（最終判断はS3の下書きAI）
- プロジェクトの状態: uploading → uploaded → transcribing → analyzing → planning → （rendering は書き出し用、S6）→ draft_ready → diagnosing → diagnosed → exporting → exported（failed）
- 編集計画JSON: 表現（テロップのテンプレート・寄り・切り替え・色・BGM・効果音・画面要素）も「どこに何を使うか」として JSON に書き、見た目は Remotion の部品が決める。clips は素材をまたいで並べられる（各 clip が asset を指す）。時刻は秒・小数2桁、clips の並び＝再生順、テロップは1行16字・2行まで。AIは動画を直接いじらず JSON を書く。変更は JSON Patch（RFC 6902）で記録
- 投稿前チェックは点数に混ぜず、止めずに小さく知らせる。確度の高いものだけ最大3件。「法的助言ではない」と明示
- AIへの禁止事項: 効果の断定（必ずバズる等）、外見への否定的な言及、法令に触れそうな言い回し（効能の断定・根拠のない最上級など）の提案

## 守ること
- キーをコード・コミット・チャットに書かない。`.env.example` に項目名だけ足し、`docs/SETUP.md` に取得手順を書く
- 変更したら `npm run lint && npm run typecheck && npm test && npm run build` を通す
- DB を変えるときは `supabase/migrations/` に日付付きの新しい SQL を足す（既存のファイルは書き換えない）
- **新しい表には必ず GRANT を書く**。この Supabase プロジェクトは表が自動で Data API に公開されないため、`authenticated`（必要な操作だけ）と `service_role` に GRANT しないと、シークレットキーでも permission denied になる（例: `20261217000000_grant_data_api.sql`）

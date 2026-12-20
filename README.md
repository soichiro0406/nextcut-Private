# NextCut

YouTube長尺・縦型ショートの投稿者向けAI編集アプリ。素材から下書きを自動で作り、本人の数字とジャンルのトレンドから「次の1本」を良くする提案をする。

- 仕様の正本: 事業計画書 `NextCut_事業計画書_v1.pptx`（第05〜08章が機能・データ・例外、第12章が開発計画）
- 開発AI向けの要約: [CLAUDE.md](CLAUDE.md)
- セットアップ手順: [docs/SETUP.md](docs/SETUP.md)、スプリント2の追加分 [docs/SETUP-S2.md](docs/SETUP-S2.md)、スプリント3の追加分 [docs/SETUP-S3.md](docs/SETUP-S3.md)

## 進み具合

| スプリント | 内容 | 状態 |
| --- | --- | --- |
| S0 準備 | Next.js・Supabase・ログイン・型定義（Zod）・CLAUDE.md | ✅ |
| S1 取り込み | 再開可能アップロード、ffprobe検査、720pプレビュー・音声の作成、ジョブ表 | ✅ |
| S2 下書き① | 文字起こし、無音・言い直し検出、Geminiの観察、スマホ対応（PWA） | ✅ |
| S3 下書き② | 編集計画JSON、検証、Remotionでの描画、簡易エディタ | |
| S4 診断と反映 | 8項目採点、提案、JSON Patchでの反映、前後比較 | |
| S5 文字周りとチェック | タイトル・キャプション・タグ案、全ジャンル共通の軽い投稿前チェック | |
| S6 書き出しと課金 | 1080p書き出し、Stripe、クレジット記帳、LP接続 | |

## よく使うコマンド

```bash
npm run dev        # アプリを起動（http://localhost:3000）
npm run worker     # 処理ワーカーを起動（ffmpeg が必要）
npm test           # テスト
npm run lint       # 静的チェック
npm run typecheck  # 型チェック
npm run build      # 本番ビルド
```

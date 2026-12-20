# NextCut セットアップ手順（スプリント1）

> スプリント2で追加した設定（Gemini のキー、処理係）は [SETUP-S2.md](SETUP-S2.md)、スプリント3の追加分は [SETUP-S3.md](SETUP-S3.md) を見てください。

エンジニアでなくても進められるよう、画面の操作順に書いています。所要時間は合計で約60分です。

> **大事な約束: キー（APIキー・シークレットキー）は、チャットやコード、GitHub に貼らないでください。**
> キーを入れる場所は、自分のPCの `.env.local` ファイルと、Vercel の「Environment Variables」画面の2か所だけです。

---

## 全体像

| 使うサービス | 役割 | 料金（最初） |
| --- | --- | --- |
| Supabase | ログイン・データベース・動画の保存 | 無料（1ファイル50MBまで） |
| Vercel | アプリ（画面とAPI）を公開する | 無料（Hobby） |
| 自分のPC | 処理ワーカー（動画の検査・変換）を動かす | 無料 |
| Gemini API | 文字起こし・映像の観察（**スプリント2から**） | 従量課金 |

---

## 1. Supabase のプロジェクトを作る（15分）

1. <https://supabase.com> で「Start your project」→ GitHub アカウントでサインアップ
2. 「New project」を押し、次のように入力
   - Name: `nextcut`
   - Database Password: 「Generate a password」で自動生成し、パスワード管理アプリに保存
   - Region: **Northeast Asia (Tokyo)**
   - Plan: Free
3. 作成が終わるまで2分ほど待つ

### データベースの表を作る

1. 左のメニューから **SQL Editor** を開く
2. 「New query」を押す
3. このリポジトリの `supabase/migrations/` フォルダにある SQL ファイルを、**名前の古い順に1つずつ**、中身を全部コピーして貼り付ける
   - `20261216000000_s0_s1_init.sql`（表の作成）
   - `20261217000000_grant_data_api.sql`（アプリから表を使う権限）
4. 1ファイルごとに右下の **Run** を押す。「Success. No rows returned」と出れば完了（次のファイルは枠の中を消してから貼る）
5. 左メニューの **Table Editor** に `profiles` `projects` `assets` `jobs` が並んでいれば成功です

### ログインの戻り先を設定する

1. 左メニュー **Authentication** → **URL Configuration**
2. Site URL: `http://localhost:3000`（Vercel に公開した後は、そのURLに変える）
3. Redirect URLs に次を追加
   - `http://localhost:3000/**`
   - （Vercel に公開した後）`https://あなたのアプリ名.vercel.app/**`

> メールでのログインは最初から使えます。Supabase の標準メールは1時間に数通までしか送れないため、テスト中に届かなくなったら1時間ほど待ってください（公開前に独自のメール送信サービスに切り替えます）。
> Google ログインは任意です。使う場合は Authentication → Sign In / Providers → Google で設定します（Google Cloud での設定が必要なので、後回しで構いません）。

### キーを確認する（まだどこにも貼らない）

1. 左下の **Project Settings**（歯車）を開く
2. **Data API**（または画面上部の「Connect」ボタン）に表示される **Project URL** をメモ
3. **API Keys** を開き、次の2つを確認
   - **Publishable key**（`sb_publishable_` で始まる）… ブラウザに出てもよいキー
   - **Secret key**（`sb_secret_` で始まる）… **絶対に公開しないキー**。「Reveal」で表示

---

## 2. 自分のPCで動かす（20分）

### 必要なソフトを入れる（最初の1回だけ）

Mac の場合、「ターミナル」アプリを開いて1行ずつ実行します。

```bash
# Homebrew（入っていなければ）: https://brew.sh の1行目のコマンドを実行
brew install node@22 ffmpeg git
```

Windows の場合は <https://nodejs.org> から Node.js 22（LTS）、<https://www.gyan.dev/ffmpeg/builds/> から ffmpeg を入れてください。

### リポジトリを手元に持ってくる

```bash
git clone https://github.com/soichiro0406/nextcut-private.git
cd nextcut-private
npm install
```

### キーを `.env.local` に入れる

```bash
cp .env.example .env.local
open -e .env.local   # Mac のテキストエディットで開く
```

開いたファイルの `NEXT_PUBLIC_SUPABASE_URL` `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` `SUPABASE_SECRET_KEY` の右側を、手順1でメモした値に書き換えて保存します。
`NEXT_PUBLIC_MAX_CLIP_MB=50` は、Supabase が無料プランのうちはそのままにしてください。

### 起動する

ターミナルを2つ開き、それぞれで次を実行します。

```bash
# ターミナル1: アプリ
npm run dev
```

```bash
# ターミナル2: 処理ワーカー（動画の検査・プレビュー作成）
npm run worker
```

ブラウザで <http://localhost:3000> を開き、「ログイン」→ メールアドレスを入れて届いたリンクを開く → 「素材から作る」で動画を選んでアップロードします。
アップロード後の画面で、素材が「検査・変換中」→「準備完了」に変われば成功です。

---

## 3. Vercel に公開する（10分）

1. <https://vercel.com> に GitHub アカウントでサインアップ（Hobby プラン）
2. 「Add New…」→「Project」→ `nextcut-private` の「Import」
   - 表示されない場合は「Adjust GitHub App Permissions」で、このリポジトリへのアクセスを許可
3. 「Environment Variables」に、`.env.local` と同じ4つを入れる
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SECRET_KEY`
   - `NEXT_PUBLIC_MAX_CLIP_MB`
4. 「Deploy」を押す。数分で `https://〜.vercel.app` のURLが発行される
5. 手順1の「ログインの戻り先」に、そのURLを追加する（Site URL もそのURLに変える）

> 公開版でアップロードしても、処理ワーカーが動いていないと「検査待ち」のまま止まります。
> スプリント1の間は、自分のPCで `npm run worker` を動かしておけば公開版の素材も処理されます。
> 常時動かす本番のワーカー（Google Cloud Run）は、AIの処理が入るスプリント2で用意します。

---

## 4. 動作確認（受け入れ基準）

事業計画書 F02 の受け入れ基準のうち、スプリント1で確かめられるもの:

- [ ] スマホのブラウザで、カメラロールから複数の動画・写真を選び、並べ替えてアップロードできる
- [ ] アップロード中に機内モードにして戻すと、最初からではなく続きから再開する
- [ ] iPhone で撮った HEVC（.MOV）の動画、HEIC の写真を受け付ける（写真の変換に失敗した場合は「使えません」と表示される）
- [ ] 対応していない形式（.avi など）は、選んだ時点で形式名と変換方法が表示される
- [ ] 壊れたファイルはその素材だけ「使えません」になり、他の素材は「準備完了」になる
- [ ] 音声のない動画は「テロップと音楽中心で作ります」と表示される
- [ ] Supabase の Storage に `assets/ユーザーID/プロジェクトID/素材ID/` として、元素材・`preview.mp4`（720p）・`audio.m4a` が保存される

> 「1分・1080p（約100MB）を4G回線で2分以内」の基準は、Supabase を Pro プラン（月25ドル）にして1ファイルの上限を上げてから確認します。
> Pro にしたら、Project Settings → Storage で「Upload file size limit」を 2GB に上げ、`NEXT_PUBLIC_MAX_CLIP_MB=2048` に変えてください。

---

## 困ったとき

| 症状 | 確認すること |
| --- | --- |
| トップに「まだ Supabase に接続されていません」と出る | `.env.local`（Vercel では Environment Variables）に3つのキーが入っているか。入れた後に `npm run dev` を再起動したか |
| ログインのメールが届かない | 迷惑メールフォルダ。標準メールの送信上限（1時間に数通）に達していないか |
| ログインのリンクを開くと「ログインできませんでした」 | Supabase の Redirect URLs に、今開いているURL（localhost か vercel.app）が入っているか |
| 素材が「検査待ち」のまま | `npm run worker` が動いているか。ワーカーのターミナルにエラーが出ていないか |
| ワーカーで `ffmpeg: not found` | ffmpeg が入っているか（`ffmpeg -version` で確認） |
| 「プロジェクトを作成できませんでした（詳細: permission denied for table …）」 | `20261217000000_grant_data_api.sql` を SQL Editor で実行したか |
| アップロードで「Payload too large」 | 無料プランの50MBを超えている。短い素材で試すか、Pro プランにする |

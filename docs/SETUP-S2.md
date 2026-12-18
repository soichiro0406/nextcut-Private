# スプリント2のセットアップ（約30分・ブラウザだけで完結）

スプリント2で、アップロードした動画を **文字起こし → 無音・言いよどみ・撮り直しを見つける → AIが映像を見て見せ場を探す** ところまで、自動で進むようになりました。
動かすには、次の4つを順番にやります。黒い画面（ターミナル）は使いません。

> ⚠️ キー（長い英数字）はチャットに貼らないでください。貼る場所は手順の中で書いた画面だけです。

---

## 1. データベースに表を足す（3分）

1. 次のページを開く（PR をマージした後）
   https://github.com/soichiro0406/nextcut-Private/blob/main/supabase/migrations/20261218000000_s2_analysis.sql
2. 右上の **四角が2つ重なったアイコン（Copy raw file）** を押す
3. Supabase の **SQL Editor** を開き、枠の中の文字を全部消してから貼り付けて **Run**
4. 「Success」と出れば完了

---

## 2. Gemini のキーを作る（10分）

1. https://aistudio.google.com/api-keys を開き、Google アカウントでログイン
   - 利用規約の確認が出たら、内容を確認してチェックを入れ「続行」
2. **「Create API key」**（APIキーを作成）を押す → 出てきた画面でそのまま作成
3. 一覧に出たキーの行の **「Set up billing」**（お支払いを設定）を押す
   - 国（日本）を選び、名前・住所・カードを入力
   - 「Prepay（前払い）」で **10ドル** 分のクレジットを買う（使い切ったら止まるだけで、勝手に請求は増えません）
   - ※有料枠にするのは、預かった動画がGoogleのAIの学習に使われないようにするためです
4. キーの行の **コピーのアイコン** を押してキーをコピー（次の手順3で貼ります。メモ帳などには保存しないでください）

---

## 3. 処理係（ワーカー）をクラウドに置く（15分）

動画の検査・文字起こし・AIの観察をする「処理係」を、Railway というサービスで24時間動かします。料金は **月5ドル（約780円）** です。

1. https://railway.com を開き、右上の **「Login」** →「**Login with GitHub**」
   - GitHub の画面で **「Authorize Railway」**
2. 左のメニューか右上のアイコンから **「Account Settings」→「Plans」** を開き、**Hobby（月5ドル）** を選んでカードを登録
3. 画面上の **「+ New」**（または「New Project」）→ **「Deploy from GitHub repo」**
   - `nextcut-Private` が出てこない場合は「Configure GitHub App」を押し、GitHub の画面でこのリポジトリを選んで「Save」
   - `nextcut-Private` を選ぶ → 「**Deploy Now**」ではなく「**Add variables**」があればそちらを押す（なければ一旦 Deploy して次へ）
4. 四角いカード（nextcut-Private）を押し、上のタブの **「Variables」** →「**+ New Variable**」で次の3つを1つずつ追加

| 名前（左） | 値（右） |
| --- | --- |
| `SUPABASE_URL` | Supabase の Project URL（Vercel に入れたものと同じ） |
| `SUPABASE_SECRET_KEY` | Supabase の Secret key（`sb_secret_`で始まる。Vercel に入れたものと同じ） |
| `GEMINI_API_KEY` | 手順2でコピーした Gemini のキー |

5. 画面上に出る紫の **「Deploy」**（または「Apply changes」）を押す
6. 上のタブの **「Deployments」** → 一番上の行の **「View logs」** を押し、数分後に
   `ワーカー起動` と表示されれば成功（「GEMINI_API_KEY が未設定」と出ていなければOK）

---

## 4. 動作を確認する（5分）

1. スマホで https://nextcut-private-theta.vercel.app を開く
   - iPhone は Safari の共有ボタン（□に↑）→「ホーム画面に追加」、Android は画面下に出る「ホーム画面に追加」を押すと、アプリのように使えます
2. 「＋ 素材から作る」で、**話している短い動画を2〜3本**（合計50MB以下）選んでアップロード
3. 画面の状態が **「検査・変換中」→「文字起こし」→「映像の分析」→「分析完了」** と進めば成功
4. 「分析完了」になると、文字起こし（言いよどみには取り消し線）、無音の秒数、撮り直しの重複、AIが選んだ見せ場が表示されます

うまくいかないとき: Railway の「View logs」の画面のスクリーンショットを送ってください（キーが写っていないかだけ確認してください）。

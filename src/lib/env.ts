/**
 * 環境変数の読み出し。値は .env.local（手元）または Vercel の環境変数に設定する。
 * キーをコードやチャットに書かないこと。
 */
function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`環境変数 ${name} が設定されていません。docs/SETUP.md の手順で .env.local に設定してください。`);
  }
  return value;
}

/**
 * Supabase の URL を「https://<ref>.supabase.co」の形にそろえる。
 * 設定画面からコピーしたときに付きがちな末尾の /rest/v1/ やスラッシュ、
 * ダッシュボードの URL（supabase.com/dashboard/project/<ref>）も受け付ける。
 */
export function normalizeSupabaseUrl(raw: string): string {
  const text = raw.trim().replace(/^["']|["']$/g, "");
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    throw new Error(
      `Supabase の URL の形が正しくありません（${text.slice(0, 40)}）。https://英数字.supabase.co の形で設定してください。`,
    );
  }
  const dashboard = u.hostname.endsWith("supabase.com") && u.pathname.match(/\/project\/([a-z0-9]+)/);
  if (dashboard) return `https://${dashboard[1]}.supabase.co`;
  return u.origin;
}

// NEXT_PUBLIC_ の値はブラウザに埋め込まれるため、process.env.XXX と直接書く必要がある
export const publicEnv = {
  supabaseUrl: () => normalizeSupabaseUrl(required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL)),
  supabasePublishableKey: () =>
    required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
};

/** サーバー専用。ブラウザから読むコードで使わない */
export const serverEnv = {
  supabaseSecretKey: () => required("SUPABASE_SECRET_KEY", process.env.SUPABASE_SECRET_KEY),
};

export function isSupabaseConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}

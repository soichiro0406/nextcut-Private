import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = typeof sp.next === "string" && sp.next.startsWith("/") ? sp.next : "/projects";
  const error = typeof sp.error === "string" ? sp.error : undefined;
  return (
    <div className="mx-auto max-w-sm space-y-6 py-6">
      <h1 className="text-2xl font-bold">ログイン・新規登録</h1>
      {error && (
        <p className="rounded-md bg-red-50 p-3 text-sm text-red-700">
          ログインできませんでした。もう一度お試しください。うまくいかない場合はメールでのログインをお使いください。
        </p>
      )}
      <LoginForm next={next} />
    </div>
  );
}

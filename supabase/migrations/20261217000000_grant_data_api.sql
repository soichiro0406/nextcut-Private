-- Data API（supabase-js）から表を使えるようにする権限の付与。
-- 2026年5月30日以降に作られた Supabase プロジェクトでは、新しい表が自動では Data API に公開されず、
-- 明示的に GRANT しないと「permission denied for table」になる（シークレットキーでも同じ）。
-- 参考: https://supabase.com/changelog/45329
-- 行単位の権限（RLS）は引き続き有効で、どの行を読めるかは RLS が決める。
-- 今後、表を追加するときは同じように GRANT を書くこと。

-- 利用者（ログイン中の本人）: 読むのは4表、作るのは projects・assets、更新はプロフィールだけ
grant select on public.profiles, public.projects, public.assets, public.jobs to authenticated;
grant insert on public.projects, public.assets to authenticated;
grant update on public.profiles to authenticated;

-- サーバーとワーカー（シークレットキー）: すべての操作
grant select, insert, update, delete on public.profiles, public.projects, public.assets, public.jobs to service_role;

-- 未ログイン（anon）には何も許可しない
revoke all on public.profiles, public.projects, public.assets, public.jobs from anon;

-- NextCut スプリント3（前半）: お手本カード（F16）、編集計画JSON（F03）の版、本人の修正の記録（F04）
-- Supabase の SQL Editor に丸ごと貼り付けて Run する。

-- ============================================================
-- reference_styles: お手本（YouTube の動画URL）と、AIが作った「お手本カード」
-- ============================================================
create table public.reference_styles (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  title        text not null default 'お手本',
  source_type  text not null default 'video_urls' check (source_type in ('video_urls', 'channel')),
  source_urls  text[] not null,
  status       text not null default 'queued' check (status in ('queued', 'analyzing', 'ready', 'failed')),
  card         jsonb,                                 -- お手本カード（src/lib/schemas/reference.ts）
  error        text,
  model        text,
  tokens       integer not null default 0,
  cost_jpy     numeric(10, 2) not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index reference_styles_user_id_idx on public.reference_styles (user_id, created_at desc);
create trigger reference_styles_updated_at before update on public.reference_styles
  for each row execute function public.set_updated_at();

-- プロジェクトで使うお手本と寄せ具合（close=そっくり / balanced=半々 / self=自分寄り）
alter table public.projects
  add column reference_style_id uuid references public.reference_styles (id) on delete set null,
  add column reference_strength text not null default 'balanced'
    check (reference_strength in ('close', 'balanced', 'self'));

-- お手本の分析ジョブはプロジェクトに属さないため、project_id を空にできるようにする
alter table public.jobs alter column project_id drop not null;
alter table public.jobs add column reference_id uuid references public.reference_styles (id) on delete cascade;
alter table public.jobs add constraint jobs_owner_check check (project_id is not null or reference_id is not null);

-- ============================================================
-- edit_plans: 編集計画JSONの版（F03 が作り、F04 の手直しで版が増える）
-- ============================================================
create table public.edit_plans (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  version     integer not null,
  source      text not null check (source in ('rules', 'ai', 'user')),   -- rules=AIなしの自動 / ai=Claude / user=本人の手直し
  plan        jsonb not null,
  notes       jsonb not null default '[]'::jsonb,   -- 下書きで何をしたか・合わせられなかったこと
  model       text,
  tokens      integer not null default 0,
  cost_jpy    numeric(10, 2) not null default 0,
  created_at  timestamptz not null default now(),
  unique (project_id, version)
);
create index edit_plans_project_id_idx on public.edit_plans (project_id, version desc);

-- ============================================================
-- change_logs: 本人が簡易エディタで直した内容（F04）。JSON Patch で記録し、カルテ（F07）の材料にする
-- ============================================================
create table public.change_logs (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  from_version  integer not null,
  to_version    integer not null,
  kind          text not null check (kind in ('edit', 'restore')),
  patch         jsonb not null default '[]'::jsonb,   -- RFC 6902（from → to）
  summary       jsonb not null default '{}'::jsonb,   -- どこを何回直したか（例: {"captions.text": 3}）
  created_at    timestamptz not null default now()
);
create index change_logs_project_id_idx on public.change_logs (project_id, created_at);
create index change_logs_user_id_idx on public.change_logs (user_id, created_at);

-- plan ジョブは1プロジェクトに1件だけ並べる（作り直しは古いジョブが終わってから）
create unique index jobs_one_active_plan_idx on public.jobs (project_id)
  where type = 'plan' and status in ('queued', 'running');

-- ============================================================
-- RLS: 本人は読むだけ（お手本は削除も可）。作成・更新はサーバー（シークレットキー）だけ
-- ============================================================
alter table public.reference_styles enable row level security;
alter table public.edit_plans       enable row level security;
alter table public.change_logs      enable row level security;

create policy "本人のお手本を読む" on public.reference_styles
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "本人のお手本を削除する" on public.reference_styles
  for delete to authenticated using ((select auth.uid()) = user_id);
create policy "本人の編集計画を読む" on public.edit_plans
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "本人の編集記録を読む" on public.change_logs
  for select to authenticated using ((select auth.uid()) = user_id);

-- Data API の権限（このプロジェクトは新しい表が自動公開されない）
grant select, delete on public.reference_styles to authenticated;
grant select on public.edit_plans, public.change_logs to authenticated;
grant select, insert, update, delete on public.reference_styles, public.edit_plans, public.change_logs to service_role;
revoke all on public.reference_styles, public.edit_plans, public.change_logs from anon;

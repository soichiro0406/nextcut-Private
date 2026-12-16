-- NextCut スプリント0・1: 利用者・動画プロジェクト・素材・ジョブ
-- 事業計画書 第07章「データモデル（1）」「処理の流れ」に対応。
-- Supabase の SQL Editor に丸ごと貼り付けて実行するか、`supabase db push` で適用する。

-- ============================================================
-- 共通: updated_at の自動更新
-- ============================================================
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================
-- profiles: 利用者の設定（F01）。ログイン時に自動で1行作る
-- ============================================================
create table public.profiles (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  genres       text[] not null default '{}',      -- 主ジャンルを先頭に、サブ2つまで（F01で使う）
  platforms    text[] not null default '{}',      -- youtube / youtube_shorts / tiktok
  goal         text,                              -- followers / views / revenue / leads
  face_on      boolean,
  plan         text not null default 'free',      -- free / lite / standard / pro
  age_verified boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================
-- projects: 1本の動画の単位
-- ============================================================
create table public.projects (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references auth.users (id) on delete cascade,
  title                text not null default '無題の動画',
  platform             text not null default 'short'
                         check (platform in ('short', 'long')),       -- short=縦型ショート / long=YouTube長尺
  orientation          text not null default 'vertical'
                         check (orientation in ('vertical', 'horizontal')),
  memo                 text,                                           -- 商品名・言いたいこと（テロップの固有名詞補正に使う）
  status               text not null default 'uploading'
                         check (status in (
                           'uploading', 'uploaded',
                           'transcribing', 'analyzing', 'planning', 'rendering', 'draft_ready',
                           'diagnosing', 'diagnosed', 'exporting', 'exported', 'failed'
                         )),
  current_plan_version integer,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index projects_user_id_idx on public.projects (user_id, created_at desc);
create trigger projects_updated_at before update on public.projects
  for each row execute function public.set_updated_at();

-- ============================================================
-- assets: 素材。元素材は30日で削除（expires_at）
-- ============================================================
create table public.assets (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null references public.projects (id) on delete cascade,
  user_id        uuid not null references auth.users (id) on delete cascade,
  kind           text not null check (kind in ('video', 'photo', 'audio')),
  position       integer not null default 0,           -- 並び順（再生順）
  original_name  text not null,
  path           text not null,                        -- Storage のパス: {user_id}/{project_id}/{asset_id}/original.{ext}
  mime           text not null,
  size_bytes     bigint not null check (size_bytes > 0),
  status         text not null default 'uploading'
                   check (status in ('uploading', 'uploaded', 'processing', 'ready', 'failed')),
  -- 以下はワーカーが ffprobe で埋める
  duration       numeric(10, 2),
  width          integer,
  height         integer,
  fps            numeric(6, 2),
  video_codec    text,
  has_audio      boolean,
  rotation       integer,
  preview_path   text,                                 -- 720p のプレビュー用素材
  audio_path     text,                                 -- 文字起こし用の音声（m4a）
  error_code     text,                                 -- unsupported_format / corrupt / too_long など
  error_message  text,
  expires_at     timestamptz not null default (now() + interval '30 days'),
  deleted_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index assets_project_id_idx on public.assets (project_id, position);
create index assets_expires_at_idx on public.assets (expires_at) where deleted_at is null;
create trigger assets_updated_at before update on public.assets
  for each row execute function public.set_updated_at();

-- ============================================================
-- jobs: 処理ジョブの状態と費用。ワーカーが順に処理する
-- ============================================================
create table public.jobs (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  asset_id      uuid references public.assets (id) on delete cascade,
  type          text not null,                         -- probe_asset（S1）/ transcribe / analyze / plan / render ...
  status        text not null default 'queued'
                  check (status in ('queued', 'running', 'succeeded', 'failed')),
  attempts      integer not null default 0,
  max_attempts  integer not null default 3,            -- 初回＋自動再試行2回
  run_after     timestamptz not null default now(),
  locked_at     timestamptz,
  locked_by     text,
  payload       jsonb not null default '{}'::jsonb,
  result        jsonb,
  error         text,
  tokens        integer not null default 0,
  cost_jpy      numeric(10, 2) not null default 0,
  started_at    timestamptz,
  finished_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index jobs_queue_idx on public.jobs (status, run_after) where status in ('queued', 'running');
create index jobs_project_id_idx on public.jobs (project_id);
create trigger jobs_updated_at before update on public.jobs
  for each row execute function public.set_updated_at();

-- ワーカーが次のジョブを1件取り出す（同時に複数のワーカーが動いても重複しない）。
-- 15分以上 running のままのジョブは、ワーカーが落ちたとみなして取り直す。
create or replace function public.claim_next_job(p_worker text, p_types text[])
returns setof public.jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  update public.jobs j
     set status = 'running',
         attempts = j.attempts + 1,
         locked_at = now(),
         locked_by = p_worker,
         started_at = coalesce(j.started_at, now())
   where j.id = (
     select q.id
       from public.jobs q
      where q.type = any (p_types)
        and q.run_after <= now()
        and (q.status = 'queued'
             or (q.status = 'running' and q.locked_at < now() - interval '15 minutes'))
      order by q.created_at
      for update skip locked
      limit 1
   )
  returning j.*;
end;
$$;

revoke execute on function public.claim_next_job(text, text[]) from public, anon, authenticated;
grant execute on function public.claim_next_job(text, text[]) to service_role;

-- ============================================================
-- 行単位の権限（RLS）: 本人のデータだけを読める
-- 書き込みは、projects・assets の作成だけ本人に許可し、
-- 状態の更新とジョブの登録はサーバー（シークレットキー）だけが行う
-- ============================================================
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.assets   enable row level security;
alter table public.jobs     enable row level security;

create policy "本人のプロフィールを読む" on public.profiles
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "本人のプロフィールを更新する" on public.profiles
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy "本人のプロジェクトを読む" on public.projects
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "本人のプロジェクトを作る" on public.projects
  for insert to authenticated with check ((select auth.uid()) = user_id and status = 'uploading');

create policy "本人の素材を読む" on public.assets
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "本人のプロジェクトに素材を登録する" on public.assets
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and status = 'uploading'
    and exists (select 1 from public.projects p where p.id = project_id and p.user_id = (select auth.uid()))
  );

create policy "本人のジョブを読む" on public.jobs
  for select to authenticated using ((select auth.uid()) = user_id);

-- 画面が状態の変化をリアルタイムで受け取れるようにする
alter publication supabase_realtime add table public.projects, public.assets, public.jobs;

-- ============================================================
-- Storage: 非公開バケット「assets」。自分のフォルダ（user_id）にだけ読み書きできる
-- ============================================================
insert into storage.buckets (id, name, public)
values ('assets', 'assets', false)
on conflict (id) do nothing;

create policy "自分のフォルダにアップロードする" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'assets' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "自分のフォルダを読む" on storage.objects
  for select to authenticated
  using (bucket_id = 'assets' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- 再開可能アップロード（tus）の上書きに必要
create policy "自分のフォルダを更新する" on storage.objects
  for update to authenticated
  using (bucket_id = 'assets' and (storage.foldername(name))[1] = (select auth.uid())::text);

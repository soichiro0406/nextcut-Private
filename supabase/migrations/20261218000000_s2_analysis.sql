-- NextCut スプリント2: 文字起こし・無音・言い間違い・撮り直し候補・映像の観察
-- 事業計画書 第07章「データモデル（1）」の transcripts / observations と、プロジェクト単位の分析結果。
-- Supabase の SQL Editor に丸ごと貼り付けて Run する。

-- ============================================================
-- transcripts: 素材ごとの文字起こしと、カット候補（無音・言い間違い）
-- ============================================================
create table public.transcripts (
  id          uuid primary key default gen_random_uuid(),
  asset_id    uuid not null unique references public.assets (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  language    text,
  text        text not null default '',
  words       jsonb not null default '[]'::jsonb,   -- [{ text, start, end, conf }]（日本語は文節ごと）
  silences    jsonb not null default '[]'::jsonb,   -- [{ start, end }] 0.35秒以上の無音（ffmpeg）
  fillers     jsonb not null default '[]'::jsonb,   -- [{ start, end, text }] えー・あの 等
  model       text,
  tokens      integer not null default 0,
  cost_jpy    numeric(10, 2) not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index transcripts_project_id_idx on public.transcripts (project_id);
create trigger transcripts_updated_at before update on public.transcripts
  for each row execute function public.set_updated_at();

-- ============================================================
-- observations: Gemini が映像を見て書いた場面リスト（素材ごと）
-- ============================================================
create table public.observations (
  id          uuid primary key default gen_random_uuid(),
  asset_id    uuid not null unique references public.assets (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  model       text,
  summary     text,
  scenes      jsonb not null default '[]'::jsonb,   -- [{ start, end, description, subject, showcase, face_visible, brightness, shaky, highlight }]
  issues      jsonb not null default '[]'::jsonb,   -- [{ start, end, kind, note }]
  tokens      integer not null default 0,
  cost_jpy    numeric(10, 2) not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index observations_project_id_idx on public.observations (project_id);
create trigger observations_updated_at before update on public.observations
  for each row execute function public.set_updated_at();

-- ============================================================
-- project_analyses: 素材をまたいだ分析（撮り直しの重複候補など）
-- ============================================================
create table public.project_analyses (
  project_id  uuid primary key references public.projects (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  retakes     jsonb not null default '[]'::jsonb,   -- [{ keep: {asset,start,end,text}, drop: [{asset,start,end,text}], similarity }]
  stats       jsonb not null default '{}'::jsonb,   -- 合計の長さ・無音の合計・言い間違いの数 など
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger project_analyses_updated_at before update on public.project_analyses
  for each row execute function public.set_updated_at();

-- ============================================================
-- RLS: 本人は読むだけ。書き込みはワーカー（シークレットキー）だけ
-- ============================================================
alter table public.transcripts      enable row level security;
alter table public.observations     enable row level security;
alter table public.project_analyses enable row level security;

create policy "本人の文字起こしを読む" on public.transcripts
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "本人の観察結果を読む" on public.observations
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "本人の分析結果を読む" on public.project_analyses
  for select to authenticated using ((select auth.uid()) = user_id);

-- Data API の権限（このプロジェクトは新しい表が自動公開されない）
grant select on public.transcripts, public.observations, public.project_analyses to authenticated;
grant select, insert, update, delete on public.transcripts, public.observations, public.project_analyses to service_role;
revoke all on public.transcripts, public.observations, public.project_analyses from anon;

-- プロジェクト全体の分析ジョブは1つだけ（ワーカーが同時に動いても二重に登録しない）
create unique index jobs_one_analyze_project_idx on public.jobs (project_id) where type = 'analyze_project';

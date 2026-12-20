-- S3c 指示チャット（F17）: 言葉で下書きを直す。指示と結果はカルテ（F07）の学習材料にする
-- 仕様: docs/specs/F17-instruction-chat.md

create table public.edit_instructions (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.projects (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  from_version  integer not null,
  to_version    integer,                                   -- 直した版（直さなかったときは null）
  text          text not null check (char_length(text) between 1 and 500),
  target        jsonb,                                     -- 選んだ場所 {"clip": "c3"} / {"caption": "t5"}
  status        text not null default 'pending'
                check (status in ('pending', 'running', 'applied', 'question', 'cannot', 'failed')),
  understanding text,                                      -- AIの解釈（本人に見せる）
  categories    text[] not null default '{}',              -- tempo / captions / hook ... 集計用
  ops           jsonb not null default '[]'::jsonb,        -- AIが選んだ編集操作
  patch         jsonb not null default '[]'::jsonb,        -- RFC 6902（from → to）
  question      jsonb,                                     -- 聞き返し {"text": "...", "options": [...]}
  message       text,                                      -- できなかった理由・エラー
  outcome       text check (outcome in ('adopted', 'undone', 'adjusted')),
  remember      text check (remember in ('always', 'this_only')),
  model         text,
  tokens        integer not null default 0,
  cost_jpy      numeric(10, 2) not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index edit_instructions_project_idx on public.edit_instructions (project_id, created_at desc);
create index edit_instructions_user_idx on public.edit_instructions (user_id, created_at desc);
-- 同じ動画で同時に処理する指示は1件まで
create unique index edit_instructions_one_active_idx on public.edit_instructions (project_id)
  where status in ('pending', 'running');

-- 指示で作った版・変更記録を区別する
alter table public.edit_plans drop constraint if exists edit_plans_source_check;
alter table public.edit_plans add constraint edit_plans_source_check
  check (source in ('rules', 'ai', 'user', 'instruction'));
alter table public.change_logs drop constraint if exists change_logs_kind_check;
alter table public.change_logs add constraint change_logs_kind_check
  check (kind in ('edit', 'restore', 'instruction'));
alter table public.change_logs add column if not exists instruction_id uuid references public.edit_instructions (id) on delete set null;

-- RLS: 本人は読むだけ。作成・更新はサーバー（シークレットキー）だけ
alter table public.edit_instructions enable row level security;
create policy "本人の指示を読む" on public.edit_instructions
  for select to authenticated using ((select auth.uid()) = user_id);

-- Data API の権限（このプロジェクトは新しい表が自動公開されない）
grant select on public.edit_instructions to authenticated;
grant select, insert, update, delete on public.edit_instructions to service_role;
revoke all on public.edit_instructions from anon;

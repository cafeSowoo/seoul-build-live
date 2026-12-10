-- Commit collection: pg_cron calls the collect-commits Edge Function every minute.
alter table public.projects
  add column last_checked_at timestamptz,
  add column last_commit_at timestamptz;

create table public.commits (
  project_id uuid not null references public.projects(id) on delete cascade,
  sha text not null,
  message text not null,
  author text not null,
  committed_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (project_id, sha)
);
alter table public.commits enable row level security;
create policy "read commits" on public.commits for select to anon, authenticated using (true);
grant select on public.commits to anon, authenticated;

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- <ANON_KEY> is the project's public anon key (set when applied).
select cron.schedule(
  'collect-commits-every-minute',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://qucgbvekkyaxqrqzllyl.supabase.co/functions/v1/collect-commits',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer <ANON_KEY>'),
    body := '{}'::jsonb
  );
  $$
);

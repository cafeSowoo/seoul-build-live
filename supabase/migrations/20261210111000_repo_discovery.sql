-- Repo discovery: a GitHub search every 5 minutes adds today's Supabase repos as "discovered" projects.
alter table public.projects add column if not exists discovered boolean not null default false;

-- One discovered building per repo.
create unique index if not exists projects_discovered_repo_key
  on public.projects (lower(rtrim(repo_url, '/')))
  where discovered;

-- Visitors can't create "discovered" projects themselves.
drop policy if exists "add project" on public.projects;
create policy "add project" on public.projects
  for insert to anon, authenticated
  with check (floors = 0 and not hidden and not discovered);

-- Same request as the commit job, pointed at discover-repos (keeps the key out of this file).
select cron.schedule(
  'discover-repos-every-5-min',
  '*/5 * * * *',
  replace(
    (select command from cron.job where jobname = 'collect-commits-every-minute'),
    '/functions/v1/collect-commits',
    '/functions/v1/discover-repos'
  )
);

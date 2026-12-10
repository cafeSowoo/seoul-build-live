-- Deploy bot: when a project gets a live app URL, a bot post announces it in the feed.
-- Pictures: the first-screen image the Builder Day page captured for each entry.
alter table public.projects
  add column if not exists picture_url text
  check (picture_url is null or (picture_url ~ '^https://' and char_length(picture_url) < 400));

alter table public.posts drop constraint if exists posts_kind_check;
alter table public.posts add constraint posts_kind_check
  check (kind in ('post', 'status', 'commit', 'join', 'deploy'));

-- Visitors can't set a picture themselves (it only comes from the Builder Day page).
drop policy if exists "add project" on public.projects;
create policy "add project" on public.projects
  for insert to anon, authenticated
  with check (floors = 0 and not hidden and not discovered and picture_url is null);

create or replace function public.announce_deploy() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.app_url is null or new.hidden then return new; end if;
  if tg_op = 'UPDATE' and new.app_url is not distinct from old.app_url then return new; end if;
  -- One announcement per app, even when the same app is on two buildings.
  if exists (
    select 1 from public.posts p join public.projects pr on pr.id = p.project_id
    where p.kind = 'deploy' and pr.app_url = new.app_url
  ) then return new; end if;
  insert into public.posts (project_id, author, body, kind, device_id)
  values (new.id, 'Deploy Bot', left('🚀 ' || new.name || ' is live: ' || new.app_url, 280), 'deploy', 'deploy-bot');
  return new;
end $$;
revoke execute on function public.announce_deploy() from public, anon, authenticated;

drop trigger if exists projects_announce_deploy on public.projects;
create trigger projects_announce_deploy
  after insert or update of app_url on public.projects
  for each row execute function public.announce_deploy();

-- Projects that were already live get their announcement at the time they appeared.
insert into public.posts (project_id, author, body, kind, device_id, created_at)
select distinct on (app_url)
  id, 'Deploy Bot', left('🚀 ' || name || ' is live: ' || app_url, 280), 'deploy', 'deploy-bot', created_at
from public.projects
where app_url is not null and not hidden
order by app_url, discovered, created_at;

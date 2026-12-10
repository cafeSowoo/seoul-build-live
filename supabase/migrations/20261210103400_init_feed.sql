-- Feed tables: projects, posts, likes, comments. Anyone can read and add; nobody can edit or delete.
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  maker text not null check (char_length(maker) between 1 and 24),
  repo_url text check (repo_url is null or repo_url ~ '^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/?$'),
  app_url text check (app_url is null or (app_url ~ '^https://' and char_length(app_url) < 200)),
  device_id text not null check (char_length(device_id) between 8 and 64),
  floors int not null default 0,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references public.projects(id) on delete cascade,
  author text not null check (char_length(author) between 1 and 24),
  body text not null check (char_length(body) between 1 and 280),
  kind text not null default 'post' check (kind in ('post','status','commit','join')),
  mood text check (mood is null or char_length(mood) <= 8),
  image_url text check (image_url is null or char_length(image_url) < 400),
  like_count int not null default 0,
  comment_count int not null default 0,
  hidden boolean not null default false,
  device_id text not null check (char_length(device_id) between 8 and 64),
  created_at timestamptz not null default now()
);
create index posts_created_idx on public.posts (created_at desc);

create table public.likes (
  post_id uuid not null references public.posts(id) on delete cascade,
  device_id text not null check (char_length(device_id) between 8 and 64),
  created_at timestamptz not null default now(),
  primary key (post_id, device_id)
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  author text not null check (char_length(author) between 1 and 24),
  body text not null check (char_length(body) between 1 and 200),
  device_id text not null check (char_length(device_id) between 8 and 64),
  created_at timestamptz not null default now()
);
create index comments_post_idx on public.comments (post_id, created_at);

create function public.bump_like() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.posts set like_count = like_count + 1 where id = new.post_id;
  return new;
end $$;
create trigger likes_bump after insert on public.likes
for each row execute function public.bump_like();

create function public.bump_comment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.posts set comment_count = comment_count + 1 where id = new.post_id;
  return new;
end $$;
create trigger comments_bump after insert on public.comments
for each row execute function public.bump_comment();

revoke execute on function public.bump_like() from public, anon, authenticated;
revoke execute on function public.bump_comment() from public, anon, authenticated;

alter table public.projects enable row level security;
alter table public.posts enable row level security;
alter table public.likes enable row level security;
alter table public.comments enable row level security;

create policy "read projects" on public.projects for select to anon, authenticated using (not hidden);
create policy "add project" on public.projects for insert to anon, authenticated with check (floors = 0 and not hidden);
create policy "read posts" on public.posts for select to anon, authenticated using (not hidden);
create policy "add post" on public.posts for insert to anon, authenticated
  with check (kind in ('post','status','join') and like_count = 0 and comment_count = 0 and not hidden);
create policy "read likes" on public.likes for select to anon, authenticated using (true);
create policy "add like" on public.likes for insert to anon, authenticated with check (true);
create policy "read comments" on public.comments for select to anon, authenticated using (true);
create policy "add comment" on public.comments for insert to anon, authenticated with check (true);

grant select, insert on public.projects, public.posts, public.likes, public.comments to anon, authenticated;

alter publication supabase_realtime add table public.posts, public.projects, public.comments;

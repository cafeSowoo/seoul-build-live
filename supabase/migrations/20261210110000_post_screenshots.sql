-- Screenshot uploads for posts: public-read bucket, anonymous upload only of small images.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shots', 'shots', true, 2097152, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Anyone may add a file to the shots bucket (no update/delete, no listing).
drop policy if exists "upload shots" on storage.objects;
create policy "upload shots" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'shots' and name ~ '^[0-9a-f-]{36}\.(png|jpe?g|webp|gif)$');

-- Posts may only point image_url at our own bucket.
drop policy if exists "add post" on public.posts;
create policy "add post" on public.posts
  for insert to anon, authenticated
  with check (
    kind in ('post', 'status', 'join')
    and like_count = 0
    and comment_count = 0
    and not hidden
    and (
      image_url is null
      or image_url like 'https://qucgbvekkyaxqrqzllyl.supabase.co/storage/v1/object/public/shots/%'
    )
  );

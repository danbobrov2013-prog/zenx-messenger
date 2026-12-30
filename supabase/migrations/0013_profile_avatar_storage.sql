-- ZENX public profile avatars.
-- Public reads are intentional: profile pictures are meant to be visible to other users.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-avatars',
  'profile-avatars',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif']
)
on conflict (id) do update
set public = true,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "ZENX users can upload their own profile avatars" on storage.objects;
create policy "ZENX users can upload their own profile avatars"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'profile-avatars'
  and split_part(name, '/', 1) = (select auth.uid())::text
);

-- Public URLs serve the images without a SELECT policy. This scoped policy only
-- allows each user to list their own files, which is needed for safe cleanup.
drop policy if exists "ZENX users can list their own profile avatars" on storage.objects;
create policy "ZENX users can list their own profile avatars"
on storage.objects for select to authenticated
using (
  bucket_id = 'profile-avatars'
  and split_part(name, '/', 1) = (select auth.uid())::text
);

drop policy if exists "ZENX users can delete their own profile avatars" on storage.objects;
create policy "ZENX users can delete their own profile avatars"
on storage.objects for delete to authenticated
using (
  bucket_id = 'profile-avatars'
  and split_part(name, '/', 1) = (select auth.uid())::text
);

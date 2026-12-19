drop policy if exists "owners update fiscal certificates" on storage.objects;
create policy "owners update fiscal certificates"
  on storage.objects for update
  using (
    bucket_id = 'fiscal-certificates'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role = 'owner'
        and (storage.foldername(name))[1] = m.store_id::text
    )
  )
  with check (
    bucket_id = 'fiscal-certificates'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role = 'owner'
        and (storage.foldername(name))[1] = m.store_id::text
    )
  );

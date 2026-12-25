-- Fase 2: imagens de produtos no PDV.
--
-- products.image_url já existia; faltava onde guardar a foto. Bucket
-- público de leitura (a imagem aparece no PDV sem login de storage e a URL
-- pode ir na planilha CSV), escrita só de proprietário/gerente na pasta da
-- própria loja. Limite de 2 MB e só imagem, para o PDV continuar leve.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-images',
  'product-images',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "anyone reads product images" on storage.objects;
create policy "anyone reads product images"
  on storage.objects for select
  using (bucket_id = 'product-images');

drop policy if exists "store managers upload product images" on storage.objects;
create policy "store managers upload product images"
  on storage.objects for insert
  with check (
    bucket_id = 'product-images'
    and auth.uid() is not null
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role in ('owner', 'manager')
        and (storage.foldername(name))[1] = m.store_id::text
    )
  );

drop policy if exists "store managers update product images" on storage.objects;
create policy "store managers update product images"
  on storage.objects for update
  using (
    bucket_id = 'product-images'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role in ('owner', 'manager')
        and (storage.foldername(name))[1] = m.store_id::text
    )
  )
  with check (
    bucket_id = 'product-images'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role in ('owner', 'manager')
        and (storage.foldername(name))[1] = m.store_id::text
    )
  );

drop policy if exists "store managers delete product images" on storage.objects;
create policy "store managers delete product images"
  on storage.objects for delete
  using (
    bucket_id = 'product-images'
    and exists (
      select 1
      from public.store_members m
      where m.user_id = auth.uid()
        and m.role in ('owner', 'manager')
        and (storage.foldername(name))[1] = m.store_id::text
    )
  );

comment on column public.products.image_url is
  'URL publica da foto do produto (bucket product-images ou URL externa da planilha CSV). Vazio: PDV mostra placeholder com iniciais.';

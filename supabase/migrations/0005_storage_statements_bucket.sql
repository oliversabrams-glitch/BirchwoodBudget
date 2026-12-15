-- Wave 0: private Storage bucket for original statement files.
-- Skipped when the `storage` schema does not exist (PGlite: tests and demo mode).
-- Object path convention: '<owner uuid>/<file_sha256>.<ext>'. Owner-only; read and add, never change or remove
-- (the original file is the audit trail).
do $$
begin
  if to_regnamespace('storage') is null then
    raise notice 'storage schema not present: skipping statements bucket';
    return;
  end if;

  insert into storage.buckets (id, name, public) values ('statements', 'statements', false)
  on conflict (id) do nothing;

  create policy statements_owner_select on storage.objects
    for select to authenticated
    using (bucket_id = 'statements' and (storage.foldername(name))[1] = auth.uid()::text);

  create policy statements_owner_insert on storage.objects
    for insert to authenticated
    with check (bucket_id = 'statements' and (storage.foldername(name))[1] = auth.uid()::text);
end
$$;

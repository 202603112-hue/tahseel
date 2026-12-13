-- 1) صف صاحب الشركة
insert into public.reps (id, username, display_name, phone, is_owner, access_until)
select id, 'owner', 'صاحب الشركة', null, true, null
  from auth.users
 where email = '202603112@pua.edu.eg'
on conflict (id) do update set is_owner = true, is_active = true;

-- 2) صاحب الشركة يقدر يفتح صور إيصالات المندوبين (قراءة بس، مفيش مسح)
drop policy if exists receipts_owner_read on storage.objects;
create policy receipts_owner_read on storage.objects
  for select to authenticated
  using (bucket_id = 'receipts' and public.is_owner());

-- 3) تأكيد
select concat_ws(' | ',
  'owner_id=' || coalesce((select id::text from public.reps where is_owner limit 1), 'none'),
  'owner_email=' || coalesce((select email from auth.users where id = (select id from public.reps where is_owner limit 1)), 'none'),
  'confirmed=' || coalesce((select (email_confirmed_at is not null)::text from auth.users where email = '202603112@pua.edu.eg'), 'none'),
  'reps=' || (select count(*) from public.reps),
  'owner_read_policy=' || (select count(*) from pg_policies
                            where schemaname = 'storage' and tablename = 'objects'
                              and policyname = 'receipts_owner_read')
) as check;

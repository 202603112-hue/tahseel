-- ============================================================
-- تحصيل — 002: تجديد الاشتراك الشهري بأكواد
-- شغّله بعد 001_init.sql. قابل للتشغيل أكتر من مرة.
--
-- الفكرة:
--  - كل مندوب ليه access_until (تاريخ آخر يوم مسموح له يسجل فيه).
--  - صاحب الشركة بيصدر كود (تفعيل لمندوب جديد / تجديد شهري لمندوب موجود).
--  - الكود بيتستخدم مرة واحدة، وبيمدد التاريخ.
--  - لما التاريخ يعدّي، الحساب بيبقى "قراءة بس": بيفتح ويشوف بياناته
--    ويصدّرها، بس ميقدرش يسجل حركة جديدة. الحماية دي في قاعدة البيانات،
--    مش في الواجهة.
-- ============================================================

-- ============================================================
-- 1) تاريخ انتهاء الوصول على المندوب
-- ============================================================

alter table public.reps
  add column if not exists access_until date;

comment on column public.reps.access_until is
  'آخر يوم مسموح للمندوب يسجل فيه. null = لسه ماتفعّلش. صاحب الشركة معفى.';

-- ============================================================
-- 2) جدول الأكواد (تفعيل + تجديد في نفس الجدول)
-- ============================================================

create table if not exists public.access_codes (
  code        text primary key,
  kind        text not null default 'renewal' check (kind in ('activation','renewal')),
  rep_id      uuid references public.reps(id) on delete cascade,   -- null = كود تفعيل لأي مندوب جديد
  period_days integer not null default 30 check (period_days between 1 and 366),
  issued_by   uuid references public.reps(id) on delete set null,
  issued_at   timestamptz not null default now(),
  expires_at  timestamptz,                                          -- آخر ميعاد لاستخدام الكود نفسه
  used_by     uuid references public.reps(id) on delete set null,
  used_at     timestamptz,
  note        text
);
create index if not exists access_codes_rep_idx on public.access_codes (rep_id);
create index if not exists access_codes_unused_idx on public.access_codes (code) where used_at is null;

-- ============================================================
-- 3) هل المندوب يقدر يكتب؟
-- ============================================================

create or replace function public.rep_can_write(p_rep uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.reps r
     where r.id = p_rep
       and r.is_active
       and (r.is_owner
            or (r.access_until is not null and r.access_until >= public.cairo_today()))
  );
$$;

grant execute on function public.rep_can_write(uuid) to authenticated;

-- ============================================================
-- 4) إصدار كود (صاحب الشركة بس)
-- ============================================================

create or replace function public.issue_access_code(
  p_rep          uuid default null,
  p_kind         text default 'renewal',
  p_period_days  integer default 30,
  p_valid_days   integer default 30,
  p_note         text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
  v_try  integer := 0;
begin
  if not public.is_owner() then
    raise exception 'الإصدار لصاحب الشركة بس';
  end if;
  if p_kind not in ('activation','renewal') then
    raise exception 'نوع الكود غلط';
  end if;
  if p_kind = 'renewal' and p_rep is null then
    raise exception 'كود التجديد لازم يكون لمندوب معيّن';
  end if;
  if p_rep is not null and not exists (select 1 from public.reps where id = p_rep) then
    raise exception 'المندوب مش موجود';
  end if;

  loop
    v_try := v_try + 1;
    v_code := 'THS-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 4))
                     || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 4));
    begin
      insert into public.access_codes (code, kind, rep_id, period_days, issued_by, expires_at, note)
      values (v_code, p_kind, p_rep, coalesce(p_period_days, 30), auth.uid(),
              case when p_valid_days is null then null else now() + make_interval(days => p_valid_days) end,
              p_note);
      exit;
    exception when unique_violation then
      if v_try > 5 then raise; end if;
    end;
  end loop;

  return jsonb_build_object(
    'code', v_code,
    'kind', p_kind,
    'rep_id', p_rep,
    'period_days', coalesce(p_period_days, 30),
    'expires_at', (select expires_at from public.access_codes where code = v_code)
  );
end;
$$;

revoke all on function public.issue_access_code(uuid, text, integer, integer, text) from public;
grant execute on function public.issue_access_code(uuid, text, integer, integer, text) to authenticated;

-- ============================================================
-- 5) استخدام الكود (المندوب نفسه)
-- ============================================================

create or replace function public.redeem_access_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code  public.access_codes;
  v_base  date;
  v_until date;
begin
  if auth.uid() is null then
    raise exception 'لازم تسجل دخول الأول';
  end if;

  select * into v_code
    from public.access_codes
   where code = upper(trim(p_code))
     for update;

  if not found then
    raise exception 'الكود مش موجود';
  end if;
  if v_code.used_at is not null then
    raise exception 'الكود ده استُخدم قبل كده';
  end if;
  if v_code.expires_at is not null and v_code.expires_at < now() then
    raise exception 'صلاحية الكود انتهت';
  end if;
  if v_code.rep_id is not null and v_code.rep_id <> auth.uid() then
    raise exception 'الكود ده مش بتاع الحساب ده';
  end if;
  if not exists (select 1 from public.reps r where r.id = auth.uid()) then
    raise exception 'الحساب ده مش مربوط بمندوب';
  end if;

  select greatest(coalesce(r.access_until, public.cairo_today()), public.cairo_today())
    into v_base
    from public.reps r where r.id = auth.uid();

  v_until := v_base + v_code.period_days;

  update public.reps set access_until = v_until where id = auth.uid();
  update public.access_codes
     set used_by = auth.uid(), used_at = now()
   where code = v_code.code;

  return jsonb_build_object(
    'code', v_code.code,
    'kind', v_code.kind,
    'period_days', v_code.period_days,
    'access_until', v_until
  );
end;
$$;

revoke all on function public.redeem_access_code(text) from public;
grant execute on function public.redeem_access_code(text) to authenticated;

-- ============================================================
-- 6) حالة حساب المندوب (للواجهة)
-- ============================================================

create or replace view public.my_access
with (security_invoker = true) as
select
  r.id,
  r.username,
  r.display_name,
  r.is_owner,
  r.is_active,
  r.access_until,
  case when r.access_until is null then null
       else (r.access_until - public.cairo_today()) end as days_left,
  public.rep_can_write(r.id) as can_write
from public.reps r;

grant select on public.my_access to authenticated;

-- ============================================================
-- 7) الحماية: القراءة زي ما هي، الكتابة بقت مربوطة بالاشتراك
-- ============================================================

alter table public.access_codes enable row level security;

drop policy if exists access_codes_select on public.access_codes;
create policy access_codes_select on public.access_codes
  for select to authenticated
  using (rep_id = auth.uid() or used_by = auth.uid() or public.is_owner());

drop policy if exists access_codes_owner_write on public.access_codes;
create policy access_codes_owner_write on public.access_codes
  for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

-- الحركات: الكتابة للمندوب المسموح له بس
drop policy if exists movements_insert on public.movements;
create policy movements_insert on public.movements
  for insert to authenticated
  with check (rep_id = auth.uid() and public.rep_can_write());

drop policy if exists movements_update on public.movements;
create policy movements_update on public.movements
  for update to authenticated
  using (rep_id = auth.uid() and public.rep_can_write())
  with check (rep_id = auth.uid() and public.rep_can_write());

drop policy if exists movements_delete on public.movements;
create policy movements_delete on public.movements
  for delete to authenticated
  using (rep_id = auth.uid() and public.rep_can_write());

-- التسليمات
drop policy if exists handovers_all on public.handovers;
create policy handovers_select on public.handovers
  for select to authenticated
  using (rep_id = auth.uid() or public.is_owner());

drop policy if exists handovers_write on public.handovers;
create policy handovers_write on public.handovers
  for insert to authenticated
  with check (rep_id = auth.uid() and public.rep_can_write());

drop policy if exists handovers_update on public.handovers;
create policy handovers_update on public.handovers
  for update to authenticated
  using (rep_id = auth.uid() and public.rep_can_write())
  with check (rep_id = auth.uid() and public.rep_can_write());

drop policy if exists handovers_delete on public.handovers;
create policy handovers_delete on public.handovers
  for delete to authenticated
  using (rep_id = auth.uid() and public.rep_can_write());

-- الأيام (الرصيد الافتتاحي)
drop policy if exists days_all on public.days;
create policy days_select on public.days
  for select to authenticated
  using (rep_id = auth.uid() or public.is_owner());

drop policy if exists days_insert on public.days;
create policy days_insert on public.days
  for insert to authenticated
  with check (rep_id = auth.uid() and public.rep_can_write());

drop policy if exists days_update on public.days;
create policy days_update on public.days
  for update to authenticated
  using (rep_id = auth.uid() and public.rep_can_write())
  with check (rep_id = auth.uid() and public.rep_can_write());

drop policy if exists days_delete on public.days;
create policy days_delete on public.days
  for delete to authenticated
  using (rep_id = auth.uid() and public.rep_can_write());

-- العملاء: القراءة زي ما هي، الإضافة والتعديل محتاجين اشتراك ساري
drop policy if exists clients_insert on public.clients;
create policy clients_insert on public.clients
  for insert to authenticated
  with check (created_by = auth.uid()
              and public.rep_can_write()
              and (public.covers_area(area_id) or public.is_owner()));

drop policy if exists clients_update on public.clients;
create policy clients_update on public.clients
  for update to authenticated
  using ((created_by = auth.uid() and public.rep_can_write()) or public.is_owner())
  with check ((created_by = auth.uid() and public.rep_can_write()) or public.is_owner());

drop policy if exists clients_delete on public.clients;
create policy clients_delete on public.clients
  for delete to authenticated
  using ((created_by = auth.uid() and public.rep_can_write()) or public.is_owner());

-- المناطق
drop policy if exists areas_insert on public.areas;
create policy areas_insert on public.areas
  for insert to authenticated
  with check ((created_by = auth.uid() and public.rep_can_write()) or public.is_owner());

drop policy if exists areas_update on public.areas;
create policy areas_update on public.areas
  for update to authenticated
  using ((created_by = auth.uid() and public.rep_can_write()) or public.is_owner())
  with check ((created_by = auth.uid() and public.rep_can_write()) or public.is_owner());

drop policy if exists areas_delete on public.areas;
create policy areas_delete on public.areas
  for delete to authenticated
  using ((created_by = auth.uid() and public.rep_can_write()) or public.is_owner());

-- صور الإيصالات: الرفع محتاج اشتراك ساري (القراءة زي ما هي)
drop policy if exists receipts_rep_insert on storage.objects;
create policy receipts_rep_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'receipts'
              and (storage.foldername(name))[1] = auth.uid()::text
              and public.rep_can_write());

-- صلاحيات الجدول الجديد
grant select, insert, update, delete on public.access_codes to authenticated;
revoke all on public.access_codes from anon;

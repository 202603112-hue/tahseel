-- ============================================================
-- تحصيل — مخطط قاعدة البيانات (Supabase)
-- شغّل الملف ده مرة واحدة من SQL Editor في مشروع collection-app.
-- قابل للتشغيل أكتر من مرة (idempotent).
--
-- الفكرة: كل مندوب بيشوف بياناته هو بس. مفيش جدول بيسمح لمندوب
-- يقرا عملاء أو حركات أو فلوس مندوب تاني.
-- ============================================================

create extension if not exists pgcrypto;

-- ============================================================
-- 0) أدوات مساعدة
-- ============================================================

-- تاريخ النهارده بتوقيت القاهرة (اليوم بيتقفل نص الليل بتوقيت القاهرة)
create or replace function public.cairo_today()
returns date
language sql
stable
as $$
  select (now() at time zone 'Africa/Cairo')::date;
$$;

-- ============================================================
-- 1) الجداول
-- ============================================================

-- المندوبين: صف واحد لكل مندوب مربوط بحساب دخول
create table if not exists public.reps (
  id           uuid primary key references auth.users(id) on delete cascade,
  username     text not null unique,
  display_name text not null,
  phone        text,
  is_owner     boolean not null default false,   -- صاحب الشركة: بيشوف الكل
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);

-- المناطق: كل منطقة بيعملها مندوب، وبتبقى ملكه
create table if not exists public.areas (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  created_by uuid not null default auth.uid() references public.reps(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- المناطق اللي كل مندوب بيغطيها (المندوب ممكن يغطي أكتر من منطقة)
create table if not exists public.rep_areas (
  rep_id     uuid not null references public.reps(id) on delete cascade,
  area_id    uuid not null references public.areas(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (rep_id, area_id)
);

-- العملاء (المحلات): كل عميل تابع لمنطقة
create table if not exists public.clients (
  id         uuid primary key default gen_random_uuid(),
  shop_name  text not null check (length(trim(shop_name)) > 0),
  owner_name text,
  phone      text,
  area_id    uuid not null references public.areas(id) on delete restrict,
  created_by uuid not null default auth.uid() references public.reps(id) on delete cascade,
  note       text,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists clients_area_idx on public.clients (area_id);
create index if not exists clients_created_by_idx on public.clients (created_by);

-- الحركات (الدفتر): بعت / حصلت / مرتجع
-- id بيتولد على الموبايل (UUID) عشان لو الإرسال اتعاد أوفلاين ميتكررش
create table if not exists public.movements (
  id           uuid primary key,
  client_id    uuid not null references public.clients(id) on delete cascade,
  rep_id       uuid not null default auth.uid() references public.reps(id) on delete cascade,
  type         text not null check (type in ('sent','collected','returned')),
  amount       numeric(12,2) not null check (amount > 0),
  method       text not null default 'cash' check (method in ('cash','fawry','wallet')),
  note         text,
  receipt_path text,                                  -- مسار صورة الإيصال في bucket الإيصالات
  occurred_at  timestamptz not null default now(),     -- وقت الحركة الفعلي
  created_at   timestamptz not null default now(),     -- وقت تسجيلها على الجهاز (قبل السينك)
  synced_at    timestamptz not null default now(),     -- وقت وصولها للسيرفر
  day          date generated always as (((occurred_at at time zone 'Africa/Cairo'))::date) stored
);
create index if not exists movements_client_idx on public.movements (client_id, occurred_at desc);
create index if not exists movements_rep_day_idx on public.movements (rep_id, day);
create index if not exists movements_type_idx on public.movements (type);

-- يوم كل مندوب: الرصيد الافتتاحي اللي بيكتبه بنفسه
create table if not exists public.days (
  id              uuid primary key default gen_random_uuid(),
  rep_id          uuid not null default auth.uid() references public.reps(id) on delete cascade,
  day             date not null,
  opening_balance numeric(12,2) not null default 0,
  closed_at       timestamptz,                        -- لو اتقفل يدويًا
  note            text,
  created_at      timestamptz not null default now(),
  unique (rep_id, day)
);

-- التسليمات: فلوس بتتسلم للشركة، وبتقلل الكاش اللي مع المندوب
create table if not exists public.handovers (
  id         uuid primary key default gen_random_uuid(),
  rep_id     uuid not null default auth.uid() references public.reps(id) on delete cascade,
  amount     numeric(12,2) not null check (amount > 0),
  note       text,
  handed_at  timestamptz not null default now(),
  created_at timestamptz not null default now(),
  day        date generated always as (((handed_at at time zone 'Africa/Cairo'))::date) stored
);
create index if not exists handovers_rep_day_idx on public.handovers (rep_id, day);

-- ============================================================
-- 2) صلاحيات مساعدة
-- ============================================================

-- هل المستخدم الحالي هو صاحب الشركة؟
create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.reps r
     where r.id = auth.uid() and r.is_owner and r.is_active
  );
$$;

-- هل المندوب ده بيغطي المنطقة دي؟
create or replace function public.covers_area(p_area uuid, p_rep uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.rep_areas ra
     where ra.area_id = p_area and ra.rep_id = p_rep
  );
$$;

grant execute on function public.is_owner() to authenticated;
grant execute on function public.covers_area(uuid, uuid) to authenticated;

-- ============================================================
-- 3) قواعد الشغل (triggers)
-- ============================================================

-- تحديث updated_at
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists clients_touch on public.clients;
create trigger clients_touch before update on public.clients
  for each row execute function public.touch_updated_at();

-- المنطقة بتتسجل تلقائيًا للمندوب اللي عملها
create or replace function public.area_auto_assign()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.rep_areas (rep_id, area_id)
  values (new.created_by, new.id)
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists areas_auto_assign on public.areas;
create trigger areas_auto_assign after insert on public.areas
  for each row execute function public.area_auto_assign();

-- منع التسجيل في يوم مقفول
create or replace function public.guard_day_open()
returns trigger
language plpgsql
as $$
declare
  v_day date;
  v_today date := public.cairo_today();
begin
  v_day := (new.occurred_at at time zone 'Africa/Cairo')::date;

  -- يوم فات ومفيش دليل إن الحركة اتسجلت فيه على الجهاز => مرفوض
  if v_day < v_today
     and (new.created_at at time zone 'Africa/Cairo')::date <> v_day then
    raise exception 'اليوم % مقفول، مينفعش تسجل حركة فيه', to_char(v_day, 'YYYY-MM-DD');
  end if;

  -- يوم مقفول يدويًا
  if exists (
    select 1 from public.days d
     where d.rep_id = new.rep_id and d.day = v_day and d.closed_at is not null
  ) then
    raise exception 'اليوم % متقفل، مينفعش تسجل حركة فيه', to_char(v_day, 'YYYY-MM-DD');
  end if;

  -- مينفعش تنقل حركة من يوم ليوم
  if tg_op = 'UPDATE'
     and (old.occurred_at at time zone 'Africa/Cairo')::date <> v_day then
    raise exception 'مينفعش تغيّر يوم الحركة';
  end if;

  return new;
end;
$$;

drop trigger if exists movements_guard_day on public.movements;
create trigger movements_guard_day before insert or update on public.movements
  for each row execute function public.guard_day_open();

-- نفس القاعدة للتسليمات، بس بتقرا عمود handed_at
create or replace function public.guard_handover_day()
returns trigger
language plpgsql
as $$
declare
  v_day date;
  v_today date := public.cairo_today();
begin
  v_day := (new.handed_at at time zone 'Africa/Cairo')::date;

  if v_day < v_today
     and (new.created_at at time zone 'Africa/Cairo')::date <> v_day then
    raise exception 'اليوم % مقفول، مينفعش تسجل تسليم فيه', to_char(v_day, 'YYYY-MM-DD');
  end if;

  if exists (
    select 1 from public.days d
     where d.rep_id = new.rep_id and d.day = v_day and d.closed_at is not null
  ) then
    raise exception 'اليوم % متقفل، مينفعش تسجل تسليم فيه', to_char(v_day, 'YYYY-MM-DD');
  end if;

  return new;
end;
$$;

drop trigger if exists handovers_guard_day on public.handovers;
create trigger handovers_guard_day before insert or update on public.handovers
  for each row execute function public.guard_handover_day();

-- الحركة لازم تكون على عميل تابع للمندوب اللي بيسجلها
create or replace function public.guard_movement_client()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.clients c
     where c.id = new.client_id
       and (c.created_by = new.rep_id
            or exists (select 1 from public.rep_areas ra
                        where ra.area_id = c.area_id and ra.rep_id = new.rep_id))
  ) then
    raise exception 'العميل ده مش تابع للمندوب';
  end if;
  return new;
end;
$$;

drop trigger if exists movements_guard_client on public.movements;
create trigger movements_guard_client before insert or update on public.movements
  for each row execute function public.guard_movement_client();

-- الرصيد الافتتاحي ميتغيرش بعد قفل اليوم
create or replace function public.guard_day_locked()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'UPDATE' and old.closed_at is not null then
    raise exception 'اليوم % مقفول، مينفعش تعدّل فيه', to_char(old.day, 'YYYY-MM-DD');
  end if;
  return new;
end;
$$;

drop trigger if exists days_guard_locked on public.days;
create trigger days_guard_locked before update on public.days
  for each row execute function public.guard_day_locked();

-- ============================================================
-- 4) التقارير (views)
-- ============================================================

-- رصيد كل عميل: بعت - حصلت، والمرتجع لوحده
create or replace view public.client_balances
with (security_invoker = true) as
select
  c.id                                  as client_id,
  c.shop_name,
  c.phone,
  c.area_id,
  c.created_by,
  coalesce(sum(m.amount) filter (where m.type = 'sent'), 0)      as sent_total,
  coalesce(sum(m.amount) filter (where m.type = 'collected'), 0) as collected_total,
  coalesce(sum(m.amount) filter (where m.type = 'returned'), 0)  as returned_total,
  coalesce(sum(case when m.type = 'sent' then m.amount
                    when m.type = 'collected' then -m.amount
                    else 0 end), 0)                              as balance,
  max(m.occurred_at)                                             as last_movement_at
from public.clients c
left join public.movements m on m.client_id = c.id
group by c.id, c.shop_name, c.phone, c.area_id, c.created_by;

-- ملخص يوم المندوب: الافتتاحي + اللي حصّله كاش - اللي سلّمه
create or replace view public.rep_day_summary
with (security_invoker = true) as
select
  d.rep_id,
  d.day,
  d.opening_balance,
  d.closed_at,
  coalesce(sum(m.amount) filter (where m.type = 'sent'), 0)                    as sent_total,
  coalesce(sum(m.amount) filter (where m.type = 'collected'), 0)               as collected_total,
  coalesce(sum(m.amount) filter (where m.type = 'collected' and m.method = 'cash'), 0) as cash_collected,
  coalesce(sum(m.amount) filter (where m.type = 'returned'), 0)                as returned_total,
  coalesce((select sum(h.amount) from public.handovers h
             where h.rep_id = d.rep_id and h.day = d.day), 0)                  as handovers_total,
  d.opening_balance
    + coalesce(sum(m.amount) filter (where m.type = 'collected' and m.method = 'cash'), 0)
    - coalesce((select sum(h.amount) from public.handovers h
                 where h.rep_id = d.rep_id and h.day = d.day), 0)              as cash_in_hand
from public.days d
left join public.movements m on m.rep_id = d.rep_id and m.day = d.day
group by d.rep_id, d.day, d.opening_balance, d.closed_at;

-- ============================================================
-- 5) الحماية (Row Level Security)
-- ============================================================

alter table public.reps       enable row level security;
alter table public.areas      enable row level security;
alter table public.rep_areas  enable row level security;
alter table public.clients    enable row level security;
alter table public.movements  enable row level security;
alter table public.days       enable row level security;
alter table public.handovers  enable row level security;

-- المندوبين: كل واحد بيشوف نفسه، وصاحب الشركة بيشوف الكل
drop policy if exists reps_select on public.reps;
create policy reps_select on public.reps
  for select to authenticated
  using (id = auth.uid() or public.is_owner());

drop policy if exists reps_owner_write on public.reps;
create policy reps_owner_write on public.reps
  for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

-- المناطق
drop policy if exists areas_select on public.areas;
create policy areas_select on public.areas
  for select to authenticated
  using (created_by = auth.uid() or public.covers_area(id) or public.is_owner());

drop policy if exists areas_insert on public.areas;
create policy areas_insert on public.areas
  for insert to authenticated
  with check (created_by = auth.uid() or public.is_owner());

drop policy if exists areas_update on public.areas;
create policy areas_update on public.areas
  for update to authenticated
  using (created_by = auth.uid() or public.is_owner())
  with check (created_by = auth.uid() or public.is_owner());

drop policy if exists areas_delete on public.areas;
create policy areas_delete on public.areas
  for delete to authenticated
  using (created_by = auth.uid() or public.is_owner());

-- مناطق المندوبين: صاحب الشركة هو اللي بيوزّع
drop policy if exists rep_areas_select on public.rep_areas;
create policy rep_areas_select on public.rep_areas
  for select to authenticated
  using (rep_id = auth.uid() or public.is_owner());

drop policy if exists rep_areas_owner_write on public.rep_areas;
create policy rep_areas_owner_write on public.rep_areas
  for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

-- العملاء
drop policy if exists clients_select on public.clients;
create policy clients_select on public.clients
  for select to authenticated
  using (created_by = auth.uid() or public.covers_area(area_id) or public.is_owner());

drop policy if exists clients_insert on public.clients;
create policy clients_insert on public.clients
  for insert to authenticated
  with check (created_by = auth.uid()
              and (public.covers_area(area_id) or public.is_owner()));

drop policy if exists clients_update on public.clients;
create policy clients_update on public.clients
  for update to authenticated
  using (created_by = auth.uid() or public.is_owner())
  with check (created_by = auth.uid() or public.is_owner());

drop policy if exists clients_delete on public.clients;
create policy clients_delete on public.clients
  for delete to authenticated
  using (created_by = auth.uid() or public.is_owner());

-- الحركات: كل مندوب حركاته بس
drop policy if exists movements_select on public.movements;
create policy movements_select on public.movements
  for select to authenticated
  using (rep_id = auth.uid() or public.is_owner());

drop policy if exists movements_insert on public.movements;
create policy movements_insert on public.movements
  for insert to authenticated
  with check (rep_id = auth.uid());

drop policy if exists movements_update on public.movements;
create policy movements_update on public.movements
  for update to authenticated
  using (rep_id = auth.uid()) with check (rep_id = auth.uid());

drop policy if exists movements_delete on public.movements;
create policy movements_delete on public.movements
  for delete to authenticated
  using (rep_id = auth.uid());

-- الأيام
drop policy if exists days_all on public.days;
create policy days_all on public.days
  for all to authenticated
  using (rep_id = auth.uid() or public.is_owner())
  with check (rep_id = auth.uid() or public.is_owner());

-- التسليمات
drop policy if exists handovers_all on public.handovers;
create policy handovers_all on public.handovers
  for all to authenticated
  using (rep_id = auth.uid() or public.is_owner())
  with check (rep_id = auth.uid() or public.is_owner());

-- ============================================================
-- 6) الصلاحيات: مفيش أي وصول من غير تسجيل دخول
-- ============================================================

revoke all on public.reps, public.areas, public.rep_areas, public.clients,
             public.movements, public.days, public.handovers
  from anon;

grant select, insert, update, delete
  on public.reps, public.areas, public.rep_areas, public.clients,
     public.movements, public.days, public.handovers
  to authenticated;

grant select on public.client_balances, public.rep_day_summary to authenticated;

-- ============================================================
-- 7) تخزين صور الإيصالات (bucket خاص)
-- ============================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 5242880,
        array['image/jpeg','image/png','image/webp','image/heic'])
on conflict (id) do update
  set public = false,
      file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic'];

-- كل مندوب بيقرا ويكتب في فولدره هو بس: receipts/<rep_id>/<file>
drop policy if exists receipts_rep_read on storage.objects;
create policy receipts_rep_read on storage.objects
  for select to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists receipts_rep_insert on storage.objects;
create policy receipts_rep_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists receipts_rep_update on storage.objects;
create policy receipts_rep_update on storage.objects
  for update to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists receipts_rep_delete on storage.objects;
create policy receipts_rep_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = auth.uid()::text);

-- ============================================================
-- 8) أول صاحب شركة
--    بعد ما تعمل حساب الدخول بتاعه من Authentication ← Users،
--    حط الـ UUID بتاعه هنا وشغّل السطرين دول.
-- ============================================================

-- insert into public.reps (id, username, display_name, phone, is_owner)
-- values ('<AUTH-USER-UUID>', 'owner', 'صاحب الشركة', '01xxxxxxxxx', true);

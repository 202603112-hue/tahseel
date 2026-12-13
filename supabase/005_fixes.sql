-- ============================================================
-- تحصيل — 005: تصحيح رصيد العميل + توسيع طرق الدفع + تحميل دفتر مندوب
-- شغّله بعد 001 و 002 و 004. قابل للتشغيل أكتر من مرة.
-- ============================================================

-- ------------------------------------------------------------
-- 1) رصيد العميل = بعت − حصلت − المرتجع
-- ------------------------------------------------------------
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
                    when m.type = 'returned' then -m.amount
                    else 0 end), 0)                              as balance,
  max(m.occurred_at)                                             as last_movement_at
from public.clients c
left join public.movements m on m.client_id = c.id
group by c.id, c.shop_name, c.phone, c.area_id, c.created_by;

grant select on public.client_balances to authenticated;

-- ------------------------------------------------------------
-- 2) طرق الحركة: كاش / فوري / محفظة / تحويل / بضاعة
--    cash = كاش، fawry = فوري، wallet = محفظة،
--    transfer = تحويل، goods = بضاعة
--    (مفيش أي تعديل على الصفوف الموجودة، بس القيد بيتوسّع)
-- ------------------------------------------------------------
do $$
declare c record;
begin
  for c in
    select conname
      from pg_constraint
     where conrelid = 'public.movements'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%fawry%'
  loop
    execute format('alter table public.movements drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.movements
  add constraint movements_method_check
  check (method in ('cash','fawry','wallet','transfer','goods'));

comment on column public.movements.method is
  'cash=كاش, fawry=فوري, wallet=محفظة, transfer=تحويل, goods=بضاعة';

-- ------------------------------------------------------------
-- 3) تحميل دفتر مندوب من التطبيق (صاحب الشركة بس)
--    load_client_book(p_rep uuid, p_book jsonb)
--    p_book = { "areas": [ { "name": "...", "clients": [ { "shop_name": "...", "owner_name": "...", "phone": "..." } ] } ] }
--    بيرفض لو المندوب عنده أي عميل أو منطقة بالفعل (مفيش تحميل مكرر)
-- ------------------------------------------------------------
create or replace function public.load_client_book(p_rep uuid, p_book jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_area_json  jsonb;
  v_client     jsonb;
  v_area_id    uuid;
  v_area_name  text;
  v_areas      integer := 0;
  v_clients    integer := 0;
begin
  if not public.is_owner() then
    raise exception 'تحميل الدفاتر لصاحب الشركة بس';
  end if;

  if p_rep is null or not exists (select 1 from public.reps r where r.id = p_rep) then
    raise exception 'المندوب مش موجود';
  end if;

  if jsonb_typeof(p_book -> 'areas') is distinct from 'array'
     or jsonb_array_length(p_book -> 'areas') = 0 then
    raise exception 'الملف فاضي: لازم فيه areas';
  end if;

  if exists (select 1 from public.clients c where c.created_by = p_rep)
     or exists (select 1 from public.areas a where a.created_by = p_rep) then
    raise exception 'دفتر المندوب ده فيه بيانات بالفعل — مينفعش يتحمّل مرتين';
  end if;

  for v_area_json in select * from jsonb_array_elements(p_book -> 'areas') loop
    v_area_name := trim(coalesce(v_area_json ->> 'name', ''));
    if v_area_name = '' then
      raise exception 'فيه منطقة من غير اسم';
    end if;

    insert into public.areas (name, created_by)
    values (v_area_name, p_rep)
    returning id into v_area_id;
    v_areas := v_areas + 1;

    insert into public.rep_areas (rep_id, area_id)
    values (p_rep, v_area_id)
    on conflict do nothing;

    if jsonb_typeof(v_area_json -> 'clients') = 'array' then
      for v_client in select * from jsonb_array_elements(v_area_json -> 'clients') loop
        if trim(coalesce(v_client ->> 'shop_name', '')) = '' then
          raise exception 'فيه عميل من غير اسم في منطقة %', v_area_name;
        end if;

        insert into public.clients (shop_name, owner_name, phone, area_id, created_by)
        values (
          trim(v_client ->> 'shop_name'),
          nullif(trim(coalesce(v_client ->> 'owner_name', '')), ''),
          nullif(trim(coalesce(v_client ->> 'phone', '')), ''),
          v_area_id,
          p_rep
        );
        v_clients := v_clients + 1;
      end loop;
    end if;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'rep_id', p_rep,
    'areas', v_areas,
    'clients', v_clients
  );
end;
$$;

revoke all on function public.load_client_book(uuid, jsonb) from public;
grant execute on function public.load_client_book(uuid, jsonb) to authenticated;

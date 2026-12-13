-- ============================================================
-- تحصيل — 003: تحميل دفتر محمد أمين (مرة واحدة بس)
--
-- 12 منطقة و82 عميل. دول مش بيانات مرجعية عامة: هما بتوع مندوب
-- واحد بس (محمد أمين)، ومحدش تاني بيشوفهم. كل مندوب جديد بيبدأ
-- بدفتر فاضي ويعمل مناطقه وعملاءه بنفسه.
--
-- الخطوات:
--  1) اعمل حساب الدخول بتاع محمد أمين (Authentication ← Users).
--  2) اعمل صف المندوب في public.reps بالـ UUID بتاعه.
--  3) حط الـ UUID في v_rep تحت، والصق الـ 12 منطقة والـ 82 عميل
--     في القوائم، وشغّل الملف مرة واحدة.
-- ============================================================

do $$
declare
  v_rep   uuid := '00000000-0000-0000-0000-000000000000';   -- ← UUID بتاع محمد أمين
  v_area  uuid;
  v_name  text;
  v_row   record;
begin
  if v_rep = '00000000-0000-0000-0000-000000000000' then
    raise exception 'حط UUID بتاع حساب محمد أمين في v_rep الأول';
  end if;
  if not exists (select 1 from public.reps where id = v_rep) then
    raise exception 'مفيش مندوب بالـ UUID ده في public.reps';
  end if;

  -- ---------- 1) المناطق (12) ----------
  -- كل منطقة بتتسجل باسمه، وبتتضاف ليه في rep_areas أوتوماتيك.
  for v_name in
    select * from unnest(array[
      'اسم المنطقة 1',
      'اسم المنطقة 2'
      -- ... لحد 12
    ])
  loop
    insert into public.areas (name, created_by)
    values (v_name, v_rep)
    returning id into v_area;

    insert into public.rep_areas (rep_id, area_id)
    values (v_rep, v_area)
    on conflict do nothing;
  end loop;

  -- ---------- 2) العملاء (82) ----------
  -- كل عميل تابع لمنطقة من مناطقه.
  for v_row in
    select * from (values
      ('اسم المحل', 'اسم صاحب المحل', '01xxxxxxxxx', 'اسم المنطقة 1')
      -- ... لحد 82
    ) as t(shop_name, owner_name, phone, area_name)
  loop
    select a.id into v_area
      from public.areas a
     where a.created_by = v_rep and a.name = v_row.area_name
     limit 1;

    if v_area is null then
      raise exception 'المنطقة "%" مش موجودة لمحمد أمين', v_row.area_name;
    end if;

    insert into public.clients (shop_name, owner_name, phone, area_id, created_by)
    values (v_row.shop_name, v_row.owner_name, v_row.phone, v_area, v_rep);
  end loop;
end $$;

-- تأكيد الأعداد
select
  (select count(*) from public.areas a where a.created_by = (
     select id from public.reps where username = 'mohamed_amin')) as areas,
  (select count(*) from public.clients c where c.created_by = (
     select id from public.reps where username = 'mohamed_amin')) as clients;

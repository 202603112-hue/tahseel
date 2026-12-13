// ============================================================
// تحصيل — create-rep
// Supabase Edge Function: صاحب الشركة بس يقدر يعمل حساب مندوب.
//
// مفتاح service_role بيستخدم هنا جوّه السيرفر بس، وعمره ما بيتبعت
// للعميل. التطبيق بيبعت توكن الدخول بتاع صاحب الشركة، والدالة بتتحقق
// منه الأول وبعدين تنشئ الحساب.
//
// الاستدعاء من التطبيق:
//   await supabase.functions.invoke('create-rep', {
//     body: { username, password, display_name, phone, access_days }
//   })
//
// الإيميل مش مطلوب: لو مابعتش email، الدالة بتبني الإيميل بنفسها
// بالشكل <username>@tahseel.app (نفس القاعدة اللي التطبيق بيدخل بيها).
// لو بعت email صريح، بتستخدمه زي ما هو.
// ============================================================

import { createClient } from 'jsr:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return json({ error: 'لازم تسجل دخول' }, 401);

  // مين اللي بينادي؟
  const caller = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: { user }, error: authErr } = await caller.auth.getUser();
  if (authErr || !user) return json({ error: 'لازم تسجل دخول' }, 401);

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: me } = await admin
    .from('reps')
    .select('id, is_owner, is_active')
    .eq('id', user.id)
    .maybeSingle();

  if (!me?.is_owner || !me.is_active) {
    return json({ error: 'إضافة الحسابات لصاحب الشركة بس' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'JSON غير صالح' }, 400);
  }

  const password = String(body.password ?? '');
  const username = String(body.username ?? '').trim().toLowerCase();
  const email = body.email
    ? String(body.email).trim().toLowerCase()
    : `${username}@tahseel.app`;
  const displayName = String(body.display_name ?? '').trim();
  const phone = body.phone ? String(body.phone).trim() : null;
  const accessDays = Number(body.access_days ?? 0);

  if (!email.includes('@')) return json({ error: 'الإيميل غلط' }, 400);
  if (password.length < 8) return json({ error: 'الباسورد لازم ٨ حروف على الأقل' }, 400);
  if (!/^[a-z0-9_.]{3,32}$/.test(username)) {
    return json({ error: 'اليوزر حروف إنجليزي وأرقام و _ بس (٣-٣٢ حرف)' }, 400);
  }
  if (!displayName) return json({ error: 'اسم المندوب مطلوب' }, 400);

  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { username, display_name: displayName },
  });
  if (createErr || !created?.user) {
    return json({ error: createErr?.message ?? 'فشل إنشاء الحساب' }, 400);
  }

  let accessUntil: string | null = null;
  if (Number.isFinite(accessDays) && accessDays > 0) {
    accessUntil = new Date(Date.now() + accessDays * 86400000).toISOString().slice(0, 10);
  }

  const { error: repErr } = await admin.from('reps').insert({
    id: created.user.id,
    username,
    display_name: displayName,
    phone,
    is_owner: false,
    access_until: accessUntil,
  });

  if (repErr) {
    // لو صف المندوب فشل، منسيبش حساب دخول معلّق
    await admin.auth.admin.deleteUser(created.user.id);
    const msg = repErr.code === '23505' ? 'اليوزر مستخدم قبل كده' : repErr.message;
    return json({ error: msg }, 400);
  }

  return json({ ok: true, rep_id: created.user.id, username, email, access_until: accessUntil });
});

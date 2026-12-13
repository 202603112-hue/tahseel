// ============================================================
// تحصيل — delete-rep
// Supabase Edge Function: صاحب الشركة بس يقدر يحذف حساب مندوب
// وكل بياناته (مناطق، عملاء، حركات، أيام، تسليمات، أكواد).
//
// الحذف بيتم من جدول auth.users، والباقي بيتشال بالـ cascade.
// مش بيمسح حساب صاحب الشركة نفسه.
//
// الاستدعاء من التطبيق:
//   await supabase.functions.invoke('delete-rep', {
//     body: { rep_id } // أو { username }
//   })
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
    return json({ error: 'حذف الحسابات لصاحب الشركة بس' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'JSON غير صالح' }, 400);
  }

  const repId = body.rep_id ? String(body.rep_id).trim() : null;
  const username = body.username ? String(body.username).trim().toLowerCase() : null;
  if (!repId && !username) return json({ error: 'ابعت rep_id أو username' }, 400);

  const q = admin.from('reps').select('id, username, is_owner');
  const { data: target, error: findErr } = await (repId
    ? q.eq('id', repId)
    : q.eq('username', username)
  ).maybeSingle();

  if (findErr) return json({ error: findErr.message }, 400);
  if (!target) return json({ error: 'المندوب مش موجود' }, 404);
  if (target.is_owner) return json({ error: 'مينفعش تحذف حساب صاحب الشركة' }, 400);

  const { error: delErr } = await admin.auth.admin.deleteUser(target.id);
  if (delErr) return json({ error: delErr.message }, 400);

  return json({ ok: true, deleted_rep_id: target.id, username: target.username });
});

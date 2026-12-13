import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: cors });
  try {
    const { username, password } = await req.json();
    const normalized = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{3,30}$/.test(normalized) || typeof password !== 'string' || !password) {
      return Response.json({ error: 'Invalid username or password.' }, { status: 400, headers: cors });
    }
    const url = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: profile, error: profileError } = await admin.from('profiles').select('id').eq('username', normalized).maybeSingle();
    if (profileError || !profile) return Response.json({ error: 'Invalid username or password.' }, { status: 400, headers: cors });
    const { data: account, error: accountError } = await admin.auth.admin.getUserById(profile.id);
    if (accountError || !account.user?.email) return Response.json({ error: 'Invalid username or password.' }, { status: 400, headers: cors });
    const auth = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await auth.auth.signInWithPassword({ email: account.user.email, password });
    if (error || !data.session) return Response.json({ error: 'Invalid username or password.' }, { status: 400, headers: cors });
    return Response.json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token }, { headers: { ...cors, 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'Unable to sign in. Check your details and try again.' }, { status: 400, headers: cors });
  }
});

// Replace these values with your Supabase project URL and anon key.
// Found in: Supabase Dashboard → Project Settings → API
const SUPABASE_URL = 'https://qdeucxltztujowrntpmi.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_kk5fBu3BNkGFoMEhReZjhg_GU0zr2SF';
const { createClient } = supabase;
const db = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ── Auth helpers ──────────────────────────────────────────────────────────────

async function getSession() {
  const { data } = await db.auth.getSession();
  return data.session;
}

async function getUser() {
  const session = await getSession();
  return session ? session.user : null;
}

// ── Workflow helpers ──────────────────────────────────────────────────────────

async function createWorkflow({ name, description, categories, monthlyLimit }) {
  const user = await getUser();
  if (!user) throw new Error('Not authenticated');

  const slug = generateSlug(name);

  const { data, error } = await db
    .from('workflows')
    .insert({
      owner_id: user.id,
      name,
      slug,
      description,
      categories,
      monthly_limit: monthlyLimit,
      is_public: true,
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}

async function getOwnerWorkflows() {
  const user = await getUser();
  if (!user) throw new Error('Not authenticated');

  const { data, error } = await db
    .from('workflows')
    .select('*')
    .eq('owner_id', user.id)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data;
}

async function getWorkflowBySlug(slug) {
  const { data, error } = await db
    .from('workflows')
    .select('*')
    .eq('slug', slug)
    .eq('is_public', true)
    .single();

  if (error) throw error;
  return data;
}

async function deleteWorkflow(workflowId) {
  const { error } = await db
    .from('workflows')
    .delete()
    .eq('id', workflowId);

  if (error) throw error;
}

// ── Request helpers ───────────────────────────────────────────────────────────

async function submitRequest({ workflowId, customerName, customerEmail, category, urgency, message }) {
  const token = generateTrackingToken();

  // Do NOT chain .select() here. Anon users have INSERT permission but no
  // SELECT on requests. Asking Supabase to return the inserted row would fail
  // the RLS check and surface as "row-level security policy violation".
  // The tracking token is generated locally so we never need the DB to echo it back.
  const { error } = await db
    .from('requests')
    .insert({
      workflow_id: workflowId,
      customer_name: customerName,
      customer_email: customerEmail,
      category,
      urgency,
      message,
      status: 'New',
      tracking_token: token,
    });

  if (error) throw error;
  return { tracking_token: token };
}

async function getRequestsForWorkflow(workflowId) {
  const { data, error } = await db
    .from('requests')
    .select('*')
    .eq('workflow_id', workflowId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data;
}

async function updateRequestStatus(requestId, status) {
  const { error } = await db
    .from('requests')
    .update({ status, updated_at: new Date().toISOString() })
    .eq('id', requestId);

  if (error) throw error;
}

async function updateRequestReply(requestId, reply) {
  const { error } = await db
    .from('requests')
    .update({ owner_reply: reply, updated_at: new Date().toISOString() })
    .eq('id', requestId);

  if (error) throw error;
}

async function getRequestByTrackingToken(token) {
  const { data, error } = await db.rpc('get_request_by_tracking_token', { p_token: token });

  if (error) throw error;
  if (!data || data.length === 0) throw new Error('Request not found');
  return data[0];
}

async function deleteRequest(requestId) {
  const { error } = await db
    .from('requests')
    .delete()
    .eq('id', requestId);

  if (error) throw error;
}

async function getRequestCountByWorkflow(workflowId) {
  const { count, error } = await db
    .from('requests')
    .select('*', { count: 'exact', head: true })
    .eq('workflow_id', workflowId);

  if (error) throw error;
  return count;
}

// ── Utility ───────────────────────────────────────────────────────────────────

function generateTrackingToken() {
  const arr = new Uint8Array(24);
  crypto.getRandomValues(arr);
  return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
}

function getTrackingUrl(token) {
  const base = window.location.origin + window.location.pathname.replace(/\/[^/]*$/, '');
  return `${base}/request-status.html?token=${token}`;
}

function generateSlug(name) {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 40);
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${base}-${suffix}`;
}

function getPublicRequestUrl(slug) {
  const base = window.location.origin + window.location.pathname.replace(/\/[^/]*$/, '');
  return `${base}/request.html?workflow=${slug}`;
}

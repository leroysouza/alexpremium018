// Alex Premium 018 — pagamento online (InfinitePay) via Supabase Edge Function.
// Deploy: nome "ap018-pay", com "Verify JWT" DESLIGADO (o webhook da InfinitePay não manda token).
// Secrets: INFINITEPAY_HANDLE = sua InfiniteTag sem o "$"; SITE_URL = endereço público da loja.
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem em toda Edge Function.

const HANDLE = (Deno.env.get('INFINITEPAY_HANDLE') || '').replace(/^\$/, '').trim();
const SITE_URL = (Deno.env.get('SITE_URL') || 'https://leroysouza.github.io/alexpremium018/').replace(/\/?$/, '/');
const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SB_KEY = Deno.env.get('AP018_SERVICE_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const API = 'https://api.checkout.infinitepay.io';
const ORDERS = 'ap018_orders';
const SELF = `${SB_URL}/functions/v1/ap018-pay`;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const sb = (path: string, init: RequestInit = {}) =>
  fetch(`${SB_URL}/rest/v1/${path}`, {
    ...init,
    // chaves novas (sb_secret_...) vão só no apikey; as antigas (JWT) também no Authorization
    headers: { apikey: SB_KEY, ...(SB_KEY.split('.').length === 3 ? { Authorization: `Bearer ${SB_KEY}` } : {}), 'Content-Type': 'application/json', ...(init.headers || {}) }
  });

type Order = Record<string, any>;

async function getOrder(id: string): Promise<Order | null> {
  const r = await sb(`${ORDERS}?id=eq.${encodeURIComponent(id)}&select=data`);
  if (!r.ok) { console.error('db_read', r.status, (await r.text()).slice(0, 200)); throw new Error('db_read'); }
  const rows = await r.json();
  return rows[0]?.data || null;
}
async function saveOrder(o: Order) {
  const r = await sb(`${ORDERS}?id=eq.${encodeURIComponent(o.id)}`, {
    method: 'PATCH', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ data: o, updated_at: new Date().toISOString() })
  });
  if (!r.ok) { console.error('db_write', r.status, (await r.text()).slice(0, 200)); throw new Error('db_write'); }
}

const cents = (v: number) => Math.round(Number(v || 0) * 100);
const orderTotal = (o: Order) => Number(o.total ?? o.subtotal ?? 0);
const isPaid = (o: Order) => o.payStatus === 'paid';

function linkItems(o: Order) {
  const items = (o.items || []).filter((i: any) => i.qty > 0);
  // Com desconto a InfinitePay não aceita item negativo: cobra o total num item só.
  if (Number(o.discount) > 0 || !items.length) {
    const n = items.reduce((s: number, i: any) => s + Number(i.qty), 0);
    return [{ description: `Pedido #${o.id} (${n} ${n === 1 ? 'item' : 'itens'})`.slice(0, 100), quantity: 1, price: cents(orderTotal(o)) }];
  }
  return items.map((i: any) => ({
    description: `${i.name}${i.variation ? ` (${i.variation})` : ''}`.slice(0, 100),
    quantity: Number(i.qty),
    price: cents(i.price)
  }));
}

async function createLink(o: Order) {
  if (!HANDLE) throw new Error('no_handle');
  const phone = String(o.customer?.phone || '').replace(/\D/g, '');
  const r = await fetch(`${API}/links`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      handle: HANDLE,
      order_nsu: o.id,
      redirect_url: `${SITE_URL}?pedido=${encodeURIComponent(o.id)}`,
      webhook_url: `${SELF}?hook=1`,
      items: linkItems(o),
      customer: { name: o.customer?.name, phone_number: phone ? `+55${phone.replace(/^55/, '')}` : undefined }
    })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.url || !/^https:\/\/checkout\.infinitepay\.(io|com\.br)\//.test(d.url)) {
    console.error('links', r.status, JSON.stringify(d).slice(0, 300));
    throw new Error('gateway');
  }
  return d.url as string;
}

async function check(orderId: string, transaction_nsu: string, slug: string) {
  const r = await fetch(`${API}/payment_check`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ handle: HANDLE, order_nsu: orderId, transaction_nsu, slug })
  });
  return await r.json().catch(() => ({}));
}

async function deductStock(o: Order) {
  if (o.stockDeducted) return;
  const r = await sb('rpc/ap018_reserve_stock', {
    method: 'POST', body: JSON.stringify({ items: (o.items || []).map((i: any) => ({ productId: i.productId, qty: i.qty })) })
  });
  if (r.ok) o.stockDeducted = true; else console.error('stock', r.status);
}

// Confirma com a InfinitePay (nunca confia só no navegador/webhook) e marca o pedido como Pago.
async function confirm(orderId: string, tx: string, slug: string, receipt?: string) {
  const o = await getOrder(orderId);
  if (!o) return { ok: false, error: 'not_found' };
  if (isPaid(o)) return { ok: true, paid: true, order: pub(o) };
  if (!tx || !slug) return { ok: true, paid: false, order: pub(o) };
  const c = await check(orderId, tx, slug);
  const paidCents = Number(c.paid_amount ?? c.amount ?? 0);
  if (!(c.success && c.paid && paidCents >= cents(orderTotal(o)))) {
    console.log('not paid', orderId, JSON.stringify(c).slice(0, 200));
    return { ok: true, paid: false, order: pub(o) };
  }
  const now = new Date().toISOString();
  o.payStatus = 'paid';
  o.pay = {
    ...(o.pay || {}), provider: 'infinitepay', transaction_nsu: tx, slug,
    method: c.capture_method || '', installments: c.installments || 1, paidAmount: paidCents / 100,
    receipt: receipt && /^https:\/\//.test(receipt) ? receipt : (o.pay?.receipt || ''), paidAt: now
  };
  if (o.status === 'Novo' || o.status === 'Aguardando') {
    await deductStock(o);
    o.status = 'Pago';
    o.history = (o.history || []).concat({ status: 'Pago', at: now, by: 'pagamento online' });
  }
  if (!o.paidAt) o.paidAt = now;
  await saveOrder(o);
  return { ok: true, paid: true, order: pub(o) };
}

const pub = (o: Order) => ({ id: o.id, status: o.status, total: orderTotal(o), delivery: o.delivery, payStatus: o.payStatus || 'pending', receipt: o.pay?.receipt || '' });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const url = new URL(req.url);
  const body = await req.json().catch(() => ({}));
  try {
    // Webhook da InfinitePay (sem assinatura: só vale depois do payment_check)
    if (url.searchParams.get('hook')) {
      const id = body.order_nsu, tx = body.transaction_nsu || body.transaction_id, slug = body.invoice_slug || body.slug;
      if (id && tx && slug) await confirm(String(id), String(tx), String(slug), body.receipt_url);
      return json({ ok: true });
    }
    const id = String(body.orderId || '').replace(/^#/, '').slice(0, 20);
    if (!/^AP-\d{4,6}$/.test(id)) return json({ error: 'order' }, 400);

    if (body.action === 'create') {
      const o = await getOrder(id);
      if (!o) return json({ error: 'not_found' }, 404);
      if (isPaid(o)) return json({ paid: true, order: pub(o) });
      if (o.status === 'Cancelado') return json({ error: 'cancelled' }, 409);
      if (orderTotal(o) < 1) return json({ error: 'amount' }, 400);
      const amount = cents(orderTotal(o));
      if (o.pay?.url && o.pay?.amountCents === amount) return json({ url: o.pay.url });
      const link = await createLink(o);
      o.pay = { provider: 'infinitepay', url: link, amountCents: amount, createdAt: new Date().toISOString() };
      o.payStatus = 'pending';
      await saveOrder(o);
      return json({ url: link });
    }
    if (body.action === 'confirm') {
      const r = await confirm(id, String(body.transaction_nsu || body.transaction_id || ''), String(body.slug || body.invoice_slug || ''), body.receipt_url);
      return json(r, r.ok ? 200 : 404);
    }
    return json({ error: 'action' }, 400);
  } catch (e) {
    console.error(e);
    const m = (e as Error).message;
    return json({ error: m === 'no_handle' ? 'not_configured' : ['db_read', 'db_write', 'gateway'].includes(m) ? m : 'server' }, 500);
  }
});

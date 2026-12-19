// Alex Premium 018 — pagamento online via Supabase Edge Function (SumUp ou InfinitePay).
// Deploy: nome "ap018-pay", com "Verify JWT" DESLIGADO (os webhooks não mandam token).
// Secrets (prefixo AP018_ porque o projeto Supabase é compartilhado com outro site):
//   AP018_SUMUP_KEY = chave de API secreta da SumUp (sup_sk_...). Se existir, a SumUp é usada.
//   AP018_SUMUP_MERCHANT = código do comerciante (padrão MJPYR75T).
//   INFINITEPAY_HANDLE = InfiniteTag sem o "$" (alternativa, usada se não houver chave SumUp).
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem em toda Edge Function.

const HANDLE = (Deno.env.get('INFINITEPAY_HANDLE') || '').replace(/^\$/, '').trim();
const SITE_URL = (Deno.env.get('SITE_URL') || 'https://alexpremium018.com.br/').replace(/\/?$/, '/');
const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SB_KEY = Deno.env.get('AP018_SERVICE_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const API = 'https://api.checkout.infinitepay.io';
const SUMUP_KEY = (Deno.env.get('AP018_SUMUP_KEY') || '').trim();
const SUMUP_MERCHANT = (Deno.env.get('AP018_SUMUP_MERCHANT') || 'MJPYR75T').trim();
const SUMUP_API = 'https://api.sumup.com/v0.1';
const PROVIDER = SUMUP_KEY ? 'sumup' : 'infinitepay';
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

/* ---------- SumUp (Hosted Checkout) ---------- */
const sumup = (path: string, init: RequestInit = {}) =>
  fetch(`${SUMUP_API}${path}`, { ...init, headers: { Authorization: `Bearer ${SUMUP_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });

async function createSumup(o: Order) {
  const r = await sumup('/checkouts', {
    method: 'POST',
    body: JSON.stringify({
      checkout_reference: `${o.id}-${Date.now().toString(36)}`,
      amount: Math.round(orderTotal(o) * 100) / 100,
      currency: 'BRL',
      merchant_code: SUMUP_MERCHANT,
      description: `Alex Premium 018 - pedido #${o.id}`,
      redirect_url: `${SITE_URL}?pedido=${encodeURIComponent(o.id)}`,
      return_url: `${SELF}?sumup=1`,
      hosted_checkout: { enabled: true }
    })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.hosted_checkout_url || !/^https:\/\/[a-z0-9.-]*sumup\.com\//.test(d.hosted_checkout_url)) {
    console.error('sumup_create', r.status, JSON.stringify(d).slice(0, 300));
    throw new Error('gateway');
  }
  // Página própria com o widget da SumUp (permite parcelar); a página hospedada fica de reserva.
  const url = `${SITE_URL}pagar.html?c=${encodeURIComponent(d.id)}&pedido=${encodeURIComponent(o.id)}`;
  return { url, checkoutId: d.id as string, hostedUrl: d.hosted_checkout_url as string };
}

// Consulta a SumUp (nunca confia só no navegador/webhook) e marca o pedido como Pago.
async function confirmSumup(o: Order) {
  const cid = o.pay?.checkoutId;
  if (!cid || !SUMUP_KEY) return { ok: true, paid: false, order: pub(o) };
  const r = await sumup(`/checkouts/${encodeURIComponent(cid)}`);
  const c = await r.json().catch(() => ({}));
  const tx = (c.transactions || []).find((t: any) => t.status === 'SUCCESSFUL') || {};
  const paid = Number(c.amount ?? tx.amount ?? 0);
  if (!(r.ok && c.status === 'PAID' && cents(paid) >= cents(orderTotal(o)))) {
    console.log('sumup not paid', o.id, r.status, c.status);
    return { ok: true, paid: false, order: pub(o) };
  }
  await markPaid(o, {
    provider: 'sumup', checkoutId: cid, transaction_code: tx.transaction_code || '', method: (tx.payment_type || '').toLowerCase() === 'pix' ? 'pix' : 'credit_card',
    installments: tx.installments_count || 1, paidAmount: paid, receipt: o.pay?.receipt || ''
  });
  return { ok: true, paid: true, order: pub(o) };
}

async function markPaid(o: Order, pay: Record<string, unknown>) {
  const now = new Date().toISOString();
  o.payStatus = 'paid';
  o.pay = { ...(o.pay || {}), ...pay, paidAt: now };
  if (o.status === 'Novo' || o.status === 'Aguardando' || o.status === 'Aguardando Pagamento') {
    await deductStock(o);
    o.status = 'Pago';
    o.history = (o.history || []).concat({ status: 'Pago', at: now, by: 'pagamento online' });
  }
  if (!o.paidAt) o.paidAt = now;
  await saveOrder(o);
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
  if (o.pay?.provider === 'sumup') return await confirmSumup(o);
  if (!tx || !slug) return { ok: true, paid: false, order: pub(o) };
  const c = await check(orderId, tx, slug);
  const paidCents = Number(c.paid_amount ?? c.amount ?? 0);
  if (!(c.success && c.paid && paidCents >= cents(orderTotal(o)))) {
    console.log('not paid', orderId, JSON.stringify(c).slice(0, 200));
    return { ok: true, paid: false, order: pub(o) };
  }
  await markPaid(o, {
    provider: 'infinitepay', transaction_nsu: tx, slug,
    method: c.capture_method || '', installments: c.installments || 1, paidAmount: paidCents / 100,
    receipt: receipt && /^https:\/\//.test(receipt) ? receipt : (o.pay?.receipt || '')
  });
  return { ok: true, paid: true, order: pub(o) };
}

const pub = (o: Order) => ({ id: o.id, status: o.status, total: orderTotal(o), delivery: o.delivery, payStatus: o.payStatus || 'pending', receipt: o.pay?.receipt || '' });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const url = new URL(req.url);
  const body = await req.json().catch(() => ({}));
  try {
    // Webhook da SumUp: {event_type, id}. Acha o pedido pela referência e confirma na API.
    if (url.searchParams.get('sumup')) {
      const cid = String(body.id || '');
      if (cid && SUMUP_KEY) {
        const r = await sumup(`/checkouts/${encodeURIComponent(cid)}`);
        const c = await r.json().catch(() => ({}));
        const oid = String(c.checkout_reference || '').replace(/-[a-z0-9]+$/, '');
        const o = /^AP-\d{4,6}$/.test(oid) ? await getOrder(oid) : null;
        if (o && !isPaid(o) && o.pay?.checkoutId === cid) await confirmSumup(o);
      }
      return json({ ok: true });
    }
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
      // link da SumUp expira em 30 min; o da InfinitePay pode ser reaproveitado
      const fresh = o.pay?.provider !== 'sumup' || Date.now() - new Date(o.pay?.createdAt || 0).getTime() < 25 * 60000;
      if (o.pay?.url && o.pay?.amountCents === amount && o.pay?.provider === PROVIDER && fresh) return json({ url: o.pay.url });
      let link: string, checkoutId = '', hostedUrl = '';
      if (PROVIDER === 'sumup') ({ url: link, checkoutId, hostedUrl } = await createSumup(o));
      else link = await createLink(o);
      o.pay = { provider: PROVIDER, url: link, checkoutId, hostedUrl, amountCents: amount, createdAt: new Date().toISOString() };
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

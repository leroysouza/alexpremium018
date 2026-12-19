// Alex Premium 018 — pagamento online via Supabase Edge Function (SumUp ou InfinitePay).
// Deploy: nome "ap018-pay", com "Verify JWT" DESLIGADO (os webhooks não mandam token).
// Secrets (prefixo AP018_ porque o projeto Supabase é compartilhado com outro site):
//   AP018_SUMUP_KEY = chave de API secreta da SumUp (sup_sk_...). Se existir, a SumUp é usada.
//   AP018_SUMUP_MERCHANT = código do comerciante (padrão MJPYR75T).
//   AP018_PIX_DISCOUNT = % de desconto no Pix online (padrão 5).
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
const PIX_PCT = Number(Deno.env.get('AP018_PIX_DISCOUNT') ?? 5); // desconto do Pix online, igual ao Pix manual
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
const round2 = (v: number) => Math.round(v * 100) / 100;
// Valor no Pix online: total menos PIX_PCT% sobre (subtotal - cupom), igual ao Pix manual da loja.
function pixAmount(o: Order) {
  if (Number(o.pixDiscount) > 0 || !(PIX_PCT > 0)) return orderTotal(o);
  const base = Math.max(0, Number(o.subtotal || 0) - Number(o.couponDiscount ?? o.discount ?? 0));
  return round2(orderTotal(o) - round2(base * PIX_PCT / 100));
}
const methodAmount = (o: Order, m: string) => (m === 'pix' ? pixAmount(o) : orderTotal(o));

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

async function createSumup(o: Order, amount: number, method: string) {
  const r = await sumup('/checkouts', {
    method: 'POST',
    body: JSON.stringify({
      checkout_reference: `${o.id}-${method[0]}${Date.now().toString(36)}`,
      amount: round2(amount),
      currency: 'BRL',
      merchant_code: SUMUP_MERCHANT,
      description: `Alex Premium 018 - pedido #${o.id}${method === 'pix' ? ' (Pix)' : ''}`,
      redirect_url: `${SITE_URL}?pedido=${encodeURIComponent(o.id)}`,
      return_url: `${SELF}?sumup=1`,
      hosted_checkout: { enabled: true }
    })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.id) {
    console.error('sumup_create', r.status, JSON.stringify(d).slice(0, 300));
    throw new Error('gateway');
  }
  const hosted = /^https:\/\/[a-z0-9.-]*sumup\.com\//.test(d.hosted_checkout_url || '') ? d.hosted_checkout_url : '';
  return { id: d.id as string, hostedUrl: hosted as string };
}
const payPage = (o: Order) => `${SITE_URL}pagar.html?pedido=${encodeURIComponent(o.id)}`;
// Todos os checkouts SumUp do pedido: um por forma (pix/card) + o antigo (checkoutId).
function sumupCheckouts(o: Order): [string, string][] {
  const list: [string, string][] = Object.entries(o.pay?.checkouts || {}).map(([m, c]: [string, any]) => [m, String(c?.id || '')]);
  if (o.pay?.checkoutId && !list.some(([, id]) => id === o.pay.checkoutId)) list.push(['card', o.pay.checkoutId]);
  return list.filter(([, id]) => id);
}

// Consulta a SumUp (nunca confia só no navegador/webhook) e marca o pedido como Pago.
async function confirmSumup(o: Order) {
  if (!SUMUP_KEY) return { ok: true, paid: false, order: pub(o) };
  for (const [m, cid] of sumupCheckouts(o)) {
    const r = await sumup(`/checkouts/${encodeURIComponent(cid)}`);
    const c = await r.json().catch(() => ({}));
    const tx = (c.transactions || []).find((t: any) => t.status === 'SUCCESSFUL') || {};
    const paid = Number(c.amount ?? tx.amount ?? 0);
    if (!(r.ok && c.status === 'PAID' && cents(paid) >= cents(methodAmount(o, m)))) {
      console.log('sumup not paid', o.id, m, r.status, c.status);
      continue;
    }
    const isPix = (tx.payment_type || '').toLowerCase() === 'pix';
    if (m === 'pix' && cents(paid) < cents(orderTotal(o))) {
      // pagou o valor com desconto do Pix: registra o desconto no pedido
      const pd = round2(orderTotal(o) - paid);
      o.pixDiscount = round2(Number(o.pixDiscount || 0) + pd);
      o.discount = round2(Number(o.discount || 0) + pd);
      o.coupon = [o.coupon, `Pix online ${PIX_PCT}%`].filter(Boolean).join(' + ');
      o.total = round2(paid);
    }
    await markPaid(o, {
      provider: 'sumup', checkoutId: cid, transaction_code: tx.transaction_code || '', method: isPix ? 'pix' : 'credit_card',
      installments: tx.installments_count || 1, paidAmount: paid, receipt: o.pay?.receipt || '',
      ...(m === 'pix' && !isPix ? { note: 'checkout do Pix pago com outra forma' } : {})
    });
    return { ok: true, paid: true, order: pub(o) };
  }
  return { ok: true, paid: false, order: pub(o) };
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
        if (o && !isPaid(o) && sumupCheckouts(o).some(([, id]) => id === cid)) await confirmSumup(o);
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
      const amounts = { pix: pixAmount(o), card: orderTotal(o), pct: PIX_PCT };
      if (PROVIDER === 'sumup') {
        // forma escolhida no checkout da loja: pedido "Pix..." só paga no Pix, "Cartão..." só no cartão
        const methods = /^pix/i.test(o.payment || '') ? ['pix'] : /^cart/i.test(o.payment || '') ? ['card'] : ['pix', 'card'];
        const m = methods.includes(body.method) ? body.method : '';
        if (body.method && !m) return json({ error: 'method', methods }, 400);
        const prev = o.pay?.provider === 'sumup' ? o.pay : {};
        const checkouts = { ...(prev.checkouts || {}) };
        let checkoutId = '';
        if (m) {
          const want = cents(methodAmount(o, m)), c = checkouts[m];
          // checkout da SumUp expira; reaproveita só se tem menos de 25 min e o mesmo valor
          if (c?.id && c.amountCents === want && Date.now() - new Date(c.createdAt || 0).getTime() < 25 * 60000) checkoutId = c.id;
          else {
            const n = await createSumup(o, want / 100, m);
            checkouts[m] = { id: n.id, amountCents: want, hostedUrl: n.hostedUrl, createdAt: new Date().toISOString() };
            checkoutId = n.id;
          }
        }
        const url = payPage(o);
        if (m || prev.url !== url || o.payStatus !== 'pending') {
          o.pay = { ...prev, provider: 'sumup', url, checkouts, createdAt: prev.createdAt || new Date().toISOString() };
          o.payStatus = 'pending';
          await saveOrder(o);
        }
        return json({ url, checkoutId, amount: m ? methodAmount(o, m) : undefined, methods, ...amounts });
      }
      const amount = cents(orderTotal(o));
      if (o.pay?.url && o.pay?.amountCents === amount && o.pay?.provider === PROVIDER) return json({ url: o.pay.url });
      const link = await createLink(o);
      o.pay = { provider: PROVIDER, url: link, amountCents: amount, createdAt: new Date().toISOString() };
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

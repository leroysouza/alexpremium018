/*!
 * Alex Premium 018 — db.js
 * Configuração + camada de persistência modular: localStorage (demo) | Supabase Free | HostGator PHP/MySQL
 */
(function (global) {
  'use strict';

  /* ================== CONFIGURAÇÃO ================== */
  const CONFIG = {
    STORE_NAME: 'Alex Premium 018',
    INSTAGRAM: 'alex_premium018',
    // CONFIGURAR: WhatsApp da loja (55 + DDD + número, somente dígitos)
    WHATSAPP: '5518991045869',
    // CONFIGURAR: senha do painel admin (modo 'local' e 'php'; no 'supabase' é a senha do usuário ADMIN_EMAIL)
    ADMIN_PASSWORD: 'alex018',
    // CONFIGURAR: chave Pix enviada na mensagem de cobrança
    PIX_KEY: 'sua-chave-pix@exemplo.com',
    // 'paid'  = baixa de estoque ao marcar o pedido como Pago (padrão)
    // 'order' = reserva/baixa de estoque no momento em que o cliente finaliza
    STOCK_MODE: 'paid',
    LOW_STOCK: 3,
    // CONFIGURAR: 'local' (demo, dados só no navegador) | 'supabase' | 'php'
    BACKEND: 'supabase',
    // CONFIGURAR (BACKEND 'supabase'): Project URL + anon public key + e-mail do usuário admin criado em Authentication
    SUPABASE_URL: 'https://vcqbxppzwrunabewgkzv.supabase.co',
    SUPABASE_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZjcWJ4cHB6d3J1bmFiZXdna3p2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY5NDU4OTQsImV4cCI6MjExMjUyMTg5NH0.bFQT-ptzLWaWaYh3q60r0RojRSsnnhNCu-uExMJ0Yfk',
    ADMIN_EMAIL: 'admin@alexpremium018.com',
    SUPABASE_PREFIX: 'ap018_', // prefixo das tabelas (permite usar um projeto Supabase já existente)
    // CONFIGURAR (BACKEND 'php'): URL pública do api.php hospedado no HostGator
    PHP_API_URL: 'https://seudominio.com.br/api.php',
    // CONFIGURAR: pagamento online (InfinitePay via Edge Function ap018-pay). true só depois de configurar a InfiniteTag no Supabase
    PAY_ONLINE: true,
    PAY_URL: 'https://vcqbxppzwrunabewgkzv.supabase.co/functions/v1/ap018-pay',
    // CONFIGURAR: desconto no Pix (%), parcelas no cartão (máximo e quantas sem juros) e parcela mínima
    PIX_DISCOUNT: 5,
    CARD_MAX: 12,
    CARD_FREE: 1,
    CARD_MIN_PARCEL: 10,
    // Taxa (%) por nº de parcelas que o cliente paga a mais (repasse SumUp a partir de 2x).
    // 1x a 5x: tabela oficial SumUp. 6x a 12x: ESTIMATIVA (+1 ponto por parcela) — conferir no app SumUp e ajustar.
    CARD_FEES: { 2: 13.99, 3: 14.99, 4: 15.99, 5: 16.99, 6: 17.99, 7: 18.99, 8: 19.99, 9: 20.99, 10: 21.99, 11: 22.99, 12: 23.99 },
    // CONFIGURAR: endereço de saída das rotas de entrega (também editável na tela "Nova rota")
    STORE_ADDRESS: 'Rua Victório Mazzini, 600 - Araçatuba/SP, 16012-710',
    // CONFIGURAR: frete. Preço null = combinado no WhatsApp. Prazos em dias úteis [mín, máx] (estimativa)
    SHIPPING: {
      LOCAL_CEPS: [[16000000, 16999999], [19000000, 19999999]], // Região 018 (Araçatuba, Pres. Prudente e região)
      LOCAL_PRICE: null,
      LOCAL_DAYS: [1, 2],
      FREE_ABOVE: null, // ex.: 299 = frete grátis na Região 018 acima de R$ 299
      BR_DAYS: { SP: [3, 6], SE: [4, 8], S: [5, 9], CO: [5, 10], NE: [7, 13], N: [8, 15] }
    }
  };

  /*
   * SQL para Supabase (SQL Editor > New query > Run):
   *
   * create table ap018_products (id text primary key, data jsonb not null, updated_at timestamptz default now());
   * create table ap018_orders   (id text primary key, data jsonb not null, updated_at timestamptz default now());
   * create table ap018_events   (id text primary key, data jsonb not null, updated_at timestamptz default now());
   * alter table ap018_products enable row level security;
   * alter table ap018_orders   enable row level security;
   * alter table ap018_events   enable row level security;
   * create policy ap018_pub_read_products on ap018_products for select using (true);
   * create policy ap018_pub_insert_orders on ap018_orders   for insert with check (true);
   * create policy ap018_pub_insert_events on ap018_events   for insert with check (true);
   * -- CONFIGURAR: troque o e-mail abaixo pelo mesmo ADMIN_EMAIL
   * create policy ap018_admin_products on ap018_products for all to authenticated
   *   using (auth.jwt()->>'email' = 'admin@alexpremium018.com') with check (auth.jwt()->>'email' = 'admin@alexpremium018.com');
   * create policy ap018_admin_orders on ap018_orders for all to authenticated
   *   using (auth.jwt()->>'email' = 'admin@alexpremium018.com') with check (auth.jwt()->>'email' = 'admin@alexpremium018.com');
   * create policy ap018_admin_events on ap018_events for all to authenticated
   *   using (auth.jwt()->>'email' = 'admin@alexpremium018.com') with check (auth.jwt()->>'email' = 'admin@alexpremium018.com');
   * create or replace function ap018_reserve_stock(items jsonb) returns void
   * language plpgsql security definer set search_path = public as $$
   * declare it jsonb;
   * begin
   *   for it in select * from jsonb_array_elements(items) loop
   *     update ap018_products set
   *       data = data || jsonb_build_object(
   *         'stock', greatest(0, coalesce((data->>'stock')::int, 0) - greatest(0, (it->>'qty')::int)),
   *         'sold',  coalesce((data->>'sold')::int, 0) + greatest(0, (it->>'qty')::int)),
   *       updated_at = now()
   *     where id = it->>'productId';
   *   end loop;
   * end $$;
   * grant execute on function ap018_reserve_stock(jsonb) to anon, authenticated;
   * -- Cupons (lista visível só ao admin; a loja valida um código por vez)
   * create table ap018_coupons (id text primary key, data jsonb not null, updated_at timestamptz default now());
   * alter table ap018_coupons enable row level security;
   * create policy ap018_admin_coupons on ap018_coupons for all to authenticated
   *   using (auth.jwt()->>'email' = 'admin@alexpremium018.com') with check (auth.jwt()->>'email' = 'admin@alexpremium018.com');
   * grant all on ap018_coupons to authenticated;
   * create or replace function ap018_check_coupon(code text) returns jsonb
   * language sql security definer set search_path = public as $$
   *   select data from ap018_coupons where id = upper(trim(code)) and coalesce((data->>'active')::boolean, true) limit 1
   * $$;
   * grant execute on function ap018_check_coupon(text) to anon, authenticated;
   * -- Pagamento online (Edge Function ap018-pay usa service_role)
   * grant select, update on ap018_orders to service_role; grant select on ap018_products to service_role;
   * grant execute on function ap018_reserve_stock(jsonb) to service_role;
   *
   * -- Avaliações e perguntas (cliente envia, admin aprova/responde)
   * create table ap018_reviews (id text primary key, data jsonb not null, updated_at timestamptz default now());
   * alter table ap018_reviews enable row level security;
   * create policy ap018_pub_read_reviews on ap018_reviews for select using (coalesce((data->>'approved')::boolean, false));
   * create policy ap018_pub_insert_reviews on ap018_reviews for insert with check (not coalesce((data->>'approved')::boolean, false) and data->>'answer' is null and length(data::text) < 5000);
   * create policy ap018_admin_reviews on ap018_reviews for all to authenticated
   *   using (auth.jwt()->>'email' = 'admin@alexpremium018.com') with check (auth.jwt()->>'email' = 'admin@alexpremium018.com');
   * grant select, insert on ap018_reviews to anon; grant all on ap018_reviews to authenticated;
   *
   * Depois: Authentication > Users > Add user (ADMIN_EMAIL + senha) e, no admin, Backup > "Carregar produtos demo".
   */

  const KEYS = {
    products: 'ap018_products',
    orders: 'ap018_orders',
    events: 'ap018_events',
    coupons: 'ap018_coupons',
    reviews: 'ap018_reviews',
    couriers: 'ap018_couriers',
    routes: 'ap018_routes',
    fiado: 'ap018_fiado',
    seeded: 'ap018_seeded_v1',
    session: 'ap018_admin_session'
  };
  const TABLES = ['products', 'orders', 'events', 'coupons', 'reviews', 'couriers', 'routes', 'fiado'];
  const MAX_EVENTS = 5000;

  /* ================== PRODUTOS DEMO ================== */
  const SEED = [
    {
      id: 'p001', name: 'Fone Bluetooth Pro ANC', category: 'Eletrônicos', tag: 'Mais vendido',
      price: 189.9, oldPrice: 249.9, cost: 95, stock: 12, sold: 34, bestSeller: true, active: true,
      variations: ['Preto', 'Branco'], image: '',
      description: 'Cancelamento ativo de ruído, até 30h de bateria com o case, Bluetooth 5.3 e microfone para chamadas. Acompanha cabo USB-C.',
      createdAt: '2026-01-01T10:00:00.000Z'
    },
    {
      id: 'p002', name: 'Smartwatch Fit X8', category: 'Eletrônicos', tag: 'Lançamento',
      price: 229.9, oldPrice: 299.9, cost: 120, stock: 3, sold: 21, bestSeller: true, active: true,
      variations: ['Preto', 'Rosa', 'Prata'], image: '',
      description: 'Tela AMOLED 1.9", monitor cardíaco e de sono, notificações do WhatsApp, à prova d’água IP68 e bateria para até 7 dias.',
      createdAt: '2026-01-01T10:00:01.000Z'
    },
    {
      id: 'p003', name: 'Perfume Importado Oud Gold 100ml', category: 'Perfumaria', tag: 'Importado',
      price: 159.9, oldPrice: 199.9, cost: 70, stock: 8, sold: 27, bestSeller: true, active: true,
      variations: ['Masculino', 'Feminino'], image: '',
      description: 'Eau de Parfum de alta fixação com notas amadeiradas, âmbar e baunilha. Frasco premium de 100ml, ideal para presente.',
      createdAt: '2026-01-01T10:00:02.000Z'
    },
    {
      id: 'p004', name: 'Kit Potes Herméticos 10 peças', category: 'Casa & Utilidades', tag: 'Novo',
      price: 89.9, oldPrice: 0, cost: 38, stock: 20, sold: 9, bestSeller: false, active: true,
      variations: [], image: '',
      description: 'Conjunto com 10 potes de vidro borossilicato com tampa hermética. Vai ao micro-ondas, freezer e lava-louças.',
      createdAt: '2026-01-01T10:00:03.000Z'
    },
    {
      id: 'p005', name: 'Mini Processador Elétrico USB', category: 'Casa & Utilidades', tag: 'Oferta',
      price: 59.9, oldPrice: 79.9, cost: 22, stock: 2, sold: 15, bestSeller: false, active: true,
      variations: ['Branco', 'Verde'], image: '',
      description: 'Processador portátil recarregável via USB, 250ml, lâminas em inox. Pica alho, cebola, temperos e papinhas em segundos.',
      createdAt: '2026-01-01T10:00:04.000Z'
    },
    {
      id: 'p006', name: 'Carteira Masculina Couro Slim', category: 'Acessórios', tag: 'Premium',
      price: 79.9, oldPrice: 0, cost: 30, stock: 15, sold: 6, bestSeller: false, active: true,
      variations: ['Preta', 'Marrom'], image: '',
      description: 'Couro legítimo, design slim com proteção RFID, 6 divisórias para cartões e compartimento para notas.',
      createdAt: '2026-01-01T10:00:05.000Z'
    }
  ];

  /* ================== UTILITÁRIOS ================== */
  const U = {
    CATEGORIES: ['Eletrônicos', 'Casa & Utilidades', 'Perfumaria', 'Perfumes Árabes', 'Acessórios', 'Moda & Estilo'],
    STATUSES: ['Novo', 'Aguardando Pagamento', 'Pago', 'Enviado', 'Cancelado'],
    money: v => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }),
    esc: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    uid: (p = 'id') => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    digits: s => String(s ?? '').replace(/\D/g, ''),
    num(v) {
      if (typeof v === 'number') return isFinite(v) ? v : 0;
      let s = String(v ?? '').trim().replace(/[R$\s]/g, '');
      if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
      const n = parseFloat(s);
      return isFinite(n) ? n : 0;
    },
    isOffer: p => Number(p.oldPrice) > Number(p.price),
    margin: p => (Number(p.price) > 0 ? ((Number(p.price) - (Number(p.cost) || 0)) / Number(p.price)) * 100 : 0),
    waPhone(s) {
      let d = U.digits(s);
      if (d.length === 10 || d.length === 11) d = '55' + d;
      return d;
    },
    placeholder(p) {
      const icons = { 'Eletrônicos': '🎧', 'Casa & Utilidades': '🏠', 'Perfumaria': '🌸', 'Acessórios': '⌚', 'Moda & Estilo': '🕶️' };
      const icon = icons[p && p.category] || '✨';
      const name = String((p && p.name) || CONFIG.STORE_NAME).slice(0, 26).replace(/[<>&"']/g, '');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#121826"/><stop offset="1" stop-color="#07090F"/></linearGradient></defs><rect width="600" height="600" fill="url(#g)"/><circle cx="300" cy="255" r="125" fill="none" stroke="#D4AF37" stroke-width="3" opacity=".55"/><text x="300" y="298" font-size="120" text-anchor="middle">${icon}</text><text x="300" y="470" font-family="Montserrat,Arial,sans-serif" font-size="26" font-weight="600" fill="#D4AF37" text-anchor="middle" letter-spacing="4">ALEX PREMIUM 018</text><text x="300" y="515" font-family="Arial,sans-serif" font-size="24" fill="#CBD5E1" text-anchor="middle">${name}</text></svg>`;
      return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    },
    img: p => (p && p.image) || U.placeholder(p),
    toCSV(rows, cols) {
      const q = v => {
        const s = v == null ? '' : String(v);
        return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      };
      return '\uFEFF' + [cols.join(';'), ...rows.map(r => cols.map(c => q(r[c])).join(';'))].join('\r\n');
    },
    parseCSV(text) {
      text = String(text || '').replace(/^\uFEFF/, '');
      const first = text.split('\n')[0] || '';
      const delim = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
      const rows = [];
      let row = [], cell = '', inQ = false;
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inQ) {
          if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
          else cell += c;
        } else if (c === '"') inQ = true;
        else if (c === delim) { row.push(cell); cell = ''; }
        else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
        else if (c !== '\r') cell += c;
      }
      if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
      const clean = rows.filter(r => r.some(x => String(x).trim() !== ''));
      if (!clean.length) return [];
      const head = clean[0].map(h => h.trim());
      return clean.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
    },
    download(name, content, type = 'application/json') {
      const blob = new Blob([content], { type: type + ';charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    }
  };

  // Sessão do admin: sessionStorage (painel) ou localStorage quando "manter conectado" (app do fiado no celular)
  function sessionRaw() {
    try { return JSON.parse(sessionStorage.getItem(KEYS.session) || localStorage.getItem(KEYS.session) || 'null'); } catch (e) { return null; }
  }
  function sessionGet() {
    const s = sessionRaw();
    return s && (!s.exp || s.exp > Date.now()) ? s : null;
  }

  async function applyStock(adapter, items, sign) {
    const products = await adapter.list('products');
    const changed = [];
    const shortages = [];
    (items || []).forEach(it => {
      const p = products.find(x => x.id === it.productId);
      if (!p) return;
      const qty = Number(it.qty) || 0;
      if (sign < 0 && (Number(p.stock) || 0) < qty) shortages.push(p.name);
      p.stock = Math.max(0, (Number(p.stock) || 0) + sign * qty);
      p.sold = Math.max(0, (Number(p.sold) || 0) - sign * qty);
      p.updatedAt = new Date().toISOString();
      if (!changed.includes(p)) changed.push(p);
    });
    if (changed.length) await adapter.upsert('products', changed);
    return shortages;
  }

  /* ================== ADAPTER: localStorage ================== */
  const LocalAdapter = {
    name: 'local',
    _r(t) { try { return JSON.parse(localStorage.getItem(KEYS[t])) || []; } catch (e) { return []; } },
    _w(t, rows) { localStorage.setItem(KEYS[t], JSON.stringify(rows)); },
    async list(t) { return this._r(t); },
    async insert(t, row) {
      const rows = this._r(t);
      if (rows.some(r => r.id === row.id)) throw new Error('duplicate');
      rows.push(row);
      if (t === 'events' && rows.length > MAX_EVENTS) rows.splice(0, rows.length - MAX_EVENTS);
      this._w(t, rows);
      return row;
    },
    async upsert(t, row) {
      const list = Array.isArray(row) ? row : [row];
      const rows = this._r(t);
      list.forEach(x => {
        const i = rows.findIndex(r => r.id === x.id);
        if (i >= 0) rows[i] = x; else rows.push(x);
      });
      this._w(t, rows);
      return row;
    },
    async remove(t, id) { this._w(t, this._r(t).filter(r => r.id !== id)); },
    async replace(t, rows) { this._w(t, rows); },
    async reserve(items) { return applyStock(this, items, -1); },
    async checkCoupon(code) { return this._r('coupons').find(c => c.id === code && c.active !== false) || null; },
    async login(pw) { return pw === CONFIG.ADMIN_PASSWORD ? { token: 'local', exp: Date.now() + 12 * 3600 * 1000 } : null; },
    // Emulação do app do entregador no modo demo (no Supabase isso roda nas funções SQL)
    async rpc(fn, args) {
      const auth = () => {
        const d = U.digits(args.phone).slice(-11);
        const c = this._r('couriers').find(x => U.digits(x.phone).slice(-11) === d && x.active !== false);
        return c && c.pinHash === 'local:' + args.pin ? c : null;
      };
      if (fn === 'courier_set_pin') { const all = this._r('couriers'); const c = all.find(x => x.id === args.cid); if (c) { c.pinHash = 'local:' + args.pin; this._w('couriers', all); } return null; }
      const c = auth();
      if (!c) return { error: 'login_invalido' };
      const routes = this._r('routes');
      if (fn === 'courier_routes') return { courier: { id: c.id, name: c.name }, routes: routes.filter(r => r.courierId === c.id && r.status !== 'Cancelada') };
      if (fn === 'courier_update') {
        const r = routes.find(x => x.id === args.rid && x.courierId === c.id);
        if (!r) throw new Error('rota_nao_encontrada');
        const now = nowISO();
        if (args.act === 'start') Object.assign(r, { status: 'Em rota', startedAt: r.startedAt || now });
        else if (args.act === 'finish') Object.assign(r, { status: 'Concluída', finishedAt: now });
        else {
          const st = Object.assign(r.stops[args.idx], { status: args.payload.status, note: args.payload.note || '', collected: Number(args.payload.collected) || 0, collectedVia: args.payload.collectedVia || '', at: now });
          if (r.status === 'Planejada') Object.assign(r, { status: 'Em rota', startedAt: now });
          const orders = this._r('orders'); const o = orders.find(x => x.id === st.orderId);
          if (o) {
            if (st.status === 'Entregue') {
              if (!o.stockDeducted && o.status !== 'Cancelado') { await applyStock(this, o.items, -1); o.stockDeducted = true; }
              Object.assign(o, { deliveryStatus: 'Entregue', deliveredAt: now, deliveredBy: c.name, collected: st.collected, collectedVia: st.collectedVia });
              if (o.status !== 'Enviado' && o.status !== 'Cancelado') { o.status = 'Enviado'; o.paidAt = o.paidAt || now; o.history = (o.history || []).concat({ status: 'Enviado', at: now, by: 'Entregador ' + c.name }); }
            } else if (st.status === 'Não entregue') Object.assign(o, { deliveryStatus: 'Não entregue', deliveryNote: st.note, deliveryAt: now });
            else delete o.deliveryStatus;
            this._w('orders', orders);
          }
        }
        this._w('routes', routes);
        return r;
      }
      return null;
    }
  };

  /* ================== ADAPTER: Supabase (REST) ================== */
  const SupabaseAdapter = {
    name: 'supabase',
    _t(t) { return (CONFIG.SUPABASE_PREFIX || '') + t; },
    _h(extra = {}) {
      const s = sessionGet();
      const token = s && s.token !== 'local' ? s.token : CONFIG.SUPABASE_KEY;
      return { apikey: CONFIG.SUPABASE_KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...extra };
    },
    async _f(path, opts = {}) {
      const r = await fetch(CONFIG.SUPABASE_URL.replace(/\/$/, '') + path, opts);
      const txt = await r.text();
      if (!r.ok) {
        const e = new Error(`Supabase ${r.status}: ${txt}`);
        e.auth = r.status === 401;
        e.duplicate = r.status === 409;
        throw e;
      }
      return txt ? JSON.parse(txt) : null;
    },
    async list(t) {
      // O Supabase devolve no máximo 1000 linhas por pedido: busca em páginas.
      const out = [], PAGE = 1000;
      for (let off = 0; off < 50000; off += PAGE) {
        const rows = await this._f(`/rest/v1/${this._t(t)}?select=data&order=updated_at.desc,id.asc&limit=${PAGE}&offset=${off}`, { headers: this._h() });
        (rows || []).forEach(r => out.push(r.data));
        if (!rows || rows.length < PAGE) break;
      }
      return out;
    },
    async insert(t, row) {
      await this._f(`/rest/v1/${this._t(t)}`, { method: 'POST', headers: this._h({ Prefer: 'return=minimal' }), body: JSON.stringify({ id: row.id, data: row }) });
      return row;
    },
    async upsert(t, row) {
      const list = (Array.isArray(row) ? row : [row]).map(x => ({ id: x.id, data: x, updated_at: new Date().toISOString() }));
      await this._f(`/rest/v1/${this._t(t)}?on_conflict=id`, { method: 'POST', headers: this._h({ Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify(list) });
      return row;
    },
    async remove(t, id) {
      await this._f(`/rest/v1/${this._t(t)}?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE', headers: this._h() });
    },
    async replace(t, rows) {
      await this._f(`/rest/v1/${this._t(t)}?id=not.is.null`, { method: 'DELETE', headers: this._h() });
      if (rows.length) await this.upsert(t, rows);
    },
    async reserve(items) {
      await this._f(`/rest/v1/rpc/${this._t('reserve_stock')}`, {
        method: 'POST', headers: this._h(),
        body: JSON.stringify({ items: items.map(i => ({ productId: i.productId, qty: i.qty })) })
      });
      return [];
    },
    async rpc(fn, args) {
      return this._f(`/rest/v1/rpc/${this._t(fn)}`, { method: 'POST', headers: this._h(), body: JSON.stringify(args) });
    },
    async checkCoupon(code) {
      const r = await this._f(`/rest/v1/rpc/${this._t('check_coupon')}`, { method: 'POST', headers: this._h(), body: JSON.stringify({ code }) });
      return r || null;
    },
    async login(pw) {
      try {
        const r = await this._f('/auth/v1/token?grant_type=password', {
          method: 'POST',
          headers: { apikey: CONFIG.SUPABASE_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: CONFIG.ADMIN_EMAIL, password: pw })
        });
        return r && r.access_token ? { token: r.access_token, refresh: r.refresh_token, exp: Date.now() + (r.expires_in || 3600) * 1000 } : null;
      } catch (e) { return null; }
    },
    async refresh(s) {
      try {
        const r = await this._f('/auth/v1/token?grant_type=refresh_token', {
          method: 'POST',
          headers: { apikey: CONFIG.SUPABASE_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: s.refresh })
        });
        return r && r.access_token ? { token: r.access_token, refresh: r.refresh_token, exp: Date.now() + (r.expires_in || 3600) * 1000 } : null;
      } catch (e) { return null; }
    }
  };

  /* ================== ADAPTER: HostGator PHP/MySQL (api.php) ================== */
  const PhpAdapter = {
    name: 'php',
    async _f(action, body = null, table = '') {
      const s = sessionGet();
      const url = `${CONFIG.PHP_API_URL}?action=${action}${table ? `&table=${table}` : ''}`;
      const r = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', ...(s && s.token ? { 'X-Admin-Key': s.token } : {}) },
        body: body ? JSON.stringify(body) : undefined
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || data.error) {
        const e = new Error(data.error || `HTTP ${r.status}`);
        e.auth = r.status === 401;
        e.duplicate = r.status === 409;
        throw e;
      }
      return data;
    },
    async list(t) { return (await this._f('list', null, t)).rows || []; },
    async insert(t, row) { await this._f('insert', { row }, t); return row; },
    async upsert(t, row) { await this._f('upsert', { rows: Array.isArray(row) ? row : [row] }, t); return row; },
    async remove(t, id) { await this._f('delete', { id }, t); },
    async replace(t, rows) { await this._f('replace', { rows }, t); },
    async reserve(items) { return (await this._f('reserve', { items })).shortages || []; },
    async checkCoupon(code) { return (await this._f('coupon', { code })).row || null; },
    async login(pw) {
      try { await this._f('login', { key: pw }); return { token: pw, exp: Date.now() + 12 * 3600 * 1000 }; }
      catch (e) { return null; }
    }
  };

  const ADAPTERS = { local: LocalAdapter, supabase: SupabaseAdapter, php: PhpAdapter };
  const A = ADAPTERS[CONFIG.BACKEND] || LocalAdapter;
  const nowISO = () => new Date().toISOString();

  /* ================== API PÚBLICA ================== */
  const DB = {
    backend: A.name,
    KEYS,
    async init() {
      if (A.name === 'local' && !localStorage.getItem(KEYS.seeded)) {
        await A.replace('products', SEED.map(p => ({ ...p, variations: [...p.variations] })));
        localStorage.setItem(KEYS.seeded, '1');
      }
    },
    async getProducts() {
      const list = await A.list('products');
      return list.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    },
    saveProduct(p) { p.updatedAt = nowISO(); if (!p.createdAt) p.createdAt = nowISO(); return A.upsert('products', p); },
    upsertProducts(list) { return A.upsert('products', list); },
    deleteProduct(id) { return A.remove('products', id); },
    async getOrders() {
      const list = await A.list('orders');
      return list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    },
    async createOrder(order) {
      order.stockDeducted = CONFIG.STOCK_MODE === 'order';
      await A.insert('orders', order);
      if (order.stockDeducted) {
        try { await A.reserve(order.items); } catch (e) { console.warn('Falha ao reservar estoque', e); }
      }
      return order;
    },
    saveOrder(o) { o.updatedAt = nowISO(); return A.upsert('orders', o); },
    deleteOrder(id) { return A.remove('orders', id); },
    getEvents() { return A.list('events'); },
    getCoupons() { return A.list('coupons'); },
    saveCoupon(c) { c.updatedAt = nowISO(); return A.upsert('coupons', c); },
    deleteCoupon(id) { return A.remove('coupons', id); },
    // Avaliações/perguntas: a loja só recebe as aprovadas (RLS); no modo local filtra aqui
    async getReviews(all) {
      const list = await A.list('reviews').catch(() => []);
      return (all ? list : list.filter(r => r.approved)).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    },
    addReview(r) {
      const row = { ...r, id: U.uid(r.type === 'question' ? 'q' : 'r'), approved: false, createdAt: nowISO() };
      delete row.answer;
      return A.insert('reviews', row);
    },
    saveReview(r) { r.updatedAt = nowISO(); return A.upsert('reviews', r); },
    deleteReview(id) { return A.remove('reviews', id); },
    // Entregadores e rotas (painel)
    getCouriers() { return A.list('couriers').catch(() => []); },
    saveCourier(c) { c.updatedAt = nowISO(); return A.upsert('couriers', c); },
    deleteCourier(id) { return A.remove('couriers', id); },
    setCourierPin(cid, pin) { return A.rpc('courier_set_pin', { cid, pin }); },
    async getRoutes() {
      const list = await A.list('routes').catch(() => []);
      return list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    },
    saveRoute(r) { r.updatedAt = nowISO(); return A.upsert('routes', r); },
    deleteRoute(id) { return A.remove('routes', id); },
    // Fiado (painel): um registro por cliente com compras e pagamentos. SQL em supabase/ap018_fiado.sql
    getFiado() { return A.list('fiado'); },
    saveFiado(c) { c.updatedAt = nowISO(); return A.upsert('fiado', c); },
    deleteFiado(id) { return A.remove('fiado', id); },
    // App do entregador (sem login de admin: celular + PIN verificados no banco)
    async courierRoutes(phone, pin) {
      const r = await A.rpc('courier_routes', { phone, pin });
      if (r && r.error) throw Object.assign(new Error(r.error), { code: r.error });
      return r;
    },
    async courierUpdate(phone, pin, rid, act, idx, payload) {
      const r = await A.rpc('courier_update', { phone, pin, rid, act, idx: idx == null ? null : idx, payload: payload || {} });
      if (r && r.error) throw Object.assign(new Error(r.error), { code: r.error });
      return r;
    },
    async pay(action, data) {
      const r = await fetch(CONFIG.PAY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: CONFIG.SUPABASE_KEY, Authorization: `Bearer ${CONFIG.SUPABASE_KEY}` },
        body: JSON.stringify({ action, ...data })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'pay_' + r.status);
      return d;
    },
    async validateCoupon(code, subtotal) {
      code = String(code || '').trim().toUpperCase();
      if (!code) return { ok: false, msg: 'Digite um cupom.' };
      let c = null;
      try { c = await A.checkCoupon(code); } catch (e) { return { ok: false, msg: 'Não foi possível validar o cupom.' }; }
      return DB.applyCoupon(c, subtotal);
    },
    applyCoupon(c, subtotal) {
      if (!c) return { ok: false, msg: 'Cupom inválido.' };
      if (c.expires && new Date(c.expires + 'T23:59:59') < new Date()) return { ok: false, msg: 'Cupom expirado.' };
      if (subtotal < (Number(c.minOrder) || 0)) return { ok: false, coupon: c, msg: `Cupom válido para pedidos a partir de ${U.money(c.minOrder)}.` };
      const raw = c.type === 'fixed' ? Math.min(Number(c.value) || 0, subtotal) : subtotal * (Number(c.value) || 0) / 100;
      return { ok: true, coupon: c, discount: Math.round(raw * 100) / 100 };
    },
    track(type, productId, extra) {
      return A.insert('events', { ...(extra || {}), id: U.uid('e'), type, productId: productId || '', ts: nowISO() }).catch(() => {});
    },
    adjustStock(items, sign) { return applyStock(A, items, sign); },
    async exportAll() {
      const lists = await Promise.all(TABLES.map(t => A.list(t).catch(() => [])));
      const out = { app: 'alexpremium018', version: 1, backend: A.name, exportedAt: nowISO() };
      TABLES.forEach((t, i) => { out[t] = lists[i]; });
      return out;
    },
    async importAll(data) {
      for (const t of TABLES) if (Array.isArray(data[t])) await A.replace(t, data[t]);
    },
    seedProducts() { return A.upsert('products', SEED.map(p => ({ ...p, variations: [...p.variations], updatedAt: nowISO() }))); },
    async resetLocal() {
      TABLES.forEach(t => localStorage.removeItem(KEYS[t]));
      localStorage.removeItem(KEYS.seeded);
      await DB.init();
    },
    async login(pw, remember) {
      const s = await A.login(pw);
      if (s) (remember ? localStorage : sessionStorage).setItem(KEYS.session, JSON.stringify(s));
      return !!s;
    },
    // Renova o login salvo (app do celular) antes de expirar; devolve true se há sessão válida
    async ensureSession() {
      const s = sessionRaw();
      if (!s) return false;
      if (s.refresh && A.refresh && (!s.exp || s.exp - 120000 < Date.now())) {
        const n = await A.refresh(s);
        if (!n) { DB.logout(); return false; }
        (localStorage.getItem(KEYS.session) ? localStorage : sessionStorage).setItem(KEYS.session, JSON.stringify(n));
        return true;
      }
      return !!sessionGet();
    },
    logout() { sessionStorage.removeItem(KEYS.session); localStorage.removeItem(KEYS.session); },
    isAuthed() { return !!sessionGet(); }
  };

  global.AP = { CONFIG, DB, U };
})(window);

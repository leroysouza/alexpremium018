/*!
 * Alex Premium 018 — admin.js (painel de gerenciamento)
 */
(function () {
  'use strict';
  const { CONFIG, DB, U } = window.AP;
  const ST = U.STATUSES;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const S = {
    products: [], orders: [], events: [], coupons: [], reviews: [],
    tab: 'dashboard',
    view: localStorage.getItem('ap018_order_view') || 'kanban',
    oq: '', ostatus: '', pq: '', pcat: '', cq: '', cseg: '',
    charts: {}
  };
  const stClass = s => 'st st-' + String(s).split(' ')[0];
  const tot = o => Number(o.total ?? o.subtotal) || 0;
  const isPaid = o => o.status === 'Pago' || o.status === 'Enviado';
  const isValid = o => o.status !== 'Cancelado';
  const fmtDate = iso => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

  let toastT;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), 2800);
  }

  document.addEventListener('error', e => {
    const el = e.target;
    if (el.tagName === 'IMG' && el.dataset.fallback) {
      const fb = el.dataset.fallback;
      delete el.dataset.fallback;
      el.src = fb;
    }
  }, true);
  const imgTag = (p, cls) => `<img src="${U.esc(U.img(p))}" data-fallback="${U.esc(U.placeholder(p))}" alt="" loading="lazy" class="${cls}">`;

  function handleError(e, msg) {
    console.error(e);
    if (e && e.auth) { DB.logout(); toast('Sessão expirada. Entre novamente.'); setTimeout(() => location.reload(), 1200); return; }
    toast(msg || 'Erro ao salvar. Verifique a conexão.');
  }

  /* ================== LOGIN ================== */
  async function onLogin(e) {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    const ok = await DB.login($('#loginPass').value);
    btn.disabled = false;
    if (!ok) { $('#loginError').classList.remove('hidden'); $('#loginPass').select(); return; }
    start();
  }

  async function start() {
    $('#loginView').classList.add('hidden');
    $('#appView').classList.remove('hidden');
    $('#backendName').textContent = DB.backend;
    await DB.init();
    await refresh();
    setInterval(() => refresh(true), 30000);
  }

  /* ---------- Alerta de pedido novo ---------- */
  let knownOrders = null;
  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.18].forEach((t, i) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = i ? 1046 : 784;
        g.gain.setValueAtTime(0.2, ctx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.25);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.26);
      });
    } catch (e) { /* áudio indisponível */ }
  }
  function alertNewOrders(orders) {
    const ids = new Set(orders.map(o => o.id));
    let alerted = false;
    if (knownOrders) {
      const fresh = orders.filter(o => !knownOrders.has(o.id) && o.status === 'Novo');
      if (fresh.length) {
        const o = fresh[0];
        const text = fresh.length > 1 ? `${fresh.length} pedidos novos` : `Pedido #${o.id} · ${o.customer?.name || ''} · ${U.money(tot(o))}`;
        toast('🔔 ' + text);
        beep();
        alerted = true;
        if ('Notification' in window && Notification.permission === 'granted') {
          try { new Notification('Alex Premium 018 · novo pedido', { body: text, tag: 'ap018-order' }); } catch (e) { /* sem suporte */ }
        }
      }
    }
    knownOrders = ids;
    return alerted;
  }
  function updateBell() {
    const b = $('#bellBtn');
    if (!b) return;
    const on = 'Notification' in window && Notification.permission === 'granted';
    b.textContent = on ? '🔔' : '🔕';
    b.title = on ? 'Avisos de pedido novo ativados' : 'Ativar avisos de pedido novo';
  }

  async function refresh(silent) {
    try {
      const [products, orders, events, coupons, reviews, couriers, routes, fiado] = await Promise.all([DB.getProducts(), DB.getOrders(), DB.getEvents(), DB.getCoupons().catch(() => []), DB.getReviews(true).catch(() => []), DB.getCouriers().catch(() => []), DB.getRoutes().catch(() => []), DB.getFiado().catch(e => { S.fiadoErr = String(e && e.message || e); return null; })]);
      S.products = products; S.fiadoOrders = orders.filter(o => o.fiadoId); S.orders = orders.filter(o => !o.fiadoId); S.events = events; S.coupons = coupons; S.reviews = reviews; S.couriers = couriers; S.routes = routes;
      if (fiado) { S.fiado = fiado; S.fiadoErr = ''; } else if (!S.fiado) S.fiado = [];
      const pend = reviews.filter(r => !r.approved).length;
      $('#revBadge').textContent = pend;
      $('#revBadge').classList.toggle('hidden', !pend);
      const n = S.orders.filter(o => o.status === 'Novo').length;
      const alerted = alertNewOrders(S.orders);
      document.title = (n ? `(${n}) ` : '') + 'Painel | Alex Premium 018';
      $('#newBadge').textContent = n;
      $('#newBadge').classList.toggle('hidden', !n);
      const opp = window.APOpps ? window.APOpps.count() : 0;
      $('#oppBadge').textContent = opp;
      $('#oppBadge').classList.toggle('hidden', !opp);
      if (window.APFiado && fiado) window.APFiado.sync();
      const fd = window.APFiado ? window.APFiado.count() : 0;
      $('#fiadoBadge').textContent = fd;
      $('#fiadoBadge').classList.toggle('hidden', !fd);
      renderTab();
      if (!silent && !alerted) toast('Dados atualizados');
    } catch (e) { handleError(e, 'Erro ao carregar dados.'); }
  }

  function setTab(tab) {
    S.tab = tab;
    $$('#tabs [data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    ['dashboard', 'orders', 'customers', 'products', 'coupons', 'reviews', 'opps', 'fiado', 'routes', 'couriers', 'market', 'backup'].forEach(t => $('#tab-' + t).classList.toggle('hidden', t !== tab));
    renderTab();
  }

  function renderTab() {
    ({ dashboard: renderDashboard, orders: renderOrders, products: renderProducts, backup: renderBackup, coupons: renderCoupons, reviews: renderReviews, customers: renderCustomers, market: () => window.APMarket && window.APMarket.render(), opps: () => window.APOpps && window.APOpps.render(), fiado: () => window.APFiado && window.APFiado.render(), routes: () => window.APRoutes && window.APRoutes.render(), couriers: () => window.APRoutes && window.APRoutes.renderCouriers() })[S.tab]();
  }

  /* ================== DASHBOARD ================== */
  function kpi(label, value, sub, icon) {
    return `<div class="kpi">
      <div class="flex items-center justify-between"><p class="text-xs font-semibold text-slate-500">${label}</p><span>${icon}</span></div>
      <p class="text-2xl font-extrabold mt-1">${value}</p>
      <p class="text-xs text-slate-500 mt-1">${sub}</p>
    </div>`;
  }

  function chart(id, config) {
    if (!window.Chart) return;
    if (S.charts[id]) S.charts[id].destroy();
    S.charts[id] = new Chart($('#' + id), config);
  }

  function renderDashboard() {
    const paid = S.orders.filter(isPaid);
    const valid = S.orders.filter(isValid);
    const revenue = paid.reduce((s, o) => s + tot(o), 0);
    const profit = paid.reduce((s, o) => s + o.items.reduce((a, i) => a + (i.price - (i.cost || 0)) * i.qty, 0) - (Number(o.discount) || 0), 0);
    const open = S.orders.filter(o => o.status === 'Novo' || o.status === 'Aguardando Pagamento');
    const openValue = open.reduce((s, o) => s + tot(o), 0);
    const now = new Date();
    const today = valid.filter(o => sameDay(new Date(o.createdAt), now));
    const ticket = paid.length ? revenue / paid.length : 0;
    const clicks = S.events.filter(e => e.type === 'click').length;
    const views = S.events.filter(e => e.type === 'view').length;
    const conv = clicks ? (valid.length / clicks) * 100 : 0;

    $('#kpis').innerHTML = [
      kpi('Faturamento', U.money(revenue), `Lucro est. ${U.money(profit)} · ${U.money(openValue)} em aberto`, '💰'),
      kpi('Pedidos hoje', today.length, `${U.money(today.reduce((s, o) => s + tot(o), 0))} · ${open.length} aguardando ação`, '🧾'),
      kpi('Ticket médio', U.money(ticket), `${paid.length} pedido(s) pago(s)`, '🎯'),
      kpi('Conversão clique→pedido', conv.toFixed(1).replace('.', ',') + '%', `${valid.length} pedidos · ${clicks} cliques · ${views} visualiz.`, '📈')
    ].join('');

    // Vendas por categoria
    const byCat = Object.fromEntries(U.CATEGORIES.map(c => [c, 0]));
    paid.forEach(o => o.items.forEach(i => {
      const cat = i.category || (S.products.find(p => p.id === i.productId) || {}).category || 'Outros';
      byCat[cat] = (byCat[cat] || 0) + i.price * i.qty;
    }));
    chart('chartCat', {
      type: 'bar',
      data: { labels: Object.keys(byCat), datasets: [{ label: 'Faturamento', data: Object.values(byCat), backgroundColor: ['#0F172A', '#D4AF37', '#334155', '#B8962E', '#64748B'], borderRadius: 8, maxBarThickness: 56 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => U.money(c.raw) } } },
        scales: { y: { beginAtZero: true, ticks: { callback: v => 'R$ ' + v } }, x: { grid: { display: false } } }
      }
    });

    // Últimos 7 dias
    const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (6 - i)); return d; });
    const daySum = days.map(d => valid.filter(o => sameDay(new Date(o.createdAt), d)).reduce((s, o) => s + tot(o), 0));
    chart('chartDays', {
      type: 'line',
      data: { labels: days.map(d => d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit' })), datasets: [{ data: daySum, borderColor: '#D4AF37', backgroundColor: 'rgba(212,175,55,.15)', fill: true, tension: .35, pointBackgroundColor: '#0F172A' }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => U.money(c.raw) } } }, scales: { y: { beginAtZero: true }, x: { grid: { display: false } } } }
    });

    // Status
    chart('chartStatus', {
      type: 'doughnut',
      data: { labels: ST, datasets: [{ data: ST.map(s => S.orders.filter(o => o.status === s).length), backgroundColor: ['#3B82F6', '#F59E0B', '#16A34A', '#7C3AED', '#DC2626'], borderWidth: 0 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '65%', plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 } } } } }
    });

    // Estoque baixo
    const low = S.products.filter(p => p.active !== false && Number(p.stock) <= CONFIG.LOW_STOCK).sort((a, b) => a.stock - b.stock);
    $('#lowStock').innerHTML = low.length ? low.map(p => `<div class="flex items-center gap-3">
      <div class="w-10 h-10 rounded-lg overflow-hidden bg-slate-100 shrink-0">${imgTag(p, 'w-full h-full object-cover')}</div>
      <p class="flex-1 text-sm font-semibold truncate">${U.esc(p.name)}</p>
      <span class="st ${p.stock <= 0 ? 'st-Cancelado' : 'st-Aguardando'}">${p.stock <= 0 ? 'Esgotado' : p.stock + ' un.'}</span>
      <button class="btn-ghost h-8 px-2 text-xs" data-edit="${U.esc(p.id)}">Repor</button>
    </div>`).join('') : '<p class="text-sm text-slate-500">Nenhum produto com estoque baixo. ✅</p>';

    // Desempenho
    const count = (type, id) => S.events.filter(e => e.type === type && e.productId === id).length;
    const perf = S.products.map(p => {
      const v = count('view', p.id), c = count('click', p.id);
      return { p, v, c, a: count('cart', p.id), ctr: v ? (c / v) * 100 : 0 };
    }).sort((a, b) => b.c - a.c || (b.p.sold || 0) - (a.p.sold || 0));
    $('#perfTable').innerHTML = perf.map(r => `<tr class="border-b border-slate-100">
      <td class="py-2 pr-3 font-semibold">${U.esc(r.p.name)}${r.p.active === false ? ' <span class="st st-Cancelado">pausado</span>' : ''}</td>
      <td class="py-2 px-2 text-right">${r.v}</td>
      <td class="py-2 px-2 text-right">${r.c}</td>
      <td class="py-2 px-2 text-right">${r.a}</td>
      <td class="py-2 px-2 text-right">${r.p.sold || 0}</td>
      <td class="py-2 px-2 text-right">${r.ctr.toFixed(0)}%</td>
      <td class="py-2 pl-2 text-right ${r.p.stock <= CONFIG.LOW_STOCK ? 'text-red-600 font-bold' : ''}">${r.p.stock}</td>
    </tr>`).join('');
  }

  /* ================== PEDIDOS ================== */
  function followUp(o) {
    const first = String(o.customer?.name || '').trim().split(' ')[0] || 'tudo bem';
    const total = U.money(tot(o));
    const items = o.items.map(i => `• ${i.qty}x ${i.name}${i.variation ? ` (${i.variation})` : ''}`).join('\n');
    const T = {
      'Novo': `Olá, ${first}! 👋 Aqui é da *${CONFIG.STORE_NAME}*.\nRecebemos seu pedido *#${o.id}*:\n${items}\n\nTotal: *${total}*${o.delivery !== 'Retirada' ? ' + frete' : ''}\nPosso confirmar os dados para seguirmos? 😊`,
      'Aguardando Pagamento': `Oi, ${first}! Seu pedido *#${o.id}* está separado e aguardando pagamento 💛\nValor: *${total}*\n${o.payment === 'Pix' ? `Chave Pix: *${CONFIG.PIX_KEY}*\n` : ''}Assim que pagar, envie o comprovante por aqui que já liberamos ${o.delivery === 'Retirada' ? 'a retirada' : 'o envio'}. 🚀`,
      'Pago': `Pagamento do pedido *#${o.id}* confirmado ✅\nObrigado, ${first}! ${o.delivery === 'Retirada' ? 'Já pode combinar o horário da retirada com a gente.' : 'Seu pedido será enviado em breve.'}`,
      'Enviado': `${first}, seu pedido *#${o.id}* foi enviado! 📦${o.tracking ? `\nRastreio: *${o.tracking}*` : ''}\nQuando chegar, conta pra gente o que achou! ⭐\nInstagram: @${CONFIG.INSTAGRAM}`,
      'Cancelado': `Oi, ${first}! Vimos que o pedido *#${o.id}* não foi concluído. Ainda tem interesse? Posso reservar os itens novamente pra você 😉`
    };
    return T[o.status] || T['Novo'];
  }
  const waLink = o => `https://wa.me/${U.waPhone(o.customer?.phone)}?text=${encodeURIComponent(followUp(o))}`;
  const waLabel = s => ({ 'Novo': 'Confirmar', 'Aguardando Pagamento': 'Cobrar', 'Pago': 'Agradecer', 'Enviado': 'Rastreio', 'Cancelado': 'Recuperar' }[s] || 'WhatsApp');

  function filteredOrders() {
    const q = S.oq.toLowerCase();
    return S.orders.filter(o => (!S.ostatus || o.status === S.ostatus) &&
      (!q || [o.id, o.customer?.name, o.customer?.phone, o.items.map(i => i.name).join(' ')].join(' ').toLowerCase().includes(q)));
  }

  function statusSelect(o) {
    return `<select class="field !h-9 !text-xs" data-status="${U.esc(o.id)}" aria-label="Status do pedido ${U.esc(o.id)}">
      ${ST.map(s => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}
    </select>`;
  }

  function orderCard(o) {
    return `<div class="order-card space-y-2" draggable="true" data-drag="${U.esc(o.id)}">
      <div class="flex items-center justify-between">
        <button class="font-extrabold hover:underline" data-order="${U.esc(o.id)}">#${U.esc(o.id)}</button>
        <span class="text-[11px] text-slate-500">${fmtDate(o.createdAt)}</span>
      </div>
      <p class="text-sm font-semibold truncate">${U.esc(o.customer?.name)}</p>
      <p class="text-xs text-slate-500 clamp-2">${o.items.map(i => `${i.qty}x ${U.esc(i.name)}`).join(', ')}</p>
      ${o.deliveryStatus || o.period ? `<p class="text-[11px] ${o.deliveryStatus === 'Entregue' ? 'text-green-700' : o.deliveryStatus ? 'text-red-600' : 'text-slate-500'}">${o.deliveryStatus ? (o.deliveryStatus === 'Entregue' ? '✅ ' : '⚠️ ') + U.esc(o.deliveryStatus) : '🕒 ' + U.esc(o.period)}</p>` : ''}
      <div class="flex items-center justify-between">
        <span class="font-extrabold">${U.money(tot(o))}${o.coupon ? ` <span class="st st-Pago">${U.esc(o.coupon)}</span>` : ''}${o.payStatus === 'paid' ? ' <span class="st st-Pago" title="Pago online">💳 online</span>' : ''}</span>
        <span class="text-[11px] text-slate-500">${U.esc(o.payment)} · ${U.esc(o.delivery)}</span>
      </div>
      ${statusSelect(o)}
      <div class="flex gap-2">
        <a href="${waLink(o)}" target="_blank" rel="noopener" class="btn-wa h-9 flex-1 text-xs">💬 ${waLabel(o.status)}</a>
        <button class="btn-ghost h-9 px-3 text-xs" data-order="${U.esc(o.id)}">Detalhes</button>
      </div>
    </div>`;
  }

  function renderOrders() {
    $$('[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === S.view));
    $('#orderStatusFilter').classList.toggle('hidden', S.view === 'kanban');
    const list = filteredOrders();
    const wrap = $('#ordersWrap');

    if (!S.orders.length) {
      wrap.innerHTML = `<div class="kpi text-center py-12"><p class="text-4xl mb-2">🧾</p><p class="font-semibold">Nenhum pedido ainda.</p><p class="text-sm text-slate-500 mt-1">Os pedidos finalizados na loja aparecem aqui com status “Novo”.</p></div>`;
      return;
    }

    if (S.view === 'kanban') {
      wrap.innerHTML = `<div class="flex gap-3 overflow-x-auto pb-3 no-scrollbar">
        ${ST.map(s => {
          const col = list.filter(o => o.status === s);
          return `<div class="kanban-col" data-col="${s}">
            <div class="flex items-center justify-between mb-2 px-1">
              <span class="${stClass(s)}">${s}</span>
              <span class="text-xs text-slate-500 font-semibold">${col.length} · ${U.money(col.reduce((a, o) => a + tot(o), 0))}</span>
            </div>
            <div class="space-y-2 min-h-[80px]">${col.map(orderCard).join('') || '<p class="text-xs text-slate-400 text-center py-6">Arraste pedidos para cá</p>'}</div>
          </div>`;
        }).join('')}
      </div>`;
      bindDnD();
    } else {
      wrap.innerHTML = `<div class="kpi !p-0 overflow-x-auto">
        <table class="w-full text-sm min-w-[860px]">
          <thead class="text-left text-xs text-slate-500 border-b border-slate-200">
            <tr><th class="p-3">Pedido</th><th class="p-3">Data</th><th class="p-3">Cliente</th><th class="p-3">Itens</th><th class="p-3 text-right">Total</th><th class="p-3">Status</th><th class="p-3"></th></tr>
          </thead>
          <tbody>
            ${list.map(o => `<tr class="border-b border-slate-100 align-middle">
              <td class="p-3"><button class="font-extrabold hover:underline" data-order="${U.esc(o.id)}">#${U.esc(o.id)}</button></td>
              <td class="p-3 text-xs text-slate-500 whitespace-nowrap">${fmtDate(o.createdAt)}</td>
              <td class="p-3"><p class="font-semibold">${U.esc(o.customer?.name)}</p><p class="text-xs text-slate-500">${U.esc(o.customer?.phone)}</p></td>
              <td class="p-3 text-xs text-slate-600 max-w-[220px]">${o.items.map(i => `${i.qty}x ${U.esc(i.name)}`).join(', ')}</td>
              <td class="p-3 text-right font-extrabold whitespace-nowrap">${U.money(tot(o))}</td>
              <td class="p-3 w-48">${statusSelect(o)}</td>
              <td class="p-3"><a href="${waLink(o)}" target="_blank" rel="noopener" class="btn-wa h-9 px-3 text-xs whitespace-nowrap">💬 ${waLabel(o.status)}</a></td>
            </tr>`).join('') || '<tr><td colspan="7" class="p-6 text-center text-slate-500">Nenhum pedido encontrado.</td></tr>'}
          </tbody>
        </table>
      </div>`;
    }
  }

  function bindDnD() {
    $$('[data-drag]').forEach(card => {
      card.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', card.dataset.drag); card.classList.add('dragging'); });
      card.addEventListener('dragend', () => card.classList.remove('dragging'));
    });
    $$('[data-col]').forEach(col => {
      col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('drag-over'); });
      col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
      col.addEventListener('drop', e => {
        e.preventDefault();
        col.classList.remove('drag-over');
        const id = e.dataTransfer.getData('text/plain');
        if (id) setStatus(id, col.dataset.col);
      });
    });
  }

  async function setStatus(id, status) {
    const o = S.orders.find(x => x.id === id);
    if (!o || o.status === status) return;
    const snapshot = JSON.parse(JSON.stringify(o));
    try {
      let shortages = [];
      if ((status === 'Pago' || status === 'Enviado') && !o.stockDeducted) {
        shortages = await DB.adjustStock(o.items, -1);
        o.stockDeducted = true;
      }
      if (status === 'Cancelado' && o.stockDeducted) {
        await DB.adjustStock(o.items, +1);
        o.stockDeducted = false;
      }
      o.status = status;
      o.history = (o.history || []).concat({ status, at: new Date().toISOString() });
      if (status === 'Pago' && !o.paidAt) o.paidAt = new Date().toISOString();
      await DB.saveOrder(o);
      toast(shortages.length ? `#${o.id} → ${status}. Atenção: estoque insuficiente de ${shortages.join(', ')}` : `#${o.id} → ${status}${o.stockDeducted && snapshot.stockDeducted !== o.stockDeducted ? ' · estoque baixado' : ''}`);
    } catch (e) {
      Object.assign(o, snapshot);
      handleError(e);
    }
    await refresh(true);
    if (!$('#orderModal').classList.contains('hidden')) openOrder(id);
  }

  function openOrder(id) {
    const o = S.orders.find(x => x.id === id);
    if (!o) return;
    $('#orderModalBody').innerHTML = `
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 class="text-xl font-extrabold">Pedido #${U.esc(o.id)}</h2>
          <p class="text-xs text-slate-500">${new Date(o.createdAt).toLocaleString('pt-BR')} · origem: ${U.esc(o.source || 'site')}</p>
        </div>
        <button class="w-10 h-10 rounded-full hover:bg-slate-100 text-2xl shrink-0" data-close aria-label="Fechar">×</button>
      </div>
      <div class="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div><p class="label">Cliente</p><p class="font-semibold">${U.esc(o.customer?.name)}</p></div>
        <div><p class="label">Pagamento / Entrega</p><p class="font-semibold">${U.esc(o.payment)} · ${U.esc(o.delivery)}</p></div>
        ${o.address ? `<div class="col-span-2"><p class="label">Endereço</p><p>${U.esc(o.address)}${o.cep ? ' · CEP ' + U.esc(o.cep) : ''}</p></div>` : ''}
        ${o.period ? `<div><p class="label">Período preferido</p><p>🕒 ${U.esc(o.period)}</p></div>` : ''}
        ${o.deliveryStatus ? `<div><p class="label">Entrega</p><p class="font-semibold ${o.deliveryStatus === 'Entregue' ? 'text-green-700' : 'text-red-600'}">${o.deliveryStatus === 'Entregue' ? '✅' : '⚠️'} ${U.esc(o.deliveryStatus)}${o.deliveredBy ? ' · ' + U.esc(o.deliveredBy) : ''}${o.deliveredAt ? ' · ' + new Date(o.deliveredAt).toLocaleString('pt-BR') : ''}</p>${o.collected ? `<p class="text-xs">Recebido pelo entregador: ${U.money(o.collected)}${o.collectedVia ? ' (' + U.esc(o.collectedVia) + ')' : ''}</p>` : ''}${o.deliveryNote ? `<p class="text-xs">${U.esc(o.deliveryNote)}</p>` : ''}</div>` : ''}
        ${o.note ? `<div class="col-span-2"><p class="label">Observação do cliente</p><p>${U.esc(o.note)}</p></div>` : ''}
      </div>
      <div class="mt-4 rounded-xl border border-slate-200 divide-y divide-slate-100">
        ${o.items.map(i => `<div class="flex items-center justify-between p-3 text-sm">
          <span>${i.qty}x ${U.esc(i.name)}${i.variation ? ` <span class="text-slate-500">(${U.esc(i.variation)})</span>` : ''}</span>
          <span class="font-semibold">${U.money(i.price * i.qty)}</span>
        </div>`).join('')}
        <div class="flex items-center justify-between p-3"><span>Subtotal</span><span>${U.money(o.subtotal)}</span></div>
        ${o.discount ? `<div class="flex items-center justify-between p-3 text-green-700"><span>Desconto (${U.esc(o.coupon)})</span><span>− ${U.money(o.discount)}</span></div>` : ''}
        <div class="flex items-center justify-between p-3 font-extrabold"><span>Total</span><span>${U.money(tot(o))}</span></div>
        ${o.payStatus === 'paid' ? `<div class="flex items-center justify-between p-3 text-sm text-green-700 bg-green-50"><span>💳 Pago online · ${U.esc(o.pay?.method === 'pix' ? 'Pix' : o.pay?.method === 'credit_card' ? `Cartão ${o.pay?.installments || 1}x` : (o.pay?.method || (o.pay?.provider === 'sumup' ? 'SumUp' : 'InfinitePay')))}</span><span>${o.pay?.receipt ? `<a class="underline" href="${U.esc(o.pay.receipt)}" target="_blank" rel="noopener">comprovante</a>` : U.money(o.pay?.paidAmount || tot(o))}</span></div>` : o.payStatus === 'pending' ? '<div class="p-3 text-xs text-amber-700 bg-amber-50">Link de pagamento online gerado, aguardando pagamento.</div>' : ''}
      </div>
      <form id="orderEdit" class="mt-4 grid grid-cols-2 gap-3">
        <div><label class="label" for="oePhone">WhatsApp do cliente</label><input id="oePhone" class="field" value="${U.esc(o.customer?.phone)}"></div>
        <div><label class="label" for="oeTrack">Código de rastreio</label><input id="oeTrack" class="field" value="${U.esc(o.tracking || '')}"></div>
        <div class="col-span-2"><label class="label" for="oeNote">Anotação interna</label><textarea id="oeNote" class="field" rows="2">${U.esc(o.adminNote || '')}</textarea></div>
        <div class="col-span-2 flex flex-wrap gap-2 items-center">
          <div class="flex-1 min-w-[180px]">${statusSelect(o)}</div>
          <button type="submit" class="btn-primary h-9 px-4 text-sm">Salvar dados</button>
        </div>
      </form>
      <p class="text-xs text-slate-500 mt-2">Estoque: ${o.stockDeducted ? '✅ baixado/reservado' : '⏳ será baixado ao marcar como Pago'}</p>
      <div class="mt-4 flex flex-wrap gap-2">
        <a href="${waLink(o)}" target="_blank" rel="noopener" class="btn-wa h-11 px-4 text-sm flex-1">💬 ${waLabel(o.status)} no WhatsApp</a>
        <button class="btn-ghost h-11 px-4 text-sm" data-copy="${U.esc(o.id)}">Copiar mensagem</button>
        <button class="btn-ghost h-11 px-4 text-sm !text-red-600" data-delorder="${U.esc(o.id)}">Excluir</button>
      </div>
      <details class="mt-4 text-xs text-slate-500">
        <summary class="cursor-pointer font-semibold">Histórico</summary>
        <ul class="mt-2 space-y-1">${(o.history || []).map(h => `<li>${new Date(h.at).toLocaleString('pt-BR')} — ${U.esc(h.status)}</li>`).join('')}</ul>
      </details>`;
    $('#orderModal').classList.remove('hidden');
    $('#orderEdit').addEventListener('submit', async e => {
      e.preventDefault();
      o.customer = { ...o.customer, phone: $('#oePhone').value.trim() };
      o.tracking = $('#oeTrack').value.trim();
      o.adminNote = $('#oeNote').value.trim();
      try { await DB.saveOrder(o); toast('Pedido atualizado'); await refresh(true); openOrder(o.id); }
      catch (err) { handleError(err); }
    });
  }

  /* ================== PRODUTOS ================== */
  function renderProducts() {
    const q = S.pq.toLowerCase();
    const list = S.products.filter(p => (!S.pcat || p.category === S.pcat) && (!q || [p.name, p.tag, p.category].join(' ').toLowerCase().includes(q)));
    $('#productsList').innerHTML = list.length ? list.map(p => {
      const m = U.margin(p);
      const low = p.stock <= CONFIG.LOW_STOCK;
      return `<div class="kpi !p-3 flex flex-wrap md:flex-nowrap items-center gap-3 ${p.active === false ? 'opacity-60' : ''}">
        <div class="w-14 h-14 rounded-xl overflow-hidden bg-slate-100 shrink-0">${imgTag(p, 'w-full h-full object-cover')}</div>
        <div class="flex-1 min-w-[160px]">
          <p class="font-semibold leading-tight">${U.esc(p.name)}</p>
          <p class="text-xs text-slate-500">${U.esc(p.category)}${p.tag ? ' · ' + U.esc(p.tag) : ''}${(p.variations || []).length ? ' · ' + p.variations.map(U.esc).join('/') : ''}</p>
        </div>
        <div class="text-sm w-36">
          <p class="font-extrabold">${U.money(p.price)} ${U.isOffer(p) ? `<span class="text-xs text-slate-400 line-through font-normal">${U.money(p.oldPrice)}</span>` : ''}</p>
          <p class="text-xs text-slate-500">Custo ${U.money(p.cost)} · <span class="${m < 20 ? 'text-red-600' : 'text-green-700'} font-semibold">${m.toFixed(0)}%</span></p>
        </div>
        <div class="flex items-center border border-slate-200 rounded-xl">
          <button class="w-8 h-9" data-stock="-1" data-id="${U.esc(p.id)}" aria-label="Diminuir estoque">−</button>
          <span class="w-10 text-center text-sm font-bold ${low ? 'text-red-600' : ''}">${p.stock}</span>
          <button class="w-8 h-9" data-stock="1" data-id="${U.esc(p.id)}" aria-label="Aumentar estoque">+</button>
        </div>
        <button class="switch ${p.active !== false ? 'on' : ''}" data-toggle="${U.esc(p.id)}" aria-label="${p.active !== false ? 'Pausar' : 'Ativar'} produto" title="${p.active !== false ? 'Ativo' : 'Pausado'}"></button>
        <div class="flex gap-1">
          <button class="btn-ghost h-9 px-2 text-xs" data-edit="${U.esc(p.id)}">Editar</button>
          <button class="btn-ghost h-9 px-2 text-xs" data-dup="${U.esc(p.id)}">Duplicar</button>
          <button class="btn-ghost h-9 px-2 text-xs !text-red-600" data-del="${U.esc(p.id)}" aria-label="Excluir">🗑</button>
        </div>
      </div>`;
    }).join('') : '<div class="kpi text-center py-10 text-slate-500">Nenhum produto. Clique em “+ Novo produto” ou carregue os produtos demo na aba Backup.</div>';
  }

  async function saveProductSafe(p, msg) {
    try { await DB.saveProduct(p); toast(msg); await refresh(true); return true; }
    catch (e) {
      if (e && e.name === 'QuotaExceededError') toast('Armazenamento do navegador cheio. Use URL de imagem ou um backend.');
      else handleError(e);
      return false;
    }
  }

  function openProductForm(p) {
    const f = $('#productForm');
    const el = f.elements;
    f.reset();
    $('#productFormTitle').textContent = p ? 'Editar produto' : 'Novo produto';
    el.id.value = p?.id || '';
    el.pname.value = p?.name || '';
    el.category.value = p?.category || U.CATEGORIES[0];
    el.tag.value = p?.tag || '';
    el.price.value = p ? String(p.price).replace('.', ',') : '';
    el.oldPrice.value = p && p.oldPrice ? String(p.oldPrice).replace('.', ',') : '';
    el.cost.value = p && p.cost ? String(p.cost).replace('.', ',') : '';
    el.stock.value = p ? p.stock : 0;
    el.variations.value = (p?.variations || []).join(', ');
    el.sizes.value = (p?.sizes || []).join(', ');
    el.image.value = p?.image || '';
    el.images.value = (p?.images || []).join('\n');
    el.description.value = p?.description || '';
    el.brand.value = p?.brand || '';
    el.specs.value = p?.specs || '';
    el.sizeChart.value = p?.sizeChart || '';
    el.active.checked = p ? p.active !== false : true;
    el.bestSeller.checked = !!p?.bestSeller;
    updateMargin();
    updatePreview();
    $('#productModal').classList.remove('hidden');
    el.pname.focus();
  }

  function formProduct() {
    const el = $('#productForm').elements;
    return {
      name: el.pname.value.trim(),
      category: el.category.value,
      price: U.num(el.price.value),
      oldPrice: U.num(el.oldPrice.value),
      cost: U.num(el.cost.value),
      image: el.image.value.trim()
    };
  }

  function updateMargin() {
    const p = formProduct();
    $('#pfMargin').textContent = U.margin(p).toFixed(1).replace('.', ',') + '%';
    $('#pfProfit').textContent = U.money(p.price - p.cost);
  }

  function updatePreview() {
    const p = formProduct();
    const img = $('#pfPreview');
    img.dataset.fallback = U.placeholder(p);
    img.src = U.img(p);
  }

  async function onProductSubmit(e) {
    e.preventDefault();
    const el = e.target.elements;
    const base = formProduct();
    if (base.name.length < 2) { toast('Informe o nome do produto.'); return el.pname.focus(); }
    if (base.price <= 0) { toast('Informe um preço válido.'); return el.price.focus(); }
    const existing = S.products.find(p => p.id === el.id.value);
    const p = {
      ...(existing || { id: U.uid('p'), sold: 0, createdAt: new Date().toISOString() }),
      ...base,
      tag: el.tag.value.trim(),
      stock: Math.max(0, parseInt(el.stock.value, 10) || 0),
      variations: el.variations.value.split(',').map(s => s.trim()).filter(Boolean),
      sizes: el.sizes.value.split(',').map(s => s.trim()).filter(Boolean),
      images: el.images.value.split('\n').map(s => s.trim()).filter(Boolean),
      description: el.description.value.trim(),
      brand: el.brand.value.trim(),
      specs: el.specs.value.trim(),
      sizeChart: el.sizeChart.value.trim(),
      active: el.active.checked,
      bestSeller: el.bestSeller.checked
    };
    if (await saveProductSafe(p, existing ? 'Produto atualizado' : 'Produto criado')) $('#productModal').classList.add('hidden');
  }

  function resizeImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          const max = 600;
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * scale);
          c.height = Math.round(img.height * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.8));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ================== CLIENTES ================== */
  const DAY = 86400000;
  function customers() {
    const map = new Map();
    S.orders.forEach(o => {
      const key = U.digits(o.customer?.phone) || String(o.customer?.name || '').toLowerCase();
      if (!key) return;
      const c = map.get(key) || { key, name: o.customer?.name || '', phone: o.customer?.phone || '', orders: 0, spent: 0, last: new Date(0), first: new Date(8.64e15), delivery: '', address: '', products: [] };
      const d = new Date(o.createdAt);
      if (isValid(o)) { c.orders++; c.spent += isPaid(o) ? tot(o) : 0; }
      if (d > c.last) { c.last = d; c.name = o.customer?.name || c.name; c.delivery = o.delivery; c.address = o.address || c.address; }
      if (d < c.first) c.first = d;
      o.items.forEach(i => { if (!c.products.includes(i.name)) c.products.push(i.name); });
      map.set(key, c);
    });
    const now = Date.now();
    return [...map.values()].map(c => {
      const days = Math.floor((now - c.last) / DAY);
      c.days = days;
      c.seg = c.spent >= 500 ? 'VIP' : days > 60 ? 'Inativo' : c.orders >= 2 ? 'Recorrente' : c.orders === 1 ? 'Novo' : 'Sem compra';
      c.spent = Math.round(c.spent * 100) / 100;
      return c;
    }).sort((a, b) => b.last - a.last);
  }
  const SEG_CLASS = { VIP: 'st-Enviado', Recorrente: 'st-Pago', Novo: 'st-Novo', Inativo: 'st-Aguardando', 'Sem compra': 'st-Cancelado' };
  function reactivation(c) {
    const first = String(c.name).trim().split(' ')[0] || 'tudo bem';
    const last = c.products[c.products.length - 1];
    const T = {
      VIP: `Oi, ${first}! 💛 Você é cliente VIP da *${CONFIG.STORE_NAME}*. Chegaram novidades e separei uma condição especial pra você. Quer ver?`,
      Inativo: `Oi, ${first}! Saudades por aqui 😊 Faz um tempinho desde sua última compra${last ? ` (${last})` : ''}. Temos novidades e ofertas na loja: posso te mandar?`,
      Recorrente: `Oi, ${first}! Obrigado por comprar sempre com a *${CONFIG.STORE_NAME}* 🙌 Chegaram produtos novos que combinam com o que você já levou. Quer dar uma olhada?`,
      Novo: `Oi, ${first}! Tudo certo com seu${last ? ` ${last}` : ' pedido'}? 😊 Se puder, conta pra gente o que achou. Sua opinião ajuda muito!`,
      'Sem compra': `Oi, ${first}! Vi que seu pedido não foi concluído. Posso te ajudar a finalizar? 😉`
    };
    return T[c.seg];
  }
  function renderCustomers() {
    const all = customers();
    const q = S.cq.toLowerCase();
    const list = all.filter(c => (!S.cseg || c.seg === S.cseg) && (!q || `${c.name} ${c.phone}`.toLowerCase().includes(q)));
    const count = seg => all.filter(c => c.seg === seg).length;
    $('#customerKpis').innerHTML = [
      ['Clientes', all.length, '👥'],
      ['Recorrentes', count('Recorrente') + count('VIP'), '🔁'],
      ['Inativos +60 dias', count('Inativo'), '💤'],
      ['Gasto médio', U.money(all.length ? all.reduce((s, c) => s + c.spent, 0) / all.length : 0), '💳']
    ].map(([l, v, i]) => `<div class="kpi"><div class="flex justify-between"><p class="text-xs font-semibold text-slate-500">${l}</p><span>${i}</span></div><p class="text-2xl font-extrabold mt-1">${v}</p></div>`).join('');
    $('#customersList').innerHTML = list.length ? list.map(c => `<div class="kpi !p-3 flex flex-wrap md:flex-nowrap items-center gap-3">
      <div class="flex-1 min-w-[180px]">
        <p class="font-semibold">${U.esc(c.name)} <span class="st ${SEG_CLASS[c.seg]}">${c.seg}</span></p>
        <p class="text-xs text-slate-500">${U.esc(c.phone)} · ${c.delivery ? U.esc(c.delivery) : ''}${c.address ? ' · ' + U.esc(c.address) : ''}</p>
        <p class="text-xs text-slate-500 clamp-2">${c.products.map(U.esc).join(', ')}</p>
      </div>
      <div class="text-sm w-40">
        <p><b>${c.orders}</b> pedido(s) · <b>${U.money(c.spent)}</b></p>
        <p class="text-xs text-slate-500">última compra há ${c.days} dia(s)</p>
      </div>
      ${U.waPhone(c.phone).length >= 12 ? `<a class="btn-wa h-9 px-3 text-xs whitespace-nowrap" target="_blank" rel="noopener" href="https://wa.me/${U.waPhone(c.phone)}?text=${encodeURIComponent(reactivation(c))}">💬 ${c.seg === 'Novo' ? 'Pedir avaliação' : c.seg === 'Sem compra' ? 'Recuperar' : 'Oferecer novidade'}</a>` : ''}
    </div>`).join('') : '<div class="kpi text-center py-10 text-slate-500">Os clientes aparecem aqui conforme os pedidos chegam.</div>';
  }

  /* ================== AVALIAÇÕES ================== */
  function renderReviews() {
    const f = $('#revFilter').value, ty = $('#revType').value;
    const list = S.reviews.filter(r => (f === 'all' || (f === 'pending' ? !r.approved : r.approved)) && (!ty || (r.type || 'review') === ty));
    const orderOk = r => r.order && S.orders.some(o => o.id === r.order && (o.items || []).some(i => i.productId === r.productId));
    $('#reviewsList').innerHTML = list.length ? list.map(r => {
      const q = r.type === 'question';
      return `<div class="kpi !p-3 space-y-2">
        <div class="flex flex-wrap items-center gap-2 text-sm">
          <span class="st ${q ? 'st-Enviado' : 'st-Pago'}">${q ? 'Pergunta' : '★'.repeat(Number(r.rating) || 0)}</span>
          <b>${U.esc(r.name || 'Cliente')}</b>
          <span class="text-xs text-slate-500">${new Date(r.createdAt).toLocaleString('pt-BR')} · ${U.esc(r.productName || r.productId)}</span>
          ${r.order ? `<span class="text-xs ${orderOk(r) ? 'text-green-700' : 'text-red-600'}">pedido ${U.esc(r.order)} ${orderOk(r) ? '✓ confere' : '✗ não confere'}</span>` : ''}
          ${r.approved ? '<span class="text-xs text-green-700 font-semibold">publicada</span>' : ''}
        </div>
        ${r.text ? `<p class="text-sm whitespace-pre-line">${U.esc(r.text)}</p>` : ''}
        ${!q && r.recommend === false ? '<p class="text-xs text-red-600">Não recomenda</p>' : ''}
        <div class="flex gap-2 items-center">
          <input class="field !h-9 !text-sm flex-1" data-revanswer="${U.esc(r.id)}" value="${U.esc(r.answer || '')}" placeholder="${q ? 'Resposta (obrigatória para publicar)' : 'Resposta da loja (opcional)'}">
          <button class="btn-primary h-9 px-3 text-xs whitespace-nowrap" data-revok="${U.esc(r.id)}">${r.approved ? 'Salvar' : q ? 'Responder e publicar' : 'Aprovar'}</button>
          ${r.approved ? `<button class="btn-ghost h-9 px-3 text-xs" data-revhide="${U.esc(r.id)}">Ocultar</button>` : ''}
          <button class="btn-ghost h-9 px-2 text-xs !text-red-600" data-revdel="${U.esc(r.id)}" aria-label="Excluir">🗑</button>
        </div>
      </div>`;
    }).join('') : '<div class="kpi text-center py-8 text-slate-500">Nada por aqui.</div>';
  }

  async function reviewAction(t) {
    const ok = t.closest('[data-revok]'), hide = t.closest('[data-revhide]'), del = t.closest('[data-revdel]');
    const id = (ok || hide || del).dataset.revok || (ok || hide || del).dataset.revhide || (ok || hide || del).dataset.revdel;
    const r = S.reviews.find(x => x.id === id);
    if (!r) return;
    try {
      if (del) { if (!confirm('Excluir esta mensagem?')) return; await DB.deleteReview(id); toast('Excluída'); }
      else if (hide) { await DB.saveReview({ ...r, approved: false }); toast('Ocultada da loja'); }
      else {
        const answer = $(`[data-revanswer="${CSS.escape(id)}"]`).value.trim();
        if (r.type === 'question' && !answer) return toast('Escreva a resposta antes de publicar.');
        await DB.saveReview({ ...r, answer: answer || undefined, approved: true, answeredAt: answer ? new Date().toISOString() : r.answeredAt });
        toast('Publicada na loja');
      }
      await refresh(true);
    } catch (err) { handleError(err); }
  }

  /* ================== CUPONS ================== */
  function renderCoupons() {
    const used = code => S.orders.filter(o => (o.couponCode || o.coupon) === code && isValid(o));
    $('#couponsList').innerHTML = S.coupons.length ? S.coupons.slice().sort((a, b) => a.id.localeCompare(b.id)).map(c => {
      const u = used(c.id);
      const expired = c.expires && new Date(c.expires + 'T23:59:59') < new Date();
      return `<div class="kpi !p-3 flex flex-wrap items-center gap-3 ${c.active === false || expired ? 'opacity-60' : ''}">
        <span class="font-black tracking-wider text-lg">${U.esc(c.id)}</span>
        <span class="st st-Pago">${c.type === 'fixed' ? U.money(c.value) : String(c.value).replace('.', ',') + '%'} off</span>
        <span class="text-xs text-slate-500 flex-1">${c.minOrder ? 'mín. ' + U.money(c.minOrder) + ' · ' : ''}${c.expires ? (expired ? 'expirou em ' : 'até ') + new Date(c.expires + 'T12:00:00').toLocaleDateString('pt-BR') + ' · ' : ''}${u.length} uso(s) · ${U.money(u.reduce((s, o) => s + (Number(o.couponDiscount ?? o.discount) || 0), 0))} em descontos</span>
        <button class="btn-ghost h-8 px-2 text-xs" data-cpcopy="${U.esc(c.id)}">🔗 Link</button>
        <button class="switch ${c.active !== false ? 'on' : ''}" data-cptoggle="${U.esc(c.id)}" aria-label="Ativar ou pausar cupom"></button>
        <button class="btn-ghost h-8 px-2 text-xs !text-red-600" data-cpdel="${U.esc(c.id)}" aria-label="Excluir cupom">🗑</button>
      </div>`;
    }).join('') : '<div class="kpi text-center py-8 text-slate-500">Nenhum cupom ainda. Crie o primeiro acima.</div>';
  }

  async function onCouponSubmit(e) {
    e.preventDefault();
    const f = e.target.elements;
    const id = f.code.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const value = U.num(f.value.value);
    if (id.length < 3) { toast('Código com pelo menos 3 letras/números.'); return f.code.focus(); }
    if (value <= 0 || (f.type.value === 'pct' && value >= 100)) { toast('Valor de desconto inválido.'); return f.value.focus(); }
    const c = { id, type: f.type.value, value, minOrder: U.num(f.minOrder.value), expires: f.expires.value || '', active: true, createdAt: new Date().toISOString() };
    try { await DB.saveCoupon(c); e.target.reset(); toast(`Cupom ${id} salvo`); await refresh(true); }
    catch (err) { handleError(err, 'Erro ao salvar o cupom.'); }
  }

  /* ================== BACKUP ================== */
  const PCOLS = ['id', 'name', 'category', 'tag', 'price', 'oldPrice', 'cost', 'stock', 'sold', 'variations', 'sizes', 'active', 'bestSeller', 'image', 'images', 'description', 'brand', 'specs', 'sizeChart', 'createdAt'];
  const OCOLS = ['id', 'createdAt', 'status', 'customer', 'phone', 'payment', 'delivery', 'cep', 'address', 'items', 'subtotal', 'coupon', 'discount', 'total', 'note', 'tracking', 'adminNote', 'stockDeducted'];
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

  function renderBackup() {
    $('#backendInfo').textContent = `Backend ativo: ${DB.backend}. ${DB.backend === 'local' ? 'Modo demo: os dados ficam apenas neste navegador. Para receber pedidos de clientes reais, configure Supabase ou PHP no db.js.' : 'Dados sincronizados no servidor.'}`;
    $('#resetBtn').classList.toggle('hidden', DB.backend !== 'local');
  }

  async function onExport(kind) {
    try {
      if (kind === 'json') {
        U.download(`ap018-backup-${stamp()}.json`, JSON.stringify(await DB.exportAll(), null, 2));
      } else if (kind === 'products') {
        const rows = S.products.map(p => ({ ...p, variations: (p.variations || []).join('|'), sizes: (p.sizes || []).join('|'), images: (p.images || []).join('|') }));
        U.download(`ap018-produtos-${stamp()}.csv`, U.toCSV(rows, PCOLS), 'text/csv');
      } else {
        const rows = S.orders.map(o => ({
          ...o, customer: o.customer?.name, phone: o.customer?.phone,
          items: o.items.map(i => `${i.qty}x ${i.name}${i.variation ? ` (${i.variation})` : ''} @ ${i.price}`).join(' | ')
        }));
        U.download(`ap018-pedidos-${stamp()}.csv`, U.toCSV(rows, OCOLS), 'text/csv');
      }
      toast('Arquivo exportado');
    } catch (e) { handleError(e, 'Erro ao exportar.'); }
  }

  async function onImportJson(file) {
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.products)) throw new Error('Arquivo inválido');
      if (!confirm(`Substituir TODOS os dados por este backup?\n${data.products.length} produtos · ${(data.orders || []).length} pedidos · ${(data.events || []).length} eventos`)) return;
      await DB.importAll(data);
      toast('Backup importado');
      await refresh(true);
    } catch (e) { handleError(e, 'JSON inválido ou erro ao importar.'); }
  }

  async function onImportCsv(file) {
    try {
      const rows = U.parseCSV(await file.text());
      const bool = v => /^(true|1|sim|s|yes)$/i.test(String(v).trim());
      const list = rows.filter(r => r.name).map(r => {
        const existing = S.products.find(p => p.id === r.id);
        return {
          ...(existing || {}),
          id: r.id || U.uid('p'),
          name: r.name.trim(),
          category: r.category || 'Acessórios',
          tag: r.tag || '',
          price: U.num(r.price),
          oldPrice: U.num(r.oldPrice),
          cost: U.num(r.cost),
          stock: parseInt(r.stock, 10) || 0,
          sold: parseInt(r.sold, 10) || existing?.sold || 0,
          variations: String(r.variations || '').split(/[|,]/).map(s => s.trim()).filter(Boolean),
          sizes: String(r.sizes || '').split(/[|,]/).map(s => s.trim()).filter(Boolean),
          brand: r.brand || existing?.brand || '',
          specs: r.specs || existing?.specs || '',
          sizeChart: r.sizeChart || existing?.sizeChart || '',
          active: r.active === undefined || r.active === '' ? true : bool(r.active),
          bestSeller: bool(r.bestSeller),
          image: r.image || '',
          images: String(r.images || '').split('|').map(s => s.trim()).filter(Boolean),
          description: r.description || '',
          createdAt: r.createdAt || existing?.createdAt || new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
      });
      if (!list.length) throw new Error('CSV sem produtos');
      await DB.upsertProducts(list);
      toast(`${list.length} produto(s) importado(s)`);
      await refresh(true);
    } catch (e) { handleError(e, 'CSV inválido. Use o modelo exportado.'); }
  }

  /* ================== EVENTOS ================== */
  function bind() {
    $('#loginForm').addEventListener('submit', onLogin);
    $('#logoutBtn').addEventListener('click', () => { DB.logout(); location.reload(); });
    $('#refreshBtn').addEventListener('click', () => refresh());
    $('#bellBtn').addEventListener('click', async () => {
      if (!('Notification' in window)) return toast('Este navegador não suporta notificações.');
      const r = await Notification.requestPermission();
      updateBell();
      beep();
      toast(r === 'granted' ? 'Avisos ativados: deixe o painel aberto em uma aba.' : 'Notificações bloqueadas no navegador.');
    });
    updateBell();
    $('#customerSearch').addEventListener('input', e => { S.cq = e.target.value.trim(); renderCustomers(); });
    $('#customerSeg').addEventListener('change', e => { S.cseg = e.target.value; renderCustomers(); });
    $('#customersCsv').addEventListener('click', () => {
      const rows = customers().map(c => ({ ...c, segment: c.seg, lastAt: c.last.toISOString().slice(0, 10), products: c.products.join(' | ') }));
      U.download(`ap018-clientes-${stamp()}.csv`, U.toCSV(rows, ['name', 'phone', 'segment', 'orders', 'spent', 'lastAt', 'delivery', 'address', 'products']), 'text/csv');
    });
    $('#tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });

    $('#orderStatusFilter').innerHTML += ST.map(s => `<option>${s}</option>`).join('');
    $('#productCatFilter').innerHTML += U.CATEGORIES.map(c => `<option>${U.esc(c)}</option>`).join('');
    $('#pfCat').innerHTML = U.CATEGORIES.map(c => `<option>${U.esc(c)}</option>`).join('');

    $('#orderSearch').addEventListener('input', e => { S.oq = e.target.value.trim(); renderOrders(); });
    $('#orderStatusFilter').addEventListener('change', e => { S.ostatus = e.target.value; renderOrders(); });
    $('#productSearch').addEventListener('input', e => { S.pq = e.target.value.trim(); renderProducts(); });
    $('#productCatFilter').addEventListener('change', e => { S.pcat = e.target.value; renderProducts(); });
    $('#revFilter').addEventListener('change', renderReviews);
    $('#revType').addEventListener('change', renderReviews);
    $('#newProductBtn').addEventListener('click', () => openProductForm(null));

    document.addEventListener('change', e => {
      const sel = e.target.closest('[data-status]');
      if (sel) setStatus(sel.dataset.status, sel.value);
    });

    document.addEventListener('click', async e => {
      const t = e.target;
      const v = t.closest('[data-view]');
      if (v) { S.view = v.dataset.view; localStorage.setItem('ap018_order_view', S.view); return renderOrders(); }

      const ord = t.closest('[data-order]');
      if (ord) return openOrder(ord.dataset.order);

      const cp = t.closest('[data-copy]');
      if (cp) {
        const o = S.orders.find(x => x.id === cp.dataset.copy);
        try { await navigator.clipboard.writeText(followUp(o)); toast('Mensagem copiada'); } catch (err) { toast('Não foi possível copiar.'); }
        return;
      }

      const dor = t.closest('[data-delorder]');
      if (dor) {
        const o = S.orders.find(x => x.id === dor.dataset.delorder);
        if (!o || !confirm(`Excluir o pedido #${o.id}?${o.stockDeducted ? '\nO estoque baixado será devolvido.' : ''}`)) return;
        try {
          if (o.stockDeducted) await DB.adjustStock(o.items, +1);
          await DB.deleteOrder(o.id);
          $('#orderModal').classList.add('hidden');
          toast('Pedido excluído');
          await refresh(true);
        } catch (err) { handleError(err); }
        return;
      }

      const ed = t.closest('[data-edit]');
      if (ed) return openProductForm(S.products.find(p => p.id === ed.dataset.edit));

      const dup = t.closest('[data-dup]');
      if (dup) {
        const p = S.products.find(x => x.id === dup.dataset.dup);
        const copy = { ...JSON.parse(JSON.stringify(p)), id: U.uid('p'), name: p.name + ' (cópia)', sold: 0, active: false, createdAt: new Date().toISOString() };
        return saveProductSafe(copy, 'Produto duplicado (pausado)');
      }

      const del = t.closest('[data-del]');
      if (del) {
        const p = S.products.find(x => x.id === del.dataset.del);
        if (!p || !confirm(`Excluir “${p.name}”?`)) return;
        try { await DB.deleteProduct(p.id); toast('Produto excluído'); await refresh(true); } catch (err) { handleError(err); }
        return;
      }

      const tg = t.closest('[data-toggle]');
      if (tg) {
        const p = S.products.find(x => x.id === tg.dataset.toggle);
        return saveProductSafe({ ...p, active: p.active === false }, p.active === false ? 'Produto ativado' : 'Produto pausado');
      }

      const stk = t.closest('[data-stock]');
      if (stk) {
        const p = S.products.find(x => x.id === stk.dataset.id);
        return saveProductSafe({ ...p, stock: Math.max(0, (Number(p.stock) || 0) + Number(stk.dataset.stock)) }, `Estoque: ${Math.max(0, (Number(p.stock) || 0) + Number(stk.dataset.stock))}`);
      }

      if (t.closest('[data-revok], [data-revhide], [data-revdel]')) return reviewAction(t);

      const cpt = t.closest('[data-cptoggle]');
      if (cpt) {
        const c = S.coupons.find(x => x.id === cpt.dataset.cptoggle);
        try { await DB.saveCoupon({ ...c, active: c.active === false }); await refresh(true); } catch (err) { handleError(err); }
        return;
      }
      const cpd = t.closest('[data-cpdel]');
      if (cpd) {
        if (!confirm(`Excluir o cupom ${cpd.dataset.cpdel}?`)) return;
        try { await DB.deleteCoupon(cpd.dataset.cpdel); toast('Cupom excluído'); await refresh(true); } catch (err) { handleError(err); }
        return;
      }
      const cpc = t.closest('[data-cpcopy]');
      if (cpc) {
        const url = new URL('index.html?cupom=' + encodeURIComponent(cpc.dataset.cpcopy), location.href).href;
        try { await navigator.clipboard.writeText(url); toast('Link da loja com cupom copiado'); } catch (err) { toast(url); }
        return;
      }

      const ex = t.closest('[data-export]');
      if (ex) return onExport(ex.dataset.export);

      if (t.closest('[data-close]')) t.closest('.fixed').classList.add('hidden');
    });

    $('#couponForm').addEventListener('submit', onCouponSubmit);

    const pf = $('#productForm');
    pf.addEventListener('submit', onProductSubmit);
    ['price', 'cost'].forEach(n => pf.elements[n].addEventListener('input', updateMargin));
    pf.elements.image.addEventListener('change', updatePreview);
    pf.elements.pname.addEventListener('change', updatePreview);
    pf.elements.category.addEventListener('change', updatePreview);
    $('#pfApplyMargin').addEventListener('click', () => {
      const m = U.num($('#pfTargetMargin').value);
      const cost = U.num(pf.elements.cost.value);
      if (!cost || m <= 0 || m >= 100) return toast('Informe custo e margem entre 1 e 99%.');
      pf.elements.price.value = (Math.ceil((cost / (1 - m / 100)) * 10) / 10 - 0.01).toFixed(2).replace('.', ',');
      updateMargin();
    });
    $('#pfFiles').addEventListener('change', async e => {
      const files = [...e.target.files].slice(0, 6);
      try {
        const urls = await Promise.all(files.map(resizeImage));
        const cur = pf.elements.images.value.trim();
        pf.elements.images.value = [cur, ...urls].filter(Boolean).join('\n');
        toast(`${urls.length} foto(s) adicionada(s)`);
      } catch (err) { toast('Não foi possível ler as imagens.'); }
      e.target.value = '';
    });
    $('#pfFile').addEventListener('change', async e => {
      const file = e.target.files[0];
      if (!file) return;
      try { pf.elements.image.value = await resizeImage(file); updatePreview(); toast('Imagem carregada'); }
      catch (err) { toast('Não foi possível ler a imagem.'); }
      e.target.value = '';
    });

    $('#importJson').addEventListener('change', e => { if (e.target.files[0]) onImportJson(e.target.files[0]); e.target.value = ''; });
    $('#importCsv').addEventListener('change', e => { if (e.target.files[0]) onImportCsv(e.target.files[0]); e.target.value = ''; });
    $('#seedBtn').addEventListener('click', async () => {
      try { await DB.seedProducts(); toast('Produtos demo carregados'); await refresh(true); } catch (err) { handleError(err); }
    });
    $('#resetBtn').addEventListener('click', async () => {
      if (!confirm('Apagar TODOS os produtos, pedidos e métricas deste navegador e restaurar a demo?')) return;
      await DB.resetLocal();
      toast('Dados restaurados');
      await refresh(true);
    });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') $$('#productModal, #orderModal').forEach(m => m.classList.add('hidden'));
    });

    window.addEventListener('storage', e => {
      if (DB.backend === 'local' && Object.values(DB.KEYS).includes(e.key)) refresh(true);
    });
  }

  window.APAdmin = { state: S, refresh, toast, handleError, saveProductSafe, imgTag, openOrder };
  bind();
  DB.ensureSession().then(ok => { if (ok) start(); else $('#loginPass').focus(); });
})();

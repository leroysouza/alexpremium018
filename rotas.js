/*!
 * Alex Premium 018 — rotas.js (abas Rotas e Entregadores do painel)
 * Monta rotas com os pedidos de entrega local, define a ordem das paradas e envia para o app do entregador (/entregador).
 */
(function () {
  'use strict';
  const { CONFIG, DB, U } = window.AP;
  const A = () => window.APAdmin;
  const S = () => window.APAdmin.state;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const ORIGIN_KEY = 'ap018_origin';
  const GEO_KEY = 'ap018_geo';
  const PERIODS = ['Manhã', 'Tarde', 'Noite', 'Horário comercial'];
  const ROUTE_ST = ['Planejada', 'Em rota', 'Concluída', 'Cancelada'];
  const APP_URL = () => new URL('entregador', location.href).href.replace(/admin\.html.*$/, '');
  const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const fmtDate = s => s ? new Date(s + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }) : '';
  const isPaid = o => o.status === 'Pago' || o.status === 'Enviado' || o.payStatus === 'paid';
  const tot = o => Number(o.total) || 0;

  const V = { view: 'list', filter: 'Ativas', from: '', to: '', sel: [], order: 'district', manual: [], builder: null, routeId: null, geoBusy: false };

  /* ---------- Dados do pedido para a parada ---------- */
  function addrOf(o) {
    if (o.addr) return o.addr;
    const parts = String(o.address || '').split(' - ').map(s => s.trim());
    return { street: parts[0] || o.address || '', number: '', complement: '', district: parts.length >= 3 ? parts[parts.length - 2] : '', city: parts.length >= 2 ? parts[parts.length - 1] : '' };
  }
  const fullAddr = o => o.address || '';
  const districtOf = o => (addrOf(o).district || '').trim();
  const toCollect = o => isPaid(o) ? 0 : tot(o);
  function stopFrom(o) {
    const a = addrOf(o);
    return {
      orderId: o.id, customer: o.customer?.name || '', phone: o.customer?.phone || '',
      address: fullAddr(o), district: a.district || '', cep: o.cep || '', period: o.period || '', note: o.note || '',
      items: (o.items || []).map(i => `${i.qty}x ${i.name}${i.variation ? ` (${i.variation})` : ''}`),
      payment: o.payment || '', total: tot(o), toCollect: toCollect(o), status: 'Pendente'
    };
  }

  const activeRoutes = () => (S().routes || []).filter(r => r.status === 'Planejada' || r.status === 'Em rota');
  function routedOrderIds() {
    const set = new Set();
    activeRoutes().forEach(r => (r.stops || []).forEach(s => { if (s.status !== 'Não entregue') set.add(s.orderId); }));
    return set;
  }
  function eligible() {
    const b = V.builder;
    const routed = routedOrderIds();
    return S().orders.filter(o =>
      o.delivery === 'Região 018' && o.status !== 'Cancelado' && o.deliveryStatus !== 'Entregue' && !routed.has(o.id) &&
      b.statuses.includes(o.status) &&
      (!b.district || districtOf(o) === b.district) &&
      (!b.period || (o.period || '') === b.period || (!o.period && b.noPeriod)) &&
      (!b.q || U.esc(`${o.id} ${o.customer?.name} ${o.address}`).toLowerCase().includes(b.q.toLowerCase())));
  }

  /* ---------- Ordem das paradas ---------- */
  const geoCache = () => { try { return JSON.parse(localStorage.getItem(GEO_KEY)) || {}; } catch (e) { return {}; } };
  async function geocode(q) {
    const cache = geoCache();
    if (cache[q] !== undefined) return cache[q];
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(q)}`, { headers: { 'Accept-Language': 'pt-BR' } });
    const d = await r.json();
    const v = d && d[0] ? [Number(d[0].lat), Number(d[0].lon)] : null;
    cache[q] = v;
    localStorage.setItem(GEO_KEY, JSON.stringify(cache));
    await new Promise(res => setTimeout(res, 1100)); // limite de uso do OpenStreetMap: 1 consulta por segundo
    return v;
  }
  const dist = (a, b) => {
    const R = 6371, t = x => x * Math.PI / 180;
    const dLa = t(b[0] - a[0]), dLo = t(b[1] - a[1]);
    const h = Math.sin(dLa / 2) ** 2 + Math.cos(t(a[0])) * Math.cos(t(b[0])) * Math.sin(dLo / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  async function orderedSel() {
    const list = V.sel.map(id => S().orders.find(o => o.id === id)).filter(Boolean);
    if (V.order === 'manual') return V.manual.map(id => list.find(o => o.id === id)).filter(Boolean).concat(list.filter(o => !V.manual.includes(o.id)));
    if (V.order === 'cep') return list.slice().sort((a, b) => U.digits(a.cep).localeCompare(U.digits(b.cep)));
    if (V.order === 'district') return list.slice().sort((a, b) => districtOf(a).localeCompare(districtOf(b)) || String(addrOf(a).street).localeCompare(String(addrOf(b).street)));
    // mais próximo primeiro (vizinho mais próximo a partir da loja)
    const origin = $('#rtOrigin') ? $('#rtOrigin').value.trim() : '';
    const start = origin ? await geocode(origin) : null;
    const pts = [];
    for (const o of list) pts.push({ o, p: await geocode([fullAddr(o), o.cep].filter(Boolean).join(', ')) });
    const known = pts.filter(x => x.p), unknown = pts.filter(x => !x.p).map(x => x.o);
    const out = [];
    let cur = start || (known[0] && known[0].p);
    while (known.length) {
      known.sort((a, b) => dist(cur, a.p) - dist(cur, b.p));
      const nx = known.shift(); out.push(nx.o); cur = nx.p;
    }
    return out.concat(unknown);
  }

  function mapsLinks(origin, stops, back) {
    const addrs = stops.map(s => [s.address, s.cep].filter(Boolean).join(', '));
    if (!addrs.length) return [];
    const links = [];
    for (let i = 0; i < addrs.length; i += 9) {
      const chunk = addrs.slice(i, i + 9);
      const o = i === 0 ? origin : addrs[i - 1];
      const isLast = i + 9 >= addrs.length;
      const dest = isLast && back && origin ? origin : chunk[chunk.length - 1];
      const way = isLast && back && origin ? chunk : chunk.slice(0, -1);
      const u = new URL('https://www.google.com/maps/dir/');
      u.searchParams.set('api', '1');
      if (o) u.searchParams.set('origin', o);
      u.searchParams.set('destination', dest);
      if (way.length) u.searchParams.set('waypoints', way.join('|'));
      u.searchParams.set('travelmode', 'driving');
      links.push(u.href);
    }
    return links;
  }

  /* ================== ABA ROTAS ================== */
  function render() {
    const el = $('#tab-routes');
    if (!el) return;
    if (V.view === 'new') return renderBuilder();
    if (V.view === 'detail') return renderDetail();
    const routes = S().routes || [];
    const count = st => st === 'Todas' ? routes.length : st === 'Ativas' ? activeRoutes().length : routes.filter(r => r.status === st).length;
    const list = routes.filter(r => (V.filter === 'Todas' || (V.filter === 'Ativas' ? (r.status === 'Planejada' || r.status === 'Em rota') : r.status === V.filter)) &&
      (!V.from || r.date >= V.from) && (!V.to || r.date <= V.to));
    const waiting = S().orders.filter(o => o.delivery === 'Região 018' && !['Cancelado'].includes(o.status) && o.deliveryStatus !== 'Entregue' && !routedOrderIds().has(o.id)).length;
    el.innerHTML = `
      <div class="flex flex-wrap items-center gap-3">
        <button class="btn-primary h-10 px-4 text-sm" data-rt-new>+ Nova rota</button>
        <p class="text-sm text-slate-500">${waiting ? `<b>${waiting}</b> pedido${waiting > 1 ? 's' : ''} de entrega na Região 018 aguardando rota.` : 'Nenhum pedido de entrega na Região 018 aguardando rota.'}</p>
      </div>
      <div class="flex flex-wrap gap-2">${['Todas', 'Ativas', ...ROUTE_ST].map(s => `<button class="tab-btn !h-8 ${V.filter === s ? 'active' : ''}" data-rt-filter="${s}">${s} <span class="opacity-60">${count(s)}</span></button>`).join('')}</div>
      <div class="flex flex-wrap items-end gap-2">
        <label><span class="label">De</span><input type="date" class="field !h-9" id="rtFrom" value="${V.from}"></label>
        <label><span class="label">Até</span><input type="date" class="field !h-9" id="rtTo" value="${V.to}"></label>
        <button class="btn-ghost h-9 px-3 text-sm" data-rt-clear>Limpar</button>
      </div>
      <div class="kpi !p-0 overflow-x-auto">
        <table class="w-full text-sm min-w-[720px]">
          <thead class="text-left text-xs uppercase text-slate-500"><tr><th class="p-3">Rota</th><th class="p-3">Data</th><th class="p-3">Entregador</th><th class="p-3">Paradas</th><th class="p-3">A cobrar</th><th class="p-3">Status</th><th class="p-3"></th></tr></thead>
          <tbody>${list.length ? list.map(r => {
            const done = r.stops.filter(s => s.status !== 'Pendente').length;
            const cob = r.stops.reduce((a, s) => a + (s.status === 'Pendente' ? Number(s.toCollect) || 0 : 0), 0);
            const got = r.stops.reduce((a, s) => a + (Number(s.collected) || 0), 0);
            return `<tr class="border-t border-slate-100 hover:bg-slate-50 cursor-pointer" data-rt-open="${U.esc(r.id)}">
              <td class="p-3 font-semibold">${U.esc(r.name)}</td>
              <td class="p-3">${fmtDate(r.date)}${r.period ? ` · ${U.esc(r.period)}` : ''}</td>
              <td class="p-3">${U.esc(r.courierName || '—')}</td>
              <td class="p-3">${done}/${r.stops.length}</td>
              <td class="p-3">${U.money(cob)}${got ? `<br><span class="text-xs text-green-700">recebido ${U.money(got)}</span>` : ''}</td>
              <td class="p-3"><span class="st ${stClass(r.status)}">${U.esc(r.status)}</span></td>
              <td class="p-3 text-right"><span class="text-xs underline">abrir</span></td>
            </tr>`;
          }).join('') : '<tr><td colspan="7" class="p-6 text-center text-slate-500">Nenhuma rota encontrada.</td></tr>'}</tbody>
        </table>
      </div>`;
  }
  const stClass = s => ({ 'Planejada': 'st-Novo', 'Em rota': 'st-Aguardando', 'Concluída': 'st-Pago', 'Cancelada': 'st-Cancelado' }[s] || '');

  /* ---------- Nova rota ---------- */
  function newBuilder() {
    V.builder = { statuses: ['Novo', 'Aguardando Pagamento', 'Pago'], district: '', period: '', noPeriod: true, q: '' };
    V.sel = []; V.manual = []; V.order = 'district'; V.preview = [];
  }
  async function renderBuilder() {
    const el = $('#tab-routes');
    const b = V.builder;
    const keep = id => { const x = $('#' + id); return x ? x.value : null; };
    const form = { name: keep('rtName'), date: keep('rtDate'), period: keep('rtPeriod'), courier: keep('rtCourier'), driver: keep('rtDriver'), origin: keep('rtOrigin'), notes: keep('rtNotes'), back: $('#rtBack') ? $('#rtBack').checked : true };
    const list = eligible();
    const districts = [...new Set(S().orders.filter(o => o.delivery === 'Região 018').map(districtOf).filter(Boolean))].sort();
    const couriers = (S().couriers || []).filter(c => c.active !== false);
    el.innerHTML = `
      <button class="text-sm underline text-slate-500" data-rt-back>← Voltar</button>
      <div class="kpi flex flex-wrap items-end gap-3">
        <div><span class="label">Status do pedido</span><div class="flex flex-wrap gap-3 text-sm">${['Novo', 'Aguardando Pagamento', 'Pago', 'Enviado'].map(s => `<label class="flex items-center gap-1"><input type="checkbox" data-rt-st="${s}" ${b.statuses.includes(s) ? 'checked' : ''}> ${s}</label>`).join('')}</div></div>
        <label><span class="label">Bairro</span><select class="field !h-9 !w-auto" id="rtFDistrict"><option value="">Todos</option>${districts.map(d => `<option ${d === b.district ? 'selected' : ''}>${U.esc(d)}</option>`).join('')}</select></label>
        <label><span class="label">Período</span><select class="field !h-9 !w-auto" id="rtFPeriod"><option value="">Todos</option>${PERIODS.map(p => `<option ${p === b.period ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
        <label class="flex items-center gap-1 text-sm pb-2"><input type="checkbox" id="rtFNoPeriod" ${b.noPeriod ? 'checked' : ''}> incluir sem período</label>
      </div>
      <div class="grid lg:grid-cols-[1fr_380px] gap-4 items-start">
        <div class="kpi !p-0">
          <div class="flex flex-wrap items-center gap-2 p-3 border-b border-slate-100">
            <b class="flex-1">Pedidos para entregar (${list.length})</b>
            <input class="field !h-9 !w-44 !text-sm" id="rtQ" placeholder="Filtrar na lista..." value="${U.esc(b.q)}">
            <button class="btn-ghost h-9 px-3 text-xs" data-rt-all>Marcar todos</button>
            <button class="btn-ghost h-9 px-3 text-xs" data-rt-none>Limpar</button>
          </div>
          <div class="overflow-x-auto"><table class="w-full text-sm min-w-[560px]">
            <thead class="text-left text-xs uppercase text-slate-500"><tr><th class="p-2 w-8"></th><th class="p-2">Pedido</th><th class="p-2">Endereço</th><th class="p-2">Pagamento</th><th class="p-2 text-right">Total</th></tr></thead>
            <tbody>${list.length ? list.map(o => `<tr class="border-t border-slate-100">
              <td class="p-2"><input type="checkbox" data-rt-sel="${U.esc(o.id)}" ${V.sel.includes(o.id) ? 'checked' : ''} aria-label="Selecionar ${U.esc(o.id)}"></td>
              <td class="p-2"><b>#${U.esc(o.id)}</b><br><span class="text-xs text-slate-500">${U.esc(o.customer?.name || '')}${o.period ? ' · ' + U.esc(o.period) : ''}</span></td>
              <td class="p-2 text-xs">${U.esc(fullAddr(o))}${o.cep ? `<br><span class="text-slate-500">CEP ${U.esc(o.cep)}</span>` : ''}</td>
              <td class="p-2 text-xs">${U.esc(o.payment || '')}<br><span class="st ${isPaid(o) ? 'st-Pago' : 'st-Aguardando'}">${isPaid(o) ? 'pago' : 'cobrar na entrega'}</span></td>
              <td class="p-2 text-right font-semibold">${U.money(tot(o))}</td>
            </tr>`).join('') : '<tr><td colspan="5" class="p-6 text-center text-slate-500">Nenhum pedido de entrega na Região 018 com estes filtros (pedidos já em rota ativa não aparecem).</td></tr>'}</tbody>
          </table></div>
        </div>

        <div class="kpi space-y-3">
          <label class="block"><span class="label">Nome da rota</span><input class="field" id="rtName" placeholder="Automático: Rota ${U.esc(form.period || 'Horário comercial')} ${new Date().toLocaleDateString('pt-BR').slice(0, 5)}" value="${U.esc(form.name || '')}"></label>
          <div class="grid grid-cols-2 gap-2">
            <label><span class="label">Data</span><input type="date" class="field" id="rtDate" value="${U.esc(form.date || today())}"></label>
            <label><span class="label">Período</span><select class="field" id="rtPeriod">${PERIODS.map(p => `<option ${(form.period || 'Horário comercial') === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <label><span class="label">Entregador cadastrado</span><select class="field" id="rtCourier"><option value="">—</option>${couriers.map(c => `<option value="${U.esc(c.id)}" ${form.courier === c.id ? 'selected' : ''}>${U.esc(c.name)}</option>`).join('')}</select></label>
            <label><span class="label">Ou nome do motorista</span><input class="field" id="rtDriver" value="${U.esc(form.driver || '')}"></label>
          </div>
          <label class="block"><span class="label">Saída (endereço da loja)</span><input class="field" id="rtOrigin" placeholder="Rua, nº - bairro, cidade - SP" value="${U.esc(form.origin ?? (localStorage.getItem(ORIGIN_KEY) || CONFIG.STORE_ADDRESS || ''))}"></label>
          <label class="flex items-center gap-2 text-sm"><input type="checkbox" id="rtBack" ${form.back ? 'checked' : ''}> Voltar para a loja no fim</label>
          <label class="block"><span class="label">Observações para o entregador</span><textarea class="field" rows="2" id="rtNotes">${U.esc(form.notes || '')}</textarea></label>
          <div>
            <span class="label">Ordem de entrega</span>
            <select class="field" id="rtOrder">
              <option value="near" ${V.order === 'near' ? 'selected' : ''}>Mais próximo primeiro</option>
              <option value="cep" ${V.order === 'cep' ? 'selected' : ''}>Por CEP</option>
              <option value="district" ${V.order === 'district' ? 'selected' : ''}>Por bairro (ordem de rota)</option>
              <option value="manual" ${V.order === 'manual' ? 'selected' : ''}>Manual</option>
            </select>
          </div>
          <ol id="rtPreview" class="space-y-1 text-sm"></ol>
          <div class="flex gap-2 pt-1">
            <button class="btn-primary h-11 flex-1" data-rt-create ${V.sel.length ? '' : 'disabled'}>Criar rota (${V.sel.length})</button>
            <button class="btn-ghost h-11 px-4" data-rt-back>Cancelar</button>
          </div>
        </div>
      </div>`;
    await renderPreview();
  }

  async function renderPreview() {
    const box = $('#rtPreview');
    if (!box) return;
    if (!V.sel.length) { box.innerHTML = '<li class="text-slate-500">Marque os pedidos na lista ao lado.</li>'; return; }
    if (V.order === 'near') box.innerHTML = '<li class="text-slate-500">Calculando distâncias pelo mapa...</li>';
    let list;
    try { list = await orderedSel(); } catch (e) { list = V.sel.map(id => S().orders.find(o => o.id === id)).filter(Boolean); A().toast('Mapa indisponível agora: ordem por bairro.'); }
    V.preview = list.map(o => o.id);
    if (V.order === 'manual') V.manual = V.preview.slice();
    if (!$('#rtPreview')) return;
    $('#rtPreview').innerHTML = list.map((o, i) => `<li class="flex items-center gap-2 rounded-xl border border-slate-100 px-2 py-1.5">
      <b class="w-6 h-6 rounded-full bg-ink text-white text-xs flex items-center justify-center shrink-0">${i + 1}</b>
      <span class="flex-1 min-w-0"><span class="block truncate">${U.esc(o.customer?.name || '')} · #${U.esc(o.id)}</span><span class="block text-xs text-slate-500 truncate">${U.esc(districtOf(o) || fullAddr(o))}</span></span>
      ${V.order === 'manual' ? `<button class="w-7 h-7 rounded-lg border" data-rt-up="${i}" aria-label="Subir">↑</button><button class="w-7 h-7 rounded-lg border" data-rt-down="${i}" aria-label="Descer">↓</button>` : ''}
    </li>`).join('');
  }

  async function createRoute() {
    const name = $('#rtName').value.trim();
    const period = $('#rtPeriod').value;
    const date = $('#rtDate').value || today();
    const cid = $('#rtCourier').value;
    const courier = (S().couriers || []).find(c => c.id === cid);
    const driver = $('#rtDriver').value.trim();
    const origin = $('#rtOrigin').value.trim();
    if (!courier && !driver) return A().toast('Escolha um entregador ou digite o nome do motorista.');
    if (origin) localStorage.setItem(ORIGIN_KEY, origin);
    const ids = V.preview.length === V.sel.length ? V.preview : V.sel;
    const stops = ids.map(id => S().orders.find(o => o.id === id)).filter(Boolean).map(stopFrom);
    const route = {
      id: 'R' + Date.now().toString(36).toUpperCase(),
      name: name || `Rota ${period} ${new Date(date + 'T12:00:00').toLocaleDateString('pt-BR').slice(0, 5)}`,
      date, period, courierId: courier ? courier.id : '', courierName: courier ? courier.name : driver, courierPhone: courier ? courier.phone : '',
      origin, returnToStore: $('#rtBack').checked, notes: $('#rtNotes').value.trim(), sort: V.order,
      stops, status: 'Planejada', createdAt: new Date().toISOString()
    };
    try {
      await DB.saveRoute(route);
      A().toast(`${route.name} criada com ${stops.length} parada(s)`);
      V.view = 'detail'; V.routeId = route.id;
      await A().refresh(true);
    } catch (e) { A().handleError(e, 'Erro ao criar a rota.'); }
  }

  /* ---------- Detalhe da rota ---------- */
  function courierMsg(r) {
    const lines = [`🛵 *${r.name}* — ${fmtDate(r.date)}${r.period ? ' · ' + r.period : ''}`, `${r.stops.length} parada(s)`, ''];
    if (r.courierId) lines.push(`Abra o app do entregador: ${APP_URL()}`);
    else {
      r.stops.forEach((s, i) => lines.push(`*${i + 1}. ${s.customer}* (#${s.orderId})`, `📍 ${s.address}${s.cep ? ' · CEP ' + s.cep : ''}`, `📱 ${s.phone}`, s.toCollect ? `💵 Cobrar ${U.money(s.toCollect)} (${s.payment})` : '✅ Já pago', ''));
      const links = mapsLinks(r.origin, r.stops, r.returnToStore);
      if (links.length) lines.push('🗺️ Rota no mapa:', ...links);
    }
    if (r.notes) lines.push('', `📝 ${r.notes}`);
    return lines.join('\n');
  }

  function renderDetail() {
    const el = $('#tab-routes');
    const r = (S().routes || []).find(x => x.id === V.routeId);
    if (!r) { V.view = 'list'; return render(); }
    const done = r.stops.filter(s => s.status !== 'Pendente').length;
    const got = r.stops.reduce((a, s) => a + (Number(s.collected) || 0), 0);
    const cob = r.stops.reduce((a, s) => a + (s.status === 'Pendente' ? Number(s.toCollect) || 0 : 0), 0);
    const links = mapsLinks(r.origin, r.stops.filter(s => s.status === 'Pendente').length ? r.stops.filter(s => s.status === 'Pendente') : r.stops, r.returnToStore);
    const phone = U.waPhone(r.courierPhone || '');
    el.innerHTML = `
      <button class="text-sm underline text-slate-500" data-rt-back>← Voltar para rotas</button>
      <div class="kpi space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="text-xl font-extrabold flex-1">${U.esc(r.name)}</h2>
          <span class="st ${stClass(r.status)}">${U.esc(r.status)}</span>
        </div>
        <p class="text-sm text-slate-500">${fmtDate(r.date)}${r.period ? ' · ' + U.esc(r.period) : ''} · ${U.esc(r.courierName || '—')} · saída: ${U.esc(r.origin || 'não informada')}${r.returnToStore ? ' (volta para a loja)' : ''}</p>
        <div class="h-2 rounded-full bg-slate-100 overflow-hidden"><div class="h-full bg-gold" style="width:${r.stops.length ? done / r.stops.length * 100 : 0}%"></div></div>
        <p class="text-sm"><b>${done}/${r.stops.length}</b> paradas concluídas · a cobrar <b>${U.money(cob)}</b> · recebido <b class="text-green-700">${U.money(got)}</b></p>
        ${r.notes ? `<p class="text-sm bg-amber-50 text-amber-800 rounded-xl p-2">📝 ${U.esc(r.notes)}</p>` : ''}
        <div class="flex flex-wrap gap-2">
          ${links.map((l, i) => `<a class="btn-ghost h-10 px-3 text-sm" href="${U.esc(l)}" target="_blank" rel="noopener">🗺️ Abrir no Google Maps${links.length > 1 ? ` (trecho ${i + 1})` : ''}</a>`).join('')}
          <a class="btn-wa h-10 px-3 text-sm" target="_blank" rel="noopener" href="https://wa.me/${phone.length >= 12 ? phone : ''}?text=${encodeURIComponent(courierMsg(r))}">💬 Enviar ao entregador</a>
          ${r.status === 'Planejada' ? '<button class="btn-ghost h-10 px-3 text-sm" data-rt-status="Em rota">▶ Marcar em rota</button>' : ''}
          ${r.status === 'Em rota' ? '<button class="btn-ghost h-10 px-3 text-sm" data-rt-status="Concluída">✓ Concluir rota</button>' : ''}
          ${r.status === 'Planejada' || r.status === 'Em rota' ? '<button class="btn-ghost h-10 px-3 text-sm !text-red-600" data-rt-status="Cancelada">Cancelar rota</button>' : ''}
          <button class="btn-ghost h-10 px-3 text-sm !text-red-600" data-rt-del>🗑 Excluir</button>
        </div>
      </div>
      <ol class="space-y-2">${r.stops.map((s, i) => `<li class="kpi !p-3 flex gap-3 ${s.status === 'Entregue' ? 'opacity-70' : ''}">
        <b class="w-8 h-8 rounded-full ${s.status === 'Entregue' ? 'bg-green-600' : s.status === 'Não entregue' ? 'bg-red-600' : 'bg-ink'} text-white flex items-center justify-center shrink-0">${s.status === 'Entregue' ? '✓' : s.status === 'Não entregue' ? '!' : i + 1}</b>
        <div class="flex-1 min-w-0 text-sm">
          <p><b>${U.esc(s.customer)}</b> · <button class="underline" data-open-order="${U.esc(s.orderId)}">#${U.esc(s.orderId)}</button>${s.period ? ` · ${U.esc(s.period)}` : ''}</p>
          <p class="text-slate-600">${U.esc(s.address)}${s.cep ? ' · CEP ' + U.esc(s.cep) : ''}</p>
          <p class="text-xs text-slate-500">${U.esc((s.items || []).join(', '))}</p>
          <p class="text-xs mt-1">${s.toCollect ? `💵 cobrar <b>${U.money(s.toCollect)}</b> (${U.esc(s.payment)})` : '✅ já pago'}${s.collected ? ` · recebido ${U.money(s.collected)}${s.collectedVia ? ' em ' + U.esc(s.collectedVia) : ''}` : ''}</p>
          ${s.status !== 'Pendente' ? `<p class="text-xs mt-1 ${s.status === 'Entregue' ? 'text-green-700' : 'text-red-600'}">${U.esc(s.status)}${s.at ? ' às ' + new Date(s.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''}${s.note ? ' — ' + U.esc(s.note) : ''}</p>` : ''}
        </div>
        ${r.status !== 'Cancelada' && r.status !== 'Concluída' ? `<div class="flex flex-col gap-1 shrink-0">
          ${i > 0 && s.status === 'Pendente' ? `<button class="w-8 h-8 rounded-lg border" data-rt-mv="${i}" data-dir="-1" aria-label="Subir">↑</button>` : ''}
          ${i < r.stops.length - 1 && s.status === 'Pendente' ? `<button class="w-8 h-8 rounded-lg border" data-rt-mv="${i}" data-dir="1" aria-label="Descer">↓</button>` : ''}
          ${s.status === 'Pendente' ? `<button class="w-8 h-8 rounded-lg border text-red-600" data-rt-rm="${i}" aria-label="Tirar da rota">×</button>` : ''}
        </div>` : ''}
      </li>`).join('')}</ol>`;
  }

  async function saveRoute(r, msg) {
    try { await DB.saveRoute(r); if (msg) A().toast(msg); await A().refresh(true); }
    catch (e) { A().handleError(e); }
  }

  /* ================== ABA ENTREGADORES ================== */
  function renderCouriers() {
    const el = $('#tab-couriers');
    if (!el) return;
    const cs = S().couriers || [];
    const month = new Date().toISOString().slice(0, 7);
    const stats = c => {
      const rs = (S().routes || []).filter(r => r.courierId === c.id);
      return {
        active: rs.filter(r => r.status === 'Planejada' || r.status === 'Em rota').length,
        month: rs.reduce((a, r) => a + r.stops.filter(s => s.status === 'Entregue' && String(s.at || '').slice(0, 7) === month).length, 0)
      };
    };
    el.innerHTML = `
      <div class="kpi flex flex-wrap items-center gap-3">
        <p class="text-sm flex-1">🛵 App do entregador: <a class="font-semibold underline" href="${U.esc(APP_URL())}" target="_blank" rel="noopener">${U.esc(APP_URL())}</a> <span class="text-xs text-slate-500">(abrir no celular e tocar em "Adicionar à tela inicial")</span></p>
        <button class="btn-primary h-10 px-4 text-sm" data-cr-new>+ Novo entregador</button>
      </div>
      <div class="kpi !p-0 overflow-x-auto">
        <table class="w-full text-sm min-w-[680px]">
          <thead class="text-left text-xs uppercase text-slate-500"><tr><th class="p-3">Entregador</th><th class="p-3">Login (celular)</th><th class="p-3">Rotas ativas</th><th class="p-3">Entregas no mês</th><th class="p-3">Último acesso</th><th class="p-3">Situação</th><th class="p-3"></th></tr></thead>
          <tbody>${cs.length ? cs.map(c => { const st = stats(c); return `<tr class="border-t border-slate-100">
            <td class="p-3 font-semibold">${U.esc(c.name)}</td>
            <td class="p-3">${U.esc(c.phone)}${c.pinHash ? '' : '<br><span class="text-xs text-red-600">sem PIN</span>'}</td>
            <td class="p-3">${st.active}</td><td class="p-3">${st.month}</td>
            <td class="p-3 text-xs">${c.lastAccess ? new Date(c.lastAccess).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—'}</td>
            <td class="p-3"><span class="st ${c.active !== false ? 'st-Pago' : 'st-Cancelado'}">${c.active !== false ? 'Ativo' : 'Bloqueado'}</span></td>
            <td class="p-3 text-right"><button class="btn-ghost h-8 px-3 text-xs" data-cr-edit="${U.esc(c.id)}">✏️ Editar</button></td>
          </tr>`; }).join('') : '<tr><td colspan="7" class="p-6 text-center text-slate-500">Nenhum entregador ainda. Cadastre o primeiro.</td></tr>'}</tbody>
        </table>
      </div>
      <form id="courierForm" class="kpi hidden grid sm:grid-cols-2 gap-3" novalidate>
        <h3 class="sm:col-span-2 font-bold" id="crTitle">Novo entregador</h3>
        <input type="hidden" name="cid">
        <label><span class="label">Nome *</span><input name="name" class="field" required></label>
        <label><span class="label">Celular / WhatsApp (login) *</span><input name="phone" class="field" inputmode="tel" placeholder="(18) 99999-9999" required></label>
        <label><span class="label" id="crPinLbl">PIN de 6 dígitos *</span><input name="pin" class="field" inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="Ex.: 482913"></label>
        <label class="flex items-center gap-2 text-sm pt-6"><input type="checkbox" name="active" checked> Pode entrar no app (desmarque para bloquear)</label>
        <p class="sm:col-span-2 text-xs text-slate-500">O entregador abre ${U.esc(APP_URL())} no celular, entra com o celular e o PIN e vê só as rotas atribuídas a ele. O PIN fica guardado só como código criptografado: se ele esquecer, defina um novo aqui.</p>
        <div class="sm:col-span-2 flex flex-wrap gap-2">
          <button class="btn-primary h-10 px-5 text-sm">Salvar</button>
          <button type="button" class="btn-ghost h-10 px-4 text-sm" data-cr-cancel>Cancelar</button>
          <button type="button" class="btn-ghost h-10 px-4 text-sm !text-red-600 hidden" data-cr-del>Excluir</button>
        </div>
      </form>`;
  }

  function openCourier(c) {
    const f = $('#courierForm');
    f.classList.remove('hidden');
    f.reset();
    f.elements.cid.value = c ? c.id : '';
    f.name.value = c ? c.name : '';
    f.phone.value = c ? c.phone : '';
    f.active.checked = c ? c.active !== false : true;
    $('#crTitle').textContent = c ? `Editar ${c.name}` : 'Novo entregador';
    $('#crPinLbl').textContent = c && c.pinHash ? 'Novo PIN (deixe vazio para manter)' : 'PIN de 6 dígitos *';
    $('[data-cr-del]').classList.toggle('hidden', !c);
    f.scrollIntoView({ behavior: 'smooth' });
    f.name.focus();
  }

  async function saveCourier(f) {
    const id = f.elements.cid.value;
    const old = (S().couriers || []).find(c => c.id === id);
    const name = f.name.value.trim();
    const phone = f.phone.value.trim();
    const pin = f.pin.value.trim();
    if (name.length < 2) return A().toast('Informe o nome.');
    if (U.digits(phone).length < 10) return A().toast('Informe o celular com DDD.');
    if (pin && !/^\d{6}$/.test(pin)) return A().toast('O PIN precisa ter 6 números.');
    if (!old && !pin) return A().toast('Defina um PIN de 6 números.');
    if ((S().couriers || []).some(c => c.id !== id && U.digits(c.phone).slice(-11) === U.digits(phone).slice(-11))) return A().toast('Já existe um entregador com este celular.');
    const c = { ...(old || { id: U.uid('c'), createdAt: new Date().toISOString() }), name, phone, active: f.active.checked };
    try {
      await DB.saveCourier(c);
      if (pin) await DB.setCourierPin(c.id, pin);
      A().toast(old ? 'Entregador atualizado' : 'Entregador cadastrado');
      f.classList.add('hidden');
      await A().refresh(true);
    } catch (e) { A().handleError(e, 'Erro ao salvar o entregador.'); }
  }

  /* ================== EVENTOS ================== */
  document.addEventListener('click', async e => {
    const t = e.target;
    if (!t.closest('#tab-routes, #tab-couriers')) return;
    const oo = t.closest('[data-open-order]');
    if (oo) return A().openOrder(oo.dataset.openOrder);
    if (t.closest('[data-rt-new]')) { newBuilder(); V.view = 'new'; return render(); }
    if (t.closest('[data-rt-back]')) { V.view = 'list'; return render(); }
    const f = t.closest('[data-rt-filter]');
    if (f) { V.filter = f.dataset.rtFilter; return render(); }
    if (t.closest('[data-rt-clear]')) { V.from = V.to = ''; return render(); }
    const op = t.closest('[data-rt-open]');
    if (op) { V.view = 'detail'; V.routeId = op.dataset.rtOpen; return render(); }
    const sel = t.closest('[data-rt-sel]');
    if (sel) {
      const id = sel.dataset.rtSel;
      V.sel = sel.checked ? [...new Set([...V.sel, id])] : V.sel.filter(x => x !== id);
      $('[data-rt-create]').disabled = !V.sel.length;
      $('[data-rt-create]').textContent = `Criar rota (${V.sel.length})`;
      return renderPreview();
    }
    if (t.closest('[data-rt-all]')) { V.sel = [...new Set([...V.sel, ...eligible().map(o => o.id)])]; return renderBuilder(); }
    if (t.closest('[data-rt-none]')) { V.sel = []; return renderBuilder(); }
    const up = t.closest('[data-rt-up], [data-rt-down]');
    if (up) {
      const i = Number(up.dataset.rtUp ?? up.dataset.rtDown), j = up.dataset.rtUp != null ? i - 1 : i + 1;
      if (j < 0 || j >= V.manual.length) return;
      [V.manual[i], V.manual[j]] = [V.manual[j], V.manual[i]];
      return renderPreview();
    }
    if (t.closest('[data-rt-create]')) return createRoute();
    const r = (S().routes || []).find(x => x.id === V.routeId);
    const st = t.closest('[data-rt-status]');
    if (st && r) {
      const s = st.dataset.rtStatus;
      if (s === 'Cancelada' && !confirm('Cancelar esta rota? Os pedidos pendentes voltam para a lista de "aguardando rota".')) return;
      return saveRoute({ ...r, status: s, ...(s === 'Em rota' ? { startedAt: r.startedAt || new Date().toISOString() } : {}), ...(s === 'Concluída' ? { finishedAt: new Date().toISOString() } : {}) }, `Rota: ${s}`);
    }
    if (t.closest('[data-rt-del]') && r) {
      if (!confirm(`Excluir a rota "${r.name}"? Os pedidos não são apagados.`)) return;
      try { await DB.deleteRoute(r.id); V.view = 'list'; A().toast('Rota excluída'); await A().refresh(true); } catch (err) { A().handleError(err); }
      return;
    }
    const mv = t.closest('[data-rt-mv]');
    if (mv && r) {
      const i = Number(mv.dataset.rtMv), j = i + Number(mv.dataset.dir);
      const stops = r.stops.slice(); [stops[i], stops[j]] = [stops[j], stops[i]];
      return saveRoute({ ...r, stops });
    }
    const rm = t.closest('[data-rt-rm]');
    if (rm && r) {
      if (!confirm('Tirar esta parada da rota?')) return;
      return saveRoute({ ...r, stops: r.stops.filter((_, i) => i !== Number(rm.dataset.rtRm)) }, 'Parada removida');
    }
    if (t.closest('[data-cr-new]')) return openCourier(null);
    const ed = t.closest('[data-cr-edit]');
    if (ed) return openCourier((S().couriers || []).find(c => c.id === ed.dataset.crEdit));
    if (t.closest('[data-cr-cancel]')) return $('#courierForm').classList.add('hidden');
    if (t.closest('[data-cr-del]')) {
      const id = $('#courierForm').elements.cid.value;
      if (activeRoutes().some(x => x.courierId === id)) return A().toast('Este entregador tem rota ativa. Conclua ou cancele antes.');
      if (!confirm('Excluir este entregador?')) return;
      try { await DB.deleteCourier(id); A().toast('Entregador excluído'); await A().refresh(true); } catch (err) { A().handleError(err); }
    }
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (!t.closest('#tab-routes')) return;
    if (t.id === 'rtFrom' || t.id === 'rtTo') { V[t.id === 'rtFrom' ? 'from' : 'to'] = t.value; return render(); }
    const b = V.builder;
    if (!b) return;
    if (t.dataset.rtSt) { b.statuses = $$('[data-rt-st]').filter(x => x.checked).map(x => x.dataset.rtSt); return renderBuilder(); }
    if (t.id === 'rtFDistrict') { b.district = t.value; return renderBuilder(); }
    if (t.id === 'rtFPeriod') { b.period = t.value; return renderBuilder(); }
    if (t.id === 'rtFNoPeriod') { b.noPeriod = t.checked; return renderBuilder(); }
    if (t.id === 'rtOrder') { V.order = t.value; return renderPreview(); }
    if (t.id === 'rtOrigin' && V.order === 'near') return renderPreview();
  });
  let qT;
  document.addEventListener('input', e => {
    if (e.target.id !== 'rtQ') return;
    clearTimeout(qT);
    qT = setTimeout(() => { V.builder.q = e.target.value; renderBuilder().then(() => { const q = $('#rtQ'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }); }, 250);
  });
  document.addEventListener('submit', e => {
    if (e.target.getAttribute('id') !== 'courierForm') return;
    e.preventDefault();
    saveCourier(e.target);
  });

  // A atualização automática do painel não redesenha a tela de nova rota (para não perder o que está sendo montado)
  window.APRoutes = { render: () => { if (V.view !== 'new') render(); }, renderCouriers: () => { if ($('#courierForm') && !$('#courierForm').classList.contains('hidden')) return; renderCouriers(); }, forceCouriers: renderCouriers };
})();

/*!
 * Alex Premium 018 — entregador.js (app do entregador no celular)
 * Login por celular + PIN (verificado no banco), lista de rotas, paradas com navegação,
 * WhatsApp, ligação, baixa de entrega (com valor recebido) e não entrega com motivo.
 */
(function () {
  'use strict';
  const { CONFIG, DB, U } = window.AP;
  const $ = (s, r = document) => r.querySelector(s);
  const KEY = 'ap018_courier';
  const REASONS = ['Cliente ausente', 'Endereço não encontrado', 'Cliente recusou', 'Reagendado', 'Sem acesso ao local', 'Outro'];
  const METHODS = ['Dinheiro', 'Pix', 'Cartão'];
  const S = { cred: null, courier: null, routes: [], rid: null, busy: false, timer: null };

  /* ---------- utilidades ---------- */
  const digits = v => String(v || '').replace(/\D/g, '');
  const esc = U.esc;
  const money = U.money;
  const enc = encodeURIComponent;
  const fmtDate = s => s ? new Date(s + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }) : '';
  const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const waNum = p => { const d = digits(p); return d.length <= 11 ? '55' + d : d; };
  const mapQ = s => [s.address, s.cep ? 'CEP ' + s.cep : ''].filter(Boolean).join(', ');
  const route = () => S.routes.find(r => r.id === S.rid);
  const stopsOf = r => r.stops || [];
  const doneCount = r => stopsOf(r).filter(s => s.status && s.status !== 'Pendente').length;
  const toCollectSum = r => stopsOf(r).reduce((a, s) => a + (Number(s.toCollect) || 0), 0);
  const collectedSum = r => stopsOf(r).reduce((a, s) => a + (s.status === 'Entregue' ? Number(s.collected) || 0 : 0), 0);
  const badge = st => `<span class="badge b-${esc(String(st || 'Pendente').split(' ')[0])}">${esc(st || 'Pendente')}</span>`;

  let toastT;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.add('hidden'), 2600);
  }
  function errMsg(e) {
    const c = e && (e.code || e.message);
    if (c === 'login_invalido') return 'Celular ou PIN incorretos.';
    if (c === 'bloqueado') return 'Muitas tentativas erradas. Aguarde 15 minutos.';
    if (c === 'rota_cancelada') return 'Esta rota foi cancelada pela loja.';
    if (c === 'rota_nao_encontrada') return 'Rota não encontrada. Atualize a lista.';
    if (!navigator.onLine) return 'Sem internet. Tente de novo quando o sinal voltar.';
    return 'Não foi possível concluir. Tente de novo.';
  }

  /* ---------- credenciais ---------- */
  function loadCred() {
    try { return JSON.parse(localStorage.getItem(KEY) || sessionStorage.getItem(KEY) || 'null'); } catch (e) { return null; }
  }
  function saveCred(c, remember) {
    const v = JSON.stringify(c);
    if (remember) { localStorage.setItem(KEY, v); sessionStorage.removeItem(KEY); } else { sessionStorage.setItem(KEY, v); localStorage.removeItem(KEY); }
  }
  function logout() {
    localStorage.removeItem(KEY); sessionStorage.removeItem(KEY);
    Object.assign(S, { cred: null, courier: null, routes: [], rid: null });
    clearInterval(S.timer);
    showLogin();
  }

  /* ---------- login ---------- */
  function showLogin(msg) {
    $('#vApp').classList.add('hidden');
    $('#vLogin').classList.remove('hidden');
    $('#lErr').textContent = msg || '';
  }
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const phone = digits($('#lPhone').value), pin = digits($('#lPin').value);
    if (phone.length < 10) return ($('#lErr').textContent = 'Informe o celular com DDD.');
    if (pin.length !== 6) return ($('#lErr').textContent = 'O PIN tem 6 dígitos.');
    const btn = e.submitter || $('#loginForm button[type=submit]');
    btn.disabled = true; $('#lErr').textContent = '';
    try {
      const r = await DB.courierRoutes(phone, pin);
      S.cred = { phone, pin };
      saveCred(S.cred, $('#lRemember').checked);
      $('#lPin').value = '';
      enterApp(r);
    } catch (err) { $('#lErr').textContent = errMsg(err); }
    finally { btn.disabled = false; }
  });

  function enterApp(data) {
    apply(data);
    $('#vLogin').classList.add('hidden');
    $('#vApp').classList.remove('hidden');
    render();
    clearInterval(S.timer);
    S.timer = setInterval(() => { if (!document.hidden && $('#sheet').classList.contains('hidden')) load(true); }, 60000);
  }
  function apply(data) {
    S.courier = data.courier;
    S.routes = (data.routes || []).slice().sort((a, b) => rank(a) - rank(b) || String(a.date).localeCompare(String(b.date)));
    if (S.rid && !route()) S.rid = null;
  }
  const rank = r => r.status === 'Em rota' ? 0 : r.status === 'Planejada' ? 1 : 2;

  async function load(silent) {
    if (!S.cred || S.busy) return;
    try {
      const r = await DB.courierRoutes(S.cred.phone, S.cred.pin);
      apply(r); render();
      if (!silent) toast('Atualizado');
    } catch (err) {
      if (err.code === 'login_invalido') return logout(), showLogin('Seu acesso mudou. Entre de novo com o PIN atual.');
      if (!silent) toast(errMsg(err));
    }
  }

  async function act(action, idx, payload, okMsg) {
    if (S.busy) return;
    S.busy = true;
    document.querySelectorAll('[data-act],[data-sheet-ok]').forEach(b => (b.disabled = true));
    try {
      const updated = await DB.courierUpdate(S.cred.phone, S.cred.pin, S.rid, action, idx, payload);
      if (updated && updated.id) { const i = S.routes.findIndex(r => r.id === updated.id); if (i >= 0) S.routes[i] = updated; }
      closeSheet();
      toast(okMsg);
      S.busy = false;
      render();
      load(true);
    } catch (err) {
      S.busy = false;
      document.querySelectorAll('[data-act],[data-sheet-ok]').forEach(b => (b.disabled = false));
      if (err.code === 'login_invalido') return logout(), showLogin('Seu acesso mudou. Entre de novo com o PIN atual.');
      toast(errMsg(err));
    }
  }

  /* ---------- render ---------- */
  function render() {
    const r = route();
    $('#backBtn').classList.toggle('hidden', !r);
    $('#hTitle').textContent = r ? r.name || 'Rota' : 'Minhas rotas';
    $('#hSub').textContent = r ? `${fmtDate(r.date)}${r.period ? ' · ' + r.period : ''} · ${doneCount(r)}/${stopsOf(r).length} paradas` : `Olá, ${(S.courier?.name || '').split(' ')[0]}`;
    if (r) renderRoute(r); else renderList();
  }

  function renderList() {
    const body = $('#appBody');
    $('#foot').classList.add('hidden');
    if (!S.routes.length) {
      body.innerHTML = `<div class="card" style="text-align:center;padding:32px 16px">
        <div style="font-size:42px">🛵</div>
        <h2 style="font-size:18px;margin-top:8px">Nenhuma rota para você agora</h2>
        <p class="muted small">Quando a loja montar uma rota no seu nome ela aparece aqui. A lista atualiza sozinha.</p>
      </div>`;
      return;
    }
    const t = today();
    body.innerHTML = `<div class="stack">${S.routes.map(r => {
      const n = stopsOf(r).length, d = doneCount(r), pct = n ? Math.round(d / n * 100) : 0;
      const coll = toCollectSum(r);
      return `<button class="card route-item stack" data-route="${esc(r.id)}">
        <div class="row between"><b style="font-size:16px">${esc(r.name || 'Rota')}</b>${badge(r.status)}</div>
        <div class="muted small">${r.date === t ? '<b style="color:var(--gold)">Hoje</b> · ' : ''}${esc(fmtDate(r.date))}${r.period ? ' · ' + esc(r.period) : ''} · ${n} parada${n === 1 ? '' : 's'}</div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="row between small"><span class="muted">${d} de ${n} concluídas</span>${coll ? `<span class="collect">💵 ${money(coll)} a cobrar</span>` : '<span class="paid">✓ tudo pago</span>'}</div>
      </button>`;
    }).join('')}</div>`;
  }

  function nextIdx(r) { return stopsOf(r).findIndex(s => !s.status || s.status === 'Pendente'); }

  function fullMapsUrls(r) {
    const pend = stopsOf(r).filter(s => !s.status || s.status === 'Pendente');
    const list = (pend.length ? pend : stopsOf(r)).map(mapQ);
    const origin = r.origin || CONFIG.STORE_ADDRESS || '';
    if (r.returnToStore && origin) list.push(origin);
    const urls = [];
    // Google Maps aceita até 9 paradas intermediárias por link
    for (let i = 0; i < list.length; i += 10) {
      const chunk = list.slice(i, i + 10);
      const dest = chunk.pop();
      let u = `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${enc(dest)}`;
      if (i === 0 && origin) u += `&origin=${enc(origin)}`;
      else if (i > 0) u += `&origin=${enc(list[i - 1])}`;
      if (chunk.length) u += `&waypoints=${enc(chunk.join('|'))}`;
      urls.push(u);
    }
    return urls;
  }

  function renderRoute(r) {
    const stops = stopsOf(r), n = stops.length, d = doneCount(r), pct = n ? Math.round(d / n * 100) : 0;
    const nx = nextIdx(r);
    const urls = fullMapsUrls(r);
    const coll = toCollectSum(r), got = collectedSum(r);
    const closed = r.status === 'Concluída';
    $('#appBody').innerHTML = `<div class="stack">
      <div class="card stack">
        <div class="row between">${badge(r.status)}<span class="muted small">${d}/${n} · ${pct}%</span></div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="grid2 small">
          <div><span class="muted tiny">A cobrar</span><br><b>${money(coll)}</b></div>
          <div><span class="muted tiny">Recebido</span><br><b style="color:var(--ok)">${money(got)}</b></div>
        </div>
        ${r.origin || CONFIG.STORE_ADDRESS ? `<p class="small" style="margin:0"><span class="muted">Saída:</span> ${esc(r.origin || CONFIG.STORE_ADDRESS)}${r.returnToStore ? ' · volta para a loja' : ''}</p>` : ''}
        ${r.notes ? `<p class="small" style="margin:0;padding:10px 12px;border-radius:12px;background:#0B0F19;border:1px solid var(--line)">📝 ${esc(r.notes)}</p>` : ''}
        ${urls.length && !closed ? `<div class="stack">${urls.map((u, i) => `<a class="btn w100" href="${esc(u)}" target="_blank" rel="noopener">🗺️ Abrir rota no Maps${urls.length > 1 ? ` (parte ${i + 1}/${urls.length})` : ''}</a>`).join('')}</div>` : ''}
      </div>
      ${stops.map((s, i) => stopCard(s, i, i === nx && !closed, closed)).join('')}
    </div>`;
    const foot = $('#footIn');
    if (r.status === 'Planejada') {
      foot.innerHTML = `<button class="btn btn-gold w100" data-act="start">▶ Iniciar rota</button>`;
      $('#foot').classList.remove('hidden');
    } else if (r.status === 'Em rota') {
      foot.innerHTML = nx < 0
        ? `<button class="btn btn-gold w100" data-act="finish">🏁 Finalizar rota</button>`
        : `<button class="btn w100" data-act="finish-ask">🏁 Finalizar rota (${n - d} pendente${n - d === 1 ? '' : 's'})</button>`;
      $('#foot').classList.remove('hidden');
    } else $('#foot').classList.add('hidden');
  }

  function stopCard(s, i, isNext, closed) {
    const st = s.status || 'Pendente';
    const cls = st === 'Entregue' ? 'ok done' : st === 'Não entregue' ? 'fail done' : isNext ? 'next' : '';
    const q = mapQ(s);
    const first = (s.customer || '').split(' ')[0];
    const waTxt = `Olá${first ? ' ' + first : ''}! Aqui é ${S.courier?.name ? S.courier.name.split(' ')[0] + ', ' : ''}entregador da Alex Premium 018. Estou a caminho com o seu pedido #${s.orderId}. 🛵`;
    return `<div class="card stop ${cls} stack" id="stop-${i}">
      <div class="row" style="align-items:flex-start">
        <span class="num">${st === 'Entregue' ? '✓' : st === 'Não entregue' ? '!' : i + 1}</span>
        <div style="flex:1;min-width:0">
          <div class="row between"><b>${esc(s.customer || 'Cliente')}</b>${badge(st)}</div>
          <p class="small" style="margin:4px 0 0">${esc(s.address || 'Endereço não informado')}${s.cep ? ` <span class="muted">· CEP ${esc(s.cep)}</span>` : ''}</p>
          <p class="muted tiny" style="margin:4px 0 0">Pedido #${esc(s.orderId)}${s.period ? ` · 🕒 ${esc(s.period)}` : ''}${s.payment ? ` · ${esc(s.payment)}` : ''}</p>
          ${s.items && s.items.length ? `<ul class="items">${s.items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
          ${s.note ? `<p class="small" style="margin:8px 0 0;color:#FDE68A">💬 ${esc(s.note)}</p>` : ''}
          <div style="margin-top:10px">${Number(s.toCollect) > 0 ? `<span class="collect">💵 Cobrar ${money(s.toCollect)}</span>` : '<span class="paid">✓ Pedido já pago</span>'}</div>
          ${st === 'Entregue' ? `<p class="tiny" style="margin:8px 0 0;color:var(--ok)">Entregue ${s.at ? new Date(s.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''}${Number(s.collected) ? ` · recebeu ${money(s.collected)}${s.collectedVia ? ' (' + esc(s.collectedVia) + ')' : ''}` : ''}</p>` : ''}
          ${st === 'Não entregue' ? `<p class="tiny" style="margin:8px 0 0;color:var(--red)">${esc(s.note || 'Não entregue')}</p>` : ''}
        </div>
      </div>
      ${closed ? '' : st === 'Pendente' ? `
        <div class="grid2">
          <a class="btn" href="https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${enc(q)}" target="_blank" rel="noopener">📍 Maps</a>
          <a class="btn" href="https://waze.com/ul?q=${enc(q)}&navigate=yes" target="_blank" rel="noopener">🚗 Waze</a>
          ${s.phone ? `<a class="btn btn-wa" href="https://wa.me/${waNum(s.phone)}?text=${enc(waTxt)}" target="_blank" rel="noopener">💬 A caminho</a>
          <a class="btn" href="tel:+${waNum(s.phone)}">📞 Ligar</a>` : ''}
        </div>
        <div class="grid2">
          <button class="btn btn-ok" data-act="deliver" data-idx="${i}">✅ Entregue</button>
          <button class="btn btn-no" data-act="fail" data-idx="${i}">✖ Não entregue</button>
        </div>` : `<button class="btn w100 small" data-act="undo" data-idx="${i}" style="min-height:40px">↩ Desfazer</button>`}
    </div>`;
  }

  /* ---------- sheets ---------- */
  function openSheet(html) { $('#sheetBody').innerHTML = html; $('#sheet').classList.remove('hidden'); }
  function closeSheet() { $('#sheet').classList.add('hidden'); $('#sheetBody').innerHTML = ''; }
  $('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet' || e.target.closest('[data-sheet-close]')) closeSheet(); });

  function deliverSheet(i) {
    const s = stopsOf(route())[i];
    const due = Number(s.toCollect) || 0;
    openSheet(`<form id="dForm" class="stack" data-idx="${i}">
      <h2 style="font-size:19px">Confirmar entrega</h2>
      <p class="muted small" style="margin:0">${esc(s.customer)} · pedido #${esc(s.orderId)}</p>
      ${due > 0 ? `
        <div class="collect" style="font-size:15px">💵 Valor do pedido: ${money(due)}</div>
        <div><label for="dVal">Valor recebido</label><input id="dVal" class="field" inputmode="decimal" value="${due.toFixed(2).replace('.', ',')}"></div>
        <div><label>Forma de pagamento</label><div class="chips" id="dVia">${METHODS.map((m, k) => `<button type="button" class="chip${k === 0 ? ' on' : ''}" data-chip="${m}">${m}</button>`).join('')}</div></div>`
      : `<div class="paid">✓ Pedido já pago, não precisa cobrar</div>`}
      <div><label for="dNote">Observação (opcional)</label><input id="dNote" class="field" placeholder="Ex.: entregue para o porteiro"></div>
      <div class="grid2"><button type="button" class="btn" data-sheet-close>Voltar</button><button class="btn btn-ok" data-sheet-ok>Confirmar entrega</button></div>
    </form>`);
  }
  function failSheet(i) {
    const s = stopsOf(route())[i];
    openSheet(`<form id="fForm" class="stack" data-idx="${i}">
      <h2 style="font-size:19px">Não foi possível entregar</h2>
      <p class="muted small" style="margin:0">${esc(s.customer)} · pedido #${esc(s.orderId)}</p>
      <div><label>Motivo</label><div class="chips" id="fWhy">${REASONS.map((m, k) => `<button type="button" class="chip${k === 0 ? ' on' : ''}" data-chip="${m}">${m}</button>`).join('')}</div></div>
      <div><label for="fNote">Detalhes (opcional)</label><textarea id="fNote" class="field" placeholder="Ex.: ninguém atendeu, liguei 2 vezes"></textarea></div>
      <div class="grid2"><button type="button" class="btn" data-sheet-close>Voltar</button><button class="btn btn-no" data-sheet-ok>Registrar</button></div>
    </form>`);
  }
  function finishAskSheet() {
    const r = route(), left = stopsOf(r).length - doneCount(r);
    openSheet(`<div class="stack">
      <h2 style="font-size:19px">Finalizar com ${left} parada${left === 1 ? '' : 's'} pendente${left === 1 ? '' : 's'}?</h2>
      <p class="muted small" style="margin:0">As paradas pendentes continuam sem baixa e a loja pode colocá-las numa próxima rota.</p>
      <div class="grid2"><button type="button" class="btn" data-sheet-close>Voltar</button><button class="btn btn-gold" data-act="finish" data-sheet-ok>Finalizar</button></div>
    </div>`);
  }

  document.addEventListener('click', e => {
    const chip = e.target.closest('[data-chip]');
    if (chip) { chip.parentElement.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === chip)); return; }
    const rt = e.target.closest('[data-route]');
    if (rt) { S.rid = rt.dataset.route; window.scrollTo(0, 0); history.pushState({ rid: S.rid }, ''); return render(); }
    const a = e.target.closest('[data-act]');
    if (!a || a.disabled) return;
    const i = a.dataset.idx != null ? Number(a.dataset.idx) : null;
    const k = a.dataset.act;
    if (k === 'start') return act('start', null, null, 'Rota iniciada. Boa entrega!');
    if (k === 'finish') return act('finish', null, null, 'Rota finalizada 🏁');
    if (k === 'finish-ask') return finishAskSheet();
    if (k === 'deliver') return deliverSheet(i);
    if (k === 'fail') return failSheet(i);
    if (k === 'undo') return act('stop', i, { status: 'Pendente' }, 'Baixa desfeita');
  });

  document.addEventListener('submit', e => {
    const f = e.target;
    if (f.id === 'dForm') {
      e.preventDefault();
      const i = Number(f.dataset.idx);
      const s = stopsOf(route())[i];
      const due = Number(s.toCollect) || 0;
      let collected = 0, via = 'Já pago';
      if (due > 0) {
        collected = Number(String($('#dVal').value).replace(/\./g, '').replace(',', '.')) || 0;
        via = ($('#dVia .chip.on') || {}).dataset?.chip || 'Dinheiro';
        if (collected <= 0) return toast('Informe o valor recebido.');
      }
      return act('stop', i, { status: 'Entregue', collected, collectedVia: via, note: $('#dNote').value.trim() }, 'Entrega confirmada ✅');
    }
    if (f.id === 'fForm') {
      e.preventDefault();
      const i = Number(f.dataset.idx);
      const why = ($('#fWhy .chip.on') || {}).dataset?.chip || 'Outro';
      const det = $('#fNote').value.trim();
      return act('stop', i, { status: 'Não entregue', note: det ? `${why}: ${det}` : why }, 'Registrado');
    }
  });

  $('#backBtn').addEventListener('click', () => { if (history.state && history.state.rid) history.back(); else { S.rid = null; render(); } });
  window.addEventListener('popstate', () => { S.rid = (history.state && history.state.rid) || null; closeSheet(); render(); });
  $('#refreshBtn').addEventListener('click', () => load(false));
  $('#logoutBtn').addEventListener('click', () => openSheet(`<div class="stack">
      <h2 style="font-size:19px">Sair do app?</h2>
      <p class="muted small" style="margin:0">Você vai precisar do celular e do PIN para entrar de novo.</p>
      <div class="grid2"><button type="button" class="btn" data-sheet-close>Voltar</button><button type="button" class="btn btn-no" id="doLogout">Sair</button></div>
    </div>`));
  document.addEventListener('click', e => { if (e.target.id === 'doLogout') { closeSheet(); logout(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.cred) load(true); });

  /* ---------- início ---------- */
  (async function init() {
    const c = loadCred();
    if (!c) return showLogin();
    S.cred = c;
    try { enterApp(await DB.courierRoutes(c.phone, c.pin)); }
    catch (err) {
      if (err.code === 'login_invalido' || err.code === 'bloqueado') { logout(); return showLogin(errMsg(err)); }
      $('#lPhone').value = c.phone; showLogin(errMsg(err));
    }
  })();
})();

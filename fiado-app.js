/*!
 * Alex Premium 018 — fiado-app.js (app de celular do fiado, /fiado.html)
 * Disparo rápido das cobranças do dia pelo WhatsApp, clientes, compras e recebimentos.
 * Usa a mesma tabela (ap018_fiado) e as mesmas regras (fiado-core.js) da aba Fiado do painel.
 */
(function () {
  'use strict';
  const { CONFIG, DB, U } = window.AP;
  const C = window.APFiadoCore;
  const { cfg, today, addDays, diffDays, fmtDate, r2, tail, first, fmtPhone, wa, calc, chargeMsg, statementMsg, thanksMsg, parseMoney } = C;
  const $ = (s, r = document) => r.querySelector(s);
  const METHODS = ['Dinheiro', 'Pix', 'Cartão', 'Maquininha', 'Outro'];
  const S = { rows: [], list: [], orders: [], filter: 'owe', q: '', run: null, sheet: null, loading: false };
  const esc = U.esc, money = U.money;

  /* ---------- util ---------- */
  let tt;
  function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2600); }
  const hasWa = c => U.waPhone(c.phone).length >= 12;
  const pill = k => {
    if (k.status === 'late') return `<span class="pill p-late">Vencido ${k.lateDays}d</span>`;
    if (k.status === 'soon') { const d = diffDays(k.nextDue, today()); return `<span class="pill p-soon">${d === 0 ? 'Vence hoje' : d === 1 ? 'Vence amanhã' : `Vence em ${d}d`}</span>`; }
    if (k.status === 'ok') return `<span class="pill p-ok">Em dia</span>`;
    if (k.status === 'credit') return `<span class="pill p-ok">Crédito</span>`;
    return '<span class="pill p-paid">Quitado</span>';
  };
  const byId = id => S.list.find(c => c.id === id);

  async function guard(fn) {
    try {
      if (!(await DB.ensureSession())) return showLogin('Sua sessão expirou. Entre de novo.');
      return await fn();
    } catch (e) {
      if (e && e.auth) { DB.logout(); return showLogin('Sua sessão expirou. Entre de novo.'); }
      console.error(e); toast('Sem conexão ou erro ao salvar. Tente de novo.');
      return false;
    }
  }

  /* ---------- dados ---------- */
  async function load(silent) {
    if (S.loading) return;
    S.loading = true;
    await guard(async () => {
      const [rows, orders] = await Promise.all([DB.getFiado(), DB.getOrders().catch(() => [])]);
      S.rows = rows; S.orders = orders.filter(o => o.fiadoId);
      S.list = C.split(S.rows);
      // pagamentos online (cartão SumUp) que já caíram entram sozinhos na conta
      for (const c of C.reconcile(S.list, S.orders)) {
        await DB.saveFiado(c);
        const i = S.rows.findIndex(x => x.id === c.id); if (i >= 0) S.rows[i] = c;
        toast(`💳 Pagamento online de ${first(c.name)} lançado`);
      }
      S.list = C.split(S.rows);
      render();
      if (!silent) toast('Atualizado');
    });
    S.loading = false;
  }
  async function save(c, msg) {
    return guard(async () => {
      c.updatedAt = new Date().toISOString();
      await DB.saveFiado(c);
      const i = S.rows.findIndex(x => x.id === c.id);
      if (i >= 0) S.rows[i] = c; else S.rows.push(c);
      S.list = C.split(S.rows);
      if (msg) toast(msg);
      render();
      if (S.sheet && S.sheet.id) openClient(S.sheet.id, S.sheet.form);
      return true;
    });
  }

  // Cobrança: garante o link do cartão com o valor atual, registra e abre o WhatsApp (janela aberta já no toque)
  async function sendCharge(id, win) {
    let c = byId(id); if (!c) { if (win) win.close(); return null; }
    try { const up = await C.ensureCardLink(c, calc(c), S.orders); if (up) { c = up; if (!S.orders.some(o => o.id === up.card.orderId)) S.orders.push({ id: up.card.orderId, fiadoId: c.id }); } }
    catch (e) { console.warn('cartão', e); toast('Link do cartão indisponível; vai só o Pix.'); }
    c = { ...c, lastCharge: new Date().toISOString() };
    const ok = await save(c);
    const url = wa(c.phone, chargeMsg(c, calc(c)));
    if (win) win.location.href = url; else location.href = url;
    return ok ? c : null;
  }
  const pixBtn = (c, k, cls) => { const code = C.pixMsg(c, k); return code ? `<a class="btn ${cls || ''}" target="_blank" rel="noopener" href="${wa(c.phone, code)}">📋 Pix copia e cola</a>` : ''; };

  /* ---------- telas ---------- */
  function showLogin(err) {
    $('#appView').classList.add('hidden');
    $('#loginView').classList.remove('hidden');
    $('#lErr').textContent = err || '';
    closeSheet();
  }
  function showApp() {
    $('#loginView').classList.add('hidden');
    $('#appView').classList.remove('hidden');
    load(true);
  }

  function render() {
    if (S.run) return renderRun();
    const rows = S.list.map(c => ({ c, k: calc(c) }));
    const { todo, done } = C.queue(S.list);
    const owe = rows.filter(r => r.k.balance > 0.004);
    const toReceive = owe.reduce((s, r) => s + r.k.balance, 0);
    const late = rows.filter(r => r.k.status === 'late');
    const lateVal = late.reduce((s, r) => s + r.k.overdueVal, 0);
    const qTotal = todo.reduce((s, r) => s + r.k.balance, 0);
    const q = S.q.toLowerCase();
    const shown = rows.filter(r => {
      if (q && !`${r.c.name} ${tail(r.c.phone)}`.toLowerCase().includes(q)) return false;
      if (S.filter === 'owe') return r.k.balance > 0.004;
      if (S.filter === 'late') return r.k.status === 'late';
      if (S.filter === 'paid') return r.k.balance <= 0.004;
      return true;
    }).sort((a, b) => (b.k.status === 'late') - (a.k.status === 'late') || b.k.lateDays - a.k.lateDays || b.k.balance - a.k.balance || String(a.c.name).localeCompare(String(b.c.name)));
    $('#hSub').textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
    const segBtn = (v, l) => `<button class="${S.filter === v ? 'on' : ''}" data-filter="${v}">${l}</button>`;

    $('#main').innerHTML = `
      <div class="card stack" style="${todo.length ? 'border-color:#5B4A12;background:linear-gradient(160deg,#1A1708,#10141F)' : ''}">
        <div class="row between"><h2 style="font-size:19px">📣 Cobranças de hoje</h2>${todo.length ? `<span class="pill p-soon">${todo.length} para enviar</span>` : '<span class="pill p-paid">em dia ✓</span>'}</div>
        ${todo.length ? `
          <p class="small muted" style="margin:0">${todo.length} cliente(s) · <b style="color:var(--txt)">${money(qTotal)}</b> em aberto. ${todo.filter(r => r.k.status === 'late').length} atrasado(s), ${todo.filter(r => r.k.status !== 'late').length} vencendo.</p>
          <button class="btn btn-wa btn-big w100" data-run>▶ Disparar cobranças (${todo.length})</button>
          <p class="tiny muted" style="margin:0">O WhatsApp abre com a mensagem pronta para cada cliente. Envie, volte para o app e o próximo já aparece.</p>`
        : `<p class="small muted" style="margin:0">Nenhuma cobrança para hoje.${done.length ? ` Já enviadas: ${done.map(r => esc(first(r.c.name))).join(', ')}.` : ''}</p>`}
      </div>
      <div class="grid2">
        <div class="card kpi"><span>A receber</span><b>${money(toReceive)}</b><span>${owe.length} cliente(s)</span></div>
        <div class="card kpi" style="${late.length ? 'border-color:#7F1D1D' : ''}"><span>Vencido</span><b style="${late.length ? 'color:var(--red)' : ''}">${money(lateVal)}</b><span>${late.length} atrasado(s)</span></div>
      </div>
      <input class="field" id="q" placeholder="🔎 Buscar cliente" value="${esc(S.q)}" autocomplete="off">
      <div class="seg">${segBtn('owe', 'Devendo')}${segBtn('late', `Vencidos${late.length ? ` (${late.length})` : ''}`)}${segBtn('paid', 'Quitados')}${segBtn('all', 'Todos')}</div>
      <div>${shown.length ? shown.map(({ c, k }) => `
        <button class="cli ${k.status === 'late' ? 'late-border' : ''}" data-open="${esc(c.id)}">
          <div class="n"><b>${esc(c.name)}</b><span class="tiny muted">${esc(fmtPhone(c.phone))}</span><div style="margin-top:4px">${pill(k)}</div></div>
          <div class="v" style="${k.status === 'late' ? 'color:var(--red)' : k.balance <= 0.004 ? 'color:var(--ok)' : ''}">${money(Math.max(0, k.balance))}</div>
        </button>`).join('') : `<div class="card muted small" style="text-align:center">${S.list.length ? 'Ninguém neste filtro.' : 'Nenhum cliente ainda. Toque no <b>+</b> para abrir a primeira conta.'}</div>`}
      </div>`;
  }

  /* ---------- disparo em sequência ---------- */
  function startRun() {
    const ids = C.queue(S.list).todo.map(r => r.c.id);
    if (!ids.length) return toast('Nada para cobrar hoje');
    S.run = { ids, i: 0, sent: 0, skipped: 0, waiting: false };
    render();
    window.scrollTo(0, 0);
  }
  function renderRun() {
    const R = S.run;
    const total = R.ids.length;
    $('#fab').classList.add('hidden');
    if (R.i >= total) {
      $('#main').innerHTML = `<div class="card stack" style="text-align:center">
        <div style="font-size:54px">✅</div><h2>Cobranças do dia finalizadas</h2>
        <p class="muted">${R.sent} enviada(s)${R.skipped ? ` · ${R.skipped} pulada(s)` : ''}</p>
        <button class="btn btn-gold w100" data-run-exit>Voltar</button></div>`;
      return;
    }
    const c = byId(R.ids[R.i]);
    if (!c) { R.i++; return renderRun(); }
    const k = calc(c);
    const msg = chargeMsg(c, k);
    $('#main').innerHTML = `
      <div class="row between"><b>Disparo ${R.i + 1} de ${total}</b><button class="btn" style="min-height:38px" data-run-exit>Parar</button></div>
      <div class="prog"><i style="width:${(R.i / total) * 100}%"></i></div>
      <div class="card stack">
        <div class="row between"><div><h2 style="font-size:22px">${esc(c.name)}</h2><span class="tiny muted">${esc(fmtPhone(c.phone))}</span></div>${pill(k)}</div>
        <div class="grid2"><div class="kpi"><span>Em aberto</span><b>${money(k.balance)}</b></div><div class="kpi"><span>Vencido</span><b style="${k.overdueVal ? 'color:var(--red)' : ''}">${money(k.overdueVal)}</b></div></div>
        <details><summary class="small muted" style="cursor:pointer">Ver mensagem</summary><div class="msg" style="margin-top:8px">${esc(msg)}</div></details>
        ${R.waiting ? `<p class="small" style="margin:0;color:var(--ok)">✓ Cobrança aberta no WhatsApp.${C.pixMsg(c, k) ? ' Agora mande o <b>Pix copia e cola</b> (2ª mensagem) e toque em <b>Próximo</b>.' : ' Enviou? Toque em <b>Próximo</b>.'}</p>` : ''}
        ${R.waiting ? `${pixBtn(c, k, 'btn-gold btn-big w100') || ''}<a class="btn w100" href="${wa(c.phone, msg)}" target="_blank" rel="noopener">💬 Abrir a cobrança de novo</a>`
          : `<button class="btn btn-wa btn-big w100" data-run-send>💬 Enviar no WhatsApp</button>`}
        <div class="grid2">
          <button class="btn" data-run-skip>Pular hoje</button>
          <button class="btn ${R.waiting ? 'btn-gold' : ''}" data-run-next>Próximo ›</button>
        </div>
      </div>`;
  }
  async function runSent() {
    const R = S.run; if (!R || R.waiting) return;
    const win = window.open('about:blank', '_blank');
    R.waiting = true; R.sent++;
    await sendCharge(R.ids[R.i], win);
    renderRun();
  }
  function runNext() { const R = S.run; if (!R) return; R.i++; R.waiting = false; renderRun(); window.scrollTo(0, 0); }
  async function runSkip() {
    const R = S.run; if (!R) return;
    const c = byId(R.ids[R.i]);
    if (c && !R.waiting) { R.skipped++; save({ ...c, skip: today() }); }
    runNext();
  }

  /* ---------- ficha do cliente (folha de baixo) ---------- */
  function openSheet(html) {
    $('#sheetIn').innerHTML = html;
    $('#sheet').classList.remove('hidden'); $('#sheetBg').classList.remove('hidden');
    $('#sheet').scrollTop = 0;
  }
  function closeSheet() { S.sheet = null; $('#sheet').classList.add('hidden'); $('#sheetBg').classList.add('hidden'); }

  function openClient(id, form) {
    const c = byId(id);
    if (!c) return closeSheet();
    S.sheet = { id, form: form || null };
    const k = calc(c), t = today(), { days } = cfg();
    const f = S.sheet.form;
    const buyForm = `<form id="fBuy" class="card stack">
        <h3>🛍️ Nova compra</h3>
        <div><label>O que levou</label><input name="desc" class="field" required placeholder="Ex.: 1 perfume + 1 camiseta"></div>
        <div class="grid2"><div><label>Valor (R$)</label><input name="amount" class="field" inputmode="decimal" required placeholder="0,00"></div>
        <div><label>Vence em</label><input name="due" type="date" class="field" value="${addDays(t, days)}"></div></div>
        <div class="grid3">${[7, 15, 30].map(n => `<button type="button" class="btn" style="min-height:40px" data-due="${n}">${n} dias</button>`).join('')}</div>
        ${k.limit ? `<p class="tiny ${k.over ? '' : 'muted'}" style="margin:0;${k.over ? 'color:var(--red)' : ''}">Limite ${money(k.limit)} · disponível ${money(Math.max(0, k.limit - Math.max(0, k.balance)))}</p>` : ''}
        <div class="grid2"><button type="button" class="btn" data-form="">Cancelar</button><button class="btn btn-gold">Lançar</button></div>
      </form>`;
    const payForm = `<form id="fPay" class="card stack">
        <h3>💵 Recebi</h3>
        <div class="grid2"><div><label>Valor (R$)</label><input name="amount" class="field" inputmode="decimal" required value="${k.balance > 0 ? k.balance.toFixed(2).replace('.', ',') : ''}"></div>
        <div><label>Forma</label><select name="method" class="field">${METHODS.map(m => `<option>${m}</option>`).join('')}</select></div></div>
        <label class="chk"><input type="checkbox" name="thanks" ${hasWa(c) ? 'checked' : 'disabled'}> Mandar recibo no WhatsApp</label>
        <div class="grid2"><button type="button" class="btn" data-form="">Cancelar</button><button class="btn btn-gold">Registrar</button></div>
      </form>`;
    openSheet(`
      <div class="row between" style="margin-bottom:10px"><div style="min-width:0"><h2 style="font-size:21px">${esc(c.name)}</h2><span class="tiny muted">${esc(fmtPhone(c.phone))}${c.note ? ' · ' + esc(c.note) : ''}</span></div><button class="icon-btn" data-close aria-label="Fechar">✕</button></div>
      <div class="stack">
        <div class="grid3" style="text-align:center">
          <div class="card kpi" style="padding:10px"><span>Comprou</span><b style="font-size:15px">${money(k.bought)}</b></div>
          <div class="card kpi" style="padding:10px"><span>Pagou</span><b style="font-size:15px">${money(k.paid)}</b></div>
          <div class="card kpi" style="padding:10px;${k.status === 'late' ? 'border-color:#7F1D1D' : ''}"><span>${k.balance < -0.004 ? 'Crédito' : 'Deve'}</span><b style="font-size:15px;${k.status === 'late' ? 'color:var(--red)' : k.balance <= 0.004 ? 'color:var(--ok)' : ''}">${money(Math.abs(k.balance))}</b></div>
        </div>
        <div>${pill(k)}${k.over ? ' <span class="pill p-late">Acima do limite</span>' : ''}${c.lastCharge ? ` <span class="tiny muted">· cobrado ${fmtDate(C.iso(c.lastCharge))}</span>` : ''}</div>
        ${f === 'buy' ? buyForm : f === 'pay' ? payForm : f === 'edit' ? clientForm(c) : `
          ${hasWa(c) && k.balance > 0.004 ? `<button class="btn btn-wa btn-big w100" data-charge="${esc(c.id)}">💬 Cobrar no WhatsApp</button>${pixBtn(c, k, 'w100')}` : ''}
          <div class="grid2"><button class="btn btn-gold" data-form="pay">💵 Recebi</button><button class="btn" data-form="buy">🛍️ Compra</button></div>
          <div class="grid2">${hasWa(c) && k.ents.length ? `<a class="btn" target="_blank" rel="noopener" href="${wa(c.phone, statementMsg(c, k))}">📄 Extrato</a>` : '<span></span>'}<button class="btn" data-form="edit">✏️ Editar</button></div>`}
        <h3 style="margin-top:6px">Extrato</h3>
        <div>${k.ents.length ? k.ents.slice().reverse().map(e => {
          const ob = e.type === 'buy' ? k.open.find(b => b.id === e.id) : null;
          const late = ob && ob.due && ob.due < t;
          return `<div class="ent"><span>${e.type === 'buy' ? '🛍️' : '✅'}</span>
            <div class="d"><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${e.type === 'buy' ? esc(e.desc || 'Compra') : `Pagamento${e.method ? ' · ' + esc(e.method) : ''}`}</div>
            <div class="tiny" style="color:${late ? 'var(--red)' : 'var(--mut)'}">${fmtDate(e.date)}${e.type === 'buy' && e.due ? ` · vence ${fmtDate(e.due)}` : ''}${ob ? ` · falta ${money(ob.left)}` : e.type === 'buy' ? ' · pago' : ''}</div></div>
            <b style="${e.type === 'pay' ? 'color:var(--ok)' : ''}">${e.type === 'pay' ? '−' : ''}${money(e.amount)}</b>
            <button class="icon-btn" style="width:34px;height:34px;font-size:14px" data-del="${esc(e.id)}" aria-label="Apagar">🗑</button></div>`;
        }).join('') : '<p class="muted small">Sem lançamentos.</p>'}</div>
      </div>`);
  }

  function clientForm(c) {
    return `<form id="fClient" class="card stack" novalidate>
      <h3>${c ? '✏️ Editar cliente' : '➕ Novo cliente no fiado'}</h3>
      <input type="hidden" name="cid" value="${c ? esc(c.id) : ''}">
      <div><label>Nome</label><input name="name" class="field" required value="${c ? esc(c.name) : ''}" autocomplete="off"></div>
      <div><label>WhatsApp com DDD</label><input name="phone" class="field" inputmode="tel" required placeholder="(18) 99999-9999" value="${c ? esc(c.phone) : ''}"></div>
      <div class="grid2"><div><label>Limite (opcional)</label><input name="limit" class="field" inputmode="decimal" value="${c && c.limit ? String(c.limit).replace('.', ',') : ''}"></div>
      <div><label>Observação</label><input name="note" class="field" value="${c ? esc(c.note || '') : ''}"></div></div>
      ${c ? '' : `<div><label>Primeira compra (opcional)</label><input name="desc" class="field" placeholder="O que levou"></div>
      <div class="grid2"><div><label>Valor (R$)</label><input name="amount" class="field" inputmode="decimal" placeholder="0,00"></div><div><label>Vence em</label><input name="due" type="date" class="field" value="${addDays(today(), cfg().days)}"></div></div>`}
      <div class="grid2"><button type="button" class="btn" ${c ? 'data-form=""' : 'data-close'}>Cancelar</button><button class="btn btn-gold">Salvar</button></div>
      ${c ? '<button type="button" class="btn w100" style="color:var(--red)" data-remove>Excluir cliente</button>' : ''}
    </form>`;
  }

  function openMenu() {
    const { pix, days, before, repeat } = cfg();
    openSheet(`
      <div class="row between" style="margin-bottom:10px"><h2>⚙️ Ajustes</h2><button class="icon-btn" data-close aria-label="Fechar">✕</button></div>
      <form id="fCfg" class="card stack">
        <div><label>Chave Pix (vai na mensagem de cobrança)</label><input name="pix" class="field" value="${esc(pix)}" placeholder="CPF, CNPJ, celular ou e-mail"></div>
        <div class="grid3">
          <div><label>Prazo (dias)</label><input name="days" type="number" min="1" max="120" class="field" value="${days}"></div>
          <div><label>Lembrar antes</label><select name="before" class="field"><option value="0" ${before === 0 ? 'selected' : ''}>No dia</option><option value="1" ${before === 1 ? 'selected' : ''}>1 dia</option><option value="2" ${before === 2 ? 'selected' : ''}>2 dias</option></select></div>
          <div><label>Atrasado: repetir</label><select name="repeat" class="field">${[2, 3, 5, 7].map(n => `<option value="${n}" ${repeat === n ? 'selected' : ''}>${n} dias</option>`).join('')}</select></div>
        </div>
        <label class="chk"><input type="checkbox" name="card" ${cfg().card ? 'checked' : ''} ${CONFIG.PAY_ONLINE ? '' : 'disabled'}> Link de cartão (SumUp) na cobrança</label>
        <button class="btn btn-gold w100">Salvar ajustes</button>
        <p class="tiny muted" style="margin:0">Valem aqui e na aba Fiado do painel.</p>
      </form>
      <div class="stack" style="margin-top:12px">
        <a class="btn w100" href="admin.html">🖥️ Abrir o painel completo</a>
        <button class="btn w100" data-install>📲 Como instalar na tela inicial</button>
        <button class="btn w100" style="color:var(--red)" data-logout>Sair</button>
      </div>`);
  }

  /* ---------- eventos ---------- */
  document.addEventListener('click', async e => {
    const t = e.target;
    if (t.closest('#sheetBg') || t.closest('[data-close]')) return closeSheet();
    if (t.closest('#btnReload')) return load();
    if (t.closest('#btnMenu')) return openMenu();
    if (t.closest('#fab')) { S.sheet = null; return openSheet(`<div class="row between" style="margin-bottom:10px"><span></span><button class="icon-btn" data-close aria-label="Fechar">✕</button></div>${clientForm(null)}`); }
    const fl = t.closest('[data-filter]'); if (fl) { S.filter = fl.dataset.filter; return render(); }
    if (t.closest('[data-run]')) return startRun();
    if (t.closest('[data-run-exit]')) { S.run = null; $('#fab').classList.remove('hidden'); return render(); }
    if (t.closest('[data-run-send]')) return runSent();
    if (t.closest('[data-run-next]')) { if (!S.run.waiting && !confirm('Ainda não enviou para este cliente. Ir para o próximo mesmo assim?')) return; return runNext(); }
    if (t.closest('[data-run-skip]')) return runSkip();
    const op = t.closest('[data-open]'); if (op) return openClient(op.dataset.open);
    const fm = t.closest('[data-form]'); if (fm && S.sheet) return openClient(S.sheet.id, fm.dataset.form || null);
    const du = t.closest('[data-due]'); if (du) { $('#fBuy').due.value = addDays(today(), Number(du.dataset.due)); return; }
    const ch = t.closest('[data-charge]'); if (ch) { const win = window.open('about:blank', '_blank'); await sendCharge(ch.dataset.charge, win); return; }
    const dl = t.closest('[data-del]');
    if (dl && S.sheet) {
      const c = byId(S.sheet.id); const en = c && (c.entries || []).find(x => x.id === dl.dataset.del);
      if (en && confirm(`Apagar ${en.type === 'buy' ? 'a compra' : 'o pagamento'} de ${money(en.amount)}?`)) save({ ...c, entries: c.entries.filter(x => x.id !== en.id) }, 'Lançamento apagado');
      return;
    }
    if (t.closest('[data-remove]') && S.sheet) {
      const c = byId(S.sheet.id); if (!c) return;
      const k = calc(c);
      if (!confirm(`Excluir ${c.name}${k.balance > 0.004 ? ` com ${money(k.balance)} em aberto` : ''}? O extrato será apagado.`)) return;
      await guard(async () => { await DB.deleteFiado(c.id); S.rows = S.rows.filter(x => x.id !== c.id); S.list = C.split(S.rows); closeSheet(); render(); toast('Cliente excluído'); });
      return;
    }
    if (t.closest('[data-logout]')) { DB.logout(); closeSheet(); return showLogin(); }
    if (t.closest('[data-install]')) { alert('Android (Chrome): toque nos 3 pontinhos ⋮ → "Adicionar à tela inicial" ou "Instalar app".\n\niPhone (Safari): toque em Compartilhar ⬆️ → "Adicionar à Tela de Início".'); return; }
  });

  document.addEventListener('input', e => {
    if (e.target.id !== 'q') return;
    S.q = e.target.value; const pos = e.target.selectionStart;
    render(); const q = $('#q'); q.focus(); q.setSelectionRange(pos, pos);
  });

  document.addEventListener('submit', async e => {
    const f = e.target;
    if (f.id === 'loginForm') {
      e.preventDefault();
      const btn = f.querySelector('button[type=submit]'); btn.disabled = true; $('#lErr').textContent = '';
      const ok = await DB.login($('#lPass').value, $('#lKeep').checked);
      btn.disabled = false;
      if (!ok) { $('#lErr').textContent = 'Senha incorreta.'; return; }
      $('#lPass').value = '';
      return showApp();
    }
    if (!['fClient', 'fBuy', 'fPay', 'fCfg'].includes(f.id)) return;
    e.preventDefault();
    const now = new Date().toISOString();
    if (f.id === 'fCfg') {
      const row = C.cfgRow({ pix: f.pix.value.trim(), days: Math.max(1, Math.min(120, Number(f.days.value) || 30)), before: Number(f.before.value) || 0, repeat: Number(f.repeat.value) || 3, card: f.card.checked });
      if (await save(row, 'Ajustes salvos')) { C.setCfgRow(row); closeSheet(); }
      return;
    }
    if (f.id === 'fClient') {
      const name = f.name.value.trim(), phone = f.phone.value.trim();
      if (!name || U.digits(phone).length < 10) return toast('Informe nome e WhatsApp com DDD');
      const old = f.cid.value ? byId(f.cid.value) : null;
      const dup = S.list.find(x => x.id !== (old && old.id) && tail(x.phone) === tail(phone));
      if (dup) { toast(`${dup.name} já tem conta`); return openClient(dup.id); }
      const c = { ...(old || { id: U.uid('fd'), entries: [], createdAt: now }), name, phone, limit: r2(parseMoney(f.limit.value)), note: f.note.value.trim() };
      if (!old && f.desc && f.desc.value.trim() && parseMoney(f.amount.value) > 0) c.entries = [{ id: U.uid('fe'), type: 'buy', desc: f.desc.value.trim(), amount: r2(parseMoney(f.amount.value)), date: today(), due: f.due.value || '', createdAt: now }];
      S.sheet = { id: c.id, form: null };
      await save(c, old ? 'Cliente atualizado' : 'Conta aberta');
      return;
    }
    const c = S.sheet && byId(S.sheet.id); if (!c) return;
    const amount = r2(parseMoney(f.amount.value));
    if (!(amount > 0)) return toast('Informe um valor');
    if (f.id === 'fBuy') {
      const desc = f.desc.value.trim(); if (!desc) return toast('Descreva o que levou');
      const k = calc(c);
      if (k.limit && Math.max(0, k.balance) + amount > k.limit && !confirm(`Passa do limite de ${money(k.limit)}. Lançar mesmo assim?`)) return;
      S.sheet.form = null;
      return save({ ...c, entries: [...(c.entries || []), { id: U.uid('fe'), type: 'buy', desc, amount, date: today(), due: f.due.value || '', createdAt: now }] }, `Compra de ${money(amount)} lançada`);
    }
    if (f.id === 'fPay') {
      const nc = { ...c, entries: [...(c.entries || []), { id: U.uid('fe'), type: 'pay', amount, method: f.method.value, date: today(), desc: '', createdAt: now }] };
      const thanks = f.thanks.checked && hasWa(c);
      const win = thanks ? window.open('about:blank', '_blank') : null;
      S.sheet.form = null;
      const ok = await save(nc, `Pagamento de ${money(amount)} registrado`);
      if (win) { if (ok) win.location.href = wa(c.phone, thanksMsg(c, amount, calc(nc))); else win.close(); }
    }
  });

  // Ao voltar do WhatsApp para o app, atualiza (e no disparo mostra o botão Próximo)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || $('#appView').classList.contains('hidden')) return;
    if (S.run) renderRun(); else load(true);
  });

  /* ---------- início ---------- */
  DB.ensureSession().then(ok => ok ? showApp() : showLogin());
})();

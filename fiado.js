/*!
 * Alex Premium 018 — fiado.js (aba Fiado do painel)
 * Caderneta de fiado: clientes, compras a prazo, pagamentos (parciais ou totais), saldo, vencimentos e cobrança pelo WhatsApp.
 * Dados na tabela ap018_fiado (SQL em supabase/ap018_fiado.sql): um registro por cliente com a lista de lançamentos.
 */
(function () {
  'use strict';
  const { CONFIG, DB, U } = window.AP;
  const A = () => window.APAdmin;
  const S = () => window.APAdmin.state;
  const $ = (s, r = document) => r.querySelector(s);
  const CFG_KEY = 'ap018_fiado_cfg';
  const METHODS = ['Dinheiro', 'Pix', 'Cartão', 'Maquininha', 'Outro'];
  const SQL = `create table if not exists ap018_fiado (id text primary key, data jsonb not null, updated_at timestamptz default now());
alter table ap018_fiado enable row level security;
drop policy if exists ap018_admin_fiado on ap018_fiado;
create policy ap018_admin_fiado on ap018_fiado for all to authenticated
  using (auth.jwt()->>'email' = '${CONFIG.ADMIN_EMAIL}') with check (auth.jwt()->>'email' = '${CONFIG.ADMIN_EMAIL}');
grant all on ap018_fiado to authenticated;
revoke all on ap018_fiado from anon;`;

  const V = { q: '', filter: 'open', open: null, form: null };

  /* ---------- utilidades ---------- */
  const cfg = () => {
    let c = {};
    try { c = JSON.parse(localStorage.getItem(CFG_KEY) || '{}'); } catch (e) { /* vazio */ }
    const pix = c.pix ?? (/exemplo/.test(CONFIG.PIX_KEY || '') ? '' : CONFIG.PIX_KEY || '');
    return { pix, days: Number(c.days) || 30, before: c.before === undefined ? 1 : Number(c.before) || 0, repeat: Number(c.repeat) || 3 };
  };
  const saveCfg = c => localStorage.setItem(CFG_KEY, JSON.stringify(c));
  const iso = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
  const today = () => iso(new Date());
  const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };
  const diffDays = (a, b) => Math.round((new Date(a + 'T12:00:00') - new Date(b + 'T12:00:00')) / 864e5);
  const fmtDate = s => s ? new Date(s + 'T12:00:00').toLocaleDateString('pt-BR') : '';
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const tail = p => U.digits(p).slice(-11);
  const first = n => String(n || '').trim().split(/\s+/)[0] || '';
  const fmtPhone = p => { const d = tail(p); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : (d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : p || ''); };
  // api.whatsapp.com direto: o atalho wa.me estraga emojis (vira �) no redirecionamento do WhatsApp Web
  const wa = (phone, text) => `https://api.whatsapp.com/send/?phone=${U.waPhone(phone)}&text=${encodeURIComponent(text)}`;
  const list = () => S().fiado || [];
  const byId = id => list().find(c => c.id === id);

  /* ---------- cálculo: pagamentos abatem as compras mais antigas primeiro ---------- */
  function calc(c) {
    const ents = (c.entries || []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    const buys = ents.filter(e => e.type === 'buy').map(e => ({ ...e, left: r2(e.amount) }));
    const paid = ents.filter(e => e.type === 'pay').reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const bought = buys.reduce((s, e) => s + e.left, 0);
    let rest = paid;
    buys.forEach(b => { const use = Math.min(rest, b.left); b.left = r2(b.left - use); rest = r2(rest - use); });
    const open = buys.filter(b => b.left > 0.004);
    const t = today();
    const overdue = open.filter(b => b.due && b.due < t);
    const overdueVal = r2(overdue.reduce((s, b) => s + b.left, 0));
    const balance = r2(bought - paid);
    const nextDue = open.filter(b => b.due && b.due >= t).map(b => b.due).sort()[0] || '';
    const oldest = overdue.map(b => b.due).sort()[0] || '';
    const limit = Number(c.limit) || 0;
    let status = 'paid';
    if (balance > 0.004) status = overdue.length ? 'late' : (nextDue && diffDays(nextDue, t) <= 3 ? 'soon' : 'ok');
    else if (balance < -0.004) status = 'credit';
    return { ents, open, overdue, overdueVal, balance, bought: r2(bought), paid: r2(paid), nextDue, oldest, lateDays: oldest ? diffDays(t, oldest) : 0, limit, over: limit > 0 && balance > limit, status };
  }

  /* ---------- fila de cobranças do dia ----------
   * Entra na fila: saldo em aberto e WhatsApp válido, e
   *  - vencido: nunca cobrado ou última cobrança há "repeat" dias ou mais;
   *  - em dia: vencimento chega em até "before" dias (0 = só no dia) e ainda não foi cobrado nessa janela.
   * Quem já foi cobrado hoje ou foi pulado hoje sai da fila. */
  function queue() {
    const t = today(), { before, repeat } = cfg();
    const out = [], done = [];
    list().forEach(c => {
      const k = calc(c);
      if (k.balance <= 0.004 || U.waPhone(c.phone).length < 12) return;
      const last = c.lastCharge ? iso(c.lastCharge) : '';
      if (last === t || c.skip === t) { if (k.status === 'late' || (k.nextDue && diffDays(k.nextDue, t) <= before)) done.push({ c, k, skipped: c.skip === t && last !== t }); return; }
      let why = '';
      if (k.status === 'late') { if (!last || diffDays(t, last) >= repeat) why = `Atrasado há ${k.lateDays} dia${k.lateDays === 1 ? '' : 's'}${last ? ` · última cobrança ${fmtDate(last)}` : ''}`; }
      else if (k.nextDue) {
        const d = diffDays(k.nextDue, t);
        if (d <= before && (!last || last < addDays(k.nextDue, -before))) why = d === 0 ? 'Vence hoje' : d === 1 ? 'Vence amanhã' : `Vence em ${d} dias`;
      }
      if (why) out.push({ c, k, why });
    });
    out.sort((a, b) => (b.k.status === 'late') - (a.k.status === 'late') || b.k.lateDays - a.k.lateDays || b.k.balance - a.k.balance);
    return { todo: out, done };
  }

  function maybeNotify(n) {
    const t = today(), KEY = 'ap018_fiado_notified';
    if (!n || localStorage.getItem(KEY) === t) return;
    localStorage.setItem(KEY, t);
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification('Alex Premium 018 · fiado', { body: `${n} cobrança(s) de fiado para enviar hoje`, tag: 'ap018-fiado' }); } catch (e) { /* sem suporte */ }
    }
    setTimeout(() => A().toast(`📣 ${n} cobrança(s) de fiado para hoje — veja na aba Fiado`), 1500);
  }

  function queueCard() {
    const { todo, done } = queue();
    if (!todo.length && !done.length) return '';
    const nx = todo[0];
    return `<div class="kpi ${todo.length ? '!border-gold bg-amber-50/40' : ''}">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="font-extrabold text-lg">📣 Cobranças de hoje ${todo.length ? `<span class="st st-Aguardando">${todo.length} para enviar</span>` : '<span class="st st-Pago">tudo enviado ✓</span>'}</h2>
          <p class="text-xs text-slate-500">Quem vence hoje${cfg().before ? ' ou amanhã' : ''} e quem está atrasado (repete a cada ${cfg().repeat} dias). Clique em enviar: o WhatsApp abre com a mensagem pronta, você só aperta enviar lá e volta para a próxima.</p>
        </div>
        ${nx ? `<a class="btn-wa h-11 px-5 text-sm" target="_blank" rel="noopener" data-fd-charge="${U.esc(nx.c.id)}" href="${wa(nx.c.phone, chargeMsg(nx.c, nx.k))}">💬 Enviar próxima: ${U.esc(first(nx.c.name))} (1 de ${todo.length})</a>` : ''}
      </div>
      ${todo.length ? `<div class="mt-3 divide-y divide-slate-100">${todo.map((r, i) => `
        <div class="py-2 flex flex-wrap items-center gap-2 text-sm">
          <span class="w-5 text-xs text-slate-400">${i + 1}</span>
          <button class="flex-1 min-w-[180px] text-left" data-fd-open="${U.esc(r.c.id)}"><b>${U.esc(r.c.name)}</b> <span class="text-xs ${r.k.status === 'late' ? 'text-red-600 font-semibold' : 'text-slate-500'}">· ${U.esc(r.why)}</span></button>
          <span class="font-bold">${U.money(r.k.balance)}</span>
          <a class="btn-wa h-8 px-3 text-xs" target="_blank" rel="noopener" data-fd-charge="${U.esc(r.c.id)}" href="${wa(r.c.phone, chargeMsg(r.c, r.k))}">💬 Enviar</a>
          <button class="btn-ghost h-8 px-3 text-xs" data-fd-skip="${U.esc(r.c.id)}">Pular hoje</button>
        </div>`).join('')}</div>` : ''}
      ${done.length ? `<p class="mt-2 text-xs text-slate-500">Feitas hoje: ${done.map(r => `${U.esc(first(r.c.name))}${r.skipped ? ' (pulada)' : ' ✓'}`).join(', ')}</p>` : ''}
    </div>`;
  }

  const chip = (c, k) => {
    if (k.status === 'late') return `<span class="st st-Cancelado">Vencido há ${k.lateDays} dia${k.lateDays === 1 ? '' : 's'}</span>`;
    if (k.status === 'soon') { const d = diffDays(k.nextDue, today()); return `<span class="st st-Aguardando">${d === 0 ? 'Vence hoje' : `Vence em ${d} dia${d === 1 ? '' : 's'}`}</span>`; }
    if (k.status === 'ok') return `<span class="st st-Novo">Em dia${k.nextDue ? ` · vence ${fmtDate(k.nextDue)}` : ''}</span>`;
    if (k.status === 'credit') return `<span class="st st-Enviado">Crédito de ${U.money(-k.balance)}</span>`;
    return '<span class="st st-Pago">Quitado</span>';
  };

  /* ---------- mensagens ---------- */
  // Formatação do WhatsApp: *negrito*, _itálico_, ```monoespaçado``` e "> " citação. Cores só com emojis.
  const SITE = () => new URL('./', location.href).href.replace(/admin\.html.*$/, '');
  const HEAD = () => `✨ *${CONFIG.STORE_NAME.toUpperCase()}* ✨\n━━━━━━━━━━━━━━━`;
  const short = s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) : '';
  const payBlock = () => {
    const { pix } = cfg();
    return pix
      ? `💠 *Pague no Pix:*\n\`\`\`${pix}\`\`\`\n📲 Depois manda o comprovante aqui, por favor!`
      : `💳 Me avisa como prefere pagar: *Pix*, *dinheiro* ou *cartão*.`;
  };
  function chargeMsg(c, k) {
    const t = today();
    const items = k.open.map(b => {
      const late = b.due && b.due < t, d = b.due ? diffDays(b.due, t) : null;
      const dot = late ? '🔴' : d !== null && d <= 3 ? '🟡' : '🟢';
      const when = !b.due ? '' : late ? `venceu ${short(b.due)}` : d === 0 ? 'vence hoje' : d === 1 ? 'vence amanhã' : `vence ${short(b.due)}`;
      return `${dot} ${short(b.date)} · ${b.desc || 'Compra'}\n      *${U.money(b.left)}*${when ? ` · _${when}_` : ''}`;
    }).join('\n');
    const intro = k.status === 'late'
      ? `Passando pra lembrar que sua conta tem um valor *vencido desde ${fmtDate(k.oldest)}* 🔴`
      : `Passando pra lembrar do vencimento da sua conta${k.nextDue ? ` em *${fmtDate(k.nextDue)}*` : ''} 🗓️`;
    return `${HEAD()}\n\nOi, *${first(c.name)}*! Tudo bem? 😊\n${intro}\n\n🛍️ *Suas compras em aberto*\n${items}\n\n> 💰 *Total em aberto: ${U.money(k.balance)}*${k.status === 'late' && k.overdueVal < k.balance - 0.004 ? `\n> 🔴 Vencido: ${U.money(k.overdueVal)}` : ''}\n\n${payBlock()}\n\nQualquer dúvida é só chamar 💛\n🛒 Novidades: ${SITE()}`;
  }
  function statementMsg(c, k) {
    const rows = k.ents.slice(-15).map(e => e.type === 'buy'
      ? `🛍️ ${short(e.date)} · ${e.desc || 'Compra'}  *${U.money(e.amount)}*`
      : `✅ ${short(e.date)} · Pagamento${e.method ? ' ' + e.method : ''}  *−${U.money(e.amount)}*`).join('\n');
    const bal = k.balance > 0.004 ? `💰 *Saldo em aberto: ${U.money(k.balance)}*` : k.balance < -0.004 ? `💚 *Crédito: ${U.money(-k.balance)}*` : '💚 *Conta quitada* ✅';
    return `${HEAD()}\n\nOi, *${first(c.name)}*! 😊 Segue o extrato da sua conta:\n\n📋 *Extrato*\n${rows}\n\n> 🛍️ Compras: ${U.money(k.bought)}\n> ✅ Pagamentos: ${U.money(k.paid)}\n> ${bal}${k.balance > 0.004 ? `\n\n${payBlock()}` : ''}\n\n🛒 ${SITE()}`;
  }
  function thanksMsg(c, amount, k) {
    return `${HEAD()}\n\n✅ *Pagamento recebido!*\nOi, *${first(c.name)}*! Recebemos *${U.money(amount)}*. Muito obrigado! 💛\n\n${k.balance > 0.004 ? `> 💰 Saldo em aberto agora: *${U.money(k.balance)}*` : '> 💚 *Sua conta está quitada!* ✅'}\n\n🛒 Confira as novidades: ${SITE()}`;
  }

  /* ---------- persistência ---------- */
  async function save(c, msg) {
    try {
      await DB.saveFiado(c);
      const i = list().findIndex(x => x.id === c.id);
      if (i >= 0) S().fiado[i] = c; else S().fiado.push(c);
      if (msg) A().toast(msg);
      render(); if (V.open) openSheet(V.open);
      A().refresh(true);
      return true;
    } catch (e) { A().handleError(e, 'Não foi possível salvar o fiado.'); return false; }
  }

  /* ---------- aba ---------- */
  function setupCard() {
    return `<div class="kpi border-amber-300 bg-amber-50 space-y-3">
      <h2 class="font-extrabold text-lg">📒 Falta um passo para ativar o Fiado</h2>
      <p class="text-sm">A tabela do fiado ainda não existe no Supabase. Abra o <a class="underline font-semibold" target="_blank" rel="noopener" href="https://supabase.com/dashboard/project/${(CONFIG.SUPABASE_URL.match(/https:\/\/([^.]+)/) || [])[1] || ''}/sql/new">SQL Editor do Supabase</a>, cole o código abaixo e clique em <b>Run</b>. Depois clique em Atualizar aqui no painel.</p>
      <textarea class="field font-mono text-xs" rows="8" readonly id="fdSql">${U.esc(SQL)}</textarea>
      <div class="flex gap-2"><button class="btn-primary h-10 px-4 text-sm" data-fd-copysql>Copiar SQL</button><button class="btn-ghost h-10 px-4 text-sm" data-fd-reload>Já rodei, atualizar</button></div>
      <p class="text-[11px] text-slate-500">Detalhe técnico: ${U.esc(String(S().fiadoErr).slice(0, 180))}</p>
    </div>`;
  }

  function render() {
    const el = $('#tab-fiado');
    if (!el) return;
    if (S().fiadoErr && !list().length && /404|42P01|PGRST20|does not exist|relation/i.test(S().fiadoErr)) { el.innerHTML = setupCard(); return; }
    const rows = list().map(c => ({ c, k: calc(c) }));
    const t = today(), month = t.slice(0, 7);
    const toReceive = rows.reduce((s, r) => s + Math.max(0, r.k.balance), 0);
    const late = rows.filter(r => r.k.status === 'late');
    const lateVal = late.reduce((s, r) => s + r.k.overdueVal, 0);
    const recMonth = rows.reduce((s, r) => s + (r.c.entries || []).filter(e => e.type === 'pay' && String(e.date).startsWith(month)).reduce((a, e) => a + (Number(e.amount) || 0), 0), 0);
    const week = rows.filter(r => r.k.nextDue && diffDays(r.k.nextDue, t) <= 7 && r.k.status !== 'late');
    const q = V.q.toLowerCase();
    const shown = rows.filter(r => {
      if (q && !`${r.c.name} ${r.c.phone} ${tail(r.c.phone)}`.toLowerCase().includes(q)) return false;
      if (V.filter === 'open') return r.k.balance > 0.004;
      if (V.filter === 'late') return r.k.status === 'late';
      if (V.filter === 'paid') return r.k.balance <= 0.004;
      return true;
    }).sort((a, b) => (b.k.status === 'late') - (a.k.status === 'late') || b.k.lateDays - a.k.lateDays || b.k.balance - a.k.balance || String(a.c.name).localeCompare(String(b.c.name)));
    const kpi = (label, value, sub, icon, cls = '') => `<div class="kpi ${cls}"><div class="flex items-center justify-between"><p class="text-xs font-semibold text-slate-500">${label}</p><span>${icon}</span></div><p class="text-2xl font-extrabold mt-1">${value}</p><p class="text-xs text-slate-500 mt-1">${sub}</p></div>`;
    const { pix, days, before, repeat } = cfg();
    const fbtn = (v, l) => `<button class="tab-btn !h-9 ${V.filter === v ? 'active' : ''}" data-fd-filter="${v}">${l}</button>`;

    el.innerHTML = `
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        ${kpi('A receber', U.money(toReceive), `${rows.filter(r => r.k.balance > 0.004).length} cliente(s) com saldo`, '📒')}
        ${kpi('Vencido', U.money(lateVal), `${late.length} cliente(s) atrasado(s)`, '⏰', late.length ? '!border-red-300' : '')}
        ${kpi('Vence em 7 dias', U.money(week.reduce((s, r) => s + r.k.balance, 0)), `${week.length} cliente(s)`, '📅')}
        ${kpi('Recebido no mês', U.money(recMonth), 'pagamentos lançados', '✅')}
      </div>

      ${queueCard()}

      <div class="kpi space-y-3">
        <div class="flex flex-wrap items-center gap-2">
          <input class="field h-10 flex-1 min-w-[180px]" placeholder="Buscar cliente por nome ou WhatsApp" id="fdSearch" value="${U.esc(V.q)}">
          <div class="flex flex-wrap gap-1">${fbtn('open', 'Em aberto')}${fbtn('late', `Vencidos${late.length ? ` (${late.length})` : ''}`)}${fbtn('paid', 'Quitados')}${fbtn('all', 'Todos')}</div>
          <button class="btn-primary h-10 px-4 text-sm" data-fd-new>+ Novo cliente</button>
        </div>
        <details class="text-sm" ${pix ? '' : 'open'}>
          <summary class="cursor-pointer text-xs font-semibold text-slate-500">⚙️ Chave Pix, prazo e lembretes${pix ? ` · Pix: ${U.esc(pix)} · ${days} dias` : ' · configure a chave Pix que vai na mensagem de cobrança'}</summary>
          <form id="fdCfg" class="mt-2 flex flex-wrap items-end gap-2">
            <label class="flex-1 min-w-[200px]"><span class="label">Chave Pix (vai na mensagem de cobrança)</span><input name="pix" class="field h-10" value="${U.esc(pix)}" placeholder="CPF, CNPJ, celular, e-mail ou chave aleatória"></label>
            <label class="w-36"><span class="label">Prazo padrão (dias)</span><input name="days" type="number" min="1" max="120" class="field h-10" value="${days}"></label>
            <label class="w-44"><span class="label">Lembrete antes</span><select name="before" class="field h-10"><option value="0" ${before === 0 ? 'selected' : ''}>Só no dia</option><option value="1" ${before === 1 ? 'selected' : ''}>1 dia antes</option><option value="2" ${before === 2 ? 'selected' : ''}>2 dias antes</option></select></label>
            <label class="w-44"><span class="label">Atrasados: repetir a cada</span><select name="repeat" class="field h-10">${[2, 3, 5, 7].map(n => `<option value="${n}" ${repeat === n ? 'selected' : ''}>${n} dias</option>`).join('')}</select></label>
            <button class="btn-ghost h-10 px-4 text-sm">Salvar</button>
          </form>
        </details>
      </div>

      <div class="space-y-2">
        ${shown.length ? shown.map(({ c, k }) => {
          const pct = k.limit ? Math.min(100, Math.max(0, k.balance) / k.limit * 100) : 0;
          return `<div class="kpi !p-3 flex flex-wrap md:flex-nowrap items-center gap-3 ${k.status === 'late' ? '!border-red-300' : ''}">
            <button class="flex-1 min-w-[200px] text-left" data-fd-open="${U.esc(c.id)}">
              <p class="font-semibold">${U.esc(c.name)} ${chip(c, k)}${k.over ? ' <span class="st st-Cancelado">Acima do limite</span>' : ''}</p>
              <p class="text-xs text-slate-500">${U.esc(fmtPhone(c.phone))}${k.open.length ? ` · ${k.open.length} compra(s) em aberto` : ''}${c.lastCharge ? ` · cobrado ${fmtDate(iso(c.lastCharge))}` : ''}</p>
              ${k.limit ? `<div class="mt-1 h-1.5 rounded-full bg-slate-100 w-48 max-w-full"><div class="h-1.5 rounded-full ${k.over ? 'bg-red-500' : 'bg-gold'}" style="width:${pct}%"></div></div><p class="text-[11px] text-slate-500">limite ${U.money(k.limit)}</p>` : ''}
            </button>
            <div class="text-right w-32">
              <p class="text-lg font-extrabold ${k.balance > 0.004 ? (k.status === 'late' ? 'text-red-600' : '') : 'text-green-700'}">${U.money(Math.max(0, k.balance))}</p>
              <p class="text-[11px] text-slate-500">em aberto</p>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <button class="btn-ghost h-9 px-3 text-xs" data-fd-act="buy" data-id="${U.esc(c.id)}">+ Compra</button>
              ${k.balance > 0.004 ? `<button class="btn-ghost h-9 px-3 text-xs" data-fd-act="pay" data-id="${U.esc(c.id)}">💵 Recebi</button>` : ''}
              ${k.balance > 0.004 && U.waPhone(c.phone).length >= 12 ? `<a class="btn-wa h-9 px-3 text-xs" target="_blank" rel="noopener" data-fd-charge="${U.esc(c.id)}" href="${wa(c.phone, chargeMsg(c, k))}">💬 Cobrar</a>` : ''}
            </div>
          </div>`;
        }).join('') : `<div class="kpi text-center py-10 text-slate-500">${list().length ? 'Nenhum cliente neste filtro.' : 'Nenhum cliente no fiado ainda. Clique em <b>+ Novo cliente</b> para abrir a primeira conta.'}</div>`}
      </div>
      <datalist id="fdCustomers">${customerHints().map(h => `<option value="${U.esc(h.name)}">${U.esc(fmtPhone(h.phone))}</option>`).join('')}</datalist>`;
  }

  // Clientes que já compraram pelo site (para preencher nome/WhatsApp ao abrir conta)
  function customerHints() {
    const m = {};
    (S().orders || []).forEach(o => { const p = tail(o.customer?.phone); if (p.length >= 10 && !m[p]) m[p] = { name: o.customer.name || '', phone: o.customer.phone }; });
    return Object.values(m).filter(h => h.name);
  }

  /* ---------- ficha do cliente ---------- */
  function openSheet(id, form) {
    const c = byId(id);
    if (!c) return closeSheet();
    V.open = id;
    if (form !== undefined) V.form = form;
    const k = calc(c);
    const t = today(), { days } = cfg();
    const orders = (S().orders || []).filter(o => tail(o.customer?.phone) && tail(o.customer?.phone) === tail(c.phone) && o.status !== 'Cancelado' && !(c.entries || []).some(e => e.orderId === o.id)).slice(0, 10);
    const f = V.form;
    const buyForm = `<form id="fdBuy" class="rounded-xl border border-slate-200 p-3 grid sm:grid-cols-2 gap-2">
        <h3 class="sm:col-span-2 font-bold">🛍️ Lançar compra no fiado</h3>
        ${orders.length ? `<label class="sm:col-span-2"><span class="label">Puxar de um pedido do site (opcional)</span><select class="field h-10" name="order"><option value="">—</option>${orders.map(o => `<option value="${U.esc(o.id)}">#${U.esc(o.id)} · ${new Date(o.createdAt).toLocaleDateString('pt-BR')} · ${U.money(o.total)}</option>`).join('')}</select></label>` : ''}
        <label class="sm:col-span-2"><span class="label">O que levou *</span><input name="desc" class="field h-10" required placeholder="Ex.: 1 perfume Lattafa Asad + 1 camiseta"></label>
        <label><span class="label">Valor *</span><input name="amount" class="field h-10" inputmode="decimal" required placeholder="0,00"></label>
        <label><span class="label">Data da compra</span><input name="date" type="date" class="field h-10" value="${t}"></label>
        <label class="sm:col-span-2"><span class="label">Vencimento</span>
          <div class="flex flex-wrap gap-1.5 items-center"><input name="due" type="date" class="field h-10 flex-1 min-w-[150px]" value="${addDays(t, days)}">
          ${[7, 15, 30].map(n => `<button type="button" class="btn-ghost h-10 px-3 text-xs" data-fd-due="${n}">${n} dias</button>`).join('')}</div></label>
        ${k.limit ? `<p class="sm:col-span-2 text-xs ${k.over ? 'text-red-600 font-semibold' : 'text-slate-500'}">Limite ${U.money(k.limit)} · disponível ${U.money(Math.max(0, k.limit - Math.max(0, k.balance)))}</p>` : ''}
        <div class="sm:col-span-2 flex gap-2"><button class="btn-primary h-10 px-5 text-sm">Lançar compra</button><button type="button" class="btn-ghost h-10 px-4 text-sm" data-fd-form="">Cancelar</button></div>
      </form>`;
    const payForm = `<form id="fdPay" class="rounded-xl border border-slate-200 p-3 grid sm:grid-cols-3 gap-2">
        <h3 class="sm:col-span-3 font-bold">💵 Registrar pagamento</h3>
        <label><span class="label">Valor *</span><input name="amount" class="field h-10" inputmode="decimal" required value="${k.balance > 0 ? String(k.balance.toFixed(2)).replace('.', ',') : ''}"></label>
        <label><span class="label">Forma</span><select name="method" class="field h-10">${METHODS.map(m => `<option>${m}</option>`).join('')}</select></label>
        <label><span class="label">Data</span><input name="date" type="date" class="field h-10" value="${t}"></label>
        <label class="sm:col-span-3"><span class="label">Observação</span><input name="desc" class="field h-10" placeholder="Opcional"></label>
        <label class="sm:col-span-3 flex items-center gap-2 text-sm"><input type="checkbox" name="thanks" checked> Abrir WhatsApp com o recibo para o cliente</label>
        <div class="sm:col-span-3 flex gap-2"><button class="btn-primary h-10 px-5 text-sm">Registrar</button><button type="button" class="btn-ghost h-10 px-4 text-sm" data-fd-form="">Cancelar</button></div>
      </form>`;
    const editForm = clientForm(c);
    const hasWa = U.waPhone(c.phone).length >= 12;

    $('#fiadoModalBody').innerHTML = `
      <div class="flex items-start justify-between gap-3">
        <div>
          <h2 class="text-xl font-extrabold">${U.esc(c.name)}</h2>
          <p class="text-sm text-slate-500">${U.esc(fmtPhone(c.phone))}${c.note ? ' · ' + U.esc(c.note) : ''}</p>
          <div class="mt-1">${chip(c, k)}${k.over ? ' <span class="st st-Cancelado">Acima do limite</span>' : ''}</div>
        </div>
        <button class="w-10 h-10 rounded-full hover:bg-slate-100 text-2xl shrink-0" data-close aria-label="Fechar">×</button>
      </div>
      <div class="grid grid-cols-3 gap-2 mt-4 text-center">
        <div class="rounded-xl bg-slate-50 p-2"><p class="text-[11px] text-slate-500">Comprou</p><p class="font-bold">${U.money(k.bought)}</p></div>
        <div class="rounded-xl bg-slate-50 p-2"><p class="text-[11px] text-slate-500">Pagou</p><p class="font-bold">${U.money(k.paid)}</p></div>
        <div class="rounded-xl ${k.balance > 0.004 ? (k.status === 'late' ? 'bg-red-50 text-red-700' : 'bg-amber-50') : 'bg-green-50 text-green-700'} p-2"><p class="text-[11px]">${k.balance < -0.004 ? 'Crédito' : 'Em aberto'}</p><p class="font-extrabold">${U.money(Math.abs(k.balance))}</p></div>
      </div>
      <div class="flex flex-wrap gap-2 mt-3">
        <button class="btn-primary h-10 px-4 text-sm" data-fd-form="buy">+ Compra</button>
        <button class="btn-ghost h-10 px-4 text-sm" data-fd-form="pay">💵 Recebi</button>
        ${hasWa && k.balance > 0.004 ? `<a class="btn-wa h-10 px-4 text-sm" target="_blank" rel="noopener" data-fd-charge="${U.esc(c.id)}" href="${wa(c.phone, chargeMsg(c, k))}">💬 Cobrar</a>` : ''}
        ${hasWa && k.ents.length ? `<a class="btn-ghost h-10 px-4 text-sm" target="_blank" rel="noopener" href="${wa(c.phone, statementMsg(c, k))}">📄 Enviar extrato</a>` : ''}
        <button class="btn-ghost h-10 px-4 text-sm" data-fd-form="edit">✏️ Editar</button>
      </div>
      <div class="mt-3">${f === 'buy' ? buyForm : f === 'pay' ? payForm : f === 'edit' ? editForm : ''}</div>
      <h3 class="font-bold mt-4 mb-1">Extrato</h3>
      <div class="divide-y divide-slate-100 text-sm">
        ${k.ents.length ? k.ents.slice().reverse().map(e => {
          const ob = e.type === 'buy' ? k.open.find(b => b.id === e.id) : null;
          const late = ob && ob.due && ob.due < t;
          return `<div class="py-2 flex items-center gap-2">
            <span class="w-6">${e.type === 'buy' ? '🛍️' : '✅'}</span>
            <div class="flex-1 min-w-0">
              <p class="truncate">${e.type === 'buy' ? U.esc(e.desc || 'Compra') : `Pagamento${e.method ? ' · ' + U.esc(e.method) : ''}${e.desc ? ' · ' + U.esc(e.desc) : ''}`}${e.orderId ? ` <span class="text-xs text-slate-500">#${U.esc(e.orderId)}</span>` : ''}</p>
              <p class="text-[11px] ${late ? 'text-red-600 font-semibold' : 'text-slate-500'}">${fmtDate(e.date)}${e.type === 'buy' && e.due ? ` · vence ${fmtDate(e.due)}` : ''}${ob ? ` · falta ${U.money(ob.left)}` : e.type === 'buy' ? ' · pago' : ''}</p>
            </div>
            <span class="font-semibold ${e.type === 'pay' ? 'text-green-700' : ''}">${e.type === 'pay' ? '−' : ''}${U.money(e.amount)}</span>
            <button class="w-8 h-8 rounded-full hover:bg-red-50 text-slate-400 hover:text-red-600" title="Apagar lançamento" data-fd-del="${U.esc(e.id)}">🗑</button>
          </div>`;
        }).join('') : '<p class="py-4 text-center text-slate-500">Sem lançamentos ainda.</p>'}
      </div>`;
    $('#fiadoModal').classList.remove('hidden');
    const fi = $('#fiadoModalBody form input:not([type=hidden]):not([type=checkbox])');
    if (fi && f) fi.focus();
  }
  function closeSheet() { V.open = null; V.form = null; $('#fiadoModal').classList.add('hidden'); }

  function clientForm(c) {
    return `<form id="fdClient" class="rounded-xl border border-slate-200 p-3 grid sm:grid-cols-2 gap-2" novalidate>
      <h3 class="sm:col-span-2 font-bold">${c ? 'Editar cliente' : 'Abrir conta no fiado'}</h3>
      <input type="hidden" name="cid" value="${c ? U.esc(c.id) : ''}">
      <label><span class="label">Nome *</span><input name="name" class="field h-10" required list="fdCustomers" value="${c ? U.esc(c.name) : ''}" autocomplete="off"></label>
      <label><span class="label">WhatsApp *</span><input name="phone" class="field h-10" inputmode="tel" required placeholder="(18) 99999-9999" value="${c ? U.esc(c.phone) : ''}"></label>
      <label><span class="label">Limite de crédito (opcional)</span><input name="limit" class="field h-10" inputmode="decimal" placeholder="Ex.: 500" value="${c && c.limit ? String(c.limit).replace('.', ',') : ''}"></label>
      <label><span class="label">Observação</span><input name="note" class="field h-10" placeholder="Ex.: paga todo dia 10" value="${c ? U.esc(c.note || '') : ''}"></label>
      <div class="sm:col-span-2 flex flex-wrap gap-2">
        <button class="btn-primary h-10 px-5 text-sm">Salvar</button>
        <button type="button" class="btn-ghost h-10 px-4 text-sm" ${c ? 'data-fd-form=""' : 'data-close'}>Cancelar</button>
        ${c ? '<button type="button" class="btn-ghost h-10 px-4 text-sm !text-red-600" data-fd-remove>Excluir cliente</button>' : ''}
      </div>
    </form>`;
  }
  function openNew() {
    V.open = null; V.form = null;
    $('#fiadoModalBody').innerHTML = `<div class="flex justify-end"><button class="w-10 h-10 rounded-full hover:bg-slate-100 text-2xl" data-close aria-label="Fechar">×</button></div>${clientForm(null)}`;
    $('#fiadoModal').classList.remove('hidden');
    $('#fdClient input[name=name]').focus();
  }

  /* ---------- eventos ---------- */
  document.addEventListener('click', async e => {
    const t = e.target;
    if (!t.closest('#tab-fiado, #fiadoModal')) return;
    if (t.closest('[data-close]') && t.closest('#fiadoModal')) { V.open = null; V.form = null; return; }
    const fl = t.closest('[data-fd-filter]');
    if (fl) { V.filter = fl.dataset.fdFilter; return render(); }
    if (t.closest('[data-fd-new]')) return openNew();
    const op = t.closest('[data-fd-open]');
    if (op) return openSheet(op.dataset.fdOpen, null);
    const act = t.closest('[data-fd-act]');
    if (act) return openSheet(act.dataset.id, act.dataset.fdAct);
    const fm = t.closest('[data-fd-form]');
    if (fm) return openSheet(V.open, fm.dataset.fdForm || null);
    const du = t.closest('[data-fd-due]');
    if (du) { const f = $('#fdBuy'); f.due.value = addDays(f.date.value || today(), Number(du.dataset.fdDue)); return; }
    const ch = t.closest('[data-fd-charge]');
    if (ch) {
      const c = byId(ch.dataset.fdCharge);
      if (c) setTimeout(() => save({ ...c, lastCharge: new Date().toISOString() }), 300);
      return;
    }
    const sk = t.closest('[data-fd-skip]');
    if (sk) { const c = byId(sk.dataset.fdSkip); if (c) save({ ...c, skip: today() }, `${first(c.name)} fica para outro dia`); return; }
    const dl = t.closest('[data-fd-del]');
    if (dl) {
      const c = byId(V.open);
      const en = c && (c.entries || []).find(x => x.id === dl.dataset.fdDel);
      if (!en || !confirm(`Apagar ${en.type === 'buy' ? 'a compra' : 'o pagamento'} de ${U.money(en.amount)} de ${fmtDate(en.date)}?`)) return;
      return save({ ...c, entries: c.entries.filter(x => x.id !== en.id) }, 'Lançamento apagado');
    }
    if (t.closest('[data-fd-remove]')) {
      const c = byId(V.open);
      if (!c) return;
      const k = calc(c);
      if (!confirm(`Excluir ${c.name} do fiado${k.balance > 0.004 ? ` com ${U.money(k.balance)} ainda em aberto` : ''}? O extrato será apagado.`)) return;
      try { await DB.deleteFiado(c.id); S().fiado = list().filter(x => x.id !== c.id); closeSheet(); render(); A().toast('Cliente excluído do fiado'); A().refresh(true); } catch (err) { A().handleError(err); }
      return;
    }
    if (t.closest('[data-fd-copysql]')) { const ta = $('#fdSql'); ta.select(); try { await navigator.clipboard.writeText(ta.value); } catch (err) { document.execCommand('copy'); } A().toast('SQL copiado'); return; }
    if (t.closest('[data-fd-reload]')) return A().refresh();
  });

  document.addEventListener('input', e => {
    if (e.target.id === 'fdSearch') {
      V.q = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const s = $('#fdSearch'); s.focus(); s.setSelectionRange(pos, pos);
    }
    // nome escolhido da lista de clientes do site → preenche o WhatsApp
    if (e.target.name === 'name' && e.target.form && e.target.form.id === 'fdClient') {
      const h = customerHints().find(x => x.name === e.target.value);
      if (h && !e.target.form.phone.value) e.target.form.phone.value = fmtPhone(h.phone);
    }
  });

  document.addEventListener('change', e => {
    if (e.target.name === 'order' && e.target.form && e.target.form.id === 'fdBuy') {
      const o = (S().orders || []).find(x => x.id === e.target.value);
      if (!o) return;
      const f = e.target.form;
      f.desc.value = (o.items || []).map(i => `${i.qty}x ${i.name}${i.variation ? ` (${i.variation})` : ''}`).join(', ');
      f.amount.value = String((Number(o.total) || 0).toFixed(2)).replace('.', ',');
      f.date.value = iso(o.createdAt);
      f.due.value = addDays(f.date.value, cfg().days);
    }
  });

  document.addEventListener('submit', async e => {
    const f = e.target;
    if (!['fdClient', 'fdBuy', 'fdPay', 'fdCfg'].includes(f.id)) return;
    e.preventDefault();
    if (f.id === 'fdCfg') {
      saveCfg({ pix: f.pix.value.trim(), days: Math.max(1, Math.min(120, Number(f.days.value) || 30)), before: Number(f.before.value) || 0, repeat: Number(f.repeat.value) || 3 });
      A().toast('Configuração do fiado salva');
      return render();
    }
    if (f.id === 'fdClient') {
      const name = f.name.value.trim(), phone = f.phone.value.trim();
      if (!name || U.digits(phone).length < 10) return A().toast('Informe nome e WhatsApp com DDD');
      const old = f.cid.value ? byId(f.cid.value) : null;
      const dup = list().find(x => x.id !== (old && old.id) && tail(x.phone) === tail(phone));
      if (dup) { A().toast(`${dup.name} já tem conta com esse WhatsApp`); return openSheet(dup.id, null); }
      const c = { ...(old || { id: U.uid('fd'), entries: [], createdAt: new Date().toISOString() }), name, phone, limit: r2(parseMoney(f.limit.value)), note: f.note.value.trim() };
      if (await save(c, old ? 'Cliente atualizado' : 'Conta aberta')) openSheet(c.id, old ? null : 'buy');
      return;
    }
    const c = byId(V.open);
    if (!c) return;
    const amount = r2(parseMoney(f.amount.value));
    if (!(amount > 0)) return A().toast('Informe um valor maior que zero');
    if (f.id === 'fdBuy') {
      const desc = f.desc.value.trim();
      if (!desc) return A().toast('Descreva o que o cliente levou');
      const k = calc(c);
      if (k.limit && Math.max(0, k.balance) + amount > k.limit && !confirm(`Com essa compra ${c.name} passa do limite de ${U.money(k.limit)} (fica em ${U.money(Math.max(0, k.balance) + amount)}). Lançar mesmo assim?`)) return;
      const en = { id: U.uid('fe'), type: 'buy', desc, amount, date: f.date.value || today(), due: f.due.value || '', createdAt: new Date().toISOString() };
      if (f.order && f.order.value) en.orderId = f.order.value;
      V.form = null;
      return save({ ...c, entries: [...(c.entries || []), en] }, `Compra de ${U.money(amount)} lançada`);
    }
    if (f.id === 'fdPay') {
      const en = { id: U.uid('fe'), type: 'pay', amount, method: f.method.value, date: f.date.value || today(), desc: f.desc.value.trim(), createdAt: new Date().toISOString() };
      const nc = { ...c, entries: [...(c.entries || []), en] };
      const thanks = f.thanks.checked && U.waPhone(c.phone).length >= 12;
      // abre o WhatsApp já no clique (navegadores bloqueiam janelas abertas depois de um await)
      const win = thanks ? window.open('about:blank', '_blank') : null;
      V.form = null;
      const ok = await save(nc, `Pagamento de ${U.money(amount)} registrado`);
      if (win) { if (ok) win.location.href = wa(c.phone, thanksMsg(c, amount, calc(nc))); else win.close(); }
    }
  });

  function parseMoney(v) {
    const s = String(v || '').replace(/[^\d,.-]/g, '');
    if (!s) return 0;
    // "1.234,56" → 1234.56 ; "12.5" → 12.5 ; "12,5" → 12.5
    if (s.includes(',')) return parseFloat(s.replace(/\./g, '').replace(',', '.')) || 0;
    return parseFloat(s) || 0;
  }

  window.APFiado = {
    render,
    // badge da aba = cobranças para enviar hoje
    count: () => { try { const n = queue().todo.length; maybeNotify(n); return n; } catch (e) { return 0; } },
    _calc: calc
  };
})();

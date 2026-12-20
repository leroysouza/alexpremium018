/*!
 * Alex Premium 018 — fiado-core.js
 * Regras do fiado usadas pelo painel (fiado.js) e pelo app de celular (fiado.html):
 * saldo (pagamentos abatem as compras mais antigas), fila de cobranças do dia e mensagens do WhatsApp.
 * Configuração (chave Pix, prazos) fica no próprio banco, na linha id "_cfg" da tabela ap018_fiado, e vale em todos os aparelhos.
 */
(function () {
  'use strict';
  const { CONFIG, U } = window.AP;
  const CFG_ID = '_cfg';
  const LEGACY_KEY = 'ap018_fiado_cfg';
  let CFG_ROW = null;

  const legacy = () => { try { return JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null'); } catch (e) { return null; } };
  const cfg = () => {
    const c = CFG_ROW || legacy() || {};
    const pix = c.pix ?? (/exemplo/.test(CONFIG.PIX_KEY || '') ? '' : CONFIG.PIX_KEY || '');
    return { pix, days: Number(c.days) || 30, before: c.before === undefined ? 1 : Number(c.before) || 0, repeat: Number(c.repeat) || 3 };
  };
  // Separa a linha de configuração dos clientes e guarda a configuração
  const split = rows => {
    const r = rows || [];
    CFG_ROW = r.find(x => x && x.id === CFG_ID) || null;
    return r.filter(x => x && x.id && !String(x.id).startsWith('_'));
  };
  const cfgRow = c => ({ id: CFG_ID, pix: c.pix || '', days: c.days, before: c.before, repeat: c.repeat });
  const needsMigration = () => !CFG_ROW && !!legacy();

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
  function queue(list) {
    const t = today(), { before, repeat } = cfg();
    const out = [], done = [];
    (list || []).forEach(c => {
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


  function parseMoney(v) {
    const s = String(v || '').replace(/[^\d,.-]/g, '');
    if (!s) return 0;
    // "1.234,56" → 1234.56 ; "12.5" → 12.5 ; "12,5" → 12.5
    if (s.includes(',')) return parseFloat(s.replace(/\./g, '').replace(',', '.')) || 0;
    return parseFloat(s) || 0;
  }

  window.APFiadoCore = {
    CFG_ID, cfg, split, cfgRow, setCfgRow: r => { CFG_ROW = r; }, needsMigration,
    iso, today, addDays, diffDays, fmtDate, r2, tail, first, fmtPhone, wa, short,
    calc, queue, chargeMsg, statementMsg, thanksMsg, parseMoney
  };
})();

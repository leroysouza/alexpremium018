/*!
 * Alex Premium 018 — oportunidades.js (aba Oportunidades do painel)
 * Carrinhos abandonados (cliente informou WhatsApp no checkout e não finalizou) e pedidos de "Avise-me quando chegar".
 */
(function () {
  'use strict';
  const { DB, U } = window.AP;
  const A = () => window.APAdmin;
  const S = () => window.APAdmin.state;
  const $ = (s, r = document) => r.querySelector(s);
  const DONE_KEY = 'ap018_contacted';
  const COUPON_KEY = 'ap018_opp_coupon';
  const DAYS = 30;
  const SITE = () => new URL('./', location.href).href;

  const done = () => { try { return JSON.parse(localStorage.getItem(DONE_KEY) || '{}'); } catch (e) { return {}; } };
  const markDone = (id, on) => { const d = done(); if (on) d[id] = new Date().toISOString(); else delete d[id]; localStorage.setItem(DONE_KEY, JSON.stringify(d)); };
  const tail = p => U.digits(p).slice(-11);
  const wa = (phone, text) => { const d = U.digits(phone); return `https://wa.me/${d.length <= 11 ? '55' + d : d}?text=${encodeURIComponent(text)}`; };
  const first = n => String(n || '').trim().split(/\s+/)[0] || '';
  const ago = ts => {
    const m = Math.round((Date.now() - new Date(ts)) / 60000);
    if (m < 60) return `há ${m} min`;
    if (m < 1440) return `há ${Math.round(m / 60)} h`;
    return `há ${Math.round(m / 1440)} dia${m >= 2880 ? 's' : ''}`;
  };
  const fmtPhone = p => { const d = tail(p); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d; };

  function data() {
    const since = Date.now() - DAYS * 864e5;
    const ev = (S().events || []).filter(e => e && new Date(e.ts).getTime() >= since);
    const orders = S().orders || [];
    const orderAfter = (phone, ts) => orders.find(o => tail(o.customer?.phone) === tail(phone) && new Date(o.createdAt).getTime() >= new Date(ts).getTime() - 36e5);
    // último carrinho por telefone
    const byPhone = {};
    ev.filter(e => e.type === 'lead' && e.phone).forEach(e => { const k = tail(e.phone); if (!byPhone[k] || byPhone[k].ts < e.ts) byPhone[k] = e; });
    const leads = Object.values(byPhone).map(e => ({ ...e, order: orderAfter(e.phone, e.ts) })).sort((a, b) => b.ts.localeCompare(a.ts));
    const open = leads.filter(l => !l.order);
    const won = leads.filter(l => l.order);
    // avise-me: um por telefone + produto
    const nmap = {};
    ev.filter(e => e.type === 'notify' && e.phone).forEach(e => { const k = e.productId + '|' + tail(e.phone); if (!nmap[k] || nmap[k].ts < e.ts) nmap[k] = e; });
    const notify = Object.values(nmap);
    return { open, won, notify };
  }

  function leadMsg(l, coupon) {
    const items = (l.items || []).slice(0, 4).join(', ');
    return `Oi ${first(l.name)}! Aqui é da Alex Premium 018 😊 Vi que você separou ${items || 'alguns produtos'} no nosso site e não chegou a finalizar. Ficou alguma dúvida sobre tamanho, entrega ou pagamento? Posso te ajudar a fechar o pedido${coupon ? ` e liberar o cupom *${coupon}* pra você` : ''}. ${SITE()}`;
  }
  function notifyMsg(n, p) {
    return `Oi ${first(n.name)}! Aqui é da Alex Premium 018 🔔 O produto *${p ? p.name : ''}* que você pediu pra avisar${n.variation ? ` (${n.variation})` : ''} chegou! Corre que é por ordem de pedido: ${SITE()}#p/${encodeURIComponent(n.productId)}`;
  }

  function render() {
    const el = $('#tab-opps');
    if (!el) return;
    const { open, won, notify } = data();
    const d = done();
    const coupons = (S().coupons || []).filter(c => c.active !== false && (!c.expires || new Date(c.expires + 'T23:59:59') >= new Date()));
    const cp = localStorage.getItem(COUPON_KEY) ?? (coupons[0] ? coupons[0].id : '');
    const openVal = open.reduce((s, l) => s + (Number(l.total) || 0), 0);
    const wonVal = won.reduce((s, l) => s + (Number(l.order.total) || 0), 0);
    const prods = S().products || [];
    const byP = {};
    notify.forEach(n => { (byP[n.productId] = byP[n.productId] || []).push(n); });
    const kpi = (label, value, sub, icon) => `<div class="kpi"><div class="flex items-center justify-between"><p class="text-xs font-semibold text-slate-500">${label}</p><span>${icon}</span></div><p class="text-2xl font-extrabold mt-1">${value}</p><p class="text-xs text-slate-500 mt-1">${sub}</p></div>`;

    el.innerHTML = `
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        ${kpi('Carrinhos abandonados', open.length, `últimos ${DAYS} dias`, '🛒')}
        ${kpi('Valor parado', U.money(openVal), 'em carrinhos sem pedido', '💰')}
        ${kpi('Viraram pedido', won.length, U.money(wonVal) + ' em pedidos', '✅')}
        ${kpi('Avise-me', notify.length, `${Object.keys(byP).length} produto(s) esgotado(s) com procura`, '🔔')}
      </div>

      <div class="kpi">
        <div class="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 class="font-extrabold text-lg">🛒 Carrinhos abandonados</h2>
            <p class="text-xs text-slate-500">Clientes que preencheram nome e WhatsApp no checkout e não finalizaram. Chame em até 24 h: é quando mais converte.</p>
          </div>
          <label class="text-sm"><span class="label">Cupom para oferecer na mensagem</span>
            <select class="field h-10" id="oppCoupon"><option value="">Nenhum</option>${coupons.map(c => `<option value="${U.esc(c.id)}" ${c.id === cp ? 'selected' : ''}>${U.esc(c.id)}</option>`).join('')}</select>
          </label>
        </div>
        <div class="mt-3 divide-y divide-slate-100">
          ${open.length ? open.map(l => { const ok = d[l.id]; return `
            <div class="py-3 flex flex-wrap items-center gap-3 ${ok ? 'opacity-60' : ''}">
              <div class="flex-1 min-w-[220px]">
                <p class="font-semibold">${U.esc(l.name || 'Sem nome')} <span class="text-xs text-slate-500 font-normal">· ${fmtPhone(l.phone)} · ${ago(l.ts)}</span></p>
                <p class="text-xs text-slate-500">${(l.items || []).map(U.esc).join(', ')}</p>
                ${ok ? `<p class="text-[11px] text-green-700">✓ Chamado ${ago(ok)}</p>` : ''}
              </div>
              <span class="font-extrabold">${U.money(l.total)}</span>
              <a class="btn-wa h-9 px-3 text-xs" target="_blank" rel="noopener" data-opp-wa="${U.esc(l.id)}" href="${wa(l.phone, leadMsg(l, cp))}">💬 Chamar</a>
              <button class="btn-ghost h-9 px-3 text-xs" data-opp-done="${U.esc(l.id)}">${ok ? 'Desmarcar' : 'Marcar chamado'}</button>
            </div>`; }).join('') : '<p class="py-6 text-center text-sm text-slate-500">Nenhum carrinho abandonado agora. 🎉</p>'}
        </div>
        ${won.length ? `<details class="mt-2 text-sm"><summary class="cursor-pointer text-xs font-semibold text-slate-500">Ver ${won.length} carrinho(s) que viraram pedido</summary>
          <ul class="mt-2 space-y-1 text-xs">${won.map(l => `<li>${U.esc(l.name)} → <button class="underline" data-opp-order="${U.esc(l.order.id)}">pedido #${U.esc(l.order.id)}</button> · ${U.money(l.order.total)}${d[l.id] ? ' · recuperado depois do contato' : ''}</li>`).join('')}</ul></details>` : ''}
      </div>

      <div class="kpi">
        <h2 class="font-extrabold text-lg">🔔 Avise-me quando chegar</h2>
        <p class="text-xs text-slate-500">Pedidos de aviso de produtos esgotados. Quando repor o estoque, o botão fica verde para chamar cada cliente.</p>
        <div class="mt-3 space-y-3">
          ${Object.keys(byP).length ? Object.entries(byP).sort((a, b) => b[1].length - a[1].length).map(([pid, list]) => {
            const p = prods.find(x => x.id === pid);
            const back = p && p.stock > 0;
            return `<div class="rounded-xl border ${back ? 'border-green-300 bg-green-50' : 'border-slate-200'} p-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="font-bold">${U.esc(p ? p.name : pid)} <span class="text-xs font-normal text-slate-500">· ${list.length} pedido(s) de aviso</span></p>
                <span class="st ${back ? 'st-Pago' : 'st-Cancelado'}">${back ? `Voltou: ${p.stock} em estoque` : 'Ainda esgotado'}</span>
              </div>
              <div class="mt-2 divide-y divide-slate-100">${list.sort((a, b) => a.ts.localeCompare(b.ts)).map(n => { const ok = d[n.id]; return `
                <div class="py-2 flex flex-wrap items-center gap-2 text-sm ${ok ? 'opacity-60' : ''}">
                  <span class="flex-1 min-w-[200px]">${U.esc(n.name)} · ${fmtPhone(n.phone)}${n.variation ? ` · <b>${U.esc(n.variation)}</b>` : ''} <span class="text-xs text-slate-500">· ${ago(n.ts)}</span>${ok ? ' <span class="text-[11px] text-green-700">✓ avisado</span>' : ''}</span>
                  ${back ? `<a class="btn-wa h-8 px-3 text-xs" target="_blank" rel="noopener" data-opp-wa="${U.esc(n.id)}" href="${wa(n.phone, notifyMsg(n, p))}">💬 Avisar que chegou</a>` : ''}
                  <button class="btn-ghost h-8 px-3 text-xs" data-opp-done="${U.esc(n.id)}">${ok ? 'Desmarcar' : 'Marcar avisado'}</button>
                </div>`; }).join('')}</div>
            </div>`;
          }).join('') : '<p class="py-6 text-center text-sm text-slate-500">Ninguém pediu aviso ainda. O botão aparece na página de produtos esgotados.</p>'}
        </div>
      </div>`;
  }

  document.addEventListener('click', e => {
    const t = e.target;
    if (!t.closest('#tab-opps')) return;
    const w = t.closest('[data-opp-wa]');
    if (w) { markDone(w.dataset.oppWa, true); setTimeout(render, 300); return; }
    const dn = t.closest('[data-opp-done]');
    if (dn) { const id = dn.dataset.oppDone; markDone(id, !done()[id]); return render(); }
    const o = t.closest('[data-opp-order]');
    if (o) return A().openOrder(o.dataset.oppOrder);
  });
  document.addEventListener('change', e => {
    if (e.target.id !== 'oppCoupon') return;
    localStorage.setItem(COUPON_KEY, e.target.value);
    render();
  });

  window.APOpps = {
    render,
    count: () => { try { const d = done(); return data().open.filter(l => !d[l.id] && Date.now() - new Date(l.ts) < 3 * 864e5).length; } catch (e) { return 0; } }
  };
})();

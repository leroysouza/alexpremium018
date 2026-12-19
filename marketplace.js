/*!
 * Alex Premium 018 — marketplace.js (aba Marketplaces do painel)
 * Precificação por canal, simulador de taxas, preços de concorrentes e exportação de anúncios.
 * Taxas padrão: tabelas públicas de dez/2026. Confirme na sua conta de vendedor e ajuste na sub-aba "Taxas".
 */
(function () {
  'use strict';
  const { U } = window.AP;
  const A = () => window.APAdmin;
  const $ = (s, r = document) => r.querySelector(s);
  const KEY = 'ap018_mkt';

  const DEFAULT = {
    version: 1,
    updated: '2026-12',
    tax: 6,      // % imposto sobre a venda (ex.: Simples Nacional)
    pack: 2,     // R$ embalagem por pedido
    ads: 0,      // % investido em anúncios pagos
    target: 25,  // % margem líquida desejada
    channels: {
      site:   { name: 'Loja própria (WhatsApp)', on: true, ship: 0, titleMax: 120, tiers: [{ upTo: null, pct: 0, fixed: 0 }] },
      ml:     { name: 'Mercado Livre Clássico', on: true, ship: 20, titleMax: 60, tiers: [{ upTo: null, pct: 12, fixed: 0 }] },
      mlp:    { name: 'Mercado Livre Premium', on: false, ship: 20, titleMax: 60, tiers: [{ upTo: null, pct: 17, fixed: 0 }] },
      shopee: { name: 'Shopee', on: true, ship: 0, titleMax: 120, tiers: [
        { upTo: 79.99, pct: 20, fixed: 4.5 }, { upTo: 99.99, pct: 14, fixed: 16 },
        { upTo: 199.99, pct: 14, fixed: 20 }, { upTo: null, pct: 14, fixed: 26 }] },
      shein:  { name: 'Shein', on: true, ship: 0, titleMax: 100, tiers: [{ upTo: null, pct: 18, fixed: 0 }] },
      amazon: { name: 'Amazon', on: true, ship: 15, titleMax: 200, tiers: [{ upTo: null, pct: 12, fixed: 0 }] }
    }
  };

  const SEARCH = {
    ml: q => `https://lista.mercadolivre.com.br/${encodeURIComponent(q).replace(/%20/g, '-')}`,
    mlp: q => `https://lista.mercadolivre.com.br/${encodeURIComponent(q).replace(/%20/g, '-')}`,
    shopee: q => `https://shopee.com.br/search?keyword=${encodeURIComponent(q)}`,
    shein: q => `https://br.shein.com/pdsearch/${encodeURIComponent(q)}/`,
    amazon: q => `https://www.amazon.com.br/s?k=${encodeURIComponent(q)}`
  };

  const clone = o => JSON.parse(JSON.stringify(o));
  function loadCfg() {
    try {
      const c = JSON.parse(localStorage.getItem(KEY));
      if (c && c.version === DEFAULT.version) return { ...clone(DEFAULT), ...c, channels: { ...clone(DEFAULT.channels), ...c.channels } };
    } catch (e) { /* config inválida */ }
    return clone(DEFAULT);
  }
  let cfg = loadCfg();
  let sub = 'accounts';
  let simProduct = '', simChannel = 'ml', simPrice = '', compProduct = '', expChannel = 'ml';

  const save = () => localStorage.setItem(KEY, JSON.stringify(cfg));
  const active = () => Object.entries(cfg.channels).filter(([, c]) => c.on);
  const products = () => A().state.products;
  const pct = v => (isFinite(v) ? v.toFixed(1).replace('.', ',') + '%' : '—');

  /* ================== CÁLCULO ================== */
  function tierFor(ch, price) {
    const tiers = cfg.channels[ch].tiers;
    return tiers.find(t => t.upTo == null || price <= t.upTo) || tiers[tiers.length - 1];
  }

  function breakdown(ch, cost, price) {
    const c = cfg.channels[ch];
    const t = tierFor(ch, price);
    const commission = price * t.pct / 100;
    const tax = price * cfg.tax / 100;
    const ads = price * cfg.ads / 100;
    const fees = commission + t.fixed + c.ship + cfg.pack + tax + ads;
    const profit = price - (Number(cost) || 0) - fees;
    return { commission, fixed: t.fixed, ship: c.ship, pack: cfg.pack, tax, ads, fees, profit, margin: price > 0 ? profit / price * 100 : NaN, tier: t };
  }

  function charm(p) {
    const f = Math.floor(p);
    return f + 0.9 >= p ? f + 0.9 : f + 1.9;
  }

  function suggest(ch, cost, margin = cfg.target) {
    const c = cfg.channels[ch];
    let lower = 0;
    let best = null;
    for (const t of c.tiers) {
      const den = 1 - (t.pct + cfg.tax + cfg.ads + margin) / 100;
      if (den > 0) {
        const p = ((Number(cost) || 0) + t.fixed + c.ship + cfg.pack) / den;
        if (p > lower && (t.upTo == null || p <= t.upTo) && (best == null || p < best)) best = p;
      }
      if (t.upTo != null) lower = t.upTo;
    }
    return best == null ? NaN : charm(best);
  }

  const channelPrice = (p, ch) => Number(p.channelPrices?.[ch]) || (ch === 'site' ? Number(p.price) : 0);

  /* ================== RENDER ================== */
  function render() {
    const root = $('#tab-market');
    const tabs = [['accounts', '🏬 Contas'], ['pricing', '💲 Anúncios e preços'], ['sim', '🧮 Simulador'], ['comp', '🔎 Concorrentes'], ['export', '⬇ Exportar anúncios'], ['fees', '⚙️ Taxas']];
    root.innerHTML = `
      <div class="flex gap-2 overflow-x-auto no-scrollbar">
        ${tabs.map(([k, l]) => `<button class="tab-btn ${sub === k ? 'active' : ''}" data-mk-sub="${k}">${l}</button>`).join('')}
      </div>
      <div class="kpi grid grid-cols-2 md:grid-cols-4 gap-3">
        ${[['tax', 'Imposto s/ venda (%)'], ['pack', 'Embalagem por pedido (R$)'], ['ads', 'Anúncios pagos (%)'], ['target', 'Margem líquida alvo (%)']].map(([k, l]) => `
          <label><span class="label">${l}</span><input class="field !h-10" inputmode="decimal" data-mk-global="${k}" value="${String(cfg[k]).replace('.', ',')}"></label>`).join('')}
      </div>
      <div id="mkBody"></div>`;
    ({ accounts: renderAccounts, pricing: renderPricing, sim: renderSim, comp: renderComp, export: renderExport, fees: renderFees })[sub]();
  }

  const BRAND = { site: ['AP', '#0F172A', '#D4AF37'], ml: ['ML', '#FFE600', '#0F172A'], mlp: ['ML', '#FFE600', '#0F172A'], shopee: ['S', '#EE4D2D', '#fff'], shein: ['SH', '#111111', '#fff'], amazon: ['A', '#232F3E', '#FF9900'] };
  function renderAccounts() {
    const ps = products().filter(p => p.active !== false && p.stock > 0);
    $('#mkBody').innerHTML = `<div class="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
      ${Object.entries(cfg.channels).map(([k, c]) => {
        const [mono, bg, fg] = BRAND[k] || ['?', '#334155', '#fff'];
        const margins = ps.map(p => breakdown(k, p.cost, channelPrice(p, k) || suggest(k, p.cost)).margin).filter(isFinite);
        const avg = margins.length ? margins.reduce((a, b) => a + b, 0) / margins.length : NaN;
        const applied = ps.filter(p => k === 'site' || p.channelPrices?.[k]).length;
        const comps = products().reduce((n, p) => n + (p.competitors || []).filter(x => x.channel === k).length, 0);
        const t0 = c.tiers[0];
        return `<div class="kpi space-y-3 ${c.on ? '' : 'opacity-70'}">
          <div class="flex items-center gap-3">
            <span class="w-11 h-11 rounded-xl flex items-center justify-center font-black text-sm shrink-0" style="background:${bg};color:${fg}">${mono}</span>
            <div class="flex-1 min-w-0"><p class="font-bold truncate">${U.esc(c.name)}</p>
              <p class="text-xs text-slate-500">Comissão ${String(t0.pct).replace('.', ',')}%${t0.fixed ? ' + ' + U.money(t0.fixed) : ''}${c.tiers.length > 1 ? ' (por faixa)' : ''} · frete ${U.money(c.ship)}</p></div>
            <button class="switch ${c.on ? 'on' : ''}" data-mk-on="${k}" aria-label="${c.on ? 'Pausar' : 'Ativar'} ${U.esc(c.name)}"></button>
          </div>
          <div class="flex flex-wrap gap-1">
            <span class="st ${c.on ? 'st-Pago' : 'st-Cancelado'}">${c.on ? 'Ativo' : 'Pausado'}</span>
            <span class="st st-Aguardando">${k === 'site' ? 'Loja própria' : 'Exportação por planilha'}</span>
          </div>
          <div class="grid grid-cols-3 gap-2 text-center">
            <div class="rounded-xl bg-slate-50 p-2"><p class="text-[10px] font-semibold text-slate-500 uppercase">Anúncios</p><p class="text-lg font-extrabold">${ps.length}</p></div>
            <div class="rounded-xl bg-slate-50 p-2"><p class="text-[10px] font-semibold text-slate-500 uppercase">Preço aplicado</p><p class="text-lg font-extrabold">${applied}</p></div>
            <div class="rounded-xl bg-slate-50 p-2"><p class="text-[10px] font-semibold text-slate-500 uppercase">Concorrentes</p><p class="text-lg font-extrabold">${k === 'site' ? '—' : comps}</p></div>
          </div>
          <p class="text-xs text-slate-500">Margem líquida média: <b class="${avg < cfg.target ? 'text-amber-700' : 'text-green-700'}">${pct(avg)}</b> · meta ${String(cfg.target).replace('.', ',')}%</p>
          <div class="flex flex-wrap gap-2">
            ${k === 'site' ? '<a class="btn-ghost h-9 px-3 text-xs" href="index.html" target="_blank">Ver loja</a>' : `<button class="btn-primary h-9 px-3 text-xs" data-mk-goexp="${k}">⬇ Exportar anúncios</button>
            <button class="btn-ghost h-9 px-3 text-xs opacity-60 cursor-not-allowed" disabled title="Disponível na Fase 2 (integração por API)">🔒 Conectar API</button>`}
            <button class="btn-ghost h-9 px-3 text-xs" data-mk-sub="fees">⚙️ Configurar</button>
          </div>
        </div>`;
      }).join('')}
    </div>`;
  }

  function renderPricing() {
    const chs = active();
    $('#mkBody').innerHTML = `<div class="kpi !p-0 overflow-x-auto">
      <table class="w-full text-sm min-w-[760px]">
        <thead class="text-left text-xs text-slate-500 border-b border-slate-200">
          <tr><th class="p-3">Produto</th><th class="p-3 text-right">Custo</th>
            ${chs.map(([, c]) => `<th class="p-3 text-right">${U.esc(c.name)}</th>`).join('')}<th class="p-3"></th></tr>
        </thead>
        <tbody>
          ${products().map(p => `<tr class="border-b border-slate-100 align-top">
            <td class="p-3"><p class="font-semibold">${U.esc(p.name)}</p><p class="text-xs text-slate-500">${U.esc(p.category)}</p></td>
            <td class="p-3 text-right whitespace-nowrap">${p.cost ? U.money(p.cost) : '<span class="text-red-600 text-xs">sem custo</span>'}</td>
            ${chs.map(([k]) => {
              const sug = suggest(k, p.cost);
              const cur = channelPrice(p, k);
              const b = cur ? breakdown(k, p.cost, cur) : null;
              const color = b ? (b.margin < 0 ? 'text-red-600' : b.margin < cfg.target ? 'text-amber-600' : 'text-green-700') : '';
              return `<td class="p-3 text-right whitespace-nowrap">
                <p class="font-extrabold">${isFinite(sug) ? U.money(sug) : '—'}</p>
                <p class="text-[11px] text-slate-500">sugerido</p>
                ${b ? `<p class="text-xs mt-1">atual ${U.money(cur)} · <b class="${color}">${pct(b.margin)}</b></p>` : ''}
              </td>`;
            }).join('')}
            <td class="p-3"><button class="btn-ghost h-9 px-3 text-xs whitespace-nowrap" data-mk-apply="${U.esc(p.id)}">Aplicar sugeridos</button></td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <p class="text-xs text-slate-500">Preço sugerido = custo + taxa fixa + frete + embalagem, dividido por (1 − comissão − imposto − anúncios − margem alvo), arredondado para ,90. "Aplicar" grava o preço por canal no produto (a loja própria não muda).</p>`;
  }

  function renderSim() {
    const ps = products();
    if (!simProduct && ps[0]) simProduct = ps[0].id;
    const p = ps.find(x => x.id === simProduct);
    if (!cfg.channels[simChannel]) simChannel = 'ml';
    const price = U.num(simPrice) || (p ? channelPrice(p, simChannel) || suggest(simChannel, p.cost) : 0);
    const b = p && price ? breakdown(simChannel, p.cost, price) : null;
    const row = (l, v, neg = true) => `<div class="flex justify-between py-1.5 border-b border-slate-100"><span>${l}</span><span class="${neg ? 'text-red-600' : ''}">${neg ? '− ' : ''}${U.money(v)}</span></div>`;
    $('#mkBody').innerHTML = `<div class="grid md:grid-cols-2 gap-4">
      <div class="kpi space-y-3">
        <label class="block"><span class="label">Produto</span>
          <select class="field" data-mk-sim="product">${ps.map(x => `<option value="${U.esc(x.id)}" ${x.id === simProduct ? 'selected' : ''}>${U.esc(x.name)}</option>`).join('')}</select></label>
        <label class="block"><span class="label">Canal</span>
          <select class="field" data-mk-sim="channel">${Object.entries(cfg.channels).map(([k, c]) => `<option value="${k}" ${k === simChannel ? 'selected' : ''}>${U.esc(c.name)}</option>`).join('')}</select></label>
        <label class="block"><span class="label">Preço de venda (R$)</span>
          <input class="field" inputmode="decimal" data-mk-sim="price" value="${price ? String(price.toFixed(2)).replace('.', ',') : ''}"></label>
        ${p ? `<p class="text-xs text-slate-500">Custo do produto: ${U.money(p.cost)} · Sugerido p/ ${cfg.target}%: <b>${U.money(suggest(simChannel, p.cost))}</b></p>` : ''}
      </div>
      <div class="kpi text-sm">
        ${b ? `<div class="flex justify-between py-1.5 border-b border-slate-100 font-bold"><span>Preço de venda</span><span>${U.money(price)}</span></div>
          ${row(`Comissão (${String(b.tier.pct).replace('.', ',')}%)`, b.commission)}
          ${row('Taxa fixa por item', b.fixed)}
          ${row('Frete pago pelo vendedor', b.ship)}
          ${row('Embalagem', b.pack)}
          ${row(`Imposto (${String(cfg.tax).replace('.', ',')}%)`, b.tax)}
          ${row(`Anúncios (${String(cfg.ads).replace('.', ',')}%)`, b.ads)}
          ${row('Custo do produto', Number(p.cost) || 0)}
          <div class="flex justify-between pt-3 text-base font-extrabold"><span>Lucro líquido</span><span class="${b.profit < 0 ? 'text-red-600' : 'text-green-700'}">${U.money(b.profit)} · ${pct(b.margin)}</span></div>`
          : '<p class="text-slate-500">Selecione um produto e informe o preço.</p>'}
      </div>
    </div>`;
  }

  function renderComp() {
    const ps = products();
    if (!compProduct && ps[0]) compProduct = ps[0].id;
    const p = ps.find(x => x.id === compProduct);
    const list = (p && p.competitors) || [];
    const chOpts = Object.entries(cfg.channels).filter(([k]) => k !== 'site');
    const byCh = {};
    list.forEach(c => { (byCh[c.channel] = byCh[c.channel] || []).push(Number(c.price)); });

    $('#mkBody').innerHTML = `<div class="grid lg:grid-cols-3 gap-4">
      <div class="kpi space-y-3">
        <label class="block"><span class="label">Produto</span>
          <select class="field" data-mk-comp="product">${ps.map(x => `<option value="${U.esc(x.id)}" ${x.id === compProduct ? 'selected' : ''}>${U.esc(x.name)}</option>`).join('')}</select></label>
        ${p ? `<div><span class="label">Pesquisar concorrentes (abre o site)</span>
          <div class="flex flex-wrap gap-2">${Object.entries(SEARCH).filter(([k]) => k !== 'mlp').map(([k, f]) => `<a class="btn-ghost h-9 px-3 text-xs" target="_blank" rel="noopener" href="${U.esc(f(p.name))}">${U.esc(cfg.channels[k].name.replace(' Clássico', ''))}</a>`).join('')}</div></div>
        <form id="mkCompForm" class="space-y-2 pt-2 border-t border-slate-100">
          <span class="label">Registrar preço de concorrente</span>
          <select class="field !h-10" name="channel">${chOpts.map(([k, c]) => `<option value="${k}">${U.esc(c.name)}</option>`).join('')}</select>
          <input class="field !h-10" name="price" inputmode="decimal" placeholder="Preço (R$)" required>
          <input class="field !h-10" name="seller" placeholder="Loja / vendedor (opcional)">
          <input class="field !h-10" name="url" placeholder="Link do anúncio (opcional)">
          <button class="btn-primary h-10 w-full text-sm">Adicionar</button>
        </form>` : ''}
      </div>
      <div class="kpi lg:col-span-2 space-y-3">
        <h3 class="font-bold">Posição de preço por canal</h3>
        ${p ? chOpts.filter(([k]) => cfg.channels[k].on || byCh[k]).map(([k, c]) => {
          const prices = byCh[k] || [];
          const mine = channelPrice(p, k) || suggest(k, p.cost);
          if (!prices.length) return `<div class="text-sm py-2 border-b border-slate-100"><b>${U.esc(c.name)}</b> <span class="text-slate-500">· sem preços registrados · seu preço ${U.money(mine)}</span></div>`;
          const min = Math.min(...prices);
          const avg = prices.reduce((a, b) => a + b, 0) / prices.length;
          const pos = prices.filter(x => x < mine).length + 1;
          const match = Math.max(0, Math.floor((min - 0.1) * 10) / 10);
          const bm = breakdown(k, p.cost, match);
          return `<div class="text-sm py-2 border-b border-slate-100 space-y-1">
            <p><b>${U.esc(c.name)}</b> · menor ${U.money(min)} · média ${U.money(avg)} · seu preço ${U.money(mine)} → <b>${pos}º de ${prices.length + 1}</b></p>
            <p class="text-xs ${bm.margin < cfg.target ? 'text-amber-700' : 'text-green-700'}">Para ser o mais barato: ${U.money(match)} → margem ${pct(bm.margin)}${bm.margin < 0 ? ' (prejuízo, não recomendado)' : bm.margin < cfg.target ? ' (abaixo da meta)' : ''}</p>
          </div>`;
        }).join('') : ''}
        <h3 class="font-bold pt-2">Registros</h3>
        <div class="space-y-1">${list.length ? list.slice().sort((a, b) => a.price - b.price).map(c => `<div class="flex items-center gap-2 text-sm">
          <span class="w-28 shrink-0 text-slate-500">${U.esc((cfg.channels[c.channel] || {}).name || c.channel)}</span>
          <b class="w-24 shrink-0">${U.money(c.price)}</b>
          <span class="flex-1 truncate">${U.esc(c.seller || '')} ${c.url && /^https:\/\//.test(c.url) ? `<a class="underline" target="_blank" rel="noopener" href="${U.esc(c.url)}">ver</a>` : ''}</span>
          <span class="text-xs text-slate-400">${new Date(c.at).toLocaleDateString('pt-BR')}</span>
          <button class="text-red-600 px-2" data-mk-delcomp="${U.esc(c.id)}" aria-label="Remover">×</button>
        </div>`).join('') : '<p class="text-sm text-slate-500">Nenhum preço registrado. Pesquise nos botões ao lado e anote os concorrentes.</p>'}</div>
      </div>
    </div>`;

    const f = $('#mkCompForm');
    if (f) f.addEventListener('submit', async e => {
      e.preventDefault();
      const price = U.num(f.price.value);
      if (price <= 0) return A().toast('Informe um preço válido.');
      const entry = { id: U.uid('c'), channel: f.channel.value, price, seller: f.seller.value.trim(), url: f.url.value.trim(), at: new Date().toISOString() };
      await A().saveProductSafe({ ...p, competitors: [...(p.competitors || []), entry] }, 'Preço de concorrente registrado');
    });
  }

  function renderExport() {
    const chOpts = Object.entries(cfg.channels).filter(([k]) => k !== 'site');
    if (!cfg.channels[expChannel] || expChannel === 'site') expChannel = 'ml';
    const c = cfg.channels[expChannel];
    const rows = exportRows(expChannel);
    $('#mkBody').innerHTML = `<div class="kpi space-y-3">
      <div class="flex flex-wrap gap-2 items-end">
        <label class="flex-1 min-w-[200px]"><span class="label">Marketplace</span>
          <select class="field !h-10" data-mk-exp="channel">${chOpts.map(([k, x]) => `<option value="${k}" ${k === expChannel ? 'selected' : ''}>${U.esc(x.name)}</option>`).join('')}</select></label>
        <button class="btn-primary h-10 px-4 text-sm" data-mk-download>⬇ Baixar CSV (${rows.length} anúncios)</button>
      </div>
      <p class="text-xs text-slate-500">Somente produtos ativos e com estoque. Preço = preço aplicado ao canal ou o sugerido. Título cortado em ${c.titleMax} caracteres. Abra o CSV no Excel/Google Sheets e cole as colunas no modelo de "anúncios em massa" do marketplace.</p>
      <div class="overflow-x-auto"><table class="w-full text-xs min-w-[700px]">
        <thead class="text-left text-slate-500 border-b border-slate-200"><tr>${EXP_COLS.map(k => `<th class="p-2">${k}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(r => `<tr class="border-b border-slate-100">${EXP_COLS.map(k => `<td class="p-2 max-w-[220px] truncate">${U.esc(r[k])}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>
    </div>`;
  }

  const EXP_COLS = ['sku', 'titulo', 'categoria', 'preco', 'preco_de', 'estoque', 'variacoes', 'condicao', 'imagem', 'descricao'];
  function exportRows(ch) {
    const c = cfg.channels[ch];
    return products().filter(p => p.active !== false && p.stock > 0).map(p => {
      const price = channelPrice(p, ch) || suggest(ch, p.cost);
      const old = Number(p.oldPrice) > price ? p.oldPrice : '';
      return {
        sku: p.id,
        titulo: String(p.name).slice(0, c.titleMax),
        categoria: p.category,
        preco: isFinite(price) ? price.toFixed(2).replace('.', ',') : '',
        preco_de: old ? Number(old).toFixed(2).replace('.', ',') : '',
        estoque: p.stock,
        variacoes: (p.variations || []).join(' | '),
        condicao: 'Novo',
        imagem: /^https:\/\//.test(p.image || '') ? p.image : '',
        descricao: p.description || ''
      };
    });
  }

  function renderFees() {
    $('#mkBody').innerHTML = `<div class="space-y-3">
      ${Object.entries(cfg.channels).map(([k, c]) => `<div class="kpi space-y-2">
        <div class="flex flex-wrap items-center gap-3">
          <button class="switch ${c.on ? 'on' : ''}" data-mk-on="${k}" aria-label="Ativar ${U.esc(c.name)}"></button>
          <b class="flex-1">${U.esc(c.name)}</b>
          <label class="text-xs flex items-center gap-2">Frete médio pago por você (R$)
            <input class="field !h-9 !w-24" inputmode="decimal" data-mk-ship="${k}" value="${String(c.ship).replace('.', ',')}"></label>
        </div>
        <table class="w-full text-sm"><thead class="text-xs text-slate-500 text-left"><tr><th class="py-1">Preço até (R$)</th><th class="py-1">Comissão (%)</th><th class="py-1">Taxa fixa (R$)</th><th></th></tr></thead>
          <tbody>${c.tiers.map((t, i) => `<tr>
            <td class="py-1 pr-2"><input class="field !h-9" inputmode="decimal" placeholder="sem limite" data-mk-tier="${k}|${i}|upTo" value="${t.upTo == null ? '' : String(t.upTo).replace('.', ',')}"></td>
            <td class="py-1 pr-2"><input class="field !h-9" inputmode="decimal" data-mk-tier="${k}|${i}|pct" value="${String(t.pct).replace('.', ',')}"></td>
            <td class="py-1 pr-2"><input class="field !h-9" inputmode="decimal" data-mk-tier="${k}|${i}|fixed" value="${String(t.fixed).replace('.', ',')}"></td>
            <td class="py-1">${c.tiers.length > 1 ? `<button class="text-red-600 px-2" data-mk-deltier="${k}|${i}" aria-label="Remover faixa">×</button>` : ''}</td>
          </tr>`).join('')}</tbody></table>
        <button class="btn-ghost h-8 px-3 text-xs" data-mk-addtier="${k}">+ faixa de preço</button>
      </div>`).join('')}
      <div class="flex flex-wrap gap-2 items-center">
        <button class="btn-ghost h-10 px-4 text-sm" data-mk-reset>Restaurar taxas padrão (${DEFAULT.updated})</button>
        <p class="text-xs text-slate-500">Padrões de dez/2026: ML Clássico 10–14% e Premium 15–19% conforme a categoria, sem taxa fixa acima de R$ 12,50. Shopee 20% + R$ 4,50 até R$ 79,99, depois 14% + R$ 16/20/26. Shein 18% (20% em moda feminina). Amazon 8–15% conforme a categoria. Confira na sua conta e ajuste aqui.</p>
      </div>
    </div>`;
  }

  /* ================== EVENTOS ================== */
  document.addEventListener('click', async e => {
    if (!e.target.closest('#tab-market')) return;
    const t = e.target;
    const s = t.closest('[data-mk-sub]');
    if (s) { sub = s.dataset.mkSub; return render(); }

    const ge = t.closest('[data-mk-goexp]');
    if (ge) { expChannel = ge.dataset.mkGoexp; sub = 'export'; return render(); }

    const ap = t.closest('[data-mk-apply]');
    if (ap) {
      const p = products().find(x => x.id === ap.dataset.mkApply);
      const prices = { ...(p.channelPrices || {}) };
      active().forEach(([k]) => { if (k !== 'site') { const v = suggest(k, p.cost); if (isFinite(v)) prices[k] = v; } });
      await A().saveProductSafe({ ...p, channelPrices: prices }, 'Preços por canal aplicados');
      return;
    }

    const dc = t.closest('[data-mk-delcomp]');
    if (dc) {
      const p = products().find(x => x.id === compProduct);
      await A().saveProductSafe({ ...p, competitors: (p.competitors || []).filter(c => c.id !== dc.dataset.mkDelcomp) }, 'Registro removido');
      return;
    }

    if (t.closest('[data-mk-download]')) {
      U.download(`anuncios-${expChannel}-${new Date().toISOString().slice(0, 10)}.csv`, U.toCSV(exportRows(expChannel), EXP_COLS), 'text/csv');
      return A().toast('Planilha exportada');
    }

    const on = t.closest('[data-mk-on]');
    if (on) { const c = cfg.channels[on.dataset.mkOn]; c.on = !c.on; save(); return render(); }

    const add = t.closest('[data-mk-addtier]');
    if (add) {
      const tiers = cfg.channels[add.dataset.mkAddtier].tiers;
      const last = tiers[tiers.length - 1];
      if (last.upTo == null) last.upTo = 99.99;
      tiers.push({ upTo: null, pct: last.pct, fixed: last.fixed });
      save(); return render();
    }

    const dt = t.closest('[data-mk-deltier]');
    if (dt) {
      const [k, i] = dt.dataset.mkDeltier.split('|');
      const tiers = cfg.channels[k].tiers;
      tiers.splice(Number(i), 1);
      tiers[tiers.length - 1].upTo = null;
      save(); return render();
    }

    if (t.closest('[data-mk-reset]')) {
      if (!confirm('Restaurar todas as taxas e parâmetros padrão?')) return;
      cfg = clone(DEFAULT); save(); render(); A().toast('Taxas restauradas');
    }
  });

  document.addEventListener('change', e => {
    if (!e.target.closest('#tab-market')) return;
    const t = e.target;
    if (t.dataset.mkGlobal) { cfg[t.dataset.mkGlobal] = U.num(t.value); save(); return render(); }
    if (t.dataset.mkShip) { cfg.channels[t.dataset.mkShip].ship = U.num(t.value); save(); return render(); }
    if (t.dataset.mkTier) {
      const [k, i, f] = t.dataset.mkTier.split('|');
      const tier = cfg.channels[k].tiers[Number(i)];
      tier[f] = f === 'upTo' && t.value.trim() === '' ? null : U.num(t.value);
      save(); return render();
    }
    if (t.dataset.mkSim) {
      if (t.dataset.mkSim === 'product') { simProduct = t.value; simPrice = ''; }
      if (t.dataset.mkSim === 'channel') { simChannel = t.value; simPrice = ''; }
      if (t.dataset.mkSim === 'price') simPrice = t.value;
      return renderSim();
    }
    if (t.dataset.mkComp) { compProduct = t.value; return renderComp(); }
    if (t.dataset.mkExp) { expChannel = t.value; return renderExport(); }
  });

  window.APMarket = { render, suggest, breakdown, config: () => cfg };
})();

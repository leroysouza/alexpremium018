/*!
 * Alex Premium 018 — store.js (vitrine pública)
 */
(function () {
  'use strict';
  const { CONFIG, DB, U } = window.AP;

  const CATS = ['Todos', 'Favoritos', 'Mais Vendidos', 'Eletrônicos', 'Casa & Utilidades', 'Perfumaria', 'Perfumes Árabes', 'Acessórios', 'Moda & Estilo', 'Ofertas'];
  const CART_KEY = 'ap018_cart';
  const CUSTOMER_KEY = 'ap018_customer';
  const SEEN_KEY = 'ap018_seen';
  const COUPON_KEY = 'ap018_coupon';
  const FAV_KEY = 'ap018_favs';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  const S = { products: [], cat: 'Todos', q: '', cart: load(CART_KEY, []), modalQty: 1, coupon: load(COUPON_KEY, null), sort: 'relevance', favs: load(FAV_KEY, []) };
  const byId = id => S.products.find(p => p.id === id);
  const seen = new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) || '[]'));

  /* ---------- Rastreamento ---------- */
  function track(type, productId) { DB.track(type, productId); }
  const viewObserver = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (!e.isIntersecting) return;
      const id = e.target.dataset.id;
      viewObserver.unobserve(e.target);
      if (seen.has(id)) return;
      seen.add(id);
      sessionStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));
      track('view', id);
    });
  }, { threshold: 0.6 }) : null;

  /* ---------- Toast ---------- */
  let toastT;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), 2600);
  }

  /* ---------- Fallback de imagem ---------- */
  document.addEventListener('error', e => {
    const el = e.target;
    if (el.tagName === 'IMG' && el.dataset.fallback) {
      const fb = el.dataset.fallback;
      delete el.dataset.fallback;
      el.src = fb;
    }
  }, true);
  const imgTag = (p, cls) => `<img src="${U.esc(U.img(p))}" data-fallback="${U.esc(U.placeholder(p))}" alt="${U.esc(p.name)}" loading="lazy" class="${cls}">`;

  /* ---------- Filtros ---------- */
  function filtered() {
    let list = S.products.slice();
    if (S.q) {
      const q = norm(S.q);
      list = list.filter(p => norm([p.name, p.brand, p.category, p.tag, p.description, (p.variations || []).join(' ')].join(' ')).includes(q));
    }
    if (S.cat === 'Favoritos') {
      list = list.filter(p => S.favs.includes(p.id));
    } else if (S.cat === 'Mais Vendidos') {
      list = list.filter(p => p.bestSeller || (p.sold || 0) > 0).sort((a, b) => (b.sold || 0) - (a.sold || 0));
    } else if (S.cat === 'Ofertas') {
      list = list.filter(U.isOffer);
    } else if (S.cat !== 'Todos') {
      list = list.filter(p => p.category === S.cat);
    }
    const disc = p => (U.isOffer(p) ? 1 - p.price / p.oldPrice : 0);
    const sorters = {
      best: (a, b) => (b.sold || 0) - (a.sold || 0),
      priceAsc: (a, b) => a.price - b.price,
      priceDesc: (a, b) => b.price - a.price,
      discount: (a, b) => disc(b) - disc(a),
      new: (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    };
    if (sorters[S.sort]) list.sort(sorters[S.sort]);
    return list.sort((a, b) => (b.stock > 0) - (a.stock > 0));
  }

  function toggleFav(id) {
    const i = S.favs.indexOf(id);
    if (i >= 0) S.favs.splice(i, 1); else { S.favs.push(id); track('fav', id); }
    save(FAV_KEY, S.favs);
    document.querySelectorAll(`[data-fav="${CSS.escape(id)}"]`).forEach(b => {
      const on = S.favs.includes(id);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      b.textContent = on ? '♥' : '♡';
    });
    if (S.cat === 'Favoritos') render();
    toast(S.favs.includes(id) ? 'Salvo nos favoritos ♥' : 'Removido dos favoritos');
  }
  const favBtn = p => `<button class="fav ${S.favs.includes(p.id) ? 'on' : ''}" data-fav="${U.esc(p.id)}" aria-pressed="${S.favs.includes(p.id)}" aria-label="Favoritar ${U.esc(p.name)}">${S.favs.includes(p.id) ? '♥' : '♡'}</button>`;

  function related(p, n) {
    const pool = S.products.filter(x => x.id !== p.id && x.stock > 0);
    const same = pool.filter(x => x.category === p.category).sort((a, b) => (b.sold || 0) - (a.sold || 0));
    const rest = pool.filter(x => x.category !== p.category).sort((a, b) => (b.sold || 0) - (a.sold || 0));
    return [...same, ...rest].slice(0, n);
  }

  function upsellList(n) {
    const inCart = new Set(S.cart.map(i => i.productId));
    const cats = new Set(S.cart.map(i => (byId(i.productId) || {}).category));
    const pool = S.products.filter(p => !inCart.has(p.id) && p.stock > 0);
    const same = pool.filter(p => cats.has(p.category)).sort((a, b) => (b.sold || 0) - (a.sold || 0));
    const rest = pool.filter(p => !cats.has(p.category)).sort((a, b) => (b.sold || 0) - (a.sold || 0));
    return [...same, ...rest].slice(0, n);
  }

  /* ---------- Render: categorias ---------- */
  function renderCats() {
    $('#cats').innerHTML = CATS.map(c =>
      `<button class="chip ${c === S.cat ? 'active' : ''}" data-cat="${U.esc(c)}">${c === 'Mais Vendidos' ? '🔥 ' : c === 'Ofertas' ? '🏷️ ' : c === 'Favoritos' ? '♥ ' : ''}${U.esc(c)}</button>`
    ).join('');
  }

  /* ---------- Render: grid ---------- */
  function priceBlock(p, big) {
    const offer = U.isOffer(p);
    return `<div class="flex items-baseline gap-2 flex-wrap">
      <span class="${big ? 'text-2xl' : 'text-base'} font-extrabold text-ink">${U.money(p.price)}</span>
      ${offer ? `<span class="${big ? 'text-sm' : 'text-xs'} text-slate-400 line-through">${U.money(p.oldPrice)}</span>` : ''}
    </div>`;
  }

  function card(p) {
    const out = p.stock <= 0;
    const low = !out && p.stock <= CONFIG.LOW_STOCK;
    const offer = U.isOffer(p);
    const pct = offer ? Math.round((1 - p.price / p.oldPrice) * 100) : 0;
    const vars = p.variations || [];
    return `<article class="card" data-id="${U.esc(p.id)}">
      <div class="relative">${favBtn(p)}
      <button class="relative block w-full aspect-square bg-slate-100 overflow-hidden" data-open="${U.esc(p.id)}" aria-label="Ver detalhes de ${U.esc(p.name)}">
        ${p.tag ? `<span class="tag">${U.esc(p.tag)}</span>` : ''}
        ${offer ? `<span class="discount">-${pct}%</span>` : ''}
        ${imgTag(p, 'w-full h-full object-cover')}
        ${low ? `<span class="low-bar">🔥 Últimas ${p.stock} unidade${p.stock > 1 ? 's' : ''}!</span>` : ''}
        ${out ? '<span class="soldout">Esgotado</span>' : ''}
      </button></div>
      <div class="p-3 flex flex-col gap-2 flex-1">
        <p class="text-[11px] font-semibold uppercase tracking-wide text-slate-400">${U.esc(p.category)}</p>
        <h3 class="text-sm font-semibold leading-snug clamp-2 min-h-[2.5rem]"><button class="text-left hover:underline" data-open="${U.esc(p.id)}">${U.esc(p.name)}</button></h3>
        ${priceBlock(p, false)}
        <p class="text-[11px] ${low ? 'text-red-600 font-semibold' : 'text-slate-500'}">${out ? 'Sem estoque' : `Estoque: ${p.stock}`}</p>
        <div class="mt-auto flex flex-col gap-2">
          ${vars.length ? `<select class="field !h-9 !text-xs" data-var aria-label="Variação de ${U.esc(p.name)}" ${out ? 'disabled' : ''}>
            ${vars.map(v => `<option value="${U.esc(v)}">${U.esc(v)}</option>`).join('')}
          </select>` : ''}
          <button class="btn-primary h-10 text-sm w-full" data-add="${U.esc(p.id)}" ${out ? 'disabled' : ''}>${out ? 'Esgotado' : '+ Adicionar'}</button>
        </div>
      </div>
    </article>`;
  }

  function rail(el, title, items, cat) {
    el.innerHTML = items.length ? `<div class="flex items-end justify-between mb-3">
        <h2 class="text-lg font-extrabold">${title}</h2>
        <button class="text-xs font-semibold underline decoration-gold underline-offset-4" data-cat-go="${U.esc(cat)}">Ver todos</button>
      </div>
      <div class="flex gap-3 overflow-x-auto no-scrollbar pb-2 snap-x">${items.map(p => `<div class="w-44 md:w-52 shrink-0 snap-start flex">${card(p)}</div>`).join('')}</div>` : '';
  }

  function jsonLd() {
    let el = document.getElementById('ldjson');
    if (!el) { el = document.createElement('script'); el.type = 'application/ld+json'; el.id = 'ldjson'; document.head.appendChild(el); }
    const base = location.origin + location.pathname;
    el.textContent = JSON.stringify({
      '@context': 'https://schema.org', '@type': 'ItemList',
      itemListElement: S.products.map((p, i) => ({
        '@type': 'ListItem', position: i + 1,
        item: {
          '@type': 'Product', name: p.name, description: p.description || '', category: p.category, sku: p.id,
          url: `${base}#p/${encodeURIComponent(p.id)}`,
          ...(/^https:\/\//.test(p.image || '') ? { image: p.image } : {}),
          brand: { '@type': 'Brand', name: CONFIG.STORE_NAME },
          offers: { '@type': 'Offer', priceCurrency: 'BRL', price: Number(p.price).toFixed(2), availability: p.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' }
        }
      }))
    });
  }

  const realImg = p => p && !!p.image && !/^data:/.test(p.image);
  const isCut = p => /\.png(\?|$)/i.test(p.image || '');

  function renderHomeExtras(live) {
    const offers = live.filter(U.isOffer).sort((a, b) => (1 - b.price / b.oldPrice) - (1 - a.price / a.oldPrice));
    const best = live.slice().sort((a, b) => (b.sold || 0) - (a.sold || 0));
    const pct = p => Math.round((1 - p.price / p.oldPrice) * 100);

    // Hero: fotos reais (PNG sem fundo ficam "flutuando"); sem fotos, mostra a logo
    const pics = best.filter(realImg).slice(0, 4);
    const spots = [['8%', '6%', '44%'], ['50%', '0%', '46%'], ['2%', '52%', '42%'], ['54%', '50%', '40%']];
    $('#heroArt').innerHTML = pics.length >= 2
      ? pics.map((p, i) => `<span class="hx ${isCut(p) ? 'hx-cut' : ''}" style="left:${spots[i][0]};top:${spots[i][1]};width:${spots[i][2]};aspect-ratio:1">${imgTag(p, '')}</span>`).join('')
      : '<span class="hx hx-logo"><img src="logo-full.png?v=3" alt=""></span>';

    const fo = offers[0];
    $('#flashCard').innerHTML = fo ? `<span class="chip-fire">🔥 ${pct(fo)}% OFF</span>${imgTag(fo, isCut(fo) ? 'cut' : '')}` : '';
    const bo = best[0];
    $('#bestCard').innerHTML = bo ? imgTag(bo, isCut(bo) ? 'cut' : '') : '';
    $('#bestMeta').innerHTML = bo && bo.sold ? `<span class="text-gold">★</span> ${bo.sold} vendidos` : '';
    $('#bestStock').classList.toggle('hidden', !bo);

    const maxOff = offers.length ? pct(offers[0]) : 0;
    $('#offerPill').textContent = maxOff ? `Até ${maxOff}% OFF` : 'Em breve';
    $$('#nichos [data-count]').forEach(el => {
      const n = live.filter(p => p.category === el.dataset.count).length;
      el.textContent = n ? `${n} produto${n > 1 ? 's' : ''}` : 'Em breve';
    });
    $$('#nichos [data-art]').forEach(el => {
      const c = el.dataset.art;
      const pool = (c === 'Ofertas' ? offers : live.filter(p => p.category === c)).filter(realImg);
      if (pool[0]) el.innerHTML = imgTag(pool[0], isCut(pool[0]) ? 'cut' : '');
    });
  }

  function tickTimer() {
    const el = $('#flashTimer');
    if (!el) return;
    const now = new Date();
    const end = new Date(now); end.setHours(24, 0, 0, 0);
    const s = Math.max(0, Math.floor((end - now) / 1000));
    const pad = n => String(n).padStart(2, '0');
    el.textContent = `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  }

  const GRID_STEP = 48;
  function render() {
    const home = S.cat === 'Todos' && !S.q;
    $('#home').classList.toggle('hidden', !home);
    if (home) {
      const live = S.products.filter(p => p.stock > 0);
      renderHomeExtras(live);
      rail($('#railBest'), '🔥 Mais vendidos', live.slice().sort((a, b) => (b.sold || 0) - (a.sold || 0)).slice(0, 8), 'Mais Vendidos');
      rail($('#railOffers'), '🏷️ Ofertas', live.filter(U.isOffer).sort((a, b) => (1 - b.price / b.oldPrice) - (1 - a.price / a.oldPrice)).slice(0, 8), 'Ofertas');
    }
    const list = filtered();
    $('#sectionTitle').textContent = S.q ? `Resultados para “${S.q}”` : (S.cat === 'Todos' ? 'Todos os produtos' : S.cat);
    $('#resultCount').textContent = `${list.length} produto${list.length !== 1 ? 's' : ''}`;
    // Catálogo grande: mostra em blocos e carrega mais sob demanda.
    const key = [S.cat, S.q, S.sort].join('|');
    if (S.gridKey !== key) { S.gridKey = key; S.gridShown = GRID_STEP; }
    const shown = list.slice(0, S.gridShown);
    $('#grid').innerHTML = shown.map(card).join('');
    const more = $('#gridMore');
    if (more) {
      more.classList.toggle('hidden', list.length <= shown.length);
      more.textContent = `Carregar mais (${shown.length} de ${list.length})`;
    }
    $('#empty').classList.toggle('hidden', list.length > 0);
    $('#emptyText').textContent = S.cat === 'Favoritos' ? 'Você ainda não favoritou nenhum produto. Toque no ♡ para salvar.' : 'Nenhum produto encontrado.';
    if (viewObserver) $$('#grid .card, #home .card[data-id]').forEach(el => viewObserver.observe(el));
  }

  /* ---------- Produto: abre a página do produto ---------- */
  const openModal = id => goProduct(id);
  function closeModal() {
    $('#productModal').classList.add('hidden');
    if (!$('#cartDrawer').classList.contains('open')) document.body.classList.remove('lock');
  }

  /* ================== PÁGINA DE PRODUTO (#p/<id>) ================== */
  const CEP_KEY = 'ap018_cep';
  const REV_KEY = 'ap018_reviewed';
  const UF_REGION = { SP: 'SP', RJ: 'SE', MG: 'SE', ES: 'SE', PR: 'S', SC: 'S', RS: 'S', MS: 'CO', MT: 'CO', GO: 'CO', DF: 'CO', BA: 'NE', SE: 'NE', AL: 'NE', PE: 'NE', PB: 'NE', RN: 'NE', CE: 'NE', PI: 'NE', MA: 'NE', PA: 'N', AP: 'N', AM: 'N', RR: 'N', AC: 'N', RO: 'N', TO: 'N' };
  const round2 = v => Math.round(v * 100) / 100;
  const pixOffOf = v => round2(v * (Number(CONFIG.PIX_DISCOUNT) || 0) / 100);
  const pixPrice = v => round2(v - pixOffOf(v));
  const freeParcels = v => Math.max(1, Math.min(Number(CONFIG.CARD_FREE) || 1, Math.floor(v / (Number(CONFIG.CARD_MIN_PARCEL) || 1))));
  // Total no cartão em n parcelas (sem juros até CARD_FREE; acima, soma a taxa repassada da operadora).
  const cardTotal = (v, n) => n <= freeParcels(v) ? round2(v) : round2(v * (1 + (Number((CONFIG.CARD_FEES || {})[n]) || 0) / 100));
  const parcelLabel = (v, n) => n === 1 ? `1x de ${U.money(v)} (à vista)` : n <= freeParcels(v) ? `${n}x de ${U.money(v / n)} sem juros` : `${n}x de ${U.money(cardTotal(v, n) / n)} · total ${U.money(cardTotal(v, n))}`;
  const maxParcels = v => Math.max(1, Math.min(Number(CONFIG.CARD_MAX) || 1, Math.floor(v / (Number(CONFIG.CARD_MIN_PARCEL) || 1))));
  const gallery = p => [p.image, ...(p.images || [])].filter(Boolean);
  const stars = (n, cls = '') => `<span class="stars ${cls}" aria-label="${n.toFixed(1)} de 5">${[1, 2, 3, 4, 5].map(i => `<i class="${n >= i - 0.25 ? 'on' : n >= i - 0.75 ? 'half' : ''}">★</i>`).join('')}</span>`;
  const pdpUrl = id => `${location.origin}${location.pathname}#p/${encodeURIComponent(id)}`;

  function addBizDays(n) {
    const d = new Date();
    let left = n;
    while (left > 0) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) left--; }
    return d;
  }
  const fmtDay = d => d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');

  /* Frete por CEP: Região 018 (entrega própria) ou envio Brasil (prazo estimado por região) */
  function shipOptions(cep, uf, subtotal) {
    const SH = CONFIG.SHIPPING || {};
    const n = Number(U.digits(cep));
    const local = (SH.LOCAL_CEPS || []).some(([a, b]) => n >= a && n <= b);
    const opts = [{ id: 'Retirada', label: 'Retirar com a loja', price: 0, note: 'Endereço e horário combinados no WhatsApp' }];
    if (local) {
      const free = SH.FREE_ABOVE && subtotal >= SH.FREE_ABOVE;
      const [a, b] = SH.LOCAL_DAYS || [1, 2];
      opts.push({ id: 'Região 018', label: 'Entrega expressa Região 018', price: free ? 0 : SH.LOCAL_PRICE, days: [a, b] });
    } else if (cep) {
      const [a, b] = (SH.BR_DAYS || {})[UF_REGION[uf] || 'N'] || [7, 15];
      opts.push({ id: 'Envio Brasil', label: 'Envio para ' + (uf || 'seu estado') + ' (Correios/transportadora)', price: null, days: [a, b] });
    }
    return { local, opts };
  }
  const shipPrice = o => o.price === 0 ? '<b class="text-[#4ADE80]">Grátis</b>' : o.price == null ? '<span class="text-slate-400">valor no WhatsApp</span>' : `<b>${U.money(o.price)}</b>`;
  const shipWhen = o => o.days ? `chega entre <b>${fmtDay(addBizDays(o.days[0]))}</b> e <b>${fmtDay(addBizDays(o.days[1]))}</b>` : U.esc(o.note || '');

  async function cepInfo(cep) {
    cep = U.digits(cep);
    if (cep.length !== 8) return null;
    try {
      const d = await (await fetch(`https://viacep.com.br/ws/${cep}/json/`)).json();
      return d.erro ? null : d;
    } catch (e) { return { cep, uf: '', localidade: '' }; }
  }

  /* Especificações: "Chave: valor" por linha no painel */
  function specList(p) {
    const out = [];
    if (p.brand) out.push(['Marca', p.brand]);
    String(p.specs || '').split('\n').forEach(l => {
      const i = l.indexOf(':');
      if (i > 0) { const k = l.slice(0, i).trim(), v = l.slice(i + 1).trim(); if (k && v) out.push([k, v]); }
    });
    return out;
  }
  const SPEC_ICON = [
    [/material|tecido|composi/i, '<path d="M4 20 20 4M4 14 14 4M10 20 20 10M4 8l4-4M16 20l4-4"/>'],
    [/marca|fabricante/i, '<path d="M3 12V4h8l10 10-8 8L3 12Z"/><circle cx="7.5" cy="7.5" r="1.5"/>'],
    [/g[eê]nero|indicado|p[uú]blico/i, '<circle cx="12" cy="7" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>'],
    [/volume|ml|fragr|fam[ií]lia|notas/i, '<path d="M9 3h6v3l3 4v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V10l3-4Z"/>'],
    [/garantia/i, '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z"/><path d="m9 12 2 2 4-4"/>'],
    [/bateria|autonomia|pot[eê]ncia|voltagem/i, '<rect x="3" y="7" width="16" height="10" rx="2"/><path d="M21 11v2M7 10v4M11 10v4"/>'],
    [/tamanho|medida|dimens/i, '<path d="M3 17 17 3l4 4L7 21Z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>'],
    [/cor/i, '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor"/>']
  ];
  const specIcon = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${(SPEC_ICON.find(([re]) => re.test(k)) || [0, '<path d="m12 3 2.5 6H21l-5 4 2 7-6-4-6 4 2-7-5-4h6.5Z"/>'])[1]}</svg>`;

  /* Tabela de medidas: a do produto (painel) ou uma de referência */
  function sizeChart(p) {
    const own = String(p.sizeChart || '').split('\n').map(l => l.split(/[;|]/).map(s => s.trim())).filter(r => r.length > 1 && r[0]);
    if (own.length > 1) return { head: own[0], rows: own.slice(1), ref: false };
    const sizes = p.sizes || [];
    if (sizes.length && sizes.every(s => /^\d{2}$/.test(s))) {
      return { head: ['Tamanho BR', 'Comprimento do pé (cm)'], rows: sizes.map(s => [s, ((Number(s) - 34) * 0.66 + 22.5).toFixed(1).replace('.', ',')]), ref: true };
    }
    const T = { PP: ['80-84', '62-66', '86-90'], P: ['84-88', '66-70', '90-94'], M: ['88-94', '70-76', '94-100'], G: ['94-100', '76-82', '100-106'], GG: ['100-106', '82-88', '106-112'], XG: ['106-112', '88-94', '112-118'], EGG: ['106-112', '88-94', '112-118'] };
    const rows = sizes.filter(s => T[s.toUpperCase()]).map(s => [s, ...T[s.toUpperCase()]]);
    return rows.length ? { head: ['Tamanho', 'Busto/Tórax (cm)', 'Cintura (cm)', 'Quadril (cm)'], rows, ref: true } : null;
  }

  function salesRank(p) {
    if (!(p.sold > 0)) return 0;
    const list = S.products.filter(x => x.category === p.category && x.sold > 0).sort((a, b) => b.sold - a.sold);
    const r = list.findIndex(x => x.id === p.id) + 1;
    return r > 0 && r <= 3 ? r : 0;
  }

  async function loadReviews() {
    if (S.reviews) return S.reviews;
    try { S.reviews = await DB.getReviews(); } catch (e) { S.reviews = []; }
    return S.reviews;
  }
  function reviewStats(id) {
    const list = (S.reviews || []).filter(r => r.productId === id && r.type !== 'question');
    if (!list.length) return { list, n: 0, avg: 0 };
    const avg = list.reduce((s, r) => s + (Number(r.rating) || 0), 0) / list.length;
    const rec = Math.round(list.filter(r => r.recommend !== false).length / list.length * 100);
    const attr = {};
    list.forEach(r => Object.entries(r.attrs || {}).forEach(([k, v]) => { (attr[k] = attr[k] || []).push(Number(v)); }));
    return { list, n: list.length, avg, rec, attr };
  }
  const ATTRS = [
    ['fit', 'Tamanho', ['Pequeno', 'Na medida', 'Grande']],
    ['quality', 'Qualidade', ['Ruim', 'Boa', 'Ótima']],
    ['value', 'Custo-benefício', ['Ruim', 'Bom', 'Ótimo']]
  ];

  function openProduct(id) {
    const p = byId(id);
    if (!p) return;
    if (!S.pdp || S.pdp.id !== id) {
      S.pdp = { id, color: 0, size: '', qty: 1, img: 0, cep: load(CEP_KEY, ''), revFilter: 'all' };
      track('click', id);
    }
    if ($('#pdp').classList.contains('hidden')) S.shopScroll = window.scrollY;
    $('#shop').classList.add('hidden');
    $('#pdp').classList.remove('hidden');
    document.body.classList.add('pdp-open');
    renderPdp();
    window.scrollTo(0, 0);
    document.title = `${p.name} | ${CONFIG.STORE_NAME}`;
    pdpLd(p);
    loadReviews().then(() => { if (S.pdp && S.pdp.id === id) { renderPdpReviews(); renderPdpRating(); pdpLd(p); } });
    if (S.pdp.cep) quoteCep(S.pdp.cep, false);
  }

  function closeProduct() {
    if ($('#pdp').classList.contains('hidden')) return;
    S.pdp = null;
    $('#pdp').classList.add('hidden');
    $('#pdp').innerHTML = '';
    $('#shop').classList.remove('hidden');
    document.body.classList.remove('pdp-open');
    document.title = S.baseTitle;
    const ld = document.getElementById('pdpld'); if (ld) ld.remove();
    render();
    window.scrollTo(0, S.shopScroll || 0);
  }

  function routeFromHash() {
    const m = location.hash.match(/^#p\/(.+)$/);
    if (m && byId(decodeURIComponent(m[1]))) openProduct(decodeURIComponent(m[1]));
    else closeProduct();
  }
  function goProduct(id) {
    const h = '#p/' + encodeURIComponent(id);
    if (location.hash === h) openProduct(id); else location.hash = h;
  }
  function leaveProduct() {
    if (!S.pdp) return;
    history.pushState('', document.title, location.pathname + location.search);
    closeProduct();
  }

  function pdpLd(p) {
    let el = document.getElementById('pdpld');
    if (!el) { el = document.createElement('script'); el.type = 'application/ld+json'; el.id = 'pdpld'; document.head.appendChild(el); }
    const st = reviewStats(p.id);
    const img = gallery(p).map(s => new URL(s, location.href).href);
    el.textContent = JSON.stringify({
      '@context': 'https://schema.org', '@type': 'Product', name: p.name, description: p.description || '', sku: p.id, category: p.category,
      ...(img.length ? { image: img } : {}),
      brand: { '@type': 'Brand', name: p.brand || CONFIG.STORE_NAME },
      offers: { '@type': 'Offer', url: pdpUrl(p.id), priceCurrency: 'BRL', price: Number(p.price).toFixed(2), availability: p.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' },
      ...(st.n ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: st.avg.toFixed(2), reviewCount: st.n } } : {})
    });
  }

  function renderPdp() {
    const p = byId(S.pdp.id);
    const P = S.pdp;
    const vars = p.variations || [];
    const sizes = p.sizes || [];
    const imgs = gallery(p);
    const byColor = vars.length > 1 && imgs.length >= vars.length;
    const out = p.stock <= 0;
    const low = !out && p.stock <= CONFIG.LOW_STOCK;
    const offer = U.isOffer(p);
    const pct = offer ? Math.round((1 - p.price / p.oldPrice) * 100) : 0;
    const rank = salesRank(p);
    const specs = specList(p);
    const chart = sizes.length ? sizeChart(p) : null;
    const nFree = freeParcels(p.price);
    const nMax = maxParcels(p.price);
    const cardTxt = nFree > 1 ? `em até ${nFree}x de ${U.money(p.price / nFree)} sem juros` : `à vista no cartão${nMax > 1 ? ` ou em até ${nMax}x com acréscimo` : ''}`;
    const pix = pixPrice(p.price);
    const main = imgs[P.img] || U.placeholder(p);
    const url = pdpUrl(p.id);
    const shareTxt = `${p.name} por ${U.money(p.price)} na ${CONFIG.STORE_NAME}`;
    const ask = `https://wa.me/${CONFIG.WHATSAPP}?text=${encodeURIComponent(`Olá! Tenho uma dúvida sobre: ${p.name} (${url})`)}`;
    const hl = (specs.length ? specs : [['Categoria', p.category], ...(vars.length ? [['Cores', vars.join(', ')]] : []), ...(sizes.length ? [['Tamanhos', sizes.join(' · ')]] : [])]).slice(0, 4);
    const ficha = [['Nome', p.name], ['Categoria', p.category], ...(vars.length ? [[sizes.length ? 'Cores' : 'Variações', vars.join(', ')]] : []), ...(sizes.length ? [['Tamanhos', sizes.join(', ')]] : []), ...specs, ['Código', p.id]];
    const shareSvg = {
      fb: '<path d="M14 8h3V4h-3c-2.8 0-4 1.8-4 4.3V10H7v4h3v8h4v-8h3l1-4h-4V8.6c0-.4.3-.6.7-.6Z" fill="currentColor" stroke="none"/>',
      x: '<path d="M4 4l16 16M20 4 4 20"/>',
      pin: '<path d="M12 3a8 8 0 0 0-3 15.4c0-.7 0-1.6.2-2.3l1.1-4.6s-.3-.6-.3-1.4c0-1.3.8-2.3 1.7-2.3.8 0 1.2.6 1.2 1.3 0 .8-.5 2-.8 3.2-.2.9.5 1.7 1.4 1.7 1.7 0 2.9-2.2 2.9-4.8 0-2-1.3-3.4-3.7-3.4a4.2 4.2 0 0 0-4.4 4.2c0 .8.2 1.3.6 1.8.2.2.2.3.1.5l-.2.8c0 .2-.2.3-.4.2-1.2-.5-1.8-1.9-1.8-3.4 0-2.5 2.1-5.6 6.3-5.6 3.4 0 5.6 2.5 5.6 5.1 0 3.5-1.9 6-4.8 6-1 0-1.9-.5-2.2-1.1l-.6 2.4c-.2.8-.7 1.7-1 2.3A8 8 0 1 0 12 3Z" fill="currentColor" stroke="none"/>',
      mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
      wa: '<path d="M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3Z"/><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2-1-1 1c-1-.4-2.5-1.9-2.9-2.9l1-1-1-2Z" fill="currentColor"/>',
      link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'
    };
    const shareLinks = [
      ['fb', 'Facebook', `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`],
      ['x', 'X', `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareTxt)}&url=${encodeURIComponent(url)}`],
      ['pin', 'Pinterest', `https://pinterest.com/pin/create/button/?url=${encodeURIComponent(url)}&description=${encodeURIComponent(shareTxt)}${imgs[0] ? '&media=' + encodeURIComponent(new URL(imgs[0], location.href).href) : ''}`],
      ['mail', 'E-mail', `mailto:?subject=${encodeURIComponent(p.name)}&body=${encodeURIComponent(shareTxt + '\n' + url)}`],
      ['wa', 'WhatsApp', `https://wa.me/?text=${encodeURIComponent(shareTxt + '\n' + url)}`]
    ];

    $('#pdp').innerHTML = `
      <nav class="pdp-crumbs" aria-label="Você está em">
        <a href="#" data-pdp-home>Início</a><span>/</span>
        <a href="#" data-pdp-cat="${U.esc(p.category)}">${U.esc(p.category)}</a><span>/</span>
        <span class="text-slate-300 truncate">${U.esc(p.name)}</span>
      </nav>

      <div class="pdp-grid">
        <aside class="pdp-side">
          <div id="pdpRating"></div>
          ${hl.length ? `<dl class="pdp-mini">${hl.map(([k, v]) => `<div><dt>${U.esc(k)}:</dt> <dd>${U.esc(v)}</dd></div>`).join('')}</dl>
          <a href="#pdpFicha" class="pdp-link" data-pdp-jump="pdpFicha">Ver mais</a>` : ''}
          <p class="text-sm text-slate-400 mt-6 mb-2">Compartilhe o produto!</p>
          <div class="flex gap-2 flex-wrap">
            ${shareLinks.map(([k, n, h]) => `<a class="pdp-share s-${k}" href="${U.esc(h)}" target="_blank" rel="noopener" aria-label="Compartilhar no ${n}" title="${n}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">${shareSvg[k]}</svg></a>`).join('')}
            <button class="pdp-share" data-pdp-copy aria-label="Copiar link" title="Copiar link"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">${shareSvg.link}</svg></button>
          </div>
        </aside>

        <div class="pdp-gallery">
          ${imgs.length > 1 ? `<div class="pdp-thumbs no-scrollbar" role="tablist" aria-label="Fotos do produto">
            ${imgs.map((src, i) => `<button role="tab" aria-selected="${i === P.img}" class="${i === P.img ? 'on' : ''}" data-pdp-img="${i}" aria-label="Foto ${i + 1}"><img src="${U.esc(src)}" alt="" loading="lazy"></button>`).join('')}
          </div>` : ''}
          <div class="pdp-main" id="pdpMain">
            <img src="${U.esc(main)}" data-fallback="${U.esc(U.placeholder(p))}" alt="${U.esc(p.name)}${vars[P.color] ? ' - ' + U.esc(vars[P.color]) : ''}">
            ${offer ? `<span class="discount">-${pct}%</span>` : ''}
            ${out ? '<span class="soldout">Esgotado</span>' : ''}
            <button class="pdp-fav fav ${S.favs.includes(p.id) ? 'on' : ''}" data-fav="${U.esc(p.id)}" aria-pressed="${S.favs.includes(p.id)}" aria-label="Favoritar">${S.favs.includes(p.id) ? '♥' : '♡'}</button>
            ${imgs.length > 1 ? `<button class="pdp-nav l" data-pdp-step="-1" aria-label="Foto anterior">‹</button><button class="pdp-nav r" data-pdp-step="1" aria-label="Próxima foto">›</button>
            <span class="pdp-count">${P.img + 1}/${imgs.length}</span>` : ''}
          </div>
        </div>

        <div class="pdp-buy">
          ${rank || p.category ? `<div class="flex items-center gap-2 flex-wrap mb-2">
            ${rank ? `<span class="pdp-rank">${rank}º Mais vendido 🔥</span>` : ''}
            <a href="#" class="pdp-link !mt-0 text-sm" data-pdp-cat="${U.esc(p.category)}">Em ${U.esc(p.category)}</a>
          </div>` : ''}
          <h1 class="font-display text-2xl md:text-[28px] font-bold leading-tight text-white">${U.esc(p.name)}${vars[P.color] && !sizes.length ? '' : ''}</h1>
          <p class="text-xs text-slate-500 mt-1">Ref.: ${U.esc(p.id)}${p.brand ? ' · ' + U.esc(p.brand) : ''}</p>
          <div id="pdpRatingTop" class="mt-1"></div>

          ${offer && !out ? `<div class="pdp-deal">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3 2 6M19 3l3 3"/></svg>
            <div class="flex-1"><b>OFERTA DO DIA</b><small>Aproveite! Termina em</small></div>
            <span id="pdpTimer" class="font-display">--:--:--</span>
          </div>` : ''}

          ${vars.length ? `<div class="mt-4">
            <p class="text-sm text-slate-300">${sizes.length ? 'Cor' : 'Opção'}: <b class="text-white">${U.esc(vars[P.color] || '')}</b></p>
            <div class="flex flex-wrap gap-2 mt-2">
              ${vars.map((v, i) => byColor
                ? `<button class="pdp-swatch img ${i === P.color ? 'on' : ''}" data-pdp-color="${i}" aria-pressed="${i === P.color}" title="${U.esc(v)}"><img src="${U.esc(imgs[i])}" alt="${U.esc(v)}" loading="lazy"></button>`
                : `<button class="pdp-opt ${i === P.color ? 'on' : ''}" data-pdp-color="${i}" aria-pressed="${i === P.color}">${U.esc(v)}</button>`).join('')}
            </div>
          </div>` : ''}

          ${sizes.length ? `<div class="mt-4">
            <p class="text-sm text-slate-300">Tamanho: <b class="text-white">${U.esc(P.size || '')}</b> <span id="pdpSizeErr" class="hidden text-[#F87171] text-xs font-semibold ml-1">Escolha um tamanho</span></p>
            <div class="flex flex-wrap gap-2 mt-2">
              ${sizes.map(s => `<button class="pdp-opt size ${s === P.size ? 'on' : ''}" data-pdp-size="${U.esc(s)}" aria-pressed="${s === P.size}">${U.esc(s)}</button>`).join('')}
            </div>
            ${chart ? `<button class="pdp-link text-sm inline-flex items-center gap-1.5" data-pdp-chart><svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 17 17 3l4 4L7 21Z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/></svg>Tabela de medidas</button>` : ''}
          </div>` : ''}

          <div class="pdp-box mt-5">
            ${offer ? `<p class="text-sm text-slate-500 line-through">${U.money(p.oldPrice)}</p>` : ''}
            ${CONFIG.PIX_DISCOUNT ? `<p class="text-[28px] leading-none font-extrabold text-white mt-1">${U.money(pix)} <span class="text-sm font-semibold text-slate-300">no Pix</span></p>
            <p class="text-xs text-slate-400 mt-1.5">ou ${U.money(p.price)} ${cardTxt}</p>`
            : `<p class="text-[28px] leading-none font-extrabold text-white mt-1">${U.money(p.price)}</p>
            <p class="text-xs text-slate-400 mt-1.5">${cardTxt}</p>`}
            <button class="pdp-link text-sm" data-pdp-parcels>Ver mais opções de parcelamento</button>
            ${low ? `<p class="text-xs font-semibold text-[#FF8A3D] mt-3">🔥 Restam só ${p.stock} unidade${p.stock > 1 ? 's' : ''}</p>` : ''}

            <div class="pdp-ship mt-4">
              <p class="text-sm font-semibold text-white mb-2">Calcule o frete e o prazo</p>
              <form class="flex gap-2" data-pdp-cep>
                <input class="field !h-10" name="cep" inputmode="numeric" autocomplete="postal-code" maxlength="9" placeholder="Digite seu CEP" value="${U.esc(P.cep ? P.cep.replace(/(\d{5})(\d{3})/, '$1-$2') : '')}" aria-label="CEP">
                <button class="btn-ghost h-10 px-4 text-sm shrink-0">OK</button>
              </form>
              <a class="text-[11px] text-slate-500 underline" href="https://buscacepinter.correios.com.br/app/endereco/index.php" target="_blank" rel="noopener">Não sei meu CEP</a>
              <div id="pdpShip" class="mt-2 space-y-2 text-sm"></div>
            </div>

            <div class="pdp-seller mt-4">
              <img src="logo-mark.png?v=3" alt="" class="w-9 h-auto">
              <p class="text-xs text-slate-400 leading-snug">Vendido e entregue por <b class="text-white">${U.esc(CONFIG.STORE_NAME)}</b><br>Atendimento pelo WhatsApp</p>
            </div>

            <div class="flex items-center gap-2 mt-4">
              <div class="pdp-qty">
                <button data-pdp-qty="-1" aria-label="Diminuir">−</button>
                <span id="pdpQty">${P.qty}</span>
                <button data-pdp-qty="1" aria-label="Aumentar">+</button>
              </div>
              <span class="text-xs ${low ? 'text-[#FF8A3D]' : 'text-slate-500'}">${out ? 'Sem estoque' : `${p.stock} disponíve${p.stock > 1 ? 'is' : 'l'}`}</span>
            </div>
            <button class="btn-primary w-full h-12 mt-3 text-base" data-pdp-buy ${out ? 'disabled' : ''}>${out ? 'Esgotado' : 'Comprar'}</button>
            ${out ? `<form id="pdpNotify" class="notify-box mt-3">
              <p class="font-bold text-white">🔔 Avise-me quando chegar</p>
              <p class="text-xs text-slate-400 mb-2">Deixe seu WhatsApp que a gente te chama assim que voltar ao estoque.</p>
              <div class="grid grid-cols-2 gap-2">
                <input name="name" class="field" placeholder="Seu nome" autocomplete="name" required>
                <input name="phone" class="field" type="tel" inputmode="tel" placeholder="WhatsApp (DDD)" autocomplete="tel" required>
              </div>
              ${(p.sizes || []).length ? `<input name="variation" class="field mt-2" placeholder="Tamanho/cor que você quer (opcional)">` : ''}
              <button class="btn-primary w-full h-11 mt-2 text-sm">Quero ser avisado</button>
            </form>` : ''}
            <button class="btn-ghost w-full h-12 mt-2 text-sm gap-2" data-pdp-add ${out ? 'disabled' : ''}>
              <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h9.2a1 1 0 0 0 1-.8L20 8H6"/><circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/></svg>
              Adicionar ao carrinho
            </button>
            <a href="${ask}" target="_blank" rel="noopener" class="btn-wa w-full h-11 mt-2 text-sm">Tirar dúvida no WhatsApp</a>
          </div>
        </div>
      </div>

      ${hl.length ? `<section class="pdp-sec">
        <h2>Principais características</h2>
        <div class="pdp-feats">${hl.map(([k, v]) => `<div>${specIcon(k)}<b>${U.esc(k)}</b><span>${U.esc(v)}</span></div>`).join('')}</div>
      </section>` : ''}

      <section class="pdp-sec" id="pdpFicha">
        <h2>Descrição do produto</h2>
        ${p.description ? `<p class="text-[15px] text-slate-300 leading-relaxed max-w-4xl whitespace-pre-line">${U.esc(p.description)}</p>` : ''}
        <dl class="pdp-spec">${ficha.map(([k, v]) => `<div><dt>${U.esc(k)}:</dt> <dd>${U.esc(v)}</dd></div>`).join('')}</dl>
      </section>

      <section class="pdp-sec" id="pdpReviews"></section>
      <section class="pdp-sec" id="pdpQa"></section>
      <section class="pdp-sec" id="pdpRel"></section>

      <div class="pdp-bar">
        <div class="min-w-0">
          <p class="text-[11px] text-slate-400 truncate">${U.esc(p.name)}</p>
          <p class="font-extrabold text-white leading-tight">${U.money(CONFIG.PIX_DISCOUNT ? pix : p.price)}${CONFIG.PIX_DISCOUNT ? ' <small class="font-semibold text-slate-400">no Pix</small>' : ''}</p>
        </div>
        <button class="btn-primary h-11 px-6 shrink-0" data-pdp-buy ${out ? 'disabled' : ''}>${out ? 'Esgotado' : 'Comprar'}</button>
      </div>`;

    renderPdpRating();
    renderPdpReviews();
    const rel = related(p, 10);
    rail($('#pdpRel'), 'Quem viu, viu também', rel, p.category);
    if (viewObserver) $$('#pdpRel .card').forEach(el => viewObserver.observe(el));
    tickPdp();
    if (P.quote) renderShip();
  }

  function tickPdp() {
    const el = $('#pdpTimer');
    if (!el) return;
    const now = new Date();
    const end = new Date(now); end.setHours(24, 0, 0, 0);
    const s = Math.max(0, Math.floor((end - now) / 1000));
    const pad = n => String(n).padStart(2, '0');
    el.textContent = `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  }

  function renderPdpRating() {
    if (!S.pdp) return;
    const st = reviewStats(S.pdp.id);
    const side = $('#pdpRating'), top = $('#pdpRatingTop');
    if (!side) return;
    if (st.n) {
      side.innerHTML = `<div class="flex items-center gap-3"><b class="font-display text-5xl text-white">${st.avg.toFixed(2).replace('.', ',')}</b>
        <div>${stars(st.avg, 'lg')}<a href="#pdpReviews" class="pdp-link !mt-0 block text-sm" data-pdp-jump="pdpReviews">Ler ${st.n} avaliaç${st.n > 1 ? 'ões' : 'ão'}</a></div></div>`;
      top.innerHTML = `<a href="#pdpReviews" data-pdp-jump="pdpReviews" class="inline-flex items-center gap-1.5 text-xs text-slate-400">${stars(st.avg)} ${st.avg.toFixed(1).replace('.', ',')} (${st.n})</a>`;
    } else {
      side.innerHTML = `<p class="text-sm text-slate-400">Ainda sem avaliações.</p><a href="#pdpReviews" class="pdp-link !mt-1 text-sm" data-pdp-jump="pdpReviews">Seja o primeiro a avaliar</a>`;
      top.innerHTML = '';
    }
  }

  function renderPdpReviews() {
    if (!S.pdp) return;
    const p = byId(S.pdp.id);
    const st = reviewStats(p.id);
    const f = S.pdp.revFilter;
    const shown = st.list.filter(r => f === 'all' || (f === 'pos' ? r.rating >= 4 : r.rating <= 3));
    const attrRows = ATTRS.filter(([k]) => st.attr && st.attr[k] && st.attr[k].length).map(([k, label, scale]) => {
      const v = st.attr[k].reduce((a, b) => a + b, 0) / st.attr[k].length;
      return `<div class="pdp-attr"><b>${label}</b><div class="bar"><i style="left:${((v - 1) / 2) * 100}%"></i></div><div class="flex justify-between text-[11px] text-slate-500">${scale.map(s => `<span>${s}</span>`).join('')}</div></div>`;
    }).join('');
    const done = load(REV_KEY, []).includes(p.id);
    $('#pdpReviews').innerHTML = `<h2>Avaliação do produto</h2>
      ${st.n ? `<div class="pdp-revtop">
        <div><p class="text-sm text-slate-400">Avaliação dos clientes</p><p class="flex items-center gap-3 mt-1"><b class="font-display text-5xl text-white">${st.avg.toFixed(2).replace('.', ',')}</b>${stars(st.avg, 'lg')}</p><p class="text-xs text-slate-500 mt-1">Média entre ${st.n} opiniõ${st.n > 1 ? 'es' : 'ão'}</p></div>
        <div><p class="text-sm text-slate-400">Recomendações</p><b class="font-display text-5xl text-white">${st.rec}%</b><p class="text-xs text-slate-500 mt-1">dos clientes recomendam o produto</p></div>
        ${attrRows ? `<div class="sm:col-span-2 lg:col-span-1 space-y-3"><p class="text-sm text-slate-400">Avaliação por atributo</p>${attrRows}</div>` : ''}
      </div>
      <div class="flex gap-2 mt-6 mb-3">${[['all', 'Todos'], ['pos', 'Positivos'], ['neg', 'Negativos']].map(([k, l]) => `<button class="chip ${f === k ? 'active' : ''}" data-pdp-rf="${k}">${l}</button>`).join('')}</div>
      <div class="space-y-3">${shown.length ? shown.slice(0, S.pdp.revAll ? 999 : 5).map(r => `<article class="pdp-rev">
        <div class="flex items-center justify-between gap-2"><b class="text-white">${U.esc(r.name || 'Cliente')}</b><span class="text-xs text-slate-500">${new Date(r.createdAt).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>
        ${stars(Number(r.rating) || 0)}
        ${r.variation ? `<p class="text-[11px] text-slate-500">Comprou: ${U.esc(r.variation)}</p>` : ''}
        ${r.text ? `<p class="text-sm text-slate-300 mt-1 whitespace-pre-line">${U.esc(r.text)}</p>` : ''}
        ${r.recommend !== false ? '<p class="text-xs text-[#4ADE80] mt-1">✓ Sim, eu recomendo este produto!</p>' : ''}
        ${r.answer ? `<p class="pdp-answer"><b>${U.esc(CONFIG.STORE_NAME)}:</b> ${U.esc(r.answer)}</p>` : ''}
      </article>`).join('') : '<p class="text-sm text-slate-500">Nenhum comentário neste filtro.</p>'}</div>
      ${shown.length > 5 && !S.pdp.revAll ? '<button class="btn-ghost h-10 px-5 text-sm mt-3" data-pdp-revall>Mostrar todos os comentários</button>' : ''}`
      : '<p class="text-sm text-slate-400">Este produto ainda não tem avaliações. Comprou? Conte para os próximos clientes o que achou.</p>'}
      <div class="mt-6">${done ? '<p class="text-sm text-[#4ADE80]">✓ Obrigado! Sua avaliação foi enviada e aparece aqui depois de aprovada.</p>'
        : `<button class="btn-ghost h-10 px-5 text-sm" data-pdp-revform>★ Avaliar este produto</button>
        <form id="pdpRevForm" class="pdp-form hidden" novalidate>
          <p class="text-sm font-semibold text-white">Sua nota *</p>
          <div class="pdp-rate" role="radiogroup" aria-label="Nota">${[5, 4, 3, 2, 1].map(n => `<input type="radio" id="rv${n}" name="rating" value="${n}"><label for="rv${n}" title="${n} estrela${n > 1 ? 's' : ''}">★</label>`).join('')}</div>
          ${(p.sizes || []).length ? `<div><p class="label">Tamanho</p><div class="grid grid-cols-3 gap-2">${ATTRS[0][2].map((s, i) => `<label class="opt"><input type="radio" name="fit" value="${i + 1}"><span>${s}</span></label>`).join('')}</div></div>` : ''}
          <div><p class="label">Qualidade</p><div class="grid grid-cols-3 gap-2">${ATTRS[1][2].map((s, i) => `<label class="opt"><input type="radio" name="quality" value="${i + 1}"><span>${s}</span></label>`).join('')}</div></div>
          <div><p class="label">Custo-benefício</p><div class="grid grid-cols-3 gap-2">${ATTRS[2][2].map((s, i) => `<label class="opt"><input type="radio" name="value" value="${i + 1}"><span>${s}</span></label>`).join('')}</div></div>
          <div><label class="label" for="rvText">Comentário</label><textarea id="rvText" name="text" rows="3" maxlength="800" class="field" placeholder="O que você achou do produto?"></textarea></div>
          <div class="grid sm:grid-cols-2 gap-2">
            <div><label class="label" for="rvName">Seu nome *</label><input id="rvName" name="name" maxlength="40" class="field" autocomplete="given-name"></div>
            <div><label class="label" for="rvOrder">Código do pedido</label><input id="rvOrder" name="order" maxlength="12" class="field uppercase" placeholder="AP-0000"></div>
          </div>
          <label class="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" name="recommend" checked class="w-4 h-4 accent-[#D4AF37]"> Recomendo este produto</label>
          <button class="btn-primary h-11 px-6">Enviar avaliação</button>
          <p class="text-[11px] text-slate-500">As avaliações são conferidas pela loja antes de aparecer.</p>
        </form>`}</div>`;

    const qs = (S.reviews || []).filter(r => r.productId === p.id && r.type === 'question' && r.answer);
    $('#pdpQa').innerHTML = `<h2>Perguntas e respostas</h2>
      ${qs.length ? `<div class="space-y-3 mb-4">${qs.slice(0, 8).map(q => `<article class="pdp-rev"><p class="text-sm text-white font-semibold">${U.esc(q.text)}</p><p class="pdp-answer">${U.esc(q.answer)}</p><p class="text-[11px] text-slate-500 mt-1">${U.esc(q.name || 'Cliente')} · ${new Date(q.createdAt).toLocaleDateString('pt-BR')}</p></article>`).join('')}</div>` : '<p class="text-sm text-slate-400 mb-3">Nenhuma pergunta respondida ainda.</p>'}
      <form id="pdpQaForm" class="pdp-form !mt-0" novalidate>
        <label class="label" for="qaText">Pergunte sobre o produto</label>
        <textarea id="qaText" name="text" rows="2" maxlength="400" class="field" placeholder="Ex.: serve em quem usa 40? Tem garantia?"></textarea>
        <div class="flex gap-2"><input name="name" maxlength="40" class="field" placeholder="Seu nome" aria-label="Seu nome"><button class="btn-ghost h-11 px-5 text-sm shrink-0">Enviar</button></div>
        <p class="text-[11px] text-slate-500">A resposta aparece aqui. Com pressa? <a class="underline" target="_blank" rel="noopener" href="https://wa.me/${CONFIG.WHATSAPP}?text=${encodeURIComponent('Olá! Dúvida sobre: ' + p.name)}">Pergunte no WhatsApp</a>.</p>
      </form>`;
  }

  async function quoteCep(cep, persist = true) {
    cep = U.digits(cep);
    const box = $('#pdpShip');
    if (cep.length !== 8) { if (box) box.innerHTML = '<p class="text-xs text-[#F87171]">Digite um CEP com 8 números.</p>'; return; }
    if (box) box.innerHTML = '<p class="text-xs text-slate-500">Calculando...</p>';
    const info = await cepInfo(cep);
    if (!S.pdp) return;
    if (!info) { if ($('#pdpShip')) $('#pdpShip').innerHTML = '<p class="text-xs text-[#F87171]">CEP não encontrado.</p>'; return; }
    S.pdp.cep = cep;
    if (persist) save(CEP_KEY, cep);
    const p = byId(S.pdp.id);
    S.pdp.quote = { info, ...shipOptions(cep, info.uf, p.price * S.pdp.qty) };
    renderShip();
  }
  function renderShip() {
    const box = $('#pdpShip');
    const Q = S.pdp && S.pdp.quote;
    if (!box || !Q) return;
    box.innerHTML = `${Q.info.localidade ? `<p class="text-xs text-slate-400">Entrega para <b class="text-white">${U.esc(Q.info.localidade)}/${U.esc(Q.info.uf)}</b>${Q.local ? ' <span class="pill-ok">Região 018</span>' : ''}</p>` : ''}
      ${Q.opts.map(o => `<div class="pdp-shipopt"><div><p class="text-white font-semibold text-[13px]">${U.esc(o.label)}</p><p class="text-xs text-slate-400">${shipWhen(o)}</p></div><span class="text-sm shrink-0">${shipPrice(o)}</span></div>`).join('')}
      <p class="text-[11px] text-slate-500">Prazos estimados em dias úteis após a confirmação do pagamento.</p>`;
  }

  function pdpVariation(p) {
    const vars = p.variations || [], sizes = p.sizes || [];
    return [vars.length ? vars[S.pdp.color] : '', sizes.length ? S.pdp.size : ''].filter(Boolean).join(' / ');
  }
  function pdpAdd(buyNow) {
    const p = byId(S.pdp.id);
    if ((p.sizes || []).length && !S.pdp.size) {
      $('#pdpSizeErr').classList.remove('hidden');
      $('#pdpSizeErr').closest('div').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return toast('Escolha um tamanho.');
    }
    const before = cartCount();
    addToCart(p.id, pdpVariation(p), S.pdp.qty);
    if (cartCount() === before) return;
    if (buyNow) { openCart(); goStep(2); }
  }

  function showPdpModal(title, html) {
    $('#infoTitle').textContent = title;
    $('#infoBody').innerHTML = html;
    $('#infoModal').classList.remove('hidden');
  }
  function parcelsHtml(v) {
    const max = maxParcels(v), free = freeParcels(v);
    let rows = `<tr><td>Pix</td><td colspan="2"><b class="text-[#4ADE80]">${U.money(pixPrice(v))}</b>${CONFIG.PIX_DISCOUNT ? ` (${CONFIG.PIX_DISCOUNT}% off)` : ''}</td></tr>`;
    for (let n = 1; n <= max; n++) rows += `<tr><td>${n}x</td><td>${U.money(cardTotal(v, n) / n)}</td><td>${n === 1 ? 'à vista' : n <= free ? 'sem juros' : `total ${U.money(cardTotal(v, n))}`}</td></tr>`;
    return `<table class="pdp-table"><tbody>${rows}</tbody></table><p class="text-xs text-slate-500 mt-3">${free > 1 ? `Acima de ${free}x` : 'No parcelado'} os valores incluem o acréscimo da operadora (aproximado; o valor exato aparece na tela de pagamento).</p>`;
  }

  async function submitReview(f, type) {
    const p = byId(S.pdp.id);
    const name = f.name.value.trim();
    const text = f.text.value.trim();
    if (type === 'review') {
      const rating = Number((f.querySelector('input[name="rating"]:checked') || {}).value || 0);
      if (!rating) return toast('Escolha de 1 a 5 estrelas.');
      if (name.length < 2) { toast('Informe seu nome.'); return f.name.focus(); }
      const attrs = {};
      ['fit', 'quality', 'value'].forEach(k => { const c = f.querySelector(`input[name="${k}"]:checked`); if (c) attrs[k] = Number(c.value); });
      await sendFeedback(f, { type, productId: p.id, productName: p.name, name, rating, text, attrs, recommend: f.recommend.checked, order: f.order.value.trim().toUpperCase() });
      const done = load(REV_KEY, []); done.push(p.id); save(REV_KEY, done);
      renderPdpReviews();
    } else {
      if (text.length < 5) { toast('Escreva sua pergunta.'); return f.text.focus(); }
      await sendFeedback(f, { type, productId: p.id, productName: p.name, name: name || 'Cliente', text });
      f.reset();
      toast('Pergunta enviada! A resposta aparece aqui na página.');
    }
  }
  async function sendFeedback(f, data) {
    const b = f.querySelector('button:not([type="button"])');
    b.disabled = true;
    try { await DB.addReview(data); if (data.type === 'review') toast('Avaliação enviada ✓'); }
    catch (e) { console.error(e); toast('Não foi possível enviar agora. Tente de novo.'); throw e; }
    finally { b.disabled = false; }
  }

  function bindPdp() {
    const pdp = $('#pdp');
    pdp.addEventListener('click', e => {
      const t = e.target;
      const c = t.closest('[data-pdp-color]');
      if (c) {
        const i = Number(c.dataset.pdpColor);
        S.pdp.color = i;
        const p = byId(S.pdp.id);
        if ((p.variations || []).length > 1 && gallery(p).length >= p.variations.length) S.pdp.img = i;
        return renderPdp();
      }
      const sz = t.closest('[data-pdp-size]');
      if (sz) { S.pdp.size = sz.dataset.pdpSize; return renderPdp(); }
      const im = t.closest('[data-pdp-img]');
      if (im) { S.pdp.img = Number(im.dataset.pdpImg); return renderPdp(); }
      const st = t.closest('[data-pdp-step]');
      if (st) { const n = gallery(byId(S.pdp.id)).length; S.pdp.img = (S.pdp.img + Number(st.dataset.pdpStep) + n) % n; return renderPdp(); }
      const q = t.closest('[data-pdp-qty]');
      if (q) {
        const p = byId(S.pdp.id);
        S.pdp.qty = Math.max(1, Math.min(Math.max(1, p.stock), S.pdp.qty + Number(q.dataset.pdpQty)));
        $('#pdpQty').textContent = S.pdp.qty;
        return;
      }
      if (t.closest('[data-pdp-buy]')) return pdpAdd(true);
      if (t.closest('[data-pdp-add]')) return pdpAdd(false);
      if (t.closest('[data-pdp-copy]')) {
        navigator.clipboard.writeText(pdpUrl(S.pdp.id)).then(() => toast('Link copiado ✓'), () => toast(pdpUrl(S.pdp.id)));
        return;
      }
      const j = t.closest('[data-pdp-jump]');
      if (j) { e.preventDefault(); const el = document.getElementById(j.dataset.pdpJump); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      if (t.closest('[data-pdp-parcels]')) return showPdpModal('Formas de pagamento', parcelsHtml(byId(S.pdp.id).price));
      if (t.closest('[data-pdp-chart]')) {
        const ch = sizeChart(byId(S.pdp.id));
        return showPdpModal('Tabela de medidas', `<table class="pdp-table"><thead><tr>${ch.head.map(h => `<th>${U.esc(h)}</th>`).join('')}</tr></thead><tbody>${ch.rows.map(r => `<tr>${r.map(v => `<td>${U.esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>
          <p class="text-xs text-slate-500 mt-3">${ch.ref ? 'Medidas de referência. Na dúvida entre dois tamanhos, chame no WhatsApp que a gente confere a peça.' : 'Medidas da peça informadas pela loja.'}</p>`);
      }
      if (t.closest('[data-pdp-home]')) { e.preventDefault(); return leaveProduct(); }
      const cg = t.closest('[data-pdp-cat]');
      if (cg) {
        e.preventDefault();
        leaveProduct();
        S.cat = CATS.includes(cg.dataset.pdpCat) ? cg.dataset.pdpCat : 'Todos'; S.q = ''; $('#search').value = '';
        renderCats(); render();
        $('#catalogo').scrollIntoView({ behavior: 'smooth' });
        return;
      }
      const rf = t.closest('[data-pdp-rf]');
      if (rf) { S.pdp.revFilter = rf.dataset.pdpRf; return renderPdpReviews(); }
      if (t.closest('[data-pdp-revall]')) { S.pdp.revAll = true; return renderPdpReviews(); }
      if (t.closest('[data-pdp-revform]')) { $('#pdpRevForm').classList.remove('hidden'); t.closest('[data-pdp-revform]').remove(); return; }
    });
    pdp.addEventListener('submit', e => {
      e.preventDefault();
      const f = e.target;
      if (f.matches('[data-pdp-cep]')) return quoteCep(f.cep.value);
      if (f.id === 'pdpRevForm') return submitReview(f, 'review').catch(() => {});
      if (f.id === 'pdpQaForm') return submitReview(f, 'question').catch(() => {});
      if (f.id === 'pdpNotify') {
        const name = f.name.value.trim(), phone = U.digits(f.phone.value);
        if (name.length < 2) return toast('Informe seu nome.');
        if (phone.length < 10) return toast('Informe um WhatsApp válido com DDD.');
        DB.track('notify', S.pdp.id, { name: name.slice(0, 60), phone: phone.slice(-13), variation: f.variation ? f.variation.value.trim().slice(0, 60) : '' });
        f.innerHTML = '<p class="font-bold text-white">✅ Pronto! Você vai ser avisado no WhatsApp quando chegar.</p>';
        return;
      }
    });
    pdp.addEventListener('input', e => {
      if (e.target.name === 'cep' && e.target.closest('[data-pdp-cep]')) {
        const d = U.digits(e.target.value).slice(0, 8);
        e.target.value = d.length > 5 ? d.slice(0, 5) + '-' + d.slice(5) : d;
        if (d.length === 8) quoteCep(d);
      }
    });
    // swipe da galeria no celular
    let x0 = null;
    pdp.addEventListener('touchstart', e => { if (e.target.closest('#pdpMain')) x0 = e.touches[0].clientX; }, { passive: true });
    pdp.addEventListener('touchend', e => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0; x0 = null;
      const n = gallery(byId(S.pdp.id)).length;
      if (Math.abs(dx) > 40 && n > 1) { S.pdp.img = (S.pdp.img + (dx < 0 ? 1 : -1) + n) % n; renderPdp(); }
    });
    $('#infoModal').addEventListener('click', e => { if (e.target.closest('[data-close-info]')) $('#infoModal').classList.add('hidden'); });
    window.addEventListener('hashchange', routeFromHash);
  }

  /* ---------- Carrinho ---------- */
  function persistCart() { save(CART_KEY, S.cart); }
  const qtyInCart = id => S.cart.filter(i => i.productId === id).reduce((s, i) => s + i.qty, 0);
  const cartTotal = () => S.cart.reduce((s, i) => s + (byId(i.productId)?.price || 0) * i.qty, 0);
  const cartCount = () => S.cart.reduce((s, i) => s + i.qty, 0);

  function pruneCart() {
    S.cart = S.cart.filter(i => byId(i.productId));
    S.cart.forEach(i => {
      const p = byId(i.productId);
      const over = qtyInCart(i.productId) - p.stock;
      if (over > 0) i.qty = Math.max(0, i.qty - over);
    });
    S.cart = S.cart.filter(i => i.qty > 0);
    persistCart();
  }

  function addToCart(id, variation, qty = 1) {
    const p = byId(id);
    if (!p || p.stock <= 0) return toast('Produto esgotado.');
    const vars = p.variations || [];
    const sizes = p.sizes || [];
    const allowed = sizes.length ? (vars.length ? vars.flatMap(v => sizes.map(t => `${v} / ${t}`)) : sizes) : vars;
    if (allowed.length && !allowed.includes(variation)) variation = allowed[0];
    if (!allowed.length) variation = '';
    if (qtyInCart(id) + qty > p.stock) return toast(`Temos apenas ${p.stock} unidade(s) de ${p.name}.`);
    const key = `${id}|${variation}`;
    const it = S.cart.find(i => i.key === key);
    if (it) it.qty += qty; else S.cart.push({ key, productId: id, variation, qty });
    persistCart();
    track('cart', id);
    renderCart();
    const b = $('#cartBadge');
    b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
    toast('Adicionado ao carrinho ✓');
  }

  function changeQty(key, delta) {
    const it = S.cart.find(i => i.key === key);
    if (!it) return;
    const p = byId(it.productId);
    if (delta > 0 && p && qtyInCart(it.productId) + delta > p.stock) return toast(`Estoque máximo: ${p.stock}`);
    it.qty += delta;
    if (it.qty <= 0) S.cart = S.cart.filter(i => i.key !== key);
    persistCart();
    renderCart();
  }

  function renderCart() {
    const count = cartCount();
    const badge = $('#cartBadge');
    badge.textContent = count;
    badge.classList.toggle('hidden', count === 0);
    $('#cartCount').textContent = count ? `(${count})` : '';
    const disc = currentDiscount(cartTotal());
    $('#couponBox').classList.toggle('hidden', count === 0 || !!disc);
    $('#ckNext').disabled = count === 0;
    $('#checkoutBtn').disabled = count === 0;
    if (!count && S.step > 1) goStep(1);
    if (S.ship) S.ship = { ...S.ship, ...shipOptions(S.ship.cep, S.ship.uf, cartTotal()) };
    renderSummary();
    if (S.step === 3) renderPayStep();

    if (!count) {
      $('#cartItems').innerHTML = `<div class="text-center py-10">
        <p class="text-4xl mb-2">🛍️</p>
        <p class="font-semibold">Seu carrinho está vazio</p>
        <button class="btn-primary h-11 px-6 mt-4" data-close-cart>Ver produtos</button>
      </div>`;
    } else {
      $('#cartItems').innerHTML = S.cart.map(i => {
        const p = byId(i.productId);
        return `<div class="flex gap-3 items-center">
          <div class="w-16 h-16 rounded-xl overflow-hidden bg-slate-100 shrink-0">${imgTag(p, 'w-full h-full object-cover')}</div>
          <div class="flex-1 min-w-0">
            <p class="text-sm font-semibold clamp-2">${U.esc(p.name)}</p>
            ${i.variation ? `<p class="text-xs text-slate-500">${U.esc(i.variation)}</p>` : ''}
            <p class="text-sm font-extrabold">${U.money(p.price * i.qty)}</p>
          </div>
          <div class="flex items-center border border-slate-200 rounded-xl shrink-0">
            <button class="w-8 h-9" data-qty="-1" data-key="${U.esc(i.key)}" aria-label="Diminuir">−</button>
            <span class="w-6 text-center text-sm font-bold">${i.qty}</span>
            <button class="w-8 h-9" data-qty="1" data-key="${U.esc(i.key)}" aria-label="Aumentar">+</button>
          </div>
        </div>`;
      }).join('');
    }

    const ups = count ? upsellList(3) : [];
    $('#upsell').innerHTML = ups.length ? `<div class="rounded-2xl border border-gold/40 bg-gold/5 p-3">
      <p class="text-sm font-bold mb-2">✨ Aproveite e leve também</p>
      <div class="space-y-2">
        ${ups.map(p => `<div class="flex items-center gap-3">
          <button class="w-12 h-12 rounded-lg overflow-hidden bg-slate-100 shrink-0" data-open="${U.esc(p.id)}">${imgTag(p, 'w-full h-full object-cover')}</button>
          <div class="flex-1 min-w-0">
            <p class="text-xs font-semibold truncate">${U.esc(p.name)}</p>
            <p class="text-xs font-extrabold">${U.money(p.price)} ${U.isOffer(p) ? `<span class="text-slate-400 line-through font-normal">${U.money(p.oldPrice)}</span>` : ''}</p>
          </div>
          <button class="btn-primary h-8 px-3 text-xs" data-upadd="${U.esc(p.id)}">+ Add</button>
        </div>`).join('')}
      </div>
    </div>` : '';
  }

  /* ---------- Cupom ---------- */
  function couponMsg(text, ok) {
    const m = $('#couponMsg');
    m.textContent = text || '';
    m.className = 'text-xs ' + (text ? (ok ? 'text-green-700' : 'text-red-600') : 'hidden');
  }
  function currentDiscount(sub) {
    if (!S.coupon) return 0;
    const r = DB.applyCoupon(S.coupon, sub);
    return r.ok ? r.discount : 0;
  }
  async function applyCouponCode() {
    const btn = $('#couponBtn');
    btn.disabled = true;
    const r = await DB.validateCoupon($('#couponInput').value, cartTotal());
    btn.disabled = false;
    if (!r.ok && !r.coupon) { couponMsg(r.msg, false); return; }
    S.coupon = r.coupon;
    save(COUPON_KEY, S.coupon);
    couponMsg(r.ok ? `Cupom ${r.coupon.id} aplicado: − ${U.money(r.discount)}` : r.msg, r.ok);
    $('#couponInput').value = '';
    renderCart();
  }
  function removeCoupon() {
    S.coupon = null;
    localStorage.removeItem(COUPON_KEY);
    couponMsg('');
    renderCart();
  }
  async function shareProduct(id) {
    const p = byId(id);
    const url = pdpUrl(id);
    const text = `${p.name} por ${U.money(p.price)} na ${CONFIG.STORE_NAME}`;
    try {
      if (navigator.share) await navigator.share({ title: p.name, text, url });
      else { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Link copiado ✓'); }
    } catch (e) { /* compartilhamento cancelado */ }
  }

  function openCart() {
    goStep(1);
    $('#cartDrawer').classList.add('open');
    $('#cartDrawer').setAttribute('aria-hidden', 'false');
    document.body.classList.add('lock');
  }
  function closeCart() {
    $('#cartDrawer').classList.remove('open');
    $('#cartDrawer').setAttribute('aria-hidden', 'true');
    if ($('#productModal').classList.contains('hidden')) document.body.classList.remove('lock');
  }

  /* ---------- Checkout ---------- */
  /* ---------- Checkout em etapas: 1 carrinho · 2 entrega · 3 pagamento ---------- */
  S.step = 1;
  S.ship = null;
  const ckForm = () => $('#checkoutForm');
  const radio = name => (ckForm().querySelector(`input[name="${name}"]:checked`) || {}).value || '';

  function totals() {
    const sub = cartTotal();
    const coupon = currentDiscount(sub);
    const pay = S.step === 3 ? radio('payment') : '';
    const pixOff = pay === 'Pix' && CONFIG.PIX_DISCOUNT ? round2((sub - coupon) * CONFIG.PIX_DISCOUNT / 100) : 0;
    const del = radio('delivery') || 'Retirada';
    const opt = ((S.ship && S.ship.opts) || []).find(o => o.id === del) || (del === 'Retirada' ? { price: 0 } : { price: null });
    const shipping = S.step >= 2 ? opt.price : undefined;
    const total = round2(sub - coupon - pixOff + (Number(shipping) || 0));
    return { sub, coupon, pixOff, shipping, total, del, pay };
  }

  function renderSummary() {
    const t = totals();
    $('#cartSubtotal').textContent = U.money(t.sub);
    $('#discountRow').classList.toggle('hidden', !t.coupon);
    if (t.coupon) { $('#couponCode').textContent = S.coupon.id; $('#cartDiscount').textContent = '− ' + U.money(t.coupon); }
    $('#pixRow').classList.toggle('hidden', !t.pixOff);
    $('#pixOff').textContent = '− ' + U.money(t.pixOff);
    $('#pixPct').textContent = CONFIG.PIX_DISCOUNT + '%';
    $('#shipRow').classList.toggle('hidden', t.shipping === undefined);
    $('#shipVal').innerHTML = t.shipping === 0 ? '<span class="text-[#4ADE80]">Grátis</span>' : t.shipping == null ? 'a combinar' : U.money(t.shipping);
    $('#cartTotal').textContent = U.money(t.total);
    const pixTotal = round2(t.sub - t.coupon - (CONFIG.PIX_DISCOUNT ? round2((t.sub - t.coupon) * CONFIG.PIX_DISCOUNT / 100) : 0) + (Number(t.shipping) || 0));
    $('#pixHint').textContent = S.step < 3 && CONFIG.PIX_DISCOUNT && t.sub ? `ou ${U.money(pixTotal)} no Pix (${CONFIG.PIX_DISCOUNT}% off)` : '';
    $('#shipNote').textContent = S.step === 1 ? 'Frete e prazo na próxima etapa.' :
      t.del === 'Retirada' ? 'Retirada sem custo, combinada no WhatsApp.' :
      t.shipping == null ? 'Frete calculado e confirmado no WhatsApp.' : '';
  }

  function goStep(n) {
    if (n > 1 && !S.cart.length) return;
    if (n === 3 && S.step < 3 && !validShip()) return;
    S.step = n;
    ['st1', 'st2', 'st3'].forEach((id, i) => $('#' + id).classList.toggle('hidden', i + 1 !== n));
    $$('#ckSteps [data-step-go]').forEach(b => { const k = Number(b.dataset.stepGo); b.classList.toggle('on', k === n); b.classList.toggle('done', k < n); });
    $('#ckNext').classList.toggle('hidden', n === 3);
    $('#checkoutBtn').classList.toggle('hidden', n !== 3);
    $('#ckBack').classList.toggle('hidden', n === 1);
    $('#ckNext').textContent = n === 1 ? 'Continuar' : 'Ir para o pagamento';
    $('#cartTitle').textContent = n === 1 ? 'Seu carrinho' : n === 2 ? 'Entrega' : 'Pagamento';
    if (n === 2) { renderShipOpts(); if (!S.ship && U.digits($('#fCep').value).length === 8) lookupCep(); }
    if (n === 3) { renderPayStep(); saveLead(); }
    renderSummary();
    $('#ckBody').scrollTop = 0;
  }

  // Carrinho com contato: vira "oportunidade" no painel se o pedido não for finalizado
  function saveLead() {
    const f = ckForm();
    const phone = U.digits(f.phone.value);
    if (phone.length < 10 || !S.cart.length) return;
    const items = S.cart.map(i => `${i.qty}x ${(byId(i.productId) || {}).name || i.productId}${i.variation ? ` (${i.variation})` : ''}`);
    const sig = phone + '|' + items.join(',');
    if (sessionStorage.getItem('ap018_lead') === sig) return;
    sessionStorage.setItem('ap018_lead', sig);
    DB.track('lead', S.cart[0].productId, { name: f.name.value.trim().slice(0, 60), phone: phone.slice(-13), items: items.slice(0, 20), total: round2(cartTotal()), cep: U.digits(f.cep.value).slice(0, 8) });
  }

  function validShip() {
    const f = ckForm();
    const fail = (msg, el) => { toast(msg); el.focus(); return false; };
    if (f.name.value.trim().length < 3) return fail('Informe seu nome completo.', f.name);
    if (U.digits(f.phone.value).length < 10) return fail('Informe um WhatsApp válido com DDD.', f.phone);
    const d = radio('delivery');
    if (!d) return fail('Escolha a forma de entrega.', f.cep);
    if (d !== 'Retirada') {
      if (U.digits(f.cep.value).length !== 8) return fail('Informe um CEP válido.', f.cep);
      if (f.street.value.trim().length < 3) return fail('Informe a rua.', f.street);
      if (!f.number.value.trim()) return fail('Informe o número (ou "s/n").', f.number);
      if (f.district.value.trim().length < 2) return fail('Informe o bairro.', f.district);
      if (f.city.value.trim().length < 3) return fail('Informe a cidade.', f.city);
    }
    return true;
  }

  function renderShipOpts() {
    const cur = radio('delivery');
    const cep = U.digits($('#fCep').value);
    const opts = S.ship && S.ship.cep === cep ? S.ship.opts : shipOptions('', '', cartTotal()).opts;
    const pick = S.delChosen && opts.some(o => o.id === cur) ? cur : (opts.find(o => o.id !== 'Retirada') || opts[0]).id;
    $('#shipOpts').innerHTML = opts.map(o => `<label class="ship-card"><input type="radio" name="delivery" value="${U.esc(o.id)}" ${o.id === pick ? 'checked' : ''}>
      <span><b>${U.esc(o.label)}</b><small>${shipWhen(o)}</small></span><em>${shipPrice(o)}</em></label>`).join('')
      + (cep.length === 8 ? '' : '<p class="text-xs text-slate-500">Digite o CEP para ver entrega e prazo.</p>');
    $('#addrFields').classList.toggle('hidden', pick === 'Retirada');
    $('#periodWrap').classList.toggle('hidden', pick !== 'Região 018');
    renderSummary();
  }

  function renderPayStep() {
    const t = totals();
    const base = round2(t.sub - t.coupon + (Number(t.shipping) || 0));
    const pixV = CONFIG.PIX_DISCOUNT ? round2(base - round2((t.sub - t.coupon) * CONFIG.PIX_DISCOUNT / 100)) : base;
    $('#payPixVal').textContent = U.money(pixV) + (CONFIG.PIX_DISCOUNT ? ` · ${CONFIG.PIX_DISCOUNT}% off` : '');
    const max = maxParcels(base), free = freeParcels(base);
    const sel = $('#fParcels');
    const prev = Number(sel.value) || 1;
    sel.innerHTML = Array.from({ length: max }, (_, i) => i + 1).map(n => `<option value="${n}">${parcelLabel(base, n)}</option>`).join('');
    sel.value = String(Math.min(prev, max));
    const cash = t.del !== 'Envio Brasil';
    $('#cashOpt').classList.toggle('hidden', !cash);
    if (!cash && radio('payment') === 'Entrega') ckForm().querySelector('input[name="payment"][value="Pix"]').checked = true;
    const f = ckForm();
    const addr = t.del === 'Retirada' ? 'Retirada combinada no WhatsApp' : fullAddress(f);
    $('#ckReview').innerHTML = `<div class="flex justify-between gap-2"><b class="text-white">${U.esc(f.name.value.trim())}</b><button type="button" class="underline text-xs" data-step-go="2">alterar</button></div>
      <p>${U.esc(f.phone.value.trim())}</p><p class="mt-1">${U.esc(t.del)} · ${U.esc(addr)}</p>`;
    payLabel();
    renderSummary();
  }

  function payLabel() {
    const p = radio('payment');
    const online = CONFIG.PAY_ONLINE && (p === 'Pix' || p === 'Cartão');
    $('#checkoutLbl').textContent = online ? 'Ir para o pagamento' : 'Finalizar pelo WhatsApp';
    $('#parcelsWrap').classList.toggle('hidden', p !== 'Cartão');
  }

  function fullAddress(f) {
    const parts = [`${f.street.value.trim()}, ${f.number.value.trim()}`, f.complement.value.trim(), f.district.value.trim(), f.city.value.trim()].filter(Boolean);
    return parts.join(' - ');
  }

  function fillCustomer() {
    const c = load(CUSTOMER_KEY, null);
    if (!c) return;
    const f = ckForm();
    ['name', 'phone', 'cep', 'street', 'number', 'complement', 'district', 'city'].forEach(k => { if (c[k]) f[k].value = c[k]; });
    if (!c.street && c.address && !f.street.value) f.street.value = c.address;
  }

  let cepSeq = 0;
  async function lookupCep() {
    const el = $('#fCep');
    const cep = U.digits(el.value);
    if (cep.length !== 8) { S.ship = null; renderShipOpts(); return; }
    el.value = cep.replace(/(\d{5})(\d{3})/, '$1-$2');
    const seq = ++cepSeq;
    $('#cepInfo').textContent = 'Buscando endereço...';
    const d = await cepInfo(cep);
    if (seq !== cepSeq) return;
    if (!d) { $('#cepInfo').textContent = 'CEP não encontrado. Confira os números.'; S.ship = null; renderShipOpts(); return; }
    const f = ckForm();
    const auto = f.street.dataset.auto === '1' || !f.street.value.trim();
    if (d.logradouro && auto) { f.street.value = d.logradouro; f.street.dataset.auto = '1'; }
    if (d.bairro && (auto || !f.district.value.trim())) f.district.value = d.bairro;
    if (d.localidade) f.city.value = `${d.localidade}/${d.uf}`;
    $('#cepInfo').textContent = d.localidade ? `${d.localidade}/${d.uf}` : '';
    save(CEP_KEY, cep);
    S.ship = { cep, uf: d.uf, ...shipOptions(cep, d.uf, cartTotal()) };
    renderShipOpts();
    if (d.logradouro && !f.number.value) f.number.focus();
  }

  function genCode() { return 'AP-' + String(Math.floor(1000 + Math.random() * 9000)); }

  function buildMessage(o) {
    const lines = [
      `🛍️ *NOVO PEDIDO #${o.id}*`,
      `_${CONFIG.STORE_NAME}_`,
      '',
      '*Itens:*',
      ...o.items.map(i => `• ${i.qty}x ${i.name}${i.variation ? ` (${i.variation})` : ''} — ${U.money(i.price * i.qty)}`),
      '',
      `*Subtotal:* ${U.money(o.subtotal)}`,
      ...(o.couponDiscount ? [`*Cupom ${o.couponCode}:* − ${U.money(o.couponDiscount)}`] : []),
      ...(o.pixDiscount ? [`*Desconto Pix:* − ${U.money(o.pixDiscount)}`] : []),
      `*Frete:* ${o.delivery === 'Retirada' ? 'sem custo (retirada)' : o.shipping === 0 ? 'grátis' : o.shipping == null ? 'a combinar' : U.money(o.shipping)}`,
      `*Total:* ${U.money(o.total)}${o.delivery !== 'Retirada' && o.shipping == null ? ' + frete' : ''}`,
      '',
      `👤 *Cliente:* ${o.customer.name}`,
      `📱 *WhatsApp:* ${o.customer.phone}`,
      `💳 *Pagamento:* ${o.payment}`,
      `🚚 *Entrega:* ${o.delivery}`
    ];
    if (o.cep) lines.push(`📮 *CEP:* ${o.cep}`);
    if (o.address) lines.push(`📍 *Endereço:* ${o.address}`);
    if (o.period) lines.push(`🕒 *Período:* ${o.period}`);
    if (o.note) lines.push(`📝 *Obs:* ${o.note}`);
    lines.push('', 'Aguardo a confirmação! 🙌');
    return lines.join('\n');
  }

  async function checkout(e) {
    e.preventDefault();
    if (!S.cart.length) return;
    const f = e.target;
    const name = f.name.value.trim();
    const phone = f.phone.value.trim();
    if (S.step !== 3) return goStep(S.step + 1);
    if (!validShip()) return goStep(2);
    const payment = radio('payment');
    const delivery = radio('delivery');
    const cep = delivery !== 'Retirada' ? U.digits(f.cep.value) : '';
    const address = delivery !== 'Retirada' ? fullAddress(f) : '';
    const note = f.note.value.trim();
    const parcels = Number(f.parcels.value) || 1;
    const shipOpt = ((S.ship && S.ship.opts) || []).find(o => o.id === delivery);
    const shipping = delivery === 'Retirada' ? 0 : shipOpt ? shipOpt.price : null;
    const addr = delivery !== 'Retirada' ? { street: f.street.value.trim(), number: f.number.value.trim(), complement: f.complement.value.trim(), district: f.district.value.trim(), city: f.city.value.trim() } : null;
    const period = delivery === 'Região 018' ? f.period.value : '';

    const btn = $('#checkoutBtn');
    btn.disabled = true;
    const original = btn.innerHTML;
    btn.textContent = 'Registrando pedido...';
    const online = !!CONFIG.PAY_ONLINE && (payment === 'Pix' || payment === 'Cartão');
    const win = online ? null : window.open('', '_blank');

    try {
      const fresh = await DB.getProducts();
      S.products = fresh.filter(p => p.active !== false);
      const problems = S.cart.filter(i => { const p = byId(i.productId); return !p || qtyInCart(i.productId) > p.stock; });
      if (problems.length) {
        if (win) win.close();
        pruneCart(); renderCart(); render();
        toast('Alguns itens mudaram de estoque. Revise seu carrinho.');
        return;
      }

      const items = S.cart.map(i => {
        const p = byId(i.productId);
        return { productId: p.id, name: p.name, category: p.category, variation: i.variation, qty: i.qty, price: p.price, cost: Number(p.cost) || 0 };
      });
      const subtotal = Math.round(items.reduce((s, i) => s + i.price * i.qty, 0) * 100) / 100;
      let discount = 0, couponCode = '';
      if (S.coupon) {
        const cv = await DB.validateCoupon(S.coupon.id, subtotal);
        if (cv.ok) { discount = cv.discount; couponCode = cv.coupon.id; }
        else { removeCoupon(); if (win) win.close(); toast(cv.msg || 'Cupom indisponível.'); return; }
      }
      const couponDiscount = discount;
      const pixDiscount = payment === 'Pix' && CONFIG.PIX_DISCOUNT ? round2((subtotal - discount) * CONFIG.PIX_DISCOUNT / 100) : 0;
      discount = round2(discount + pixDiscount);
      const order = {
        id: genCode(),
        createdAt: new Date().toISOString(),
        status: 'Novo',
        customer: { name, phone },
        payment: payment === 'Pix' ? (online ? 'Pix online (SumUp)' : 'Pix') : payment === 'Cartão' ? `Cartão ${online ? 'online ' : ''}${parcels}x` : payment === 'Entrega' ? 'Na entrega (maquininha/dinheiro)' : payment, delivery, cep: cep ? cep.replace(/(\d{5})(\d{3})/, '$1-$2') : '', address, note,
        items,
        subtotal,
        discount,
        coupon: [couponCode, pixDiscount ? `Pix ${CONFIG.PIX_DISCOUNT}%` : ''].filter(Boolean).join(' + '),
        couponCode, couponDiscount, pixDiscount,
        shipping, ...(addr ? { addr } : {}), ...(period ? { period } : {}),
        total: round2(subtotal - discount + (Number(shipping) || 0)),
        source: 'site',
        history: [{ status: 'Novo', at: new Date().toISOString() }]
      };

      for (let attempt = 0; ; attempt++) {
        try { await DB.createOrder(order); break; }
        catch (err) {
          if (attempt < 4 && (err.duplicate || err.message === 'duplicate')) { order.id = genCode(); continue; }
          throw err;
        }
      }

      const url = `https://wa.me/${CONFIG.WHATSAPP}?text=${encodeURIComponent(buildMessage(order))}`;
      save(CUSTOMER_KEY, { name, phone, cep: f.cep.value, street: f.street.value, number: f.number.value, complement: f.complement.value, district: f.district.value, city: f.city.value });
      S.cart = [];
      persistCart();
      if (S.coupon) { S.coupon = null; localStorage.removeItem(COUPON_KEY); couponMsg(''); }
      f.note.value = '';
      if (CONFIG.STOCK_MODE === 'order') {
        S.products = (await DB.getProducts()).filter(p => p.active !== false);
        render();
      }
      renderCart();
      closeCart();
      if (online) {
        btn.textContent = 'Abrindo pagamento...';
        try { return await goPay(order.id, payment === 'Pix' ? 'pix' : 'card'); }
        catch (err) { console.error(err); toast('Pagamento online indisponível agora. Finalize pelo WhatsApp.'); }
      }
      S.lastOrder = order.id;
      $('#successCode').textContent = '#' + order.id;
      $('#successWa').href = url;
      $('#successModal').classList.remove('hidden');
      if (win) win.location.href = url; else if (!online) window.location.href = url;
    } catch (err) {
      console.error(err);
      if (win) win.close();
      toast('Não foi possível registrar o pedido. Tente novamente.');
    } finally {
      btn.innerHTML = original;
      btn.disabled = S.cart.length === 0;
    }
  }

  /* ---------- Pagamento online ---------- */
  const PAY_KEY = 'ap018_paying';
  async function goPay(orderId, method) {
    const d = await DB.pay('create', { orderId });
    if (d.paid) return showPay(orderId, true);
    if (!d.url || !(/^https:\/\/(checkout\.infinitepay\.(io|com\.br)|[a-z0-9.-]*sumup\.com)\//.test(d.url) || d.url.startsWith(new URL('pagar.html', location.href).href) || /^https:\/\/alexpremium018\.com\.br\/pagar\.html\?/.test(d.url))) throw new Error('url');
    sessionStorage.setItem(PAY_KEY, orderId);
    window.location.href = d.url + (method && /pagar\.html\?/.test(d.url) ? `&m=${method}` : '');
  }

  function showPay(orderId, paid, pending) {
    const waText = paid ? `Olá! Paguei o pedido #${orderId} pelo site ✅` : `Olá! Preciso de ajuda com o pagamento do pedido #${orderId}.`;
    $('#payCode').textContent = '#' + orderId;
    $('#payIcon').textContent = paid ? '✓' : pending ? '⏳' : '!';
    $('#payTitle').textContent = paid ? 'Pagamento confirmado!' : pending ? 'Verificando pagamento...' : 'Pagamento ainda não confirmado';
    $('#payText').textContent = paid ? 'Recebemos seu pagamento. Seu pedido já está em separação e falamos com você pelo WhatsApp.'
      : pending ? '' : 'Se você concluiu o Pix ou o cartão, aguarde alguns segundos e verifique de novo. Se não, pague pelo botão abaixo.';
    $('#payRetry').classList.toggle('hidden', paid || pending);
    $('#payCheck').classList.toggle('hidden', paid || pending);
    $('#payWa').href = `https://wa.me/${CONFIG.WHATSAPP}?text=${encodeURIComponent(waText)}`;
    $('#payModal').dataset.order = orderId;
    $('#payModal').classList.remove('hidden');
  }

  async function checkPayReturn(params) {
    const orderId = (params.get('pedido') || params.get('order_nsu') || '').replace(/^#/, '');
    if (!/^AP-\d{4,6}$/.test(orderId)) return;
    showPay(orderId, false, true);
    const q = k => params.get(k) || '';
    try {
      const d = await DB.pay('confirm', { orderId, transaction_nsu: q('transaction_nsu') || q('transaction_id'), slug: q('slug') || q('invoice_slug'), receipt_url: q('receipt_url') });
      showPay(orderId, !!d.paid);
      if (d.paid) { sessionStorage.removeItem(PAY_KEY); track('paid', ''); }
    } catch (e) { console.error(e); showPay(orderId, false); }
    history.replaceState(null, '', location.pathname);
  }

  /* ---------- Eventos ---------- */
  function bind() {
    let t;
    $('#search').addEventListener('input', e => {
      if (S.pdp) leaveProduct();
      clearTimeout(t);
      t = setTimeout(() => { S.q = e.target.value.trim(); render(); }, 120);
    });

    $('#cats').addEventListener('click', e => {
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      if (S.pdp) leaveProduct();
      S.cat = b.dataset.cat;
      renderCats();
      render();
      b.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    const moreBtn = $('#gridMore');
    if (moreBtn) moreBtn.addEventListener('click', () => { S.gridShown = (S.gridShown || GRID_STEP) + GRID_STEP; render(); });

    document.addEventListener('click', e => {
      const open = e.target.closest('[data-open]');
      if (open) { e.preventDefault(); return openModal(open.dataset.open); }

      const add = e.target.closest('[data-add]');
      if (add) {
        if ((byId(add.dataset.add)?.sizes || []).length) return openModal(add.dataset.add);
        const sel = add.closest('.card')?.querySelector('[data-var]');
        return addToCart(add.dataset.add, sel ? sel.value : '');
      }

      const madd = e.target.closest('[data-madd]');
      if (madd) {
        const v = $('input[name="mvar"]:checked', $('#modalBody'));
        const t = $('input[name="msize"]:checked', $('#modalBody'));
        addToCart(madd.dataset.madd, [v && v.value, t && t.value].filter(Boolean).join(' / '), S.modalQty);
        return closeModal();
      }

      const mq = e.target.closest('[data-mqty]');
      if (mq) {
        S.modalQty = Math.max(1, S.modalQty + Number(mq.dataset.mqty));
        $('#mQty').textContent = S.modalQty;
        return;
      }

      const fv = e.target.closest('[data-fav]');
      if (fv) { e.preventDefault(); return toggleFav(fv.dataset.fav); }

      const th = e.target.closest('[data-thumb]');
      if (th) {
        $('#mainImg').src = th.dataset.thumb;
        $$('[data-thumb]').forEach(b => b.classList.replace('border-gold', 'border-transparent'));
        th.classList.replace('border-transparent', 'border-gold');
        return;
      }

      const cg = e.target.closest('[data-cat-go]');
      if (cg) {
        if (S.pdp) leaveProduct();
        S.cat = cg.dataset.catGo; S.q = ''; $('#search').value = '';
        renderCats(); render();
        $('#catalogo').scrollIntoView({ behavior: 'smooth' });
        return;
      }

      const sg = e.target.closest('[data-sort-go]');
      if (sg) {
        if (S.pdp) leaveProduct();
        S.cat = 'Todos'; S.q = ''; S.sort = sg.dataset.sortGo; $('#search').value = ''; $('#sortSel').value = S.sort;
        renderCats(); render();
        $('#catalogo').scrollIntoView({ behavior: 'smooth' });
        return;
      }

      if (e.target.closest('[data-cat-home]') && S.pdp) leaveProduct();
      const sgo = e.target.closest('[data-step-go]');
      if (sgo) { const n = Number(sgo.dataset.stepGo); if (n < S.step || n === S.step + 1) goStep(n); return; }
      if (e.target.closest('#ckBack')) return goStep(Math.max(1, S.step - 1));
      if (e.target.closest('#ckNext')) return goStep(S.step + 1);
      if (e.target.closest('[data-cat-home]') && (S.cat !== 'Todos' || S.q)) {
        S.cat = 'Todos'; S.q = ''; $('#search').value = '';
        renderCats(); render();
      }

      const sh = e.target.closest('[data-share]');
      if (sh) return shareProduct(sh.dataset.share);

      const up = e.target.closest('[data-upadd]');
      if (up) return addToCart(up.dataset.upadd, '');

      const q = e.target.closest('[data-qty]');
      if (q) return changeQty(q.dataset.key, Number(q.dataset.qty));

      if (e.target.closest('[data-close-modal]')) return closeModal();
      if (e.target.closest('[data-close-cart]')) return closeCart();
      if (e.target.closest('[data-close-success]')) $('#successModal').classList.add('hidden');
      if (e.target.closest('[data-close-pay]')) $('#payModal').classList.add('hidden');
    });

    $('#cartBtn').addEventListener('click', openCart);
    const payBtn = async (btn, id) => {
      btn.disabled = true; const t = btn.textContent; btn.textContent = 'Abrindo pagamento...';
      try { await goPay(id); } catch (err) { console.error(err); toast('Pagamento online indisponível agora. Fale com a gente no WhatsApp.'); }
      finally { btn.disabled = false; btn.textContent = t; }
    };
    $('#successPay').addEventListener('click', e => S.lastOrder && payBtn(e.currentTarget, S.lastOrder));
    $('#payRetry').addEventListener('click', e => payBtn(e.currentTarget, $('#payModal').dataset.order));
    $('#payCheck').addEventListener('click', () => checkPayReturn(new URLSearchParams({ pedido: $('#payModal').dataset.order })));
    $('#sortSel').addEventListener('change', e => { S.sort = e.target.value; render(); });
    $('#couponBtn').addEventListener('click', applyCouponCode);
    $('#couponInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyCouponCode(); } });
    $('#couponRemove').addEventListener('click', removeCoupon);
    $('#checkoutForm').addEventListener('change', e => {
      if (e.target.name === 'delivery') { S.delChosen = true; $('#addrFields').classList.toggle('hidden', e.target.value === 'Retirada'); $('#periodWrap').classList.toggle('hidden', e.target.value !== 'Região 018'); renderSummary(); }
      if (e.target.name === 'payment' || e.target.name === 'parcels') { payLabel(); renderSummary(); }
    });
    $('#checkoutForm').addEventListener('submit', checkout);
    $('#fStreet').addEventListener('input', e => { e.target.dataset.auto = ''; });
    $('#fCep').addEventListener('input', e => {
      const d = U.digits(e.target.value).slice(0, 8);
      e.target.value = d.length > 5 ? d.slice(0, 5) + '-' + d.slice(5) : d;
      if (d.length === 8) lookupCep(); else if (S.ship) { S.ship = null; renderShipOpts(); }
    });
    bindPdp();

    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (!$('#infoModal').classList.contains('hidden')) $('#infoModal').classList.add('hidden');
      else if (!$('#productModal').classList.contains('hidden')) closeModal();
      else if ($('#cartDrawer').classList.contains('open')) closeCart();
      $('#successModal').classList.add('hidden');
    });

    window.addEventListener('storage', async e => {
      if (e.key === DB.KEYS.products) {
        S.products = (await DB.getProducts()).filter(p => p.active !== false);
        pruneCart(); render(); renderCart();
        if (S.pdp && byId(S.pdp.id)) renderPdp();
      }
    });
  }

  /* ---------- Init ---------- */
  async function init() {
    const wa = `https://wa.me/${CONFIG.WHATSAPP}`;
    $('#waFloat').href = wa;
    $('#waFooter').href = wa;
    $('#waTop').href = wa;
    const d = String(CONFIG.WHATSAPP).replace(/^55/, '');
    const pretty = d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d;
    $('#waTopNum').textContent = pretty;
    $('#waFooterNum').textContent = pretty;
    $('#waFloatNum').textContent = pretty;
    $$('.wa-num').forEach(e => { e.textContent = pretty; });
    $$('.wa-link').forEach(e => { e.href = wa; });
    $('#waAccount').href = `${wa}?text=${encodeURIComponent('Olá! Quero ver meus pedidos na Alex Premium 018.')}`;
    $('#waTrack').href = `${wa}?text=${encodeURIComponent('Olá! Quero rastrear meu pedido #AP-')}`;
    S.baseTitle = document.title;
    tickTimer();
    setInterval(() => { tickTimer(); tickPdp(); }, 1000);
    const ig = `https://instagram.com/${CONFIG.INSTAGRAM}`;
    $$('.ig-link').forEach(e => { e.href = ig; });
    $('#igLink').href = ig;
    $('#igHeader').href = ig;
    $('#successIg').href = ig;
    const cq = new URLSearchParams(location.search).get('cupom');
    if (cq) $('#couponInput').value = cq.toUpperCase();
    $('#year').textContent = new Date().getFullYear();
    if (CONFIG.PAY_ONLINE) {
      $('#successPay').classList.remove('hidden');
      $('#payPixTitle').textContent = '⚡ Pix no site';
      $('#payPixSub').textContent = 'QR Code ou copia e cola · aprovação na hora';
      $('#payCardTitle').textContent = '💳 Cartão de crédito no site';
      $('#payCardSub').textContent = 'À vista ou em até 12x · pagamento seguro SumUp';
    }
    renderCats();
    bind();
    $('#grid').innerHTML = Array.from({ length: 4 }, () => '<div class="card animate-pulse"><div class="aspect-square bg-slate-200"></div><div class="p-3 space-y-2"><div class="h-3 bg-slate-200 rounded w-1/2"></div><div class="h-4 bg-slate-200 rounded"></div><div class="h-9 bg-slate-200 rounded"></div></div></div>').join('');
    try {
      await DB.init();
      S.products = (await DB.getProducts()).filter(p => p.active !== false);
    } catch (e) {
      console.error(e);
      toast('Erro ao carregar produtos.');
    }
    pruneCart();
    render();
    renderCart();
    fillCustomer();
    jsonLd();
    if (!$('#fCep').value && load(CEP_KEY, '')) $('#fCep').value = load(CEP_KEY, '').replace(/(\d{5})(\d{3})/, '$1-$2');
    const id = new URLSearchParams(location.search).get('p');
    if (id && byId(id)) history.replaceState('', '', location.pathname + '#p/' + encodeURIComponent(id));
    routeFromHash();
    const qs = new URLSearchParams(location.search);
    if (qs.get('pedido')) checkPayReturn(qs);
  }

  init();
})();

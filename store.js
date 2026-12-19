/*!
 * Alex Premium 018 — store.js (vitrine pública)
 */
(function () {
  'use strict';
  const { CONFIG, DB, U } = window.AP;

  const CATS = ['Todos', 'Favoritos', 'Mais Vendidos', 'Eletrônicos', 'Casa & Utilidades', 'Perfumaria', 'Acessórios', 'Moda & Estilo', 'Ofertas'];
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
      list = list.filter(p => norm([p.name, p.category, p.tag, p.description, (p.variations || []).join(' ')].join(' ')).includes(q));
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
          url: `${base}?p=${encodeURIComponent(p.id)}`,
          ...(/^https:\/\//.test(p.image || '') ? { image: p.image } : {}),
          brand: { '@type': 'Brand', name: CONFIG.STORE_NAME },
          offers: { '@type': 'Offer', priceCurrency: 'BRL', price: Number(p.price).toFixed(2), availability: p.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' }
        }
      }))
    });
  }

  const realImg = p => p && /^https:\/\//.test(p.image || '');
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
    $('#grid').innerHTML = list.map(card).join('');
    $('#empty').classList.toggle('hidden', list.length > 0);
    $('#emptyText').textContent = S.cat === 'Favoritos' ? 'Você ainda não favoritou nenhum produto. Toque no ♡ para salvar.' : 'Nenhum produto encontrado.';
    if (viewObserver) $$('#grid .card, #home .card[data-id]').forEach(el => viewObserver.observe(el));
  }

  /* ---------- Modal de produto ---------- */
  function openModal(id) {
    const p = byId(id);
    if (!p) return;
    track('click', id);
    S.modalQty = 1;
    const out = p.stock <= 0;
    const low = !out && p.stock <= CONFIG.LOW_STOCK;
    const vars = p.variations || [];
    const sizes = p.sizes || [];
    const rec = related(p, 6);
    const gallery = [U.img(p), ...(p.images || []).filter(Boolean)];
    const ask = `https://wa.me/${CONFIG.WHATSAPP}?text=${encodeURIComponent(`Olá! Tenho interesse no produto: ${p.name} (${U.money(p.price)}). Pode me ajudar?`)}`;
    $('#modalBody').innerHTML = `
      <div class="md:grid md:grid-cols-2">
        <div>
        <div class="relative bg-slate-100 aspect-square md:rounded-tl-[22px] overflow-hidden">
          ${p.tag ? `<span class="tag">${U.esc(p.tag)}</span>` : ''}
          ${imgTag(p, 'w-full h-full object-cover').replace('<img ', '<img id="mainImg" ')}
          ${low ? `<span class="low-bar">🔥 Corra! Últimas ${p.stock} unidade${p.stock > 1 ? 's' : ''} em estoque</span>` : ''}
          ${out ? '<span class="soldout">Esgotado</span>' : ''}
          <button class="absolute top-3 right-3 z-10 w-10 h-10 rounded-full bg-white/90 text-xl flex items-center justify-center shadow" data-close-modal aria-label="Fechar">×</button>
        </div>
        ${gallery.length > 1 ? `<div class="flex gap-2 p-3 overflow-x-auto no-scrollbar">${gallery.map((src, i) => `<button class="w-16 h-16 shrink-0 rounded-lg overflow-hidden border-2 ${i ? 'border-transparent' : 'border-gold'}" data-thumb="${U.esc(src)}" aria-label="Foto ${i + 1}"><img src="${U.esc(src)}" alt="" class="w-full h-full object-cover" loading="lazy"></button>`).join('')}</div>` : ''}
        </div>
        <div class="p-5 flex flex-col gap-3">
          <p class="text-xs font-semibold uppercase tracking-wide text-slate-400">${U.esc(p.category)}</p>
          <div class="flex items-start gap-2"><h2 class="text-xl font-extrabold leading-tight flex-1">${U.esc(p.name)}</h2><span class="relative w-9 h-9">${favBtn(p).replace('class="fav', 'class="fav !static')}</span></div>
          ${priceBlock(p, true)}
          <p class="text-xs ${low ? 'text-red-600 font-semibold' : 'text-slate-500'}">${out ? 'Produto esgotado' : `${p.stock} em estoque`}</p>
          <p class="text-sm text-slate-600 leading-relaxed">${U.esc(p.description || '')}</p>
          ${vars.length ? `<div>
            <span class="label">${sizes.length ? 'Cor' : 'Variação'}</span>
            <div class="flex flex-wrap gap-2">
              ${vars.map((v, i) => `<label class="opt"><input type="radio" name="mvar" value="${U.esc(v)}" ${i === 0 ? 'checked' : ''}><span class="px-4">${U.esc(v)}</span></label>`).join('')}
            </div>
          </div>` : ''}
          ${sizes.length ? `<div>
            <span class="label">Tamanho</span>
            <div class="flex flex-wrap gap-2">
              ${sizes.map((v, i) => `<label class="opt"><input type="radio" name="msize" value="${U.esc(v)}" ${i === 0 ? 'checked' : ''}><span class="px-4">${U.esc(v)}</span></label>`).join('')}
            </div>
          </div>` : ''}
          <div class="flex items-center gap-3">
            <div class="flex items-center border border-slate-200 rounded-xl">
              <button class="w-10 h-11 text-lg" data-mqty="-1" aria-label="Diminuir">−</button>
              <span id="mQty" class="w-8 text-center font-bold">1</span>
              <button class="w-10 h-11 text-lg" data-mqty="1" aria-label="Aumentar">+</button>
            </div>
            <button class="btn-primary h-11 flex-1" data-madd="${U.esc(p.id)}" ${out ? 'disabled' : ''}>${out ? 'Esgotado' : 'Adicionar ao carrinho'}</button>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <a href="${ask}" target="_blank" rel="noopener" class="btn-ghost h-11 text-sm">💬 Tirar dúvida</a>
            <button class="btn-ghost h-11 text-sm" data-share="${U.esc(p.id)}">🔗 Compartilhar</button>
          </div>
        </div>
      </div>
      ${rec.length ? `<div class="p-5 pt-2 border-t border-slate-100">
        <h3 class="font-bold mb-3">Quem viu também comprou</h3>
        <div class="flex gap-3 overflow-x-auto no-scrollbar pb-1">
          ${rec.map(r => `<button class="w-32 shrink-0 text-left" data-open="${U.esc(r.id)}">
            <div class="aspect-square rounded-xl overflow-hidden bg-slate-100">${imgTag(r, 'w-full h-full object-cover')}</div>
            <p class="text-xs font-semibold mt-1 clamp-2">${U.esc(r.name)}</p>
            <p class="text-xs font-extrabold">${U.money(r.price)}</p>
          </button>`).join('')}
        </div>
      </div>` : ''}`;
    $('#productModal').classList.remove('hidden');
    document.body.classList.add('lock');
    $('#modalBody').scrollTop = 0;
  }

  function closeModal() {
    $('#productModal').classList.add('hidden');
    if (!$('#cartDrawer').classList.contains('open')) document.body.classList.remove('lock');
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
    const sub = cartTotal();
    const disc = currentDiscount(sub);
    $('#cartSubtotal').textContent = U.money(sub);
    $('#discountRow').classList.toggle('hidden', !disc);
    if (disc) { $('#couponCode').textContent = S.coupon.id; $('#cartDiscount').textContent = '− ' + U.money(disc); }
    $('#cartTotal').textContent = U.money(sub - disc);
    $('#couponBox').classList.toggle('hidden', count === 0 || !!disc);
    $('#checkoutBtn').disabled = count === 0;
    $('#checkoutForm').classList.toggle('hidden', count === 0);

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
    const url = `${location.origin}${location.pathname}?p=${encodeURIComponent(id)}`;
    const text = `${p.name} por ${U.money(p.price)} na ${CONFIG.STORE_NAME}`;
    try {
      if (navigator.share) await navigator.share({ title: p.name, text, url });
      else { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Link copiado ✓'); }
    } catch (e) { /* compartilhamento cancelado */ }
  }

  function openCart() {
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
  function updateDeliveryFields() {
    const d = $('#checkoutForm').delivery.value;
    $('#cepWrap').classList.toggle('hidden', d !== 'Correios');
    $('#addrWrap').classList.toggle('hidden', d === 'Retirada');
    $('#shipNote').textContent = d === 'Retirada' ? 'Retirada sem custo.' :
      d === 'Região 018' ? 'Frete da Região 018 combinado no WhatsApp.' : 'Frete dos Correios calculado no WhatsApp pelo CEP.';
  }

  function fillCustomer() {
    const c = load(CUSTOMER_KEY, null);
    if (!c) return;
    const f = $('#checkoutForm');
    ['name', 'phone', 'cep', 'address'].forEach(k => { if (c[k]) f[k].value = c[k]; });
  }

  async function lookupCep() {
    const cep = U.digits($('#fCep').value);
    if (cep.length !== 8) return;
    $('#fCep').value = cep.replace(/(\d{5})(\d{3})/, '$1-$2');
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const d = await r.json();
      if (d.erro) return toast('CEP não encontrado.');
      const addr = $('#fAddress');
      if (!addr.value.trim()) addr.value = `${d.logradouro || ''}, nº , ${d.bairro || ''} - ${d.localidade}/${d.uf}`;
      addr.focus();
    } catch (e) { /* ViaCEP indisponível: preenchimento manual */ }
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
      ...(o.discount ? [`*Desconto (${o.coupon}):* − ${U.money(o.discount)}`, `*Total:* ${U.money(o.total)}`] : []),
      `*Frete:* ${o.delivery === 'Retirada' ? 'sem custo (retirada)' : 'a combinar'}`,
      '',
      `👤 *Cliente:* ${o.customer.name}`,
      `📱 *WhatsApp:* ${o.customer.phone}`,
      `💳 *Pagamento:* ${o.payment}`,
      `🚚 *Entrega:* ${o.delivery}`
    ];
    if (o.cep) lines.push(`📮 *CEP:* ${o.cep}`);
    if (o.address) lines.push(`📍 *Endereço:* ${o.address}`);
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
    const payment = f.payment.value;
    const delivery = f.delivery.value;
    const cep = delivery === 'Correios' ? U.digits(f.cep.value) : '';
    const address = delivery !== 'Retirada' ? f.address.value.trim() : '';
    const note = f.note.value.trim();

    if (name.length < 3) { toast('Informe seu nome completo.'); return f.name.focus(); }
    if (U.digits(phone).length < 10) { toast('Informe um WhatsApp válido com DDD.'); return f.phone.focus(); }
    if (delivery === 'Correios' && cep.length !== 8) { toast('Informe um CEP válido.'); return f.cep.focus(); }
    if (delivery !== 'Retirada' && address.length < 8) { toast('Informe o endereço completo.'); return f.address.focus(); }

    const btn = $('#checkoutBtn');
    btn.disabled = true;
    const original = btn.innerHTML;
    btn.textContent = 'Registrando pedido...';
    const online = payment === 'Online';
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
      const order = {
        id: genCode(),
        createdAt: new Date().toISOString(),
        status: 'Novo',
        customer: { name, phone },
        payment: online ? 'Online (Pix/cartão)' : payment, delivery, cep: cep ? cep.replace(/(\d{5})(\d{3})/, '$1-$2') : '', address, note,
        items,
        subtotal,
        discount,
        coupon: couponCode,
        total: Math.round((subtotal - discount) * 100) / 100,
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
      save(CUSTOMER_KEY, { name, phone, cep: f.cep.value, address: f.address.value });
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
        try { return await goPay(order.id); }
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
  async function goPay(orderId) {
    const d = await DB.pay('create', { orderId });
    if (d.paid) return showPay(orderId, true);
    if (!d.url || !/^https:\/\/checkout\.infinitepay\.(io|com\.br)\//.test(d.url)) throw new Error('url');
    sessionStorage.setItem(PAY_KEY, orderId);
    window.location.href = d.url;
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
      clearTimeout(t);
      t = setTimeout(() => { S.q = e.target.value.trim(); render(); }, 120);
    });

    $('#cats').addEventListener('click', e => {
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      S.cat = b.dataset.cat;
      renderCats();
      render();
      b.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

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
        S.cat = cg.dataset.catGo; S.q = ''; $('#search').value = '';
        renderCats(); render();
        $('#catalogo').scrollIntoView({ behavior: 'smooth' });
        return;
      }

      const sg = e.target.closest('[data-sort-go]');
      if (sg) {
        S.cat = 'Todos'; S.q = ''; S.sort = sg.dataset.sortGo; $('#search').value = ''; $('#sortSel').value = S.sort;
        renderCats(); render();
        $('#catalogo').scrollIntoView({ behavior: 'smooth' });
        return;
      }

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
      if (e.target.name === 'delivery') updateDeliveryFields();
      if (e.target.name === 'payment') $('#checkoutLbl').textContent = e.target.value === 'Online' ? 'Ir para o pagamento' : 'Finalizar pelo WhatsApp';
    });
    $('#checkoutForm').addEventListener('submit', checkout);
    $('#fCep').addEventListener('blur', lookupCep);
    $('#fCep').addEventListener('input', e => { if (U.digits(e.target.value).length === 8) lookupCep(); });

    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (!$('#productModal').classList.contains('hidden')) closeModal();
      else if ($('#cartDrawer').classList.contains('open')) closeCart();
      $('#successModal').classList.add('hidden');
    });

    window.addEventListener('storage', async e => {
      if (e.key === DB.KEYS.products) {
        S.products = (await DB.getProducts()).filter(p => p.active !== false);
        pruneCart(); render(); renderCart();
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
    tickTimer();
    setInterval(tickTimer, 1000);
    const ig = `https://instagram.com/${CONFIG.INSTAGRAM}`;
    $$('.ig-link').forEach(e => { e.href = ig; });
    $('#igLink').href = ig;
    $('#igHeader').href = ig;
    $('#successIg').href = ig;
    const cq = new URLSearchParams(location.search).get('cupom');
    if (cq) $('#couponInput').value = cq.toUpperCase();
    $('#year').textContent = new Date().getFullYear();
    if (CONFIG.PAY_ONLINE) { $('#payOnlineOpt').classList.remove('hidden'); $('#successPay').classList.remove('hidden'); }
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
    updateDeliveryFields();
    const id = new URLSearchParams(location.search).get('p');
    if (id && byId(id)) openModal(id);
    const qs = new URLSearchParams(location.search);
    if (qs.get('pedido')) checkPayReturn(qs);
  }

  init();
})();

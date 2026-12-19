/* ============================================================
   AXIA, interactions (cart · reveals · nav · configurator)
   Reuses the brand-neutral engine from earlier work.
   ============================================================ */
(function () {
  'use strict';
  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));
  const reduce = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const fmt = n => '$' + n.toLocaleString('en-AU');
  // Bag lines keep the original price; a running promotion comes off here, as at checkout (AXIA_SALE).
  const sale = (n, id) => (window.AXIA_SALE ? window.AXIA_SALE.price(n, id) : n);
  // Bag lines come from localStorage, so anything shown from them is escaped.
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  /* ---- Wordmark: custom peaked-serif AXIA (matches brand mark) ---- */
  // Peaked high-contrast serif traced from the AXIA mark: thin/concave left stroke, thick right, sharp apex, bracketed serifs
  // Traced from the AXIA mark: peaked A with NO crossbar, a hairline concave thin stroke + a heavy solid
  // wedge meeting at a sharp apex. The two A's are MIRRORED (A2 flipped) for the symmetric bookend.
  const A_GLYPH = '<path d="M48 2 L28 100 L16 100 Q46 55 48 2 Z"/><path d="M48 2 L60 100 L98 100 Q72 40 48 2 Z"/><path d="M10 102 V97 Q22 94 34 97 V102 Z"/><path d="M56 102 V97 Q79 94 102 97 V102 Z"/>';
  const X_GLYPH = '<path d="M6 4 L22 4 L94 102 L78 102 Z"/><path d="M82 4 L92 4 L20 102 L10 102 Z"/><path d="M2 4 H24 V9 H2 Z"/><path d="M74 4 H96 V9 H74 Z"/><path d="M6 97 H26 V102 H6 Z"/><path d="M72 97 H96 V102 H72 Z"/>';
  const I_GLYPH = '<path d="M16 4 H28 V102 H16 Z"/><path d="M4 4 H40 V10 H4 Z"/><path d="M4 96 H40 V102 H4 Z"/>';
  const WORDMARK = '<svg class="wm" viewBox="0 -2 434 112" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><g fill="currentColor">'
    + '<g transform="translate(0,0)">' + A_GLYPH + '</g>'
    + '<g transform="translate(128,0)">' + X_GLYPH + '</g>'
    + '<g transform="translate(264,0)">' + I_GLYPH + '</g>'
    + '<g transform="translate(432,0) scale(-1,1)">' + A_GLYPH + '</g>'
    + '</g></svg>';
  // The logo (.wm-img) is in the HTML and rendered from first paint via CSS mask, no injection, no flash.
  // Only intervene if the image asset can't load: fall back to the traced wordmark.
  (function () {
    const img = new Image();
    img.onerror = () => $$('.nav__brand').forEach(a => { a.classList.add('nav__brand--wm'); a.innerHTML = WORDMARK; });
    img.src = 'assets/img/axia-logo.png?v=20260801i';
  })();

  // Logo click: a soft press + ice glimmer, then navigate (animation only on the logo, not every page load)
  const reduceMotion = matchMedia('(prefers-reduced-motion:reduce)').matches;
  $$('.nav__brand').forEach(a => a.addEventListener('click', e => {
    if (reduceMotion || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; // let the browser handle modified clicks
    const wm = a.querySelector('.wm-img') || a.querySelector('.wm'), href = a.getAttribute('href');
    if (!wm || !href) return;
    e.preventDefault();
    wm.classList.remove('tapped'); void wm.offsetWidth; wm.classList.add('tapped');
    setTimeout(() => { location.href = href; }, 300);
  }));

  /* ---- Titanium jewellery generators (placeholder until photography) ---- */
  const tan = (p, i) => { const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)]; return Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI; };
  const cubanLink = (x, y, ang, w, h) => `<g transform="translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${ang.toFixed(1)})">
    <rect x="${(-w/2).toFixed(1)}" y="${(-h/2).toFixed(1)}" width="${w}" height="${h}" rx="${(h*0.46).toFixed(1)}" fill="url(#axmv)" stroke="#161b22" stroke-width="1.6"/>
    <rect x="${(-w/2+4).toFixed(1)}" y="${(-h/2+2).toFixed(1)}" width="${(w-8).toFixed(1)}" height="${(h*0.14).toFixed(1)}" rx="${(h*0.07).toFixed(1)}" fill="url(#axice)" opacity=".55"/>
    <rect x="${(-w/2+5).toFixed(1)}" y="${(-h/2+4).toFixed(1)}" width="${(w-10).toFixed(1)}" height="${(h*0.26).toFixed(1)}" rx="${(h*0.13).toFixed(1)}" fill="#ffffff" opacity=".3"/>
    <rect x="${(-w/2+6).toFixed(1)}" y="${(h/2-h*0.2).toFixed(1)}" width="${(w-12).toFixed(1)}" height="${(h*0.1).toFixed(1)}" rx="2" fill="url(#axice)" opacity=".6"/>
    <line x1="${(-w/2+9).toFixed(1)}" y1="0" x2="${(w/2-9).toFixed(1)}" y2="0" stroke="#20262f" stroke-width="2" opacity=".5"/>
  </g>`;
  function drape(svg, { yTop, yBot, w, h, n, iced }) {
    if (!svg) return;
    const x0 = 110, x1 = 890, cx = 500;
    const yA = x => { const u = (x - cx) / ((x1 - x0) / 2); return yTop - (yTop - yBot) * (1 - u * u); };
    const p = []; for (let x = x0; x <= x1 + 1; x += (x1 - x0) / n) p.push({ x, y: yA(x) });
    let m = ''; for (let i = 0; i < p.length; i++) m += cubanLink(p[i].x, p[i].y, tan(p, i) + (i % 2 ? 8 : -8), w, h);
    if (iced) for (let i = 1; i < p.length - 1; i++) m += `<circle cx="${p[i].x.toFixed(1)}" cy="${p[i].y.toFixed(1)}" r="${(h * 0.17).toFixed(1)}" fill="url(#axice)" stroke="#bcdbe9" stroke-width="1"/>`;
    svg.innerHTML = m;
  }
  function tennis(svg) {
    if (!svg) return;
    let m = '<path d="M120 200 Q500 470 880 200" fill="none" stroke="url(#axmv)" stroke-width="4" opacity=".4"/>';
    for (let i = 0; i <= 22; i++) { const u = i / 22, x = 120 + 760 * u, y = 200 + Math.sin(u * Math.PI) * 250; m += `<rect x="${x-13}" y="${y-13}" width="26" height="26" rx="4" transform="rotate(45 ${x} ${y})" fill="url(#axice)" stroke="#9fc4d6" stroke-width="1.5"/>`; }
    svg.innerHTML = m;
  }
  // Cross pendant fully paved in moissanite
  function cross(svg) {
    if (!svg) return;
    let m = '';
    m += '<path d="M56 44 Q150 120 150 152" fill="none" stroke="url(#axmv)" stroke-width="3.5" opacity=".5"/>';
    m += '<path d="M244 44 Q150 120 150 152" fill="none" stroke="url(#axmv)" stroke-width="3.5" opacity=".5"/>';
    m += '<circle cx="150" cy="150" r="11" fill="none" stroke="url(#axmv)" stroke-width="5"/>';
    m += '<rect x="126" y="168" width="48" height="238" rx="12" fill="url(#axmv)"/>';
    m += '<rect x="66" y="230" width="168" height="48" rx="12" fill="url(#axmv)"/>';
    const st = (x, y) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6.2" fill="url(#axice)" stroke="#bcdbe9" stroke-width=".7"/>`;
    for (let y = 180; y <= 398; y += 15.5) m += st(139, y) + st(150, y) + st(161, y);
    for (const y of [240, 255, 270]) for (let x = 78; x <= 222; x += 15.5) if (x < 128 || x > 172) m += st(x, y);
    svg.innerHTML = m;
  }
  // Atlas: circle of moissanite around a custom photo (placeholder unless img supplied)
  function atlas(svg, img) {
    if (!svg) return;
    const cx = 150, cy = 228, R = 116, ri = 74, cid = 'clip_' + (svg.id || Math.round(Math.random() * 1e6));
    let m = '<path d="M62 70 Q150 100 150 108" fill="none" stroke="url(#axmv)" stroke-width="3.5" opacity=".5"/><path d="M238 70 Q150 100 150 108" fill="none" stroke="url(#axmv)" stroke-width="3.5" opacity=".5"/><circle cx="150" cy="104" r="11" fill="none" stroke="url(#axmv)" stroke-width="5"/>';
    m += '<circle cx="' + cx + '" cy="' + cy + '" r="' + R + '" fill="none" stroke="url(#axmv)" stroke-width="24"/>';
    m += '<clipPath id="' + cid + '"><circle cx="' + cx + '" cy="' + cy + '" r="' + ri + '"/></clipPath>';
    if (img) m += '<image href="' + img + '" x="' + (cx - ri) + '" y="' + (cy - ri) + '" width="' + (ri * 2) + '" height="' + (ri * 2) + '" preserveAspectRatio="xMidYMid slice" clip-path="url(#' + cid + ')"/>';
    else m += '<circle cx="' + cx + '" cy="' + cy + '" r="' + ri + '" fill="#12161c"/><text x="' + cx + '" y="' + (cy + 4) + '" text-anchor="middle" font-family="Space Grotesk,sans-serif" font-size="12" fill="#8894a2">your photo</text>';
    for (let i = 0; i < 30; i++) { const a = i / 30 * Math.PI * 2, x = cx + R * Math.cos(a), y = cy + R * Math.sin(a); m += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="7" fill="url(#axice)" stroke="#cfe6f2" stroke-width=".6"/>'; }
    svg.innerHTML = m;
  }
  window.AXIA_art = { drape, tennis, cross, atlas };
  $$('[data-art="cuban"]').forEach(s => drape(s, { yTop: +s.dataset.top || 180, yBot: +s.dataset.bot || 460, w: +s.dataset.w || 74, h: +s.dataset.h || 56, n: +s.dataset.n || 20, iced: s.dataset.iced === '1' }));
  $$('[data-art="cuban-thin"]').forEach(s => drape(s, { yTop: 190, yBot: 455, w: 50, h: 38, n: 26, iced: s.dataset.iced === '1' }));
  $$('[data-art="tennis"]').forEach(tennis);
  $$('[data-art="cross"]').forEach(cross);
  $$('[data-art="atlas"]').forEach(s => atlas(s, s.dataset.img || ''));

  document.documentElement.classList.add('js');

  /* ---- Reveal on scroll ----
     Visible by default. Only elements that start below the fold are armed (hidden, then revealed
     as they enter), so above-the-fold content never moves under a first click and nothing stays
     hidden without the script. */
  const rev = $$('.reveal');
  if (!reduce && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.14, rootMargin: '0px 0px -6% 0px' });
    rev.forEach(e => {
      if (e.getBoundingClientRect().top < innerHeight) return;
      e.classList.add('is-armed'); io.observe(e);
    });
  }

  /* ---- Nav shadow on scroll ---- */
  const nav = $('#nav');
  if (nav) { const on = () => nav.classList.toggle('is-scrolled', scrollY > 20); on(); addEventListener('scroll', on, { passive: true }); }

  /* ---- Mobile menu ---- */
  const mm = $('#mm');
  $$('[data-menu]').forEach(b => b.onclick = () => { mm.classList.add('on'); document.documentElement.style.overflow = 'hidden'; });
  $$('[data-menu-close]').forEach(b => b.onclick = () => { mm.classList.remove('on'); document.documentElement.style.overflow = ''; });

  /* ---- Shop links in the menu and footer: add collections made in the portal ----
     The Cuban, Tennis, Pendants and The Titans are written into each page.
     Any other collection marked "In shop" (Rings, Earrings, ...) is added
     after them, so a new category shows up without editing every page. */
  (function addCollectionLinks() {
    const cols = (window.AXIA_COLLECTIONS || []).filter(c => c && c.showInShop && c.slug !== 'sets');
    if (!cols.length || !window.AXIA_COLL_HREF) return;
    const norm = v => String(v || '').trim().toLowerCase();
    const dec = v => { try { return decodeURIComponent(v); } catch (e) { return v; } };
    const linked = (links, c) => links.some(a => {
      const h = a.getAttribute('href') || '', t = norm(a.textContent);
      const q = norm(dec((h.split('cat=')[1] || '').split('&')[0]));
      return h === c.slug || (q && (q === norm(c.slug) || q === norm(c.name) || q === norm(c.tab)))
        || t === norm(c.name) || (c.tab && t === norm(c.tab));
    });
    const add = (box, before, inMenu) => {
      const links = $$('a', box);
      cols.forEach(c => {
        if (linked(links, c)) return;
        const a = document.createElement('a');
        a.href = AXIA_COLL_HREF(c); a.textContent = c.tab || c.name;
        if (inMenu) a.setAttribute('data-menu-close', '');
        box.insertBefore(a, before || null);
        links.push(a);
      });
    };
    $$('.mm__cats').forEach(box => add(box, $$('a', box).find(a => /sort=/.test(a.getAttribute('href') || '')), true));
    $$('footer h5').filter(h => norm(h.textContent) === 'shop').forEach(h => {
      const box = h.parentElement;
      add(box, $$('a', box).find(a => (a.getAttribute('href') || '') === 'collection'), false);
    });
  })();

  /* ---- Width/size chips ---- */
  $$('[data-chips]').forEach(row => row.addEventListener('click', e => {
    const c = e.target.closest('.chip'); if (!c) return;
    $$('.chip', row).forEach(x => x.classList.remove('is-active'));
    c.classList.add('is-active');
    const price = c.dataset.price, host = row.closest('[data-product]');
    if (price && host) { const el = $('[data-price]', host); if (el) el.textContent = fmt(+price); const add = $('[data-add]', host); if (add) add.dataset.price = price; }
  }));

  /* ---- Cart ---- */
  const shopOpen = () => !!(window.AXIA_SITE && window.AXIA_SITE.shop && window.AXIA_SITE.shop.open);
  const KEY = 'axia_cart';
  let cart = []; try { cart = JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) {}
  const ov = $('#ov'), drw = $('#drw'), cc = $('#cc');
  const openC = () => { drw.classList.add('on'); ov.classList.add('on'); document.documentElement.style.overflow = 'hidden'; };
  const closeC = () => { drw.classList.remove('on'); ov.classList.remove('on'); document.documentElement.style.overflow = ''; };
  $$('[data-cart]').forEach(b => b.onclick = e => { e.preventDefault(); openC(); });
  $$('[data-cart-close]').forEach(b => b.onclick = closeC);
  if (ov) ov.onclick = closeC;
  addEventListener('keydown', e => { if (e.key === 'Escape') closeC(); });

  function render() {
    if (!cc) return;
    const n = cart.reduce((a, i) => a + i.q, 0);
    cc.textContent = n; cc.classList.toggle('on', n > 0);
    const b = $('#drwb'), f = $('#drwf'); if (!b) return;
    if (!cart.length) { b.innerHTML = `<div class="drw-empty"><p class="editorial">Nothing selected yet.</p><p class="small">Every piece marks a step.</p></div>`; if (f) f.style.display = 'none'; return; }
    if (f) f.style.display = '';
    const P = window.AXIA_PRODUCTS || [];
    const idFor = it => { if (it.id) return it.id; const m = P.find(p => (p.name + (p.width ? ', ' + p.width : '')) === it.name || p.name === it.name); return m ? m.id : null; };
    b.innerHTML = cart.map((it, i) => {
      const m = it.img ? `<img ${window.AXIA_IMG ? AXIA_IMG(it.img, '96px') : 'src="' + esc(it.img) + '"'} alt="" loading="lazy">` : `<svg viewBox="0 0 1000 620" data-art="cuban" data-top="230" data-bot="430" data-w="60" data-h="46" data-n="16"></svg>`;
      const id = idFor(it); const href = id ? `product.html?id=${encodeURIComponent(id)}` : null;
      const mHtml = href ? `<a class="ci__m" href="${href}">${m}</a>` : `<div class="ci__m">${m}</div>`;
      const nHtml = href ? `<a class="ci__n" href="${href}">${esc(it.name)}</a>` : `<div class="ci__n">${esc(it.name)}</div>`;
      return `<div class="ci">${mHtml}<div>${nHtml}<div class="ci__o">${esc(it.opt)}</div><button class="ci__rm" data-rm="${i}">Remove</button></div><div class="ci__p num">${sale(it.price, it.id) !== it.price ? `<s class="price-was">${fmt(it.price)}</s> ` : ''}${fmt(sale(it.price, it.id))}</div></div>`;
    }).join('');
    // Free gift: a Classic Tennis Bracelet, unlocked once the bag passes A$999.
    const paid = cart.reduce((a, i) => a + sale(i.price, i.id) * i.q, 0);
    // Progress toward the gift, at the top of the bag.
    { const pct = Math.min(100, Math.round(paid / 1000 * 100));
      const msg = paid > 999 ? 'Your complimentary tennis bracelet is included.' : `Spend A${fmt(Math.ceil(1000 - paid))} more for a complimentary tennis bracelet.`;
      b.insertAdjacentHTML('afterbegin', `<div class="gprog${paid > 999 ? ' is-done' : ''}"><p>${msg}</p><div class="gprog__bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Progress toward the free gift"><span style="width:${pct}%"></span></div></div>`); }
    const gift = P.find(p => p.id === 'tennis-bracelet');
    if (paid > 999 && gift) {
      const gimg = (gift.images && gift.images[0]) || 'assets/img/products/tennis-bracelet-4mm/1.jpg';
      const gh = `product.html?id=${gift.id}`;
      const vars = gift.variants || [];
      const lens = vars.map(v => v.length);
      const priceFor = l => { const v = vars.find(x => x.length === l); return (v && v.priceAUD) || gift.fromPriceAUD || 129; };
      let glen = ''; try { glen = localStorage.getItem('axia_gift_len') || ''; } catch (e) {}
      if (!lens.includes(glen)) glen = lens[0] || '';
      const lenSel = lens.length ? `<label class="ci__giftlen"><span>Length</span><select aria-label="Free tennis bracelet length">${lens.map(l => `<option${l === glen ? ' selected' : ''}>${l}</option>`).join('')}</select></label>` : '';
      b.insertAdjacentHTML('beforeend', `<div class="ci ci--gift"><a class="ci__m" href="${gh}"><img src="${gimg}" alt="" loading="lazy"></a><div><a class="ci__n" href="${gh}">${gift.name}</a><div class="ci__o">Free with orders over A$999</div>${lenSel}<span class="ci__gift">Free gift</span></div><div class="ci__p num">Worth ${fmt(priceFor(glen))} · <b>Free</b></div></div>`);
      const gsel = b.querySelector('.ci__giftlen select');
      if (gsel) gsel.onchange = () => {
        try { localStorage.setItem('axia_gift_len', gsel.value); } catch (e) {}
        const s = b.querySelector('.ci--gift .ci__p s'); if (s) s.textContent = fmt(priceFor(gsel.value));
      };
    }
    $$('[data-art="cuban"]', b).forEach(s => drape(s, { yTop: 230, yBot: 430, w: 60, h: 46, n: 16 }));
    $('#ctot').textContent = fmt(paid);
    $$('[data-rm]', b).forEach(x => x.onclick = () => { cart.splice(+x.dataset.rm, 1); save(); });
  }
  // `axia_cart_at` stamps each change so a signed-in customer's saved bag
  // (admin-portal/portal/sync.ts) knows which copy is newest.
  // Meta Pixel AddToCart (assets/js/analytics.js queues it, and only sends it if analytics is on).
  const pxAdd = it => { (window.axiaPx = window.axiaPx || []).push(['AddToCart', { content_ids: it.id ? [it.id] : [], content_type: 'product', content_name: it.name || '', value: sale(+it.price || 0, it.id), currency: 'AUD' }]); };
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(cart)); localStorage.setItem('axia_cart_at', String(Date.now())); } catch (e) {}
    render();
    document.dispatchEvent(new CustomEvent('axia:cart', { detail: cart }));
  }
  render();

  const toast = $('#toast'); let tt;
  const say = m => { if (!toast) return; $('#tmsg').textContent = m; toast.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => toast.classList.remove('on'), 3000); };

  // delegated so dynamically-rendered cards work too
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-add]'); if (!btn) return;
    e.preventDefault(); // don't follow a wrapping <a> when the add button is inside a card link
    const host = btn.closest('[data-product]');
    let opt = btn.dataset.opt || '';
    if (host) { const c = $('.chip.is-active', host); if (c) opt = c.textContent.trim(); }
    const d = btn.dataset;
    let parts = null; try { parts = d.parts ? JSON.parse(d.parts) : null; } catch (err) { parts = null; }
    cart.push({ id: d.id || '', name: d.name, price: +d.price, opt, img: d.img || '', width: d.width || '', length: d.length || '', colour: d.colour || '', engraving: d.engraving || '', q: 1, ...(Array.isArray(parts) ? { parts } : {}) });
    pxAdd(cart[cart.length - 1]);
    save(); say(shopOpen() ? 'Added to bag' : 'Reserved'); openC();
  });

  // public API for page-level scripts (collection, product)
  window.AXIA = {
    openCart: openC, closeCart: closeC, toast: say,
    addToCart(it) { cart.push({ q: 1, ...it }); pxAdd(it); save(); say(shopOpen() ? 'Added to bag' : 'Reserved'); openC(); },
    getCart: () => cart.slice(),
    // Replaces the bag with the saved one from their account, keeping its timestamp.
    setCart(lines, at) {
      cart = Array.isArray(lines) ? lines.slice() : [];
      try { localStorage.setItem(KEY, JSON.stringify(cart)); localStorage.setItem('axia_cart_at', String(at || Date.now())); } catch (e) {}
      render();
    },
  };

  /* ---- Account: the header person icon opens /portal. Signed in (the portal
     sets axia_account), it gets a dot and the bag is saved to their account. ---- */
  let signedIn = false; try { signedIn = !!localStorage.getItem('axia_account'); } catch (e) {}
  $$('.nav__icon--account').forEach(a => { a.classList.toggle('is-in', signedIn); a.setAttribute('aria-label', signedIn ? 'Your account' : 'Sign in'); });
  if (signedIn) import('/portal/sync.js').catch(e => console.warn('account sync unavailable', e));

  /* ---- Search overlay (built from the live catalogue) ---- */
  const fmtASearch = n => 'A$' + Number(n).toLocaleString('en-AU');
  const firstPhoto = p => (p.images && p.images[0])
    || (p.imagesByColor && (Object.values(p.imagesByColor).find(a => a && a.length) || [])[0])
    || (p.widths && ((p.widths.find(w => w.image) || {}).image))
    || null;
  const buildSearchIndex = () => {
    const P = (window.AXIA_PRODUCTS || []).filter(p => !p.hidden);
    const COLL_NAMES = Object.fromEntries((window.AXIA_COLLECTIONS || []).map(c => [c.slug, c.name]));
    const catName = p => (p.coll && p.coll.includes('titans')) ? 'Titan'
      : window.AXIA_TYPE ? window.AXIA_TYPE(p).label
      : p.cat === 'bracelet' ? 'Bracelet' : p.cat === 'pendant' ? 'Pendant' : 'Chain';
    const pages = [
      { n: 'The Cuban', m: 'The signature collection', h: 'cuban', kw: 'cuban chain bracelet signature', img: 'assets/img/products/micro-pave-cuban-chain-15mm/1.jpg' },
      { n: 'The Titans', m: '18mm · the apex', h: 'titans', kw: 'titan emperor requiem ascendant 18mm apex', img: 'assets/img/products/the-emperor/1.jpg' },
      { n: 'Shop all', m: 'Every piece', h: 'collection', kw: 'shop all collection everything browse' },
    ];
    const items = P.map(p => ({
      n: p.name + (p.width ? ', ' + p.width : ''),
      m: [catName(p), (p.singlePrice ? '' : 'From ') + fmtASearch(sale(p.fromPriceAUD, p))].join(' · '),
      h: p.linkTo || ('product?id=' + p.id),
      art: p.art === 'none' ? null : (p.art || 'cuban'),
      img: firstPhoto(p),
      kw: [p.name, p.width, p.cat, p.cons, (p.col || []).join(' '), (p.coll || []).join(' '), (p.coll || []).map(s => (COLL_NAMES[s] || '')).join(' ')].join(' ').toLowerCase()
    }));
    // collections added in the portal (Rings, Earrings, ...) are searchable as pages too
    const known = new Set(['sets', 'cuban', 'titans']);
    const extra = (window.AXIA_COLLECTIONS || []).filter(c => c.showInShop && !known.has(c.slug))
      .map(c => ({ n: c.name, m: c.intro || 'Collection', h: window.AXIA_COLL_HREF ? AXIA_COLL_HREF(c) : 'collection?cat=' + encodeURIComponent(c.slug), kw: [c.name, c.tab || '', c.slug].join(' ').toLowerCase(), img: c.image || null }));
    return pages.concat(extra, items);
  };
  let SEARCH_INDEX = buildSearchIndex();
  const srch = document.createElement('div');
  srch.className = 'srch'; srch.id = 'srch'; srch.setAttribute('aria-hidden', 'true');
  srch.innerHTML = '<div class="srch__panel" role="dialog" aria-label="Search AXIA">'
    + '<div class="srch__bar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>'
    + '<input id="srchInput" type="search" aria-label="Search AXIA" placeholder="Search AXIA" autocomplete="off" spellcheck="false">'
    + '<button class="srch__close" data-search-close aria-label="Close search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>'
    + '<div class="srch__results" id="srchResults"></div></div>';
  document.body.appendChild(srch);
  const srchInput = $('#srchInput'), srchResults = $('#srchResults');
  const MONOGRAM = '<svg viewBox="0 0 32 32" aria-hidden="true"><g fill="currentColor"><polygon points="16,6 7,26 10,26"/><polygon points="16,6 25,26 22,26"/><rect x="9.5" y="20" width="13" height="1.7"/></g></svg>';
  const srchThumb = i => i.img
    ? `<span class="srch__thumb"><img ${window.AXIA_IMG ? AXIA_IMG(i.img, '96px') : 'src="' + esc(i.img) + '"'} alt="" loading="lazy"></span>`
    : i.art
    ? `<span class="srch__thumb"><svg viewBox="${i.art === 'cross' ? '0 0 300 430' : '0 0 1000 620'}" data-sg="${i.art}" aria-hidden="true"></svg></span>`
    : `<span class="srch__thumb srch__thumb--page">${MONOGRAM}</span>`;
  const srchRender = q => {
    q = (q || '').trim().toLowerCase();
    const list = q ? SEARCH_INDEX.filter(i => (i.n + ' ' + i.m + ' ' + (i.kw || '')).toLowerCase().includes(q)) : SEARCH_INDEX;
    srchResults.innerHTML = list.length
      ? list.map(i => `<a class="srch__item" href="${i.h}">${srchThumb(i)}<span class="srch__txt"><span class="srch__n">${i.n}</span><span class="srch__m">${i.m}</span></span></a>`).join('')
      : '<p class="srch__empty">No matches. Try “Cuban”, “tennis” or “Titan”.</p>';
    // render placeholder jewellery thumbnails (real photos later)
    if (window.AXIA_art) $$('#srchResults [data-sg]').forEach(el => { try {
      const g = el.dataset.sg;
      if (g === 'tennis') window.AXIA_art.tennis(el);
      else if (g === 'cross') window.AXIA_art.cross(el);
      else if (g === 'cubanBracelet') window.AXIA_art.drape(el, { yTop: 250, yBot: 380, w: 52, h: 40, n: 14, iced: true });
      else window.AXIA_art.drape(el, { yTop: 250, yBot: 380, w: 66, h: 52, n: 11, iced: true });
    } catch (e) {} });
  };
  const openSearch = () => { SEARCH_INDEX = buildSearchIndex(); srch.classList.add('on'); srch.setAttribute('aria-hidden', 'false'); document.documentElement.style.overflow = 'hidden'; srchRender(''); setTimeout(() => srchInput.focus(), 40); };
  const closeSearch = () => { srch.classList.remove('on'); srch.setAttribute('aria-hidden', 'true'); document.documentElement.style.overflow = ''; srchInput.value = ''; };
  srchInput.addEventListener('input', e => srchRender(e.target.value));
  // Meta Pixel Search when a result is picked (Enter goes to collection?q=, which sends its own).
  srchResults.addEventListener('click', e => {
    const q = srchInput.value.trim();
    if (q && e.target.closest('.srch__item')) (window.axiaPx = window.axiaPx || []).push(['Search', { search_string: q.slice(0, 100), content_category: 'products' }]);
  });
  // Enter = browse the whole catalogue filtered by the query (not jump to one item; click a result for that)
  srchInput.addEventListener('keydown', e => { if (e.key === 'Enter') { const q = srchInput.value.trim(); location.href = q ? 'collection?q=' + encodeURIComponent(q) : 'collection'; } });
  $$('[data-search-close]').forEach(b => b.onclick = closeSearch);
  srch.addEventListener('click', e => { if (e.target === srch) closeSearch(); });
  addEventListener('keydown', e => { if (e.key === 'Escape') closeSearch(); });
  $$('[aria-label="Search"]').forEach(b => b.onclick = e => { e.preventDefault(); openSearch(); });

  /* ---- Back button (real history if you came from in-site, else a sensible parent) ---- */
  $$('[data-back]').forEach(b => b.addEventListener('click', e => {
    e.preventDefault();
    let sameOrigin = false;
    try { sameOrigin = !!document.referrer && new URL(document.referrer).origin === location.origin; } catch (_) {}
    if (sameOrigin && history.length > 1) history.back();
    else location.href = b.getAttribute('data-back') || 'collection';
  }));

  /* ---- Account + Checkout ---- */
  // Checkout opens when the shop is switched on in the admin portal (Website > Shop, saved
  // in site/shop). The server checks the same switch before taking any payment.
  const CHECKOUT_OPEN = shopOpen();
  if (CHECKOUT_OPEN) $$('[data-buy-label]').forEach(l => { l.textContent = 'Add to bag'; });
  $$('[aria-label="Account"]').forEach(b => b.onclick = e => { e.preventDefault(); say('Accounts open soon. Sign up to hear first.'); });
  /* Only the cart drawer's Checkout button - never a form submit (e.g. the register button also uses .btn--block). */
  $$('.btn--cart.btn--block:not([type="submit"])').forEach(b => b.onclick = e => {
    e.preventDefault();
    if (!CHECKOUT_OPEN) { say('Your bag is saved. Checkout opens soon.'); return; }
    if (!cart.length) { say('Your bag is empty.'); return; }
    location.href = 'checkout';
  });
  // Checkout closed: make every cart-drawer note say so.
  if (!CHECKOUT_OPEN) $$('.drw__note').forEach(n => { n.textContent = 'Your bag is saved. Checkout opens soon.'; });

  /* ---- Drop-access form ---- */
  $$('[data-drop-form]').forEach(f => f.onsubmit = e => {
    e.preventDefault();
    const v = ($('input', f).value || '').trim(), note = (f.parentElement && f.parentElement.querySelector('.form-note')) || document.querySelector('.form-note');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) { if (note) { note.textContent = 'Enter a valid email.'; note.classList.remove('ok'); } return; }
    if (note) { note.textContent = "You're on the list, we'll be in touch."; note.classList.add('ok'); }
    $('input', f).value = '';
  });
})();

/* sticky mobile "Enter to win" bar, linking to the giveaway page (Admin > Giveaways).
   Skipped on the PDP (its own sticky Add-to-Bag) and on the giveaway page itself; promo.js
   takes it away once the giveaway closes, and uses the running giveaway's title. */
(function () {
  var page = (location.pathname.split('/').pop() || 'store').replace(/\.html$/, '');
  if (page === 'giveaway' || page === 'product' || page === 'cuban' || page === 'sale' || page === 'checkout') return;
  var bar = document.createElement('a');
  bar.href = 'giveaway';
  bar.className = 'fdbar';
  bar.setAttribute('aria-label', 'Enter the giveaway');
  bar.innerHTML = '<span>Enter to win a 15mm Micro Pavé Chain</span><span class="fdbar__arw" aria-hidden="true">&rarr;</span>';
  document.body.appendChild(bar);
  document.body.classList.add('has-fdbar');
})();

/* sitewide giveaway strip, pinned as the topmost bar so it never scrolls away.
   Skipped on the giveaway page, and on any page that already has one. */
/* Sticky countdown banner, site-wide. Takes the give-strip's pinned top slot so the nav/announce
   offsets (var(--give-h)) already account for it. Skipped where a page has its own countdown
   (giveaway page, cuban's ccd, the landing's big bar). The date, text and on/off switch are
   set in the admin portal (Settings > Countdown) and arrive through catalogue.js (AXIA_CD). */
(function () {
  try {
    var page = (location.pathname.split('/').pop() || '').replace(/\.html$/, '');
    if (page === 'giveaway' || page === 'sale' || page === 'cuban' || page === 'waitlist' || page === 'index' || page === '' || page === 'about' || page === 'support' || page === 'product' || page === 'collection') return;
    if (document.querySelector('.give-strip, .cdbar') || !window.AXIA_CD) return;
    var a = null, built = '';
    window.AXIA_CD.run(function (st) {
      if (st.mode === 'off') return;
      if (!a) {
        a = document.createElement('a');
        a.className = 'give-strip cdbar'; a.href = st.href;
        /* order: AXIA nav on top, announce carousel in the middle, countdown underneath */
        var ann = document.querySelector('.announce');
        if (ann && ann.parentNode) ann.parentNode.insertBefore(a, ann.nextSibling);
        else document.body.insertBefore(a, document.body.firstChild);
        document.documentElement.classList.add('has-cdbar');
      }
      var eye = '<span class="cdbar__eye"></span>', cta = '<span class="cdbar__cta">Register</span>';
      if (st.mode === 'timer') {
        if (built !== 'timer') { a.innerHTML = eye + '<span class="cdbar__t"><b>--</b><i>d</i> <b>--</b><i>h</i> <b>--</b><i>m</i> <b>--</b><i>s</i></span>' + cta; built = 'timer'; a.querySelector('.cdbar__eye').textContent = st.label + ' lands in'; }
        var b = a.querySelectorAll('.cdbar__t b');
        b[0].textContent = st.d; b[1].textContent = st.h; b[2].textContent = st.m; b[3].textContent = st.s;
      } else {
        a.innerHTML = eye + '<span class="cdbar__t"></span>' + cta; built = 'text';
        a.querySelector('.cdbar__eye').textContent = st.label;
        a.querySelector('.cdbar__t').textContent = st.text;
      }
    });
  } catch (e) {}
})();

/* ---- Adaptive chrome: on mixed pages (dark hero + white body, or alternating
   sections) the sticky bars take the tone of whatever section sits directly behind
   them, dark over dark, light over light, and fade between the two, so the chrome
   is always flush with the page and never zebra-stripes it. ---- */
(function () {
  try {
    var body = document.body;
    if (!body || !body.classList.contains('chrome-adaptive')) return;
    var nav = document.querySelector('.nav');
    if (!nav) return;
    /* luminance of a single colour string, or null if it's (near-)transparent */
    function lum(str) {
      var m = str && str.match(/rgba?\(([^)]+)\)/);
      if (m) { var p = m[1].split(',').map(parseFloat); if (p.length >= 4 && p[3] < 0.35) return null; return 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]; }
      var h = str && str.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
      if (h) { var s = h[1]; if (s.length === 3) s = s[0]+s[0]+s[1]+s[1]+s[2]+s[2]; var r = parseInt(s.slice(0,2),16), g = parseInt(s.slice(2,4),16), b = parseInt(s.slice(4,6),16); return 0.2126*r + 0.7152*g + 0.0722*b; }
      return null;
    }
    /* tone of an element's OWN background: true=dark, false=light, null=none.
       Reads solid colours first, then averages a gradient's opaque colour stops, so
       gradient heroes count too, but always the element's own paint, never an overlay
       on top of it, so intros/modals can't mislead us. */
    function tone(el) {
      var cs = getComputedStyle(el);
      var L = lum(cs.backgroundColor);
      if (L !== null) return L < 110;
      var img = cs.backgroundImage;
      if (img && img.indexOf('gradient') >= 0) {
        var cols = img.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}/gi) || [];
        var sum = 0, n = 0;
        cols.forEach(function (c) { var v = lum(c); if (v !== null) { sum += v; n++; } });
        if (n > 0) return (sum / n) < 110;
      }
      return null;
    }
    var bands = [], bodyDark = false;
    function collect() {
      bands = [];
      bodyDark = tone(body) === true; /* the page ground, when sections are transparent */
      Array.prototype.forEach.call(
        document.querySelectorAll('section, footer, [data-band-dark], [data-band-light]'),
        function (el) {
          if (el.offsetHeight <= 40) return;
          var t = el.hasAttribute('data-band-dark') ? true
                : el.hasAttribute('data-band-light') ? false
                : tone(el);
          if (t !== null) bands.push({ el: el, dark: t });
        }
      );
    }
    var ticking = false;
    function apply() {
      ticking = false;
      /* the chrome's lower edge = the bottom of its lowest bar (nav, announce, or countdown) */
      var y = 0;
      [nav, document.querySelector('.announce'), document.querySelector('.cdbar')].forEach(function (b) {
        if (b) { var bb = b.getBoundingClientRect().bottom; if (bb > y) y = bb; }
      });
      y += 3;
      var chosen = null;
      bands.forEach(function (b) { var r = b.el.getBoundingClientRect(); if (r.top <= y && r.bottom > y) chosen = b; });
      var dark = chosen ? chosen.dark : bodyDark;
      body.classList.toggle('chrome-dark', dark);
      body.classList.toggle('chrome-light', !dark);
    }
    function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(apply); } }
    collect(); apply();
    addEventListener('load', function () { collect(); apply(); });
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', function () { collect(); onScroll(); }, { passive: true });
  } catch (e) {}
})();

/* Make autoplay videos actually start on mobile (iOS needs muted + playsinline, and often a play() nudge). */
(function () {
  var vids = document.querySelectorAll('video[autoplay]');
  if (!vids.length) return;
  function kick(v) { try { v.muted = true; v.defaultMuted = true; v.setAttribute('muted', ''); v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', ''); var p = v.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
  vids.forEach(function (v) { kick(v); v.addEventListener('loadedmetadata', function () { kick(v); }, { once: true }); v.addEventListener('canplay', function () { kick(v); }, { once: true }); });
  var once = function () { vids.forEach(kick); };
  ['touchstart', 'pointerdown', 'click', 'scroll'].forEach(function (ev) { addEventListener(ev, once, { once: true, passive: true }); });
})();

/* ---- Gift pop-up: one well-timed pop-up on the shop (not the landing, product, bag or checkout) ----
   Trigger = 45% scroll depth OR 18s on page, whichever first. Shown at most once per session; a dismiss
   suppresses it for 4 days, tapping through for 60. Tells shoppers about the complimentary tennis
   bracelet with orders over A$999 (no code: the bag adds it). */
(function () {
  var page = (location.pathname.split('/').pop() || '').replace(/\.html$/, '');
  // Skip the homepage, the waitlist, the register page, product pages (size picker), checkout, legal pages, and the authenticity check.
  if (page === '' || page === 'index' || page === 'waitlist' || page === 'giveaway' || page === 'product' || page === 'checkout' || page === 'terms' || page === 'privacy' || page === 'genuine') return;
  var KEY = 'axia_promo';
  function suppressed() {
    try { if (sessionStorage.getItem('axia_promo_s')) return true; } catch (e) {}
    try { return Date.now() < (+localStorage.getItem(KEY) || 0); } catch (e) { return false; }
  }
  function suppress(days) { try { localStorage.setItem(KEY, Date.now() + days * 864e5); } catch (e) {} }
  if (suppressed() || document.querySelector('.promo')) return;

  var m = document.createElement('div');
  m.className = 'promo'; m.id = 'axiaPromo';
  m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-labelledby', 'promoTitle');
  m.hidden = true;
  m.innerHTML =
    '<div class="promo__ov" data-promo-close></div>' +
    '<div class="promo__card" tabindex="-1">' +
      '<div class="promo__media"><img src="assets/img/products/tennis-bracelet-4mm/1.jpg" alt="" loading="lazy" decoding="async"></div>' +
      '<div class="promo__body">' +
        '<p class="promo__off">Complimentary gift</p>' +
        '<h3 class="promo__h" id="promoTitle">A free tennis bracelet with orders over A$999</h3>' +
        '<p class="promo__p">Hand-set VVS moissanite in 925 sterling silver. It\u2019s added to your bag automatically, and you choose its size there.</p>' +
        '<a class="promo__reg" href="collection">Shop now</a>' +
        '<button class="promo__no" type="button" data-promo-close data-promo-dismiss>Not now</button>' +
      '</div>' +
      '<button class="promo__x" type="button" data-promo-close aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
    '</div>';
  document.body.appendChild(m);

  var fired = false, prevFocus = null;
  function open() {
    var bag = document.getElementById('drw');
    if (fired || suppressed()) return;
    if (bag && bag.classList.contains('on')) { setTimeout(open, 8000); return; }
    fired = true;
    try { sessionStorage.setItem('axia_promo_s', '1'); } catch (e) {} // once shown, don't re-open this session (even across pages)
    prevFocus = document.activeElement;
    m.hidden = false; document.body.classList.add('promo-open');
    var c = m.querySelector('.promo__card'); if (c) c.focus({ preventScroll: true }); // focus the dialog, not the CTA, so no ring flashes on open
  }
  function close(days) {
    try { sessionStorage.setItem('axia_promo_s', '1'); } catch (e) {}
    if (days) suppress(days);
    m.hidden = true; document.body.classList.remove('promo-open');
    if (prevFocus && prevFocus.focus) { try { prevFocus.focus(); } catch (e) {} }
  }
  m.addEventListener('click', function (e) {
    var t = e.target.closest('[data-promo-close]');
    if (t) close(t.hasAttribute('data-promo-dismiss') ? 4 : 0);
  });
  m.querySelector('.promo__reg').addEventListener('click', function () { close(60); });
  addEventListener('keydown', function (e) { if (e.key === 'Escape' && !m.hidden) close(0); });

  var timer = setTimeout(open, 18000);
  function onScroll() {
    var h = document.documentElement.scrollHeight - innerHeight;
    if (h > 200 && (pageYOffset / h) > 0.45) { clearTimeout(timer); removeEventListener('scroll', onScroll); open(); }
  }
  addEventListener('scroll', onScroll, { passive: true });
})();

/* holiday season: a subtle Santa hat on the header logo (see modern.css .xmas) */
(function () {
  var d = new Date(), m = d.getMonth(), day = d.getDate();
  if (m === 11 || (m === 0 && day <= 6)) document.documentElement.classList.add('xmas');
})();

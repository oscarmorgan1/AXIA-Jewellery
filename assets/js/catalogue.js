/* ============================================================
   AXIA, catalogue loader
   Loads the live product catalogue ("products" and "collections", edited
   in the admin portal at /admin) from the server, GET /api/catalogue
   (server/catalogue.js), into
   window.AXIA_PRODUCTS and window.AXIA_COLLECTIONS, then runs the
   page's scripts. Also loads the site settings edited in the portal
   (the launch countdown, from site/countdown, and whether the shop is
   open, from site/shop) into window.AXIA_SITE,
   with window.AXIA_CD.run() to drive the countdown on any page, and
   provides window.AXIA_DB.signup() for the waitlist forms (saved by the
   server, /api/signup). Counts unique daily visitors (see trackVisit).

   Page scripts that read the catalogue are marked
   <script type="text/axia-deferred"> and run here, in document order,
   once the catalogue is ready, so they behave exactly as they did when
   products.js was a plain synchronous include.

   Firestore's products/ is admins only, so browsers never read it: the
   server sends live pieces in full and Coming soon pieces as teasers
   (server/public-catalogue.js). If the server can't be reached,
   assets/data/products.js (the same public view, refreshed with
   `npm run export:products`) is used instead.

   Source override for testing: ?catalogue=static
   ============================================================ */
(function () {
  'use strict';
  var FALLBACK = 'assets/data/products.js?v=20261108a';
  var CACHE_KEY = 'axia_catalogue_v6', CACHE_TTL = 60 * 1000, TIMEOUT = 9000;

  /* ?catalogue=static forces the bundled snapshot; anything else asks the server. */
  var source = new URLSearchParams(location.search).get('catalogue') === 'static' ? 'static' : 'live';

  /* Shop tabs used if the collections can't be loaded (matches the seed). */
  var DEFAULT_COLLECTIONS = [
    { slug: 'sets', name: 'Sets', intro: 'Matched pieces, bought together for less.', showInShop: true, sort: 10 },
    { slug: 'cuban', name: 'The Cuban', tab: 'Cuban', intro: 'The foundation of AXIA. Hand-set, made to be worn every day.', showInShop: true, sort: 20 },
    { slug: 'tennis', name: 'Tennis', intro: 'Clean lines, wall to wall brilliance. Hand-set in 925 silver.', showInShop: true, sort: 30 },
    { slug: 'pendants', name: 'Pendants', intro: 'The cross, on its own or on a chain.', showInShop: true, sort: 40 },
    { slug: 'titans', name: 'The Titans', intro: '18mm. The apex of AXIA.', showInShop: false, sort: 50 }
  ];

  /* Countdown used until the portal's settings load, or if they can't be
     (mode: 'timer' counts down to target, 'text' shows text, 'off' hides it). */
  var DEFAULT_COUNTDOWN = { mode: 'text', label: 'The First Drop', text: 'Dropping soon', target: '2026-11-20T19:00:00+11:00', endedText: 'Out now' };

  /* One request for everything public: the catalogue (live pieces in full,
     Coming soon pieces as teasers), the collections and the site settings.
     Shared by the catalogue, the site videos and the review videos below. */
  var apiCall = null;
  function fetchApi() {
    if (apiCall) return apiCall;
    var ctrl = 'AbortController' in window ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, TIMEOUT);
    apiCall = fetch('/api/catalogue', { signal: ctrl ? ctrl.signal : undefined, credentials: 'same-origin' }).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw new Error('Catalogue ' + r.status);
      return r.json();
    }, function (e) { clearTimeout(timer); throw e; });
    apiCall.catch(function () { apiCall = null; });
    return apiCall;
  }
  function siteDoc(name) {
    return fetchApi().then(function (j) { return (j.site && j.site[name]) || null; });
  }

  function tidy(list) {
    return list.filter(function (p) { return p && p.id && !p.archived; })
      .map(function (p) { delete p.sort; delete p.archived; delete p.updatedAt; return p; });
  }

  function fetchCatalogue() {
    return fetchApi().then(function (j) {
      var list = tidy(j.products || []);
      if (!list.length) throw new Error('Catalogue is empty');
      var s = j.site || {};
      return { p: list, c: tidyCollections(j.collections), s: { countdown: s.countdown || null, shop: s.shop || null, discount: s.discount || null, promotions: Array.isArray(s.promotions) ? s.promotions : null, giveaway: s.giveaway || null }, m: j.merged || {} };
    });
  }

  function tidyCollections(list) {
    list = (list || []).filter(function (c) { return c && c.slug && c.name; });
    if (!list.length) return DEFAULT_COLLECTIONS.slice();
    return list.sort(function (a, b) { return (a.sort || 0) - (b.sort || 0); })
      .map(function (c) { delete c.updatedAt; return c; });
  }

  function loadFallback() {
    return new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = FALLBACK;
      s.onload = s.onerror = function () { resolve({ p: window.AXIA_PRODUCTS || [], c: DEFAULT_COLLECTIONS.slice(), s: {} }); };
      document.head.appendChild(s);
    });
  }

  function readCache() {
    try {
      var c = JSON.parse(sessionStorage.getItem(CACHE_KEY));
      if (c && c.src === source && Date.now() - c.t < CACHE_TTL && Array.isArray(c.p) && Array.isArray(c.c)) return { p: c.p, c: c.c, s: c.s || {}, m: c.m || {} };
    } catch (e) {}
    return null;
  }
  function writeCache(d) { try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), src: source, p: d.p, c: d.c, s: d.s, m: d.m })); } catch (e) {} }

  try { sessionStorage.removeItem('axia_catalogue_v4'); } catch (e) {} /* the old full copy, before Coming soon pieces became teasers */
  var cached = source === 'static' ? null : readCache();
  var catalogue = cached ? Promise.resolve(cached)
    : source === 'static' ? loadFallback()
    : fetchCatalogue().then(function (p) { writeCache(p); return p; }, function (e) {
        if (window.console) console.warn('[AXIA] Live catalogue unavailable, using the bundled snapshot.', e);
        return loadFallback();
      });

  var domReady = document.readyState === 'loading'
    ? new Promise(function (r) { document.addEventListener('DOMContentLoaded', r, { once: true }); })
    : Promise.resolve();

  /* Re-create each deferred <script> so the browser executes it, one at a time, in order. */
  function runDeferred() {
    var list = Array.prototype.slice.call(document.querySelectorAll('script[type="text/axia-deferred"]'));
    return list.reduce(function (chain, old) {
      return chain.then(function () {
        return new Promise(function (resolve) {
          var s = document.createElement('script');
          for (var i = 0; i < old.attributes.length; i++) {
            var a = old.attributes[i]; if (a.name !== 'type' && a.name !== 'nonce') s.setAttribute(a.name, a.value);
          }
          /* the page's CSP only runs scripts carrying its nonce (server/csp.js); the
             attribute reads empty once parsed, the property still holds it */
          if (old.nonce) s.nonce = old.nonce;
          if (old.src) { s.async = false; s.onload = s.onerror = function () { resolve(); }; }
          else s.textContent = old.textContent;
          old.parentNode.replaceChild(s, old);
          if (!old.src) resolve();
        });
      });
    }, Promise.resolve());
  }

  /* ---- Public forms: sign-ups, support messages and visits all go through
     the server (/api/...), which rate limits them; Firestore is closed to
     public writes. ---- */
  function randomId() {
    var a = new Uint8Array(15), abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', out = '';
    (window.crypto || window.msCrypto).getRandomValues(a);
    for (var i = 0; i < a.length; i++) out += abc[a[i] % abc.length];
    return out + Date.now().toString(36);
  }
  /* ---- Web-sized photos ----
     AXIA_IMG(src, sizes) returns the src/srcset/sizes attributes for an <img>.
     Site photos (assets/img/....jpg) get their 600px and 1200px WebP versions
     (made by `npm run images`); anything else, such as photos uploaded in the
     portal, is used as it is. */
  var CARD_SIZES = '(max-width: 760px) 50vw, 33vw';
  function imgBase(src) {
    var m = /^(\/?assets\/img\/[^?#"]+)\.(jpe?g|png)$/i.exec(String(src || ''));
    return m && !/logo/i.test(m[1]) ? m[1] : null;
  }
  window.AXIA_IMG = function (src, sizes) {
    var q = function (v) { return String(v || '').replace(/"/g, '&quot;'); };
    var b = imgBase(src);
    if (!b) return 'src="' + q(src) + '"';
    b = q(b);
    return 'src="' + b + '-1200.webp" srcset="' + b + '-600.webp 600w, ' + b + '-1200.webp 1200w" sizes="' + (sizes || CARD_SIZES) + '"';
  };
  /* The URL of one size (600 or 1200), e.g. for preloading. */
  window.AXIA_IMG.url = function (src, w) { var b = imgBase(src); return b ? b + '-' + (w || 1200) + '.webp' : src; };
  /* Swaps the photo on an existing <img> (srcset wins over src, so both change). */
  window.AXIA_IMG.set = function (img, src, sizes) {
    var b = imgBase(src);
    if (!b) { img.removeAttribute('srcset'); img.src = src; return; }
    img.sizes = sizes || img.getAttribute('sizes') || CARD_SIZES;
    img.srcset = b + '-600.webp 600w, ' + b + '-1200.webp 1200w';
    img.src = b + '-1200.webp';
  };

  window.AXIA_DB = {
    /* Waitlist sign-up through the server, which saves it and sends the
       welcome email with the first-order code. */
    signup: function (data) {
      return fetch('/api/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
        .then(function (r) {
          if (r.ok) {
            /* Meta Pixel Lead (assets/js/analytics.js: only sent if analytics is on). Which form
               and piece, never the name, email or phone. */
            (window.axiaPx = window.axiaPx || []).push(['Lead', { content_category: data.source === 'giveaway' ? 'giveaway' : 'waitlist', content_ids: data.productId ? [String(data.productId)] : [], content_name: String(data.productName || '') }]);
            return true;
          }
          return r.json().catch(function () { return {}; }).then(function (j) { throw new Error(j.error || 'Sign-up failed (' + r.status + ')'); });
        });
    }
  };

  /* ---- Site videos (Admin > Website > Videos) ----
     <video data-media="landing" data-src="..." data-src-mobile="..."> starts with no
     src, so nothing downloads until we know which file to use: the site film set
     in the portal (site/media.store, shown on every page) or the built-in one, the 720p version on phones or data
     saver, and only once the video is near the screen. */
  (function () {
    var MEDIA_KEY = 'axia_media_v1';
    function settings() {
      try { var c = JSON.parse(sessionStorage.getItem(MEDIA_KEY)); if (c && Date.now() - c.t < CACHE_TTL) return Promise.resolve(c.m); } catch (e) {}
      return siteDoc('media').then(function (m) {
        try { sessionStorage.setItem(MEDIA_KEY, JSON.stringify({ t: Date.now(), m: m || {} })); } catch (e) {}
        return m || {};
      }, function () { return {}; });
    }
    function small() {
      var c = navigator.connection || {};
      return (window.matchMedia && matchMedia('(max-width: 760px)').matches) || c.saveData || /(^|-)2g$/.test(c.effectiveType || '');
    }
    function start(v, m) {
      var set = m && ((m.store && m.store.src) ? m.store : m[v.getAttribute('data-media')]);
      var src = set && set.src ? (small() && set.mobileSrc ? set.mobileSrc : set.src)
        : (small() && v.getAttribute('data-src-mobile')) || v.getAttribute('data-src');
      if (set && set.poster) v.poster = set.poster;
      if (!src || v.getAttribute('src') === src) return;
      v.preload = 'auto';
      v.src = src;
      if (v.autoplay) { var pl = v.play(); if (pl && pl.catch) pl.catch(function () {}); }
    }
    function run() {
      var vids = [].slice.call(document.querySelectorAll('video[data-media]'));
      if (!vids.length) return;
      settings().then(function (m) {
        vids.forEach(function (v) {
          if (!('IntersectionObserver' in window)) return start(v, m);
          var io = new IntersectionObserver(function (es) {
            if (es.some(function (e) { return e.isIntersecting; })) { io.disconnect(); start(v, m); }
          }, { rootMargin: '600px 0px' });
          io.observe(v);
        });
      });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
  })();

  /* ---- Review videos (Admin > Reviews) ----
     AXIA_REVIEWS() resolves to the shared list from site/reviews, the same on
     every product page, or null when that list has never been set up (or
     can't be reached), so the page can fall back to the product's own clips. */
  window.AXIA_REVIEWS = function () {
    var KEY = 'axia_reviews_v1';
    try { var c = JSON.parse(sessionStorage.getItem(KEY)); if (c && Date.now() - c.t < CACHE_TTL) return Promise.resolve(c.v); } catch (e) {}
    return siteDoc('reviews').then(function (d) {
      var v = d ? (Array.isArray(d.videos) ? d.videos : []) : null;
      try { sessionStorage.setItem(KEY, JSON.stringify({ t: Date.now(), v: v })); } catch (e) {}
      return v;
    }, function () { return null; });
  };

  /* ---- Launch countdown (Admin > Settings > Countdown) ----
     AXIA_CD.run(cb) calls cb(state) straight away and, for a running timer,
     every second after. state.mode is 'timer' (with d, h, m, s as two-digit
     strings), 'text' (show state.text), or 'off' (hide the countdown).
     When a timer reaches zero it switches to 'text' with the "ended" text. */
  function countdownSettings() {
    var c = (window.AXIA_SITE && window.AXIA_SITE.countdown) || {}, out = {};
    for (var k in DEFAULT_COUNTDOWN) out[k] = (c[k] !== undefined && c[k] !== null && c[k] !== '') ? c[k] : DEFAULT_COUNTDOWN[k];
    if (c.mode) out.mode = c.mode;
    return out;
  }
  window.AXIA_CD = {
    settings: countdownSettings,
    run: function (cb) {
      var c = countdownSettings(), target = Date.parse(c.target), iv = null;
      var base = { label: c.label, href: 'giveaway' };
      function emit(extra) { var o = {}; for (var k in base) o[k] = base[k]; for (k in extra) o[k] = extra[k]; try { cb(o); } catch (e) { if (window.console) console.error(e); } }
      if (c.mode === 'off') return emit({ mode: 'off' });
      if (c.mode !== 'timer' || isNaN(target)) return emit({ mode: 'text', text: c.text });
      var pad = function (n) { return (n < 10 ? '0' : '') + n; };
      function step() {
        var diff = target - Date.now();
        if (diff <= 0) { if (iv) clearInterval(iv); return emit({ mode: 'text', text: c.endedText, ended: true }); }
        var t = Math.floor(diff / 1000);
        emit({ mode: 'timer', d: pad(Math.floor(t / 86400)), h: pad(Math.floor(t % 86400 / 3600)), m: pad(Math.floor(t % 3600 / 60)), s: pad(t % 60) });
      }
      step();
      if (target - Date.now() > 0) iv = setInterval(step, 1000);
    }
  };

  /* ---- Unique visitors ----
     Each browser gets a random anonymous id (no cookies, nothing personal) and
     is counted once per day (Sydney time) in "visits/{day}_{id}", which only
     admins can read. Skipped for bots, for admins (the portal sets
     axia_no_track on sign-in) and when ?catalogue=static is forced. */
  function trackVisit() {
    try {
      if (source === 'static' || navigator.webdriver || /bot|crawl|spider|slurp|lighthouse|headless|preview/i.test(navigator.userAgent)) return;
      var ls = window.localStorage;
      if (ls.getItem('axia_no_track')) return;
      var day = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Sydney' });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || ls.getItem('axia_vday') === day) return;
      var vid = ls.getItem('axia_vid');
      if (!/^[A-Za-z0-9]{12,32}$/.test(vid || '')) { vid = randomId().slice(0, 20); ls.setItem('axia_vid', vid); }
      ls.setItem('axia_vday', day);
      var ref = '';
      try { var r = document.referrer && new URL(document.referrer); if (r && r.host !== location.host) ref = r.host.replace(/^www\./, '').slice(0, 100); } catch (e) {}
      var w = Math.min(screen.width, screen.height), touch = matchMedia('(pointer: coarse)').matches;
      fetch('/api/visit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: JSON.stringify({
        vid: vid, page: (location.pathname || '/').slice(0, 200), ref: ref,
        device: !touch ? 'desktop' : w < 600 ? 'mobile' : 'tablet'
      }) }).catch(function () {});
    } catch (e) {}
  }
  if ('requestIdleCallback' in window) requestIdleCallback(trackVisit, { timeout: 4000 }); else setTimeout(trackVisit, 1500);


  /* ---- One width of a product sold in several (p.widths), as a card-ready product:
     that width's name, photos, prices and link. AXIA_VIEW(id) also resolves an old
     product id that was merged into another, so pages that list pieces by id keep
     showing the same piece. ---- */
  window.AXIA_WIDTH = function (p, width) {
    if (!p || !width || !Array.isArray(p.widths)) return p;
    var w = null;
    for (var i = 0; i < p.widths.length; i++) if (p.widths[i] && p.widths[i].width === width) w = p.widths[i];
    if (!w) return p;
    var prices = (w.variants || []).map(function (v) { return v.priceAUD; }).filter(function (n) { return n > 0; });
    var imgs = (w.images && w.images.length) ? w.images : (w.image ? [w.image] : p.images);
    var out = {};
    for (var k in p) out[k] = p[k];
    out.width = w.width; out.variants = w.variants || []; out.images = imgs; out.showBoth = false;
    out.fromPriceAUD = prices.length ? Math.min.apply(null, prices) : 0;
    out.singlePrice = prices.length > 0 && prices.every(function (n) { return n === prices[0]; });
    out.hidden = !!(p.hidden || w.hidden);
    out.linkTo = p.linkTo || ('product?id=' + encodeURIComponent(p.id) + '&width=' + encodeURIComponent(w.width));
    delete out.widths; delete out.imagesByColor;
    return out;
  };
  window.AXIA_VIEW = function (id) {
    var P = window.AXIA_PRODUCTS || [], m = (window.AXIA_MERGED || {})[id], i;
    for (i = 0; i < P.length; i++) if (P[i].id === id) return P[i];
    if (!m) return null;
    for (i = 0; i < P.length; i++) if (P[i].id === m.id) return window.AXIA_WIDTH(P[i], m.width);
    return null;
  };

  /* Promotions (admin: Promotions), published in site.promotions while they run (the older
     single store discount, site.discount, arrives as one of them). Each covers every piece,
     some collections or some products, optionally only pieces priced at or under an amount;
     the biggest one covering a piece wins. Prices in the catalogue are never changed: the sale
     price is worked out from the current price, to the whole dollar, exactly as the server does
     at checkout (server/promotions.js, server/variants.js salePrice).
       AXIA_SALE.pct(p, n)          the % off product p at price n (0 when none)
       AXIA_SALE.price(n, p)        price n of product p after its promotion
       AXIA_SALE.html(n, prefix, p) the shown price, the original crossed out during a promotion
     p is a product (or its id). Without it only promotions covering every piece count.
     Bag lines keep the original price. */
  var fmtSale = function (n) { return 'A$' + Number(n).toLocaleString('en-AU'); };
  function salePromos() {
    var s = window.AXIA_SITE || {}, list = Array.isArray(s.promotions) ? s.promotions.slice() : [];
    var d = s.discount;
    // an older server (or a cached catalogue) with only the store discount
    if (!Array.isArray(s.promotions) && d && d.pct > 0) list.push({ id: 'store-discount', name: 'Store discount', pct: d.pct, scope: 'all', endsAt: d.endsAt || '', allowPromos: d.allowPromos !== false });
    var now = Date.now();
    return list.filter(function (x) { return x && x.pct >= 1 && x.pct <= 90 && !(x.endsAt && !(Date.parse(x.endsAt) > now)); });
  }
  function saleFor(p, n) {
    if (typeof p === 'string') p = window.AXIA_VIEW ? window.AXIA_VIEW(p) : null;
    var best = null, list = salePromos();
    for (var i = 0; i < list.length; i++) {
      var x = list[i], ok;
      if (x.maxPriceAUD && n > x.maxPriceAUD) continue;
      if (x.scope === 'all') ok = true;
      else if (!p) ok = false;
      else if (x.scope === 'products') ok = (x.productIds || []).indexOf(p.id) >= 0;
      else if (x.scope === 'collections') ok = (p.coll || []).some(function (c) { return (x.collections || []).indexOf(c) >= 0; });
      if (ok && (!best || x.pct > best.pct)) best = x;
    }
    return best;
  }
  window.AXIA_SALE = {
    promos: salePromos,
    for: saleFor,
    pct: function (p, n) {
      // older calls: AXIA_SALE.pct() with no product
      var x = saleFor(p, n == null ? 0 : n);
      return x ? x.pct : 0;
    },
    price: function (n, p) { var x = saleFor(p, n); return x && n > 0 ? Math.round(n * (100 - x.pct) / 100) : n; },
    html: function (n, prefix, p) {
      prefix = prefix || '';
      var x = n > 0 && saleFor(p, n);
      if (!x) return prefix + fmtSale(n);
      return prefix + '<s class="price-was">' + fmtSale(n) + '</s> <span class="price-now">' + fmtSale(Math.round(n * (100 - x.pct) / 100)) + '</span>';
    },
  };

  /* Promotion banners and the giveaway countdown (assets/js/promo.js), fetched only when
     there's something to show: a running promotion with a banner, or a giveaway end date. */
  function loadPromo() {
    try {
      var s = window.AXIA_SITE || {}, g = s.giveaway;
      var want = window.AXIA_SALE.promos().some(function (p) { return p.banner && (p.banner.show || p.banner.strip); })
        || (g && g.endsAt && document.querySelector('[data-giveaway-slot], .fdbar'));
      if (!want || document.querySelector('script[data-promo]')) return;
      var v = '20261122d', l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = 'assets/css/promo.css?v=' + v;
      document.head.appendChild(l);
      var sc = document.createElement('script');
      sc.src = 'assets/js/promo.js?v=' + v; sc.async = true; sc.setAttribute('data-promo', '');
      document.head.appendChild(sc);
    } catch (e) {}
  }

  /* Product types ("Type" in the portal). Chains, bracelets and pendants
     were the only ones at first; rings, earrings and any type the admin
     types in work the same way. AXIA_TYPE(p) gives the label shoppers see
     and what to call its sizes. */
  var TYPES = {
    chain: { label: 'Chain', size: 'Length', sizes: 'Available lengths' },
    bracelet: { label: 'Bracelet', size: 'Length', sizes: 'Available lengths' },
    pendant: { label: 'Pendant', size: 'Length', sizes: 'Available lengths' },
    necklace: { label: 'Necklace', size: 'Length', sizes: 'Available lengths' },
    ring: { label: 'Ring', size: 'Ring size', sizes: 'Available sizes' },
    earrings: { label: 'Earrings', size: 'Size', sizes: 'Available sizes' }
  };
  window.AXIA_TYPE = function (p) {
    var key = String((p && p.cat) || 'chain').trim().toLowerCase();
    if (key === 'earring') key = 'earrings';
    if (key === 'rings') key = 'ring';
    var t = TYPES[key];
    if (t) return { key: key, label: t.label, size: t.size, sizes: t.sizes, known: true };
    var label = key.replace(/[-_]+/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
    return { key: key, label: label, size: 'Size', sizes: 'Available sizes', known: false };
  };
  /* Link for a collection: The Cuban and The Titans have their own pages. */
  window.AXIA_COLL_HREF = function (c) {
    if (c.slug === 'cuban') return 'cuban';
    if (c.slug === 'titans') return 'titans';
    return 'collection?cat=' + encodeURIComponent(c.slug);
  };

  window.AXIA_SOURCE = source;
  window.AXIA_READY = Promise.all([catalogue, domReady]).then(function (r) {
    window.AXIA_PRODUCTS = r[0].p;
    window.AXIA_COLLECTIONS = r[0].c;
    window.AXIA_SITE = r[0].s || {};
    /* old product ids merged into another: { oldId: { id, width } } (product page, bag links) */
    window.AXIA_MERGED = r[0].m || {};
    return runDeferred();
  }).then(function () {
    loadPromo();
    document.dispatchEvent(new CustomEvent('axia:catalogue', { detail: { products: window.AXIA_PRODUCTS, collections: window.AXIA_COLLECTIONS, source: source } }));
    return window.AXIA_PRODUCTS;
  });
})();

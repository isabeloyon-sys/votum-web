/* ==========================================================================
   VOTUM STORE & SPORT — Storefront Application (Zero-Dependency ES6)
   Handles 212-SKU catalog, Google Sheets live sync, local admin overrides,
   filters, quick-size add, Ticket-Promedio cross-sell & WhatsApp checkout.
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_CART = 'votum_bag_v1';
  const STORAGE_OVERRIDE = 'votum_catalog_override_v1';
  const STORAGE_SHEETS_URL = 'votum_sheets_csv_url';
  const STORAGE_PRICING = 'votum_pricing_config_v4';
  const STORAGE_LIVE_FX = 'votum_live_fx_v1';
  const SESSION_SHEET = 'votum_boutique_sheet_v1';
  const SESSION_RESERVE_EXP = 'votum_cart_reserve_exp_v1';
  const PUBLIC_SITE_BASE = 'https://votumstore.com';
  const PAGE_SIZE = 24;

  const FINA_BESTSELLERS = new Set([
    'VTM-0061', 'VTM-0054', 'VTM-0065', 'VTM-0018', 'VTM-0047', 'VTM-0040', 'VTM-0055'
  ]);

  const DEFAULT_PRICING = {
    euro_bcv_rate: 1012.83,
    cop_rate: 3500,
    pago_movil_factor_pct: 10.0,
    cashea_extra_pct: 5.0,
    iva_pct: 16.0,
    auto_live_fx: true,
    auto_fx_feed_url: 'https://isabeloyon-sys.github.io/votum-web/data/live_fx.json',
    auto_fx_start_hour_vet: 8,
    auto_fx_end_hour_vet: 20,
    fx_cache_minutes: 60,
    auto_fx_cushion_pct: 0.0,
    pm_cushion_pct: 0.0,
    pm_min_floor_pct: 5.0,
    pm_max_cap_pct: 35.0,
    cashea_follows_live_fx: false,
    divisas_methods: ['Efectivo USD', 'Zelle', 'Zinli', 'Binance', 'Mercantil Panamá', 'Bancolombia']
  };

  const state = {
    catalog: null,
    brand: null,
    categories: [],
    products: [],
    filtered: [],
    pricing: { ...DEFAULT_PRICING },
    hasLocalCopOverride: false,
    liveFx: null,
    activeCategory: 'all',
    activeSize: 'ALL',
    searchQuery: '',
    sortBy: 'featured',
    visibleCount: PAGE_SIZE,
    cart: [],
    delivery: 'pickup',
    paymentMode: 'divisas',
    giftWrap: false,
    modalProduct: null,
    modalSize: null,
    modalImages: [],
    modalImgIdx: 0,
    toastTimer: null,
    reserveInterval: null,
    spTimeout: null,
    spHideTimeout: null,
    spIndex: 0,
    spShownCount: 0,
    spDismissed: false,
    spCurrentSku: null,
    clarityLoaded: false,
    pageLoadedAt: Date.now()
  };

  /* -------------------- Microsoft Clarity Heatmap & CRO Telemetry (Zaraz-Safe + Remote Fallback) -------------------- */
  const initClarity = (projectId) => {
    // Skip double-init if Clarity is already injected (e.g. via Cloudflare Zaraz or prior tag)
    if (window.clarity && typeof window.clarity === 'function') {
      state.clarityLoaded = true;
      return true;
    }
    if (document.querySelector('script[src*="clarity.ms/tag/"]')) {
      state.clarityLoaded = true;
      return true;
    }
    const cleanId = String(projectId || '').trim();
    if (state.clarityLoaded || !/^[a-z0-9]{6,20}$/i.test(cleanId)) return false;
    state.clarityLoaded = true;
    try {
      (function (c, l, a, r, i, t, y) {
        c[a] = c[a] || function () { (c[a].q = c[a].q || []).push(arguments); };
        t = l.createElement(r);
        t.async = 1;
        t.src = 'https://www.clarity.ms/tag/' + i;
        y = l.getElementsByTagName(r)[0];
        if (y && y.parentNode) y.parentNode.insertBefore(t, y);
        else l.head.appendChild(t);
      })(window, document, 'clarity', 'script', cleanId);
      return true;
    } catch {
      return false;
    }
  };

  const trackClarity = (eventName, tagKey = null, tagVal = null) => {
    if (!window.clarity || typeof window.clarity !== 'function') return;
    try {
      window.clarity('set', 'votum_store', 'votumstore.com');
      if (tagKey && tagVal != null) window.clarity('set', 'votum_' + String(tagKey), String(tagVal));
      if (eventName) window.clarity('event', 'votum_' + String(eventName));
    } catch { /* ignore telemetry errors */ }
  };

  /* -------------------- First-Party Micro-Batch Telemetry (Zero-Cookie, Remote Activation via live_fx.json) -------------------- */
  let telemetryEndpoint = '';
  let telemetryQueue = [];
  let telemetryLifecycleBound = false;
  let searchTrackTimer = null;

  const setTelemetryEndpoint = (rawUrl) => {
    const clean = String(rawUrl || '').trim().replace(/\/+$/, '');
    if (!/^https:\/\/[a-z0-9.-]+/i.test(clean)) return;
    telemetryEndpoint = clean.endsWith('/e') ? clean : `${clean}/e`;
    if (!telemetryLifecycleBound) {
      telemetryLifecycleBound = true;
      setInterval(() => flushTelemetry(), 15000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushTelemetry();
      });
      window.addEventListener('pagehide', () => flushTelemetry());
    }
  };

  const flushTelemetry = () => {
    if (!telemetryEndpoint || !telemetryQueue.length) return;
    const batch = telemetryQueue.splice(0, 30);
    const body = JSON.stringify({ events: batch });
    try {
      if (navigator.sendBeacon) {
        const blob = new Blob([body], { type: 'text/plain;charset=UTF-8' });
        if (navigator.sendBeacon(telemetryEndpoint, blob)) return;
      }
      fetch(telemetryEndpoint, { method: 'POST', body, keepalive: true, mode: 'cors' }).catch(() => {});
    } catch { /* never break UX */ }
  };

  const trackEvent = (event, data = {}, immediate = false) => {
    if (!event) return;
    try {
      if (telemetryQueue.length >= 30) telemetryQueue.shift();
      telemetryQueue.push({ event, ...data });
      if (immediate) flushTelemetry();
    } catch { /* ignore */ }
  };

  /* -------------------- Utilities -------------------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const esc = (str) => String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  const norm = (str) => String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

  const fmtUSD = (n) => `$${round2(n).toFixed(2)}`;

  const fmtVENum = (n) => {
    const fixed = round2(n).toFixed(2);
    const [intPart, decPart] = fixed.split('.');
    return `${intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${decPart}`;
  };

  const fmtBs = (n) => `Bs. ${fmtVENum(n)}`;

  const fmtRef = (n) => `Ref. ${fmtVENum(n)}`;

  const fmtCOPInt = (n) => Math.round(Number(n || 0)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  const fmtCOP = (n) => `$${fmtCOPInt(n)} COP`;

  const getActiveCopRate = () => {
    if (state.hasLocalCopOverride && Number(state.pricing?.cop_rate) > 0) {
      return Number(state.pricing.cop_rate);
    }
    if (state.liveFx && Number(state.liveFx.cop_rate) > 0) {
      return Number(state.liveFx.cop_rate);
    }
    if (Number(state.pricing?.cop_rate) > 0) {
      return Number(state.pricing.cop_rate);
    }
    return DEFAULT_PRICING.cop_rate;
  };

  const getProductImages = (p) => {
    const raw = (Array.isArray(p?.images) && p.images.length)
      ? p.images
      : (p?.image ? [p.image] : []);
    const out = [];
    for (const u of raw) {
      const s = String(u || '').trim();
      if (s && !out.includes(s)) out.push(s);
      if (out.length >= 3) break;
    }
    return out;
  };

  const getProductPrimaryImage = (p) => getProductImages(p)[0] || p?.image || 'assets/brand/hero-8.webp';

  const getProductCode = (p) => {
    if (p && p.sku) return String(p.sku).trim();
    const num = Number(p?.id || 0);
    return `VTM-${String(num).padStart(4, '0')}`;
  };

  const getProductShareUrl = (p) => `${PUBLIC_SITE_BASE}/p/${encodeURIComponent(getProductCode(p))}.html`;

  const findProductByRef = (ref) => {
    if (ref === null || ref === undefined) return null;
    const raw = String(ref).trim();
    if (!raw) return null;
    const upper = raw.toUpperCase();
    const lower = raw.toLowerCase();
    return state.products.find((x) =>
      String(x.sku || '').toUpperCase() === upper ||
      String(x.id) === raw ||
      String(x.slug || '').toLowerCase() === lower
    ) || null;
  };

  const getVariantColor = (v) => {
    const raw = String(v?.color || v?.color_name || '').trim();
    return /^(único|unico|estándar|estandar|varios|surtido|n\/a|-)$/i.test(raw) ? '' : raw;
  };

  const getVariantLabel = (v) => {
    if (v?.label && String(v.label).trim()) return String(v.label).trim();
    const color = getVariantColor(v);
    const size = String(v?.size || '').trim();
    const isUnica = !size || /^(única|unica)$/i.test(size);
    if (color && !isUnica) return `${color} · Talla ${size}`;
    if (color) return color;
    if (!isUnica) return `Talla ${size}`;
    return 'Talla Única';
  };

  const getAvailableVariants = (p) => {
    if (!p || !Array.isArray(p.variants) || !p.variants.length) return [];
    const inStock = p.variants.filter((v) => v && (v.stock == null || Number(v.stock) > 0));
    return inStock.length ? inStock : p.variants.filter(Boolean);
  };

  const getAvailabilitySummary = (p) => {
    if (p?.availability_summary && String(p.availability_summary).trim()) {
      return String(p.availability_summary).trim();
    }
    const vars = getAvailableVariants(p);
    if (!vars.length) {
      const sz = (p?.sizes || []).filter(Boolean);
      if (!sz.length) return '';
      return sz.length === 1 && /^(única|unica)$/i.test(sz[0]) ? 'Talla Única' : `Tallas: ${sz.join(', ')}`;
    }
    const byColor = new Map();
    let hasColor = false;
    vars.forEach((v) => {
      const col = getVariantColor(v);
      const sz = String(v?.size || '').trim();
      if (col) hasColor = true;
      const key = col || '__SIZE__';
      if (!byColor.has(key)) byColor.set(key, []);
      if (sz && !byColor.get(key).includes(sz)) byColor.get(key).push(sz);
    });
    if (!hasColor) {
      const allSz = byColor.get('__SIZE__') || [];
      if (!allSz.length) return '';
      return allSz.length === 1 && /^(única|unica)$/i.test(allSz[0]) ? 'Talla Única' : `Tallas: ${allSz.join(', ')}`;
    }
    const parts = [];
    for (const [col, szList] of byColor.entries()) {
      if (col === '__SIZE__') continue;
      const cleanSz = szList.filter((s) => !/^(única|unica)$/i.test(s));
      if (!cleanSz.length) parts.push(col);
      else if (cleanSz.length === 1) parts.push(`${col} talla ${cleanSz[0]}`);
      else parts.push(`${col}: ${cleanSz.join(', ')}`);
    }
    return parts.join(' · ');
  };

  const getDefaultVariantLabel = (p) => {
    const vars = getAvailableVariants(p);
    if (vars.length) return getVariantLabel(vars[0]);
    return (p?.sizes && p.sizes[0]) || 'Única';
  };

  const isDescriptiveVariant = (label) => {
    const s = String(label || '');
    return s.includes('·') || /\btalla\b/i.test(s) || s.includes(' - ');
  };

  const formatBagVariantMeta = (label) => {
    const clean = String(label || 'Única').trim();
    return isDescriptiveVariant(clean) ? clean : `Talla: ${clean}`;
  };

  const buildSingleProductWaUrl = (p, sizeOrVariant) => {
    const waNum = state.brand?.contacts?.whatsapp_primary || '584221755223';
    const title = formatDisplayTitle(p.name);
    const cleanVar = String(sizeOrVariant || getDefaultVariantLabel(p)).trim();
    const spec = isDescriptiveVariant(cleanVar) ? `— ${cleanVar}` : `en talla ${cleanVar}`;
    const msg = `Hola Votum, quisiera consultar disponibilidad de *${title}* ${spec} (${fmtUSD(p.price_usd)} Divisas):\n${getProductShareUrl(p)}`;
    return `https://wa.me/${waNum}?text=${encodeURIComponent(msg)}`;
  };

  const computeFinaCasheaUnit = (unitDivisas, liveProd, pmPct, casheaExtraPct, ivaPct) => {
    const ivaMult = 1 + ivaPct / 100;
    const isStandardParams =
      Math.abs(pmPct - 10) < 0.001 &&
      Math.abs(casheaExtraPct - 5) < 0.001 &&
      Math.abs(ivaPct - 16) < 0.001;

    const tarifarioRow = state.pricing?.tarifario_fina?.[String(Math.round(unitDivisas))];
    let casheaUsd;
    let finaBase;

    if (isStandardParams && liveProd && liveProd.cashea_usd != null && Number(liveProd.cashea_usd) > 0) {
      casheaUsd = Number(liveProd.cashea_usd);
      finaBase = (liveProd.cashea_base_usd != null && Number(liveProd.cashea_base_usd) > 0)
        ? Number(liveProd.cashea_base_usd)
        : round2(casheaUsd / ivaMult);
    } else if (isStandardParams && tarifarioRow && Number(tarifarioRow.total_iva) > 0) {
      casheaUsd = Number(tarifarioRow.total_iva);
      finaBase = Number(tarifarioRow.subtotal_fina || round2(casheaUsd / ivaMult));
    } else {
      casheaUsd = Math.round(unitDivisas * (1 + pmPct / 100) * (1 + casheaExtraPct / 100) * ivaMult);
      finaBase = round2(casheaUsd / ivaMult);
    }

    // Exact FINA billing basis: preserves 57.76 * 1.16 * 1012.83 = Bs. 67.861,23 ($50) & 40.00 * 1012.83 = Bs. 40.513,20 ($30)
    const casheaBsBasis = Math.max(casheaUsd, finaBase * ivaMult);
    return { casheaUsd, finaBase, casheaBsBasis };
  };

  const clampNum = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const getVetClock = () => {
    const now = new Date();
    const vetHour = (now.getUTCHours() + 20) % 24;
    const vetDate = new Date(now.getTime() - 4 * 3600 * 1000);
    const ymdh = vetDate.toISOString().slice(0, 13).replace(/[-T]/g, '');
    return { vetHour, ymdh };
  };

  const computeEffectiveLivePmPct = (rawPct, alreadyIncludesCushion = false) => {
    const cushion = alreadyIncludesCushion
      ? 0
      : Number(state.pricing?.auto_fx_cushion_pct ?? state.pricing?.pm_cushion_pct ?? 0);
    const floorPct = Number(state.pricing?.pm_min_floor_pct ?? DEFAULT_PRICING.pm_min_floor_pct);
    const capPct = Number(state.pricing?.pm_max_cap_pct ?? DEFAULT_PRICING.pm_max_cap_pct);
    const roundedInt = Math.floor(Number(rawPct || 0) + cushion + 0.5);
    return clampNum(roundedInt, floorPct, capPct);
  };

  const refreshLiveFxIfNeeded = async () => {
    if (state.pricing?.auto_live_fx === false) {
      state.liveFx = null;
      return;
    }

    const ttlMs = Math.max(5, Number(state.pricing?.fx_cache_minutes ?? 60)) * 60 * 1000;
    const { vetHour, ymdh } = getVetClock();
    const startH = Number(state.pricing?.auto_fx_start_hour_vet ?? 8);
    const endH = Number(state.pricing?.auto_fx_end_hour_vet ?? 20);
    const inActiveVetWindow = vetHour >= startH && vetHour < endH;

    let cached = null;
    try {
      cached = JSON.parse(localStorage.getItem(STORAGE_LIVE_FX) || 'null');
      if (cached && cached.euro_bcv > 0 && cached.ts && (Date.now() - cached.ts) < ttlMs) {
        const pct = cached.raw_pct != null
          ? computeEffectiveLivePmPct(cached.raw_pct, false)
          : computeEffectiveLivePmPct(cached.live_pm_pct, true);
        state.liveFx = { ...cached, live_pm_pct: pct };
        if (cached.clarity_project_id) initClarity(cached.clarity_project_id);
        if (cached.telemetry_endpoint) setTelemetryEndpoint(cached.telemetry_endpoint);
        if (state.cart.length) renderBag();
        return;
      }
    } catch { cached = null; }

    // 1. Primary automatic hourly cloud feed (updated 8:00 AM - 8:00 PM VET; frozen closing rate overnight)
    const isLocalHost = ['127.0.0.1', 'localhost'].includes(window.location.hostname);
    const remoteFeed = state.pricing?.auto_fx_feed_url || DEFAULT_PRICING.auto_fx_feed_url;
    const feedCandidates = isLocalHost
      ? [`data/live_fx.json?h=${ymdh}`]
      : [remoteFeed ? `${remoteFeed}?h=${ymdh}` : null, `data/live_fx.json?h=${ymdh}`].filter(Boolean);

    for (const feedUrl of feedCandidates) {
      try {
        const res = await fetch(feedUrl, { cache: 'no-store' });
        if (!res.ok) continue;
        const d = await res.json();
        if (d?.clarity_project_id) initClarity(d.clarity_project_id);
        if (d?.telemetry_endpoint) setTelemetryEndpoint(d.telemetry_endpoint);
        const euroBcv = Number(d?.euro_bcv);
        const rawBase = d?.base_pct != null ? Number(d.base_pct) : null;
        const feedPm = Number(d?.pm_pct);
        if (euroBcv > 0 && (rawBase != null || feedPm > 0)) {
          const livePmPct = rawBase != null
            ? computeEffectiveLivePmPct(rawBase, false)
            : computeEffectiveLivePmPct(feedPm, true);
          const payload = {
            euro_bcv: euroBcv,
            cop_rate: Number(d?.cop_rate) > 0 ? Number(d.cop_rate) : undefined,
            clarity_project_id: d?.clarity_project_id || '',
            telemetry_endpoint: d?.telemetry_endpoint || '',
            raw_pct: rawBase != null ? round2(rawBase) : round2(feedPm),
            live_pm_pct: livePmPct,
            updated_vet: d.updated_vet || '',
            mode: d.mode || 'auto-hourly-vet',
            ts: Date.now(),
            updated_at: d.updated_iso || new Date().toISOString()
          };
          state.liveFx = payload;
          try { localStorage.setItem(STORAGE_LIVE_FX, JSON.stringify(payload)); } catch { /* ignore */ }
          if (state.cart.length) renderBag();
          return;
        }
      } catch { /* try next candidate */ }
    }

    // 2. Outside 8:00 AM - 8:00 PM VET: hold frozen last cached rate (or static config) — never overnight P2P noise
    if (!inActiveVetWindow) {
      if (cached && cached.euro_bcv > 0) {
        state.liveFx = {
          ...cached,
          live_pm_pct: cached.raw_pct != null
            ? computeEffectiveLivePmPct(cached.raw_pct, false)
            : computeEffectiveLivePmPct(cached.live_pm_pct, true)
        };
        if (state.cart.length) renderBag();
      }
      return;
    }

    // 3. Fallback ONLY if cloud feed fails AND inside 8:00 AM - 8:00 PM VET
    try {
      const epEur = 'https://ve.dolarapi.com/v1/euros/oficial';
      const epRefA = 'https://criptoya.com/api/binancep2p/usdt/ves/1';
      const epRefB = 'https://ve.dolarapi.com/v1/dolares/' + 'para' + 'lelo';

      const [eurRes, refResA] = await Promise.all([
        fetch(epEur, { cache: 'no-store' }).catch(() => null),
        fetch(epRefA, { cache: 'no-store' }).catch(() => null)
      ]);

      let euroBcv = Number(state.pricing?.euro_bcv_rate || DEFAULT_PRICING.euro_bcv_rate);
      if (eurRes && eurRes.ok) {
        const eurData = await eurRes.json();
        const parsedEur = Number(eurData?.promedio);
        if (parsedEur > 0) euroBcv = parsedEur;
      }

      let marketRef = null;
      if (refResA && refResA.ok) {
        const refDataA = await refResA.json();
        const valA = Number(refDataA?.totalAsk || refDataA?.ask);
        if (valA > 0) marketRef = valA;
      }

      if (!marketRef) {
        const refResB = await fetch(epRefB, { cache: 'no-store' }).catch(() => null);
        if (refResB && refResB.ok) {
          const refDataB = await refResB.json();
          const valB = Number(refDataB?.promedio);
          if (valB > 0) marketRef = valB;
        }
      }

      if (euroBcv > 0 && marketRef > 0) {
        const rawPct = round2(((marketRef / euroBcv) - 1) * 100);
        const livePmPct = computeEffectiveLivePmPct(rawPct, false);
        const payload = {
          euro_bcv: euroBcv,
          raw_pct: rawPct,
          live_pm_pct: livePmPct,
          mode: 'live-cors-fallback',
          ts: Date.now(),
          updated_at: new Date().toISOString()
        };
        state.liveFx = payload;
        try { localStorage.setItem(STORAGE_LIVE_FX, JSON.stringify(payload)); } catch { /* ignore */ }
        if (state.cart.length) renderBag();
      }
    } catch {
      /* Silent fallback to pricing_config.json defaults */
    }
  };

  const calcCartOption3Pricing = (cartItems, shippingCostUsd = 0) => {
    const useLive = state.pricing?.auto_live_fx !== false && Boolean(state.liveFx?.euro_bcv > 0);
    const euroRate = useLive
      ? Number(state.liveFx.euro_bcv)
      : Number(state.pricing?.euro_bcv_rate || DEFAULT_PRICING.euro_bcv_rate);

    const staticPmPct = Number(state.pricing?.pago_movil_factor_pct ?? DEFAULT_PRICING.pago_movil_factor_pct);
    const effectivePmPct = useLive ? Number(state.liveFx.live_pm_pct) : staticPmPct;
    const casheaPmPct = (useLive && Boolean(state.pricing?.cashea_follows_live_fx)) ? effectivePmPct : staticPmPct;
    const casheaExtraPct = Number(state.pricing?.cashea_extra_pct ?? DEFAULT_PRICING.cashea_extra_pct);
    const ivaPct = Number(state.pricing?.iva_pct ?? DEFAULT_PRICING.iva_pct);

    let pmRefExact = 0;
    let casheaRefTotal = 0;
    let casheaBsBasisTotal = 0;

    for (const item of cartItems) {
      const liveProd = findProductByRef(item.sku || item.id) || item;
      const qty = Number(item.qty || 1);
      const unitDivisas = Number(item.price_usd || liveProd.price_usd || 0);

      // Pago Móvil: uses live hourly factor when auto_live_fx is active; falls back cleanly to static
      const isStatic10 = !useLive && Math.abs(effectivePmPct - 10) < 0.001;
      const unitPmRef = (isStatic10 && liveProd.pago_movil_usd != null && Number(liveProd.pago_movil_usd) > 0)
        ? Number(liveProd.pago_movil_usd)
        : round2(unitDivisas * (1 + effectivePmPct / 100));
      pmRefExact += unitPmRef * qty;

      // Cashea: keeps Isabel's 48 official tiers unless cashea_follows_live_fx is explicitly ON
      const u = computeFinaCasheaUnit(unitDivisas, liveProd, casheaPmPct, casheaExtraPct, ivaPct);
      casheaRefTotal += u.casheaUsd * qty;
      casheaBsBasisTotal += u.casheaBsBasis * qty;
    }

    const ship = Number(shippingCostUsd || 0);
    if (ship > 0) {
      pmRefExact += round2(ship * (1 + effectivePmPct / 100));
      const su = computeFinaCasheaUnit(ship, null, casheaPmPct, casheaExtraPct, ivaPct);
      casheaRefTotal += su.casheaUsd;
      casheaBsBasisTotal += su.casheaBsBasis;
    }

    const pmRef = round2(pmRefExact);
    const pmBs = round2(pmRefExact * euroRate);
    const casheaRef = round2(casheaRefTotal);
    const casheaBs = round2(casheaBsBasisTotal * euroRate);

    return {
      euroRate,
      pmRef,
      pmBs,
      casheaRef,
      casheaBs
    };
  };

  /* Curated Zara/Massimo Dutti editorial showcase priority for "Destacadas" */
  const EDITORIAL_PRIORITY = [
    'set-peplum-lino',
    'set-mei',
    'set-indy',
    'vestido-blazer',
    'bandolera-mimbre',
    'set-lauren',
    'enterizo-rhea',
    'set-fiore',
    'piel-de-durazno-l',
    'piel-de-durazno-talla-l-y-xl',
    'vestido-tuli',
    'set-nerina',
    'set-lino',
    'vestido-de-lino',
    'set-cozy',
    'set-drapeado',
    'baguette-multiusos',
    'set-viajero',
    'vestido-siena',
    'set-denim'
  ];
  const EDITORIAL_DEMOTED = new Set([
    'franelas-dama-y-caballero',
    'franelas-dama-y-caballeros',
    'pijama-caballero',
    'porta-lentes',
    'sueter-caballero'
  ]);

  const formatDisplayTitle = (raw) => {
    let s = String(raw || '').replace(/🇺🇸/g, '').replace(/\s+/g, ' ').trim();
    s = s.replace(/\bY Caballeros\b/gi, 'y Caballero');
    s = s.replace(/\b900Ml\b/gi, '900 ml');
    s = s.replace(/\bXl\b/g, 'XL').replace(/\bXs\b/g, 'XS');
    s = s.replace(/,\s*y\b/gi, ' y').replace(/\s+Y\s+/g, ' y ').replace(/\s+De\s+/g, ' de ');
    return s;
  };

  const getEditorialRank = (p) => {
    const slug = String(p.slug || '').toLowerCase();
    const prioIdx = EDITORIAL_PRIORITY.indexOf(slug);
    if (prioIdx !== -1) return prioIdx;
    if (EDITORIAL_DEMOTED.has(slug) || p.category_slug === 'linea-caballero') return 9000 + (p.id || 0);
    if (['conjuntos-sets', 'vestidos-enterizos', 'votum-sport', 'pijamas-homewear', 'bolsos-carteras'].includes(p.category_slug)) {
      return 100 + (p.id || 0);
    }
    return 500 + (p.id || 0);
  };

  const showToast = (msg) => {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2400);
  };

  const getStockCount = (p) => {
    const raw = p?.total_stock ?? p?.stock ?? p?.fina_stock ?? p?.stock_qty;
    return raw == null ? 5 : Number(raw);
  };

  const isAvailable = (p) => {
    if (typeof p.available === 'boolean') return p.available && getStockCount(p) > 0;
    return getStockCount(p) > 0;
  };

  const getScarcityBadge = (p) => {
    if (!isAvailable(p)) return null;
    const stock = getStockCount(p);
    const sku = String(p.sku || '').toUpperCase();
    if (stock === 1) return { cls: 'is-urgent', text: 'Última disponible' };
    if (stock === 2 || stock === 3) return { cls: 'is-low', text: `Últimas ${stock} uds` };
    if (FINA_BESTSELLERS.has(sku) && stock > 3) return { cls: 'is-hot', text: 'Más buscada' };
    return null;
  };

  /* Clean category-specific editorial description (replaces repetitive boilerplate) */
  const getEditorialDescription = (p) => {
    const raw = (p.description || '').trim();
    const isBoilerplate = raw.startsWith('Pieza exclusiva de ') || raw.length < 18;
    if (!isBoilerplate) return raw;

    const byCat = {
      'votum-sport': 'Tela deportiva de alta elasticidad y compresión moldeadora (squat-proof). Si dudas entre dos tallas, elige la menor para mayor soporte o la mayor para un ajuste más relajado. Lavar en agua fría sin suavizante.',
      'pijamas-homewear': 'Diseño de calce relajado y tacto ultra suave ideal para el clima venezolano. En satín sugerimos subir una talla si dudas entre dos; en algodón y Piel de Durazno pide tu talla habitual.',
      'conjuntos-sets': 'Conjunto atemporal seleccionado en nuestra boutique de C.C. Mykonos. Silueta versátil ideal para el día a día, viajes o eventos casuales.',
      'jeans-pantalones': 'Corte moderno de caída impecable seleccionado en Votum Store. Si dudas con tu talla de cadera o tiro, medimos la prenda exacta en centímetros por WhatsApp.',
      'vestidos-enterizos': 'Silueta femenina fluida seleccionada en nuestra curaduría de moda atemporal. Disponible para retiro inmediato en C.C. Mykonos o envío nacional.',
      'bolsos-carteras': 'Accesorio de tendencia seleccionado para elevar cualquier outfit diario o de viaje. Disponible con pago en cuotas Cashea o Pago Móvil a tasa BCV.',
      'accesorios-belleza': 'Complemento curado de Votum Store — ideal para completar tu look o armar un detalle de regalo inmediato.',
      'calzado-adidas': 'Calzado seleccionado con disponibilidad verificada en nuestra boutique de San Cristóbal. Consulta tu talla exacta por WhatsApp antes de apartar.'
    };
    return byCat[p.category_slug] || 'Pieza curada de nuestra colección en C.C. Mykonos, San Cristóbal. Consulta medidas exactas con nuestras asesoras por WhatsApp antes de apartar.';
  };

  /* -------------------- CSV Parser for Google Sheets Live Sync -------------------- */
  const parseCSV = (text) => {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      const next = text[i + 1];
      if (inQuotes) {
        if (c === '"' && next === '"') {
          field += '"';
          i++;
        } else if (c === '"') {
          inQuotes = false;
        } else {
          field += c;
        }
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ',') {
        row.push(field.trim());
        field = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && next === '\n') i++;
        row.push(field.trim());
        if (row.some((v) => v !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += c;
      }
    }
    if (field !== '' || row.length > 0) {
      row.push(field.trim());
      if (row.some((v) => v !== '')) rows.push(row);
    }
    return rows;
  };

  const applySheetsCSV = async (baseProducts, categories) => {
    const sheetsUrl = localStorage.getItem(STORAGE_SHEETS_URL) || window.VOTUM_SHEETS_CSV_URL || '';
    if (!sheetsUrl) return baseProducts;

    try {
      const res = await fetch(sheetsUrl, { cache: 'no-store' });
      if (!res.ok) return baseProducts;
      const text = await res.text();
      const rows = parseCSV(text);
      if (rows.length < 2) return baseProducts;

      const headers = rows[0].map((h) => norm(h));
      const idx = (names) => {
        for (const n of names) {
          const i = headers.indexOf(norm(n));
          if (i !== -1) return i;
        }
        return -1;
      };

      const iSku = idx(['sku', 'codigo', 'id']);
      const iName = idx(['nombre', 'name', 'prenda', 'producto']);
      const iPrice = idx(['precio', 'price', 'price_usd', 'precio_usd']);
      const iCat = idx(['categoria', 'category', 'category_slug']);
      const iSizes = idx(['tallas', 'sizes', 'talla']);
      const iAvail = idx(['disponible', 'available', 'estado', 'stock']);
      const iImg = idx(['imagen', 'image', 'foto', 'url_imagen']);
      const iDesc = idx(['descripcion', 'description']);

      const bySku = new Map(baseProducts.map((p) => [String(p.sku || p.id).toUpperCase(), { ...p }]));
      const catBySlug = new Map(categories.map((c) => [c.slug, c]));
      const catByName = new Map(categories.map((c) => [norm(c.name), c]));

      for (let r = 1; r < rows.length; r++) {
        const cols = rows[r];
        const sku = (iSku >= 0 ? cols[iSku] : '').toUpperCase();
        const name = iName >= 0 ? cols[iName] : '';
        if (!sku && !name) continue;

        const existing = sku ? bySku.get(sku) : null;
        const priceVal = iPrice >= 0 ? parseFloat(String(cols[iPrice]).replace(/[^0-9.]/g, '')) : NaN;
        const rawAvail = iAvail >= 0 ? norm(cols[iAvail]) : '';
        const availBool = rawAvail === ''
          ? (existing ? isAvailable(existing) : true)
          : !['no', 'false', '0', 'agotado', 'inactivo'].includes(rawAvail);

        const sizesArr = iSizes >= 0 && cols[iSizes]
          ? cols[iSizes].split(/[,|/;]+/).map((s) => s.trim()).filter(Boolean)
          : (existing ? existing.sizes : ['Única']);

        const rawCat = iCat >= 0 ? cols[iCat] : '';
        const matchedCat = catBySlug.get(norm(rawCat)) || catByName.get(norm(rawCat));

        if (existing) {
          if (name) existing.name = name;
          if (!Number.isNaN(priceVal)) existing.price_usd = priceVal;
          if (sizesArr.length) existing.sizes = sizesArr;
          if (matchedCat) {
            existing.category_slug = matchedCat.slug;
            existing.category_name = matchedCat.name;
            existing.brand_line = matchedCat.brand_line === 'sport' ? 'sport' : 'store';
          }
          if (iImg >= 0 && cols[iImg]) existing.image = cols[iImg];
          if (iDesc >= 0 && cols[iDesc]) existing.description = cols[iDesc];
          existing.available = availBool;
          existing.total_stock = availBool ? Math.max(1, existing.total_stock || 5) : 0;
          bySku.set(sku, existing);
        } else if (name && !Number.isNaN(priceVal)) {
          const newId = 1000 + r;
          const catObj = matchedCat || categories[0];
          const newSku = sku || `VTM-SH-${newId}`;
          bySku.set(newSku, {
            id: newId,
            sku: newSku,
            name,
            slug: norm(name).replace(/[^a-z0-9]+/g, '-'),
            category_id: catObj ? catObj.id : 4,
            category_name: catObj ? catObj.name : 'Moda Femenina',
            category_slug: catObj ? catObj.slug : 'blusas-tops-bodys',
            brand_line: catObj && catObj.brand_line === 'sport' ? 'sport' : 'store',
            price_usd: priceVal,
            compare_price_usd: null,
            currency: 'USD',
            badge: null,
            is_featured: false,
            description: iDesc >= 0 ? cols[iDesc] : '',
            image: (iImg >= 0 && cols[iImg]) ? cols[iImg] : 'assets/brand/hero-8.webp',
            sizes: sizesArr.length ? sizesArr : ['Única'],
            colors: [{ name: 'Único', hex: '#6A493A' }],
            total_stock: availBool ? 10 : 0,
            available: availBool
          });
        }
      }
      return Array.from(bySku.values());
    } catch (err) {
      console.warn('Google Sheets live sync fallback to local catalog:', err);
      return baseProducts;
    }
  };

  /* -------------------- Cart Persistence -------------------- */
  const loadCart = () => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_CART) || '[]');
      if (Array.isArray(saved)) state.cart = saved;
    } catch {
      state.cart = [];
    }
  };

  const saveCart = () => {
    try {
      localStorage.setItem(STORAGE_CART, JSON.stringify(state.cart));
    } catch { /* ignore quota */ }
  };

  const addToCart = (product, size) => {
    if (!product || !isAvailable(product)) {
      showToast('Esta prenda está agotada actualmente');
      return;
    }
    const chosenSize = size || getDefaultVariantLabel(product);
    const key = `${product.id}__${chosenSize}`;
    const existing = state.cart.find((item) => item.key === key);

    if (existing) {
      existing.qty += 1;
    } else {
      state.cart.push({
        key,
        id: product.id,
        sku: product.sku || `VTM-${product.id}`,
        name: product.name,
        category_slug: product.category_slug,
        category_name: product.category_name,
        price_usd: Number(product.price_usd || 0),
        size: chosenSize,
        image: getProductPrimaryImage(product),
        qty: 1
      });
    }

    saveCart();
    renderBag();
    trackClarity('add_to_cart', 'added_sku', `${getProductCode(product)} | ${chosenSize}`);
    trackEvent('add_to_cart', {
      sku: getProductCode(product),
      category: product.category_slug || product.category || '',
      size: chosenSize,
      value_usd: Number(product.price_usd || 0)
    });
    showToast(`Agregado: ${product.name} (${chosenSize})`);
  };

  const updateCartQty = (key, delta) => {
    const idx = state.cart.findIndex((i) => i.key === key);
    if (idx === -1) return;
    state.cart[idx].qty += delta;
    if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
    saveCart();
    renderBag();
  };

  const removeFromCart = (key) => {
    state.cart = state.cart.filter((i) => i.key !== key);
    saveCart();
    renderBag();
  };

  /* -------------------- Filtering & Sorting (8 Clean Separated Categories · Sort Rank) -------------------- */
  const matchesCategory = (p, cat) => {
    if (cat === 'all') return true;
    return p.category_slug === cat || p.category === cat;
  };

  const CATEGORY_VALUE_COPY = {
    all: '<strong>Marca Propia Votum Sport</strong> (control de abdomen y caderas) &middot; <strong>Pijamas</strong> (ideales para regalo, post parto y post operatorio) &middot; <strong>Ropa Casual</strong> importada de Los Ángeles.',
    'votum-sport': '<strong>Marca Propia</strong> — Excelente calidad con control de abdomen y caderas &middot; Comodidad y seguridad para acompañarte en el gym y durante todo tu día.',
    deportivo: 'Excelente calidad con control de abdomen y caderas &middot; Comodidad y seguridad para acompañarte en el gym y durante todo tu día.',
    pijamas: 'Elástica suave tiro alto y tela gentil con tu piel &middot; El regalo perfecto (presentación sin costo) y recomendadas para post parto y post operatorio.',
    casual: 'Moda femenina importada de Los Ángeles &middot; Excelente calidad en jeans, bodies, vestidos, blusas y sets.',
    accesorios: 'Complementos seleccionados para tu entrenamiento y rutina diaria &middot; Presentación de regalo sin costo adicional.',
    bolsos: 'Bolsos y carteras diseñados para acompañarte del gym a la ciudad &middot; Presentación de regalo sin costo adicional.',
    belleza: 'Fragancias y cuidado personal originales listos para obsequiar &middot; Presentación de regalo sin costo adicional.',
    franelas: 'Franelas de algodón suaves y cómodas para el día a día &middot; Presentación de regalo sin costo adicional.'
  };

  const getModalValueNote = (p) => {
    const slug = p.category_slug || p.category || '';
    if (p.brand_own && slug === 'votum-sport') {
      return 'Marca Propia — Control de abdomen y caderas, comodidad y seguridad para el gym y todo tu día.';
    }
    if (slug === 'deportivo') {
      return 'Excelente calidad con control de abdomen y caderas · Comodidad y seguridad para el gym y todo tu día.';
    }
    if (slug === 'pijamas') {
      return 'Elástica suave tiro alto y tela gentil con tu piel · Ideal para regalo, post parto y post operatorio.';
    }
    if (slug === 'casual') {
      return 'Moda femenina importada de Los Ángeles · Excelente calidad en corte, caída y acabado.';
    }
    return '';
  };

  const updateCategoryValueStrip = () => {
    const strip = $('#categoryValueStrip');
    if (!strip) return;
    strip.innerHTML = CATEGORY_VALUE_COPY[state.activeCategory] || CATEGORY_VALUE_COPY.all;
  };

  const applyFilters = (resetPage = true) => {
    if (resetPage) state.visibleCount = PAGE_SIZE;

    const q = norm(state.searchQuery);
    let list = state.products.filter((p) => {
      if (!matchesCategory(p, state.activeCategory)) {
        return false;
      }
      if (state.activeSize !== 'ALL') {
        const targetSz = state.activeSize.toUpperCase();
        const sizeSet = new Set((p.sizes || []).map((s) => String(s || '').trim().toUpperCase()));
        if (Array.isArray(p.variants)) {
          p.variants.forEach((v) => {
            if (v && (v.stock == null || Number(v.stock) > 0) && v.size) {
              sizeSet.add(String(v.size).trim().toUpperCase());
            }
          });
        }
        if (!sizeSet.has(targetSz)) return false;
      }
      if (q) {
        const hay = norm(`${p.name} ${p.category_name} ${p.sku} ${p.description || ''}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    switch (state.sortBy) {
      case 'price-asc':
        list.sort((a, b) => (a.price_usd || 0) - (b.price_usd || 0));
        break;
      case 'price-desc':
        list.sort((a, b) => (b.price_usd || 0) - (a.price_usd || 0));
        break;
      case 'name-asc':
        list.sort((a, b) => String(a.name).localeCompare(String(b.name), 'es'));
        break;
      default:
        list.sort((a, b) => (a.sort_rank ?? 999) - (b.sort_rank ?? 999));
    }

    state.filtered = list;
    updateCategoryValueStrip();
    renderCatalog();
    syncNavActiveState();
  };

  /* -------------------- Rendering: 8 Clean Separated Category Tabs -------------------- */
  const STRATEGIC_TABS = [
    { slug: 'all', name: 'Todo' },
    { slug: 'votum-sport', name: 'Votum Sport' },
    { slug: 'pijamas', name: 'Pijamas' },
    { slug: 'casual', name: 'Ropa Casual' },
    { slug: 'deportivo', name: 'Otros Deportivos' },
    { slug: 'accesorios', name: 'Accesorios' },
    { slug: 'bolsos', name: 'Bolsos y Carteras' },
    { slug: 'belleza', name: 'Fragancias y Belleza' },
    { slug: 'franelas', name: 'Franelas' }
  ];

  const renderCategories = () => {
    const wrap = $('#categoryTabs');
    if (!wrap) return;

    const tabs = STRATEGIC_TABS.map((t) => ({
      slug: t.slug,
      name: t.name,
      count: t.slug === 'all'
        ? state.products.length
        : state.products.filter((p) => matchesCategory(p, t.slug)).length
    })).filter((t) => t.slug === 'all' || t.count > 0);

    wrap.innerHTML = tabs.map((t) => `
      <button type="button" role="tab" aria-selected="${state.activeCategory === t.slug}"
        class="cat-pill ${state.activeCategory === t.slug ? 'is-active' : ''}"
        data-cat="${esc(t.slug)}">
        ${esc(t.name)}<span class="cat-pill-count tnum">${t.count}</span>
      </button>
    `).join('');
  };

  const syncNavActiveState = () => {
    $$('.nav-link[data-nav-filter]').forEach((el) => {
      const target = el.dataset.navFilter;
      el.classList.toggle('is-active', target === state.activeCategory || (target === 'all' && state.activeCategory === 'all'));
    });
    $$('#categoryTabs .cat-pill').forEach((el) => {
      const active = el.dataset.cat === state.activeCategory;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-selected', String(active));
    });
  };

  /* -------------------- Rendering: Ultra-Clean Zara Product Grid -------------------- */
  const buildProductCard = (p, idx = 0) => {
    const avail = isAvailable(p);
    const variants = getAvailableVariants(p);
    const sizes = (p.sizes && p.sizes.length) ? p.sizes : ['Única'];
    const imgs = getProductImages(p);
    const primaryImg = imgs[0] || 'assets/brand/hero-8.webp';
    const hoverImg = imgs.length > 1 ? imgs[1] : null;
    const title = formatDisplayTitle(p.name);
    const imgPriorityAttrs = idx < 4
      ? 'loading="eager" fetchpriority="high" decoding="async"'
      : 'loading="lazy" decoding="async"';

    const isOwn = Boolean(p.brand_own && (p.category_slug === 'votum-sport' || p.category === 'votum-sport'));
    const badgeHtml = !avail
      ? `<span class="product-badge-soldout">Agotado</span>`
      : (isOwn ? `<span class="product-badge-own">Votum Sport</span>` : '');

    const scarcity = getScarcityBadge(p);
    const scarcityHtml = scarcity
      ? `<span class="scarcity-pill ${scarcity.cls}">${esc(scarcity.text)}</span>`
      : '';

    const availSummary = getAvailabilitySummary(p);
    const availSummaryHtml = availSummary
      ? `<p class="product-availability">${esc(availSummary)}</p>`
      : '';

    const hoverImgHtml = hoverImg
      ? `<img src="${esc(hoverImg)}" alt="${esc(title)} — vista 2" class="product-img product-img-hover" loading="lazy" decoding="async" />`
      : '';

    const dotsHtml = imgs.length > 1
      ? `<div class="card-gallery-dots" aria-hidden="true">${imgs.map((_, i) => `<span class="card-gallery-dot ${i === 0 ? 'is-first' : ''}"></span>`).join('')}</div>`
      : '';

    const quickChoices = variants.length
      ? variants.slice(0, 6).map((v) => {
          const col = getVariantColor(v);
          const sz = String(v.size || '').trim();
          const val = getVariantLabel(v);
          const text = col ? (sz && !/^(única|unica)$/i.test(sz) ? `${col} ${sz}` : col) : (sz || val);
          return { val, text };
        })
      : sizes.map((sz) => ({ val: sz, text: sz }));

    const quickSizesHtml = avail ? `
      <div class="quick-add-bar" aria-label="Agregar opción rápida">
        <div class="quick-sizes">
          ${quickChoices.map((ch) => `
            <button type="button" class="quick-size-btn" data-quick-add="${p.id}" data-size="${esc(ch.val)}">${esc(ch.text)}</button>
          `).join('')}
        </div>
      </div>
    ` : '';

    return `
      <article class="product-card ${avail ? '' : 'is-soldout'} ${imgs.length > 1 ? 'has-multi-img' : ''}" data-product-id="${p.id}" data-open-modal="${p.id}">
        <div class="product-media">
          ${badgeHtml}
          <img src="${esc(primaryImg)}" alt="${esc(title)}" class="product-img" ${imgPriorityAttrs} />
          ${hoverImgHtml}
          ${dotsHtml}
          ${quickSizesHtml}
        </div>
        <div class="product-info">
          <h3 class="product-name">${esc(title)}</h3>
          <span class="product-price tnum">${fmtUSD(p.price_usd)}<span class="price-tag-divisas">Divisas</span></span>
          ${availSummaryHtml}
          ${scarcityHtml}
        </div>
      </article>
    `;
  };

  const renderCatalog = () => {
    const grid = $('#productGrid');
    const meta = $('#resultsMeta');
    const progress = $('#catalogProgress');
    if (!grid) return;

    const total = state.filtered.length;
    if (meta) {
      meta.textContent = total === 1 ? '1 prenda' : `${total} prendas`;
    }

    if (total === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <h3>No encontramos prendas con ese filtro</h3>
          <p>Prueba otra talla, categoría o limpia tu búsqueda para explorar las ${state.products.length} piezas disponibles.</p>
          <button type="button" class="btn btn-outline" id="resetFiltersBtn">Ver toda la colección</button>
        </div>
      `;
      if (progress) progress.textContent = '';
      return;
    }

    grid.innerHTML = state.filtered.map((p, idx) => buildProductCard(p, idx)).join('');

    if (progress) {
      progress.textContent = total === 1
        ? '1 prenda en esta selección'
        : `Mostrando todas las ${total} prendas`;
    }
  };

  /* -------------------- Rendering: Slide-Over Bag, 15:00 Timer, Cross-Sell & Sticky Bar -------------------- */
  const syncReservationTimer = () => {
    const bar = $('#cartReserveBar');
    const timerEl = $('#cartReserveTimer');
    if (state.cart.length === 0) {
      if (state.reserveInterval) { clearInterval(state.reserveInterval); state.reserveInterval = null; }
      try { sessionStorage.removeItem(SESSION_RESERVE_EXP); } catch { /* ignore */ }
      if (bar) bar.hidden = true;
      return;
    }

    let expTs = 0;
    try { expTs = Number(sessionStorage.getItem(SESSION_RESERVE_EXP) || 0); } catch { expTs = 0; }
    if (!expTs || expTs < Date.now()) {
      expTs = Date.now() + 15 * 60 * 1000;
      try { sessionStorage.setItem(SESSION_RESERVE_EXP, String(expTs)); } catch { /* ignore */ }
    }

    const paint = () => {
      const leftMs = Math.max(0, expTs - Date.now());
      const totalSec = Math.ceil(leftMs / 1000);
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      if (timerEl) timerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      if (leftMs <= 0 && state.reserveInterval) {
        clearInterval(state.reserveInterval);
        state.reserveInterval = null;
      }
    };

    if (bar) bar.hidden = false;
    paint();
    if (!state.reserveInterval) {
      state.reserveInterval = setInterval(paint, 1000);
    }
  };

  const isAnyOverlayOpen = () => Boolean(
    $('#bagDrawer')?.classList.contains('is-open') ||
    $('#mobileDrawer')?.classList.contains('is-open') ||
    $('#productModal')?.classList.contains('is-open') ||
    !$('#boutiqueSheet')?.hidden
  );

  const syncFloatingBagBar = () => {
    const bar = $('#floatingBagBar');
    const summary = $('#floatingBagSummary');
    if (!bar || !summary) return;
    const totalQty = state.cart.reduce((sum, i) => sum + i.qty, 0);
    const { subtotal } = computeTotals();
    const shouldShow = totalQty > 0 && !isAnyOverlayOpen();
    bar.hidden = !shouldShow;
    if (shouldShow) {
      summary.textContent = `Tu bolsa (${totalQty}) · $${fmtVENum(subtotal)}`;
    }
    $('#socialProofToast')?.classList.toggle('has-floating-bar', shouldShow);
    $('#floatingWaBtn')?.classList.toggle('lifted', shouldShow);
    document.body.classList.toggle('has-sticky-bag', shouldShow);
  };

  const getCrossSellRecommendations = () => {
    if (!state.products.length) return [];
    const inBagIds = new Set(state.cart.map((i) => i.id));
    const inBagSkus = new Set(state.cart.map((i) => String(i.sku || '').toUpperCase()));
    const inBagCats = new Set(state.cart.map((i) => i.category_slug));

    const hasSport = inBagCats.has('votum-sport') || inBagCats.has('deportivo');
    const hasPijama = inBagCats.has('pijamas');

    let skuOrder;
    if (hasSport) {
      skuOrder = ['VTM-0070', 'VTM-0071', 'VTM-0063', 'VTM-0055'];
    } else if (hasPijama) {
      skuOrder = ['VTM-0048', 'VTM-0050', 'VTM-0052', 'VTM-0053', 'VTM-0039', 'VTM-0017', 'VTM-0063'];
    } else {
      skuOrder = ['VTM-0073', 'VTM-0063', 'VTM-0070', 'VTM-0055'];
    }

    const picks = [];
    for (const sku of skuOrder) {
      if (inBagSkus.has(sku)) continue;
      const p = findProductByRef(sku);
      if (p && isAvailable(p) && !inBagIds.has(p.id) && !picks.some((x) => x.id === p.id)) {
        picks.push(p);
        if (picks.length >= 2) break;
      }
    }

    if (picks.length < 2) {
      for (const p of state.products) {
        if (isAvailable(p) && !inBagIds.has(p.id) && !picks.some((x) => x.id === p.id)) {
          picks.push(p);
          if (picks.length >= 2) break;
        }
      }
    }
    return picks;
  };

  const computeTotals = () => {
    const subtotal = state.cart.reduce((sum, i) => sum + i.price_usd * i.qty, 0);

    const shippingLabels = {
      pickup: 'Retiro en Tienda',
      delivery: 'A coordinar según zona',
      nacional: 'Cobro a destino (MRW / Zoom)',
      colombia: 'Interrapidísimo (2 veces/semana)'
    };

    return {
      subtotal,
      shippingCost: 0,
      shippingLabel: shippingLabels[state.delivery] || 'A coordinar según zona',
      total: subtotal
    };
  };

  const renderBag = () => {
    const totalQty = state.cart.reduce((sum, i) => sum + i.qty, 0);
    const headerCount = $('#headerBagCount');
    const drawerCount = $('#drawerBagCount');
    if (headerCount) headerCount.textContent = String(totalQty);
    if (drawerCount) drawerCount.textContent = `(${totalQty})`;

    const itemsWrap = $('#bagItemsContainer');
    const footer = $('#bagFooter');
    const crossBlock = $('#crossSellBlock');
    const crossList = $('#crossSellList');

    const { subtotal, shippingCost, shippingLabel, total } = computeTotals();

    if (!itemsWrap) return;

    if (state.cart.length === 0) {
      itemsWrap.innerHTML = `
        <div class="bag-empty">
          <h4>Tu bolsa está vacía</h4>
          <p>Explora nuestra colección de moda femenina, Votum Sport y pijamas para armar tu pedido en segundos.</p>
          <button type="button" class="btn btn-outline" id="emptyBagExploreBtn">Explorar colección</button>
        </div>
      `;
      if (footer) footer.hidden = true;
      if (crossBlock) crossBlock.hidden = true;
      syncReservationTimer();
      syncFloatingBagBar();
      return;
    }

    itemsWrap.innerHTML = state.cart.map((item) => `
      <div class="bag-item">
        <img src="${esc(item.image)}" alt="${esc(item.name)}" class="bag-item-img" />
        <div>
          <div class="bag-item-top">
            <span class="bag-item-name">${esc(item.name)}</span>
            <button type="button" class="bag-item-remove" data-remove-key="${esc(item.key)}" aria-label="Quitar prenda">&times;</button>
          </div>
          <div class="bag-item-meta">${esc(formatBagVariantMeta(item.size))}</div>
          <div class="bag-item-bottom">
            <div class="qty-control">
              <button type="button" class="qty-btn" data-qty-key="${esc(item.key)}" data-delta="-1" aria-label="Disminuir cantidad">&minus;</button>
              <span class="qty-val tnum">${item.qty}</span>
              <button type="button" class="qty-btn" data-qty-key="${esc(item.key)}" data-delta="1" aria-label="Aumentar cantidad">+</button>
            </div>
            <span class="tnum" style="font-weight:500;">${fmtUSD(item.price_usd * item.qty)}</span>
          </div>
        </div>
      </div>
    `).join('');

    // Ticket-Promedio Cross-Sell ("Completa tu look" 1-Tap Horizontal Strip)
    const recs = getCrossSellRecommendations();
    if (crossBlock && crossList && recs.length > 0) {
      crossBlock.hidden = false;
      crossList.innerHTML = recs.map((p) => {
        const defaultSize = getDefaultVariantLabel(p);
        return `
          <div class="cross-sell-item">
            <div class="cross-sell-top">
              <img src="${esc(p.image)}" alt="${esc(formatDisplayTitle(p.name))}" class="cross-sell-img" />
              <div>
                <div class="cross-sell-name">${esc(formatDisplayTitle(p.name))}</div>
                <div class="cross-sell-cat tnum">${fmtUSD(p.price_usd)}</div>
              </div>
            </div>
            <button type="button" class="cross-sell-btn" data-cross-add="${p.id}" data-size="${esc(defaultSize)}">+ Agregar</button>
          </div>
        `;
      }).join('');
    } else if (crossBlock) {
      crossBlock.hidden = true;
    }

    if (footer) footer.hidden = false;
    const subEl = $('#bagSubtotal');
    const shipEl = $('#bagShipping');
    const totEl = $('#bagTotal');
    const totLabel = $('#bagTotalLabel');
    const secRow = $('#bagSecondaryRow');
    const secLabel = $('#bagSecondaryLabel');
    const secVal = $('#bagSecondaryVal');
    const noteEl = $('#paymentMethodNote');

    const p3 = calcCartOption3Pricing(state.cart, shippingCost);
    const copRate = getActiveCopRate();
    const copTotal = Math.round(total * copRate);
    const methodsList = (state.pricing?.divisas_methods || DEFAULT_PRICING.divisas_methods).join(', ');

    if (subEl) subEl.textContent = fmtUSD(subtotal);
    if (shipEl) shipEl.textContent = shippingLabel;

    if (state.paymentMode === 'divisas') {
      if (noteEl) {
        noteEl.innerHTML = `<strong>Precio Especial Divisas:</strong> ${esc(methodsList)}.`;
      }
      if (totLabel) totLabel.textContent = 'Total · Precio Especial Divisas';
      if (totEl) totEl.textContent = fmtUSD(total);
      if (secRow) secRow.hidden = true;
    } else if (state.paymentMode === 'cop') {
      if (noteEl) {
        noteEl.innerHTML = `<strong>Pesos Colombianos (COP):</strong> Efectivo COP o Bancolombia &middot; Tasa frontera ${fmtCOPInt(copRate)} COP/$.`;
      }
      if (totLabel) totLabel.textContent = 'Total Pesos (COP)';
      if (totEl) totEl.textContent = fmtCOP(copTotal);
      if (secRow && secLabel && secVal) {
        secRow.hidden = false;
        secLabel.textContent = `Equivalente · Tasa frontera ${fmtCOPInt(copRate)} COP/$ · Efectivo COP o Bancolombia`;
        secVal.textContent = `Ref. $${fmtVENum(total)} USD`;
      }
    } else if (state.paymentMode === 'pagomovil') {
      if (noteEl) {
        noteEl.innerHTML = `<strong>Pago Móvil · Precio Regular:</strong> Calculado a Tasa Euro BCV del día (${fmtVENum(p3.euroRate)} Bs).`;
      }
      if (totLabel) totLabel.textContent = 'Total Pago Móvil (Precio Regular)';
      if (totEl) totEl.textContent = fmtBs(p3.pmBs);
      if (secRow && secLabel && secVal) {
        secRow.hidden = false;
        secLabel.textContent = 'Referencia Euro BCV del día';
        secVal.textContent = `${fmtRef(p3.pmRef)} · Tasa ${fmtVENum(p3.euroRate)}`;
      }
    } else {
      // Cashea Online clean total (no level selector — Cashea app computes exact down payment & installments)
      if (noteEl) {
        noteEl.innerHTML = 'Tu inicial y cuotas sin interés se calcularán automáticamente según tu nivel en la app de Cashea al abrir el link de compra que te enviará tu asesora por WhatsApp.';
      }
      if (totLabel) totLabel.textContent = 'Total Cashea Online (IVA incluido)';
      if (totEl) totEl.textContent = fmtRef(p3.casheaRef);
      if (secRow && secLabel && secVal) {
        secRow.hidden = false;
        secLabel.textContent = 'Equivalente · Tasa Euro BCV del día';
        secVal.textContent = `${fmtBs(p3.casheaBs)} · IVA incluido`;
      }
    }

    $$('#paymentPills .payment-pill').forEach((btn) => {
      const active = btn.dataset.payMode === state.paymentMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
    });

    syncReservationTimer();
    syncFloatingBagBar();
  };

  /* -------------------- WhatsApp Checkout Builder -------------------- */
  const openWhatsAppCheckout = () => {
    if (!state.cart.length) return;
    const waNum = state.brand?.contacts?.whatsapp_primary || '584221755223';
    const { subtotal, shippingCost, shippingLabel, total } = computeTotals();
    const p3 = calcCartOption3Pricing(state.cart, shippingCost);
    const methodsList = (state.pricing?.divisas_methods || DEFAULT_PRICING.divisas_methods).join(', ');

    const deliveryNames = {
      pickup: 'Retiro en Tienda',
      delivery: 'Delivery en San Cristóbal (según zona)',
      nacional: 'Envío Nacional (MRW o Zoom)',
      colombia: 'Envío a Colombia — Interrapidísimo (2 veces/semana)'
    };

    const lines = [
      'Hola *Votum Store & Sport*, quiero concretar este pedido desde su web:',
      ''
    ];

    state.cart.forEach((item, idx) => {
      lines.push(`${idx + 1}. *${formatDisplayTitle(item.name)}*`);
      lines.push(`   ${formatBagVariantMeta(item.size)} | Cant: ${item.qty} — ${fmtUSD(item.price_usd * item.qty)} (Divisas)`);
      lines.push(`   ${getProductShareUrl(item)}`);
    });

    lines.push('');
    lines.push(`Entrega elegida: *${deliveryNames[state.delivery] || state.delivery}*`);
    if (state.giftWrap) {
      lines.push('🎁 Presentación de regalo: Sí (sin costo adicional)');
    }

    if (state.paymentMode === 'divisas') {
      lines.push(`Método de pago: *Divisas — Precio Especial* (${methodsList})`);
      lines.push(`Total a pagar: *${fmtUSD(total)} USD*`);
      lines.push('');
      lines.push('¿Me confirman disponibilidad y los datos para concretar el pago en divisas?');
    } else if (state.paymentMode === 'cop') {
      const copRate = getActiveCopRate();
      const copTotal = Math.round(total * copRate);
      lines.push('Método de pago: *Pesos Colombianos (COP — Efectivo COP o Bancolombia)*');
      lines.push(`Total estimado: *${fmtCOP(copTotal)}* (Ref. $${fmtVENum(total)} · Tasa ${fmtCOPInt(copRate)} COP/$)`);
      lines.push('');
      lines.push('¿Me confirman disponibilidad y los datos para concretar el pago en Pesos Colombianos?');
    } else if (state.paymentMode === 'pagomovil') {
      lines.push('Método de pago: *Pago Móvil — Precio Regular (Tasa Euro BCV del día)*');
      lines.push(`Total a pagar: *${fmtBs(p3.pmBs)}*`);
      lines.push('');
      lines.push('¿Me confirman disponibilidad y los datos de Pago Móvil para transferir?');
    } else {
      lines.push('Método de pago: *Cashea Online (Precio Regular · IVA incluido · Tasa Euro BCV del día)*');
      lines.push(`Total Cashea: *${fmtRef(p3.casheaRef)}* (${fmtBs(p3.casheaBs)})`);
      lines.push('');
      lines.push('¿Me confirman disponibilidad y me envían el *link oficial de Cashea Online* para ver mi inicial y cuotas en la app?');
    }

    const url = `https://wa.me/${waNum}?text=${encodeURIComponent(lines.join('\n'))}`;
    trackClarity('whatsapp_checkout', 'checkout_method', `${state.paymentMode} | ${state.cart.length} items`);
    trackEvent('whatsapp_checkout', { method: state.paymentMode, value_usd: round2(total) }, true);
    window.open(url, '_blank', 'noopener');
  };

  /* -------------------- Product Detail Modal -------------------- */
  const getModalExchangeNote = (p) => {
    const slug = p.category_slug || p.category || '';
    if (slug === 'votum-sport' || slug === 'deportivo') {
      return 'Cambios hasta 48 horas · Prenda intacta con etiquetas originales.';
    }
    if (slug === 'pijamas' || slug === 'casual') {
      return 'Cambios hasta 5 días · Prenda intacta con etiquetas originales.';
    }
    return 'Prenda intacta con etiquetas originales · Consulta cambios por WhatsApp.';
  };

  const updateModalUrgency = (p, variantStock = null) => {
    const avail = isAvailable(p);
    const stock = variantStock != null ? Number(variantStock) : getStockCount(p);
    const urgStrip = $('#modalUrgencyStrip');
    const urgText = $('#modalUrgencyText');
    if (!urgStrip || !urgText) return;
    if (avail && stock > 0 && stock <= 3) {
      urgStrip.hidden = false;
      urgText.textContent = stock === 1
        ? 'Queda solo 1 unidad en esta opción — apártala hoy antes de que se agote.'
        : `Quedan solo ${stock} unidades en esta opción — apártala hoy antes de que se agote.`;
    } else {
      urgStrip.hidden = true;
    }
  };

  const renderModalGalleryImage = (idx) => {
    const imgs = state.modalImages;
    if (!imgs.length) return;
    const nextIdx = ((idx % imgs.length) + imgs.length) % imgs.length;
    state.modalImgIdx = nextIdx;
    const imgEl = $('#modalImg');
    if (imgEl) {
      imgEl.src = imgs[nextIdx];
      imgEl.alt = `${formatDisplayTitle(state.modalProduct?.name || 'Prenda Votum')} (${nextIdx + 1}/${imgs.length})`;
    }
    const counterEl = $('#modalImgCounter');
    if (counterEl) {
      counterEl.textContent = `${nextIdx + 1} / ${imgs.length}`;
    }
    $$('#modalThumbs .modal-thumb-btn').forEach((btn, i) => {
      const active = i === nextIdx;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
  };

  const openProductModal = (productRef) => {
    const p = findProductByRef(productRef);
    if (!p) return;

    state.modalProduct = p;
    const variants = getAvailableVariants(p);
    const sizes = (p.sizes && p.sizes.length) ? p.sizes : ['Única'];
    state.modalSize = variants.length
      ? getVariantLabel(variants[0])
      : sizes[0];

    const imgs = getProductImages(p);
    state.modalImages = imgs.length ? imgs : ['assets/brand/hero-8.webp'];
    state.modalImgIdx = 0;

    const hasMulti = state.modalImages.length > 1;
    const prevBtn = $('#modalPrevImg');
    const nextBtn = $('#modalNextImg');
    const counterEl = $('#modalImgCounter');
    const thumbsEl = $('#modalThumbs');
    if (prevBtn) prevBtn.hidden = !hasMulti;
    if (nextBtn) nextBtn.hidden = !hasMulti;
    if (counterEl) counterEl.hidden = !hasMulti;
    if (thumbsEl) {
      thumbsEl.hidden = !hasMulti;
      thumbsEl.innerHTML = hasMulti
        ? state.modalImages.map((src, i) => `
            <button type="button" role="tab" aria-selected="${i === 0}" class="modal-thumb-btn ${i === 0 ? 'is-active' : ''}" data-modal-thumb="${i}" aria-label="Ver foto ${i + 1}">
              <img src="${esc(src)}" alt="Vista ${i + 1}" loading="lazy" />
            </button>
          `).join('')
        : '';
    }
    renderModalGalleryImage(0);
    const ownBadge = $('#modalOwnBadge');
    const isOwnModal = Boolean(p.brand_own && (p.category_slug === 'votum-sport' || p.category === 'votum-sport'));
    if (ownBadge) {
      ownBadge.hidden = !isOwnModal;
      ownBadge.style.display = isOwnModal ? 'inline-block' : 'none';
    }
    $('#modalTitle').textContent = formatDisplayTitle(p.name);
    $('#modalPrice').innerHTML = `${fmtUSD(p.price_usd)} <span class="price-tag-divisas" style="font-size:10px;">Precio Especial Divisas</span>`;
    const valNote = $('#modalValueNote');
    if (valNote) {
      const txt = getModalValueNote(p);
      valNote.hidden = !txt;
      valNote.textContent = txt;
    }
    const policyNote = $('#modalPolicyNote');
    if (policyNote) {
      policyNote.textContent = getModalExchangeNote(p);
    }

    const headingEl = $('#modalSizeHeading');
    const summaryEl = $('#modalAvailabilitySummary');
    const sizesWrap = $('#modalSizes');
    const hasColors = variants.some((v) => Boolean(getVariantColor(v)));
    const sumTxt = getAvailabilitySummary(p);

    if (variants.length) {
      if (headingEl) {
        headingEl.textContent = hasColors ? 'Disponibilidad por color y talla' : 'Selecciona tu talla';
      }
      if (summaryEl) {
        summaryEl.hidden = !sumTxt;
        summaryEl.textContent = sumTxt ? `Disponible: ${sumTxt}` : '';
      }
      sizesWrap.innerHTML = variants.map((v, idx) => {
        const lbl = getVariantLabel(v);
        const stk = v.stock != null ? Number(v.stock) : null;
        const lastHint = stk === 1 ? '<span class="variant-last-hint">(1)</span>' : '';
        return `
          <button type="button" class="modal-size-btn is-variant-pill ${idx === 0 ? 'is-active' : ''}" data-modal-size="${esc(lbl)}" data-variant-stock="${stk != null ? stk : ''}">
            <span>${esc(lbl)}</span>${lastHint}
          </button>
        `;
      }).join('');
      updateModalUrgency(p, variants[0].stock != null ? variants[0].stock : null);
    } else {
      if (headingEl) headingEl.textContent = 'Selecciona tu talla';
      if (summaryEl) {
        summaryEl.hidden = !sumTxt;
        summaryEl.textContent = sumTxt ? `Disponible: ${sumTxt}` : '';
      }
      sizesWrap.innerHTML = sizes.map((sz) => `
        <button type="button" class="modal-size-btn ${sz === state.modalSize ? 'is-active' : ''}" data-modal-size="${esc(sz)}">${esc(sz)}</button>
      `).join('');
      updateModalUrgency(p, null);
    }

    const addBtn = $('#modalAddBtn');
    const avail = isAvailable(p);

    addBtn.disabled = !avail;
    addBtn.textContent = avail ? 'Agregar a Tu Bolsa' : 'Prenda Agotada';
    addBtn.style.opacity = avail ? '1' : '0.5';

    $('#modalWaBtn').href = buildSingleProductWaUrl(p, state.modalSize);
    trackClarity('product_view', 'viewed_sku', getProductCode(p));
    trackEvent('product_view', { sku: getProductCode(p), category: p.category_slug || p.category || '' });

    hideSocialProofToast();
    $('#productModal').classList.add('is-open');
    $('#drawerBackdrop').classList.add('is-open');
    document.body.classList.add('no-scroll');
    syncFloatingBagBar();
  };

  /* -------------------- Editorial Social Proof Toast & Luxury Boutique Sheet -------------------- */
  const SOCIAL_PROOF_ITEMS = [
    { sku: 'VTM-0061', title: 'Set Mei · Votum Sport', meta: 'Queda 1 unidad en tienda' },
    { sku: 'VTM-0018', title: 'Pijama Piel de Durazno', meta: 'La más buscada esta semana' },
    { sku: 'VTM-0054', title: 'Set Indy · Marca Propia', meta: 'Muy solicitado en San Cristóbal' },
    { sku: 'VTM-0055', title: 'Trip Bag Votum', meta: 'Ideal para completar tu look' }
  ];

  const hideSocialProofToast = () => {
    const el = $('#socialProofToast');
    if (!el) return;
    el.classList.remove('is-visible');
    clearTimeout(state.spHideTimeout);
    state.spHideTimeout = setTimeout(() => { el.hidden = true; }, 320);
  };

  const showSocialProofItem = (force = false) => {
    if (!force && (state.spDismissed || state.spShownCount >= 4 || isAnyOverlayOpen())) return;
    const item = SOCIAL_PROOF_ITEMS[state.spIndex % SOCIAL_PROOF_ITEMS.length];
    const prod = findProductByRef(item.sku);
    if (!prod || !isAvailable(prod)) return;

    state.spCurrentSku = prod.sku || String(prod.id);
    const el = $('#socialProofToast');
    if (!el) return;
    if ($('#spThumb')) {
      $('#spThumb').src = prod.image;
      $('#spThumb').alt = item.title;
    }
    if ($('#spTitle')) $('#spTitle').textContent = item.title;
    if ($('#spMeta')) {
      const stk = getStockCount(prod);
      $('#spMeta').textContent = stk === 1 ? 'Queda 1 unidad en tienda' : item.meta;
    }

    el.hidden = false;
    syncFloatingBagBar();
    requestAnimationFrame(() => el.classList.add('is-visible'));

    state.spIndex += 1;
    state.spShownCount += 1;
    clearTimeout(state.spHideTimeout);
    state.spHideTimeout = setTimeout(() => hideSocialProofToast(), 5000);
  };

  const scheduleSocialProof = () => {
    clearTimeout(state.spTimeout);
    if (state.spDismissed || state.spShownCount >= 4) return;
    const delay = state.spShownCount === 0 ? 12000 : 35000;
    state.spTimeout = setTimeout(() => {
      showSocialProofItem(false);
      scheduleSocialProof();
    }, delay);
  };

  const openBoutiqueSheet = (force = false) => {
    if (!force) {
      if (state.cart.length > 0 || isAnyOverlayOpen()) return;
      try { if (sessionStorage.getItem(SESSION_SHEET) === '1') return; } catch { /* ignore */ }
    }
    const sheet = $('#boutiqueSheet');
    if (!sheet) return;
    try { sessionStorage.setItem(SESSION_SHEET, '1'); } catch { /* ignore */ }
    hideSocialProofToast();
    sheet.hidden = false;
    $('#drawerBackdrop')?.classList.add('is-open');
    document.body.classList.add('no-scroll');
    syncFloatingBagBar();
  };

  /* -------------------- Drawers & Overlays -------------------- */
  const closeAllOverlays = () => {
    $('#bagDrawer')?.classList.remove('is-open');
    $('#bagDrawer')?.setAttribute('aria-hidden', 'true');
    $('#mobileDrawer')?.classList.remove('is-open');
    $('#mobileDrawer')?.setAttribute('aria-hidden', 'true');
    $('#productModal')?.classList.remove('is-open');
    if ($('#boutiqueSheet')) $('#boutiqueSheet').hidden = true;
    $('#drawerBackdrop')?.classList.remove('is-open');
    document.body.classList.remove('no-scroll');
    syncFloatingBagBar();
  };

  const openBagDrawer = () => {
    closeAllOverlays();
    hideSocialProofToast();
    $('#bagDrawer')?.classList.add('is-open');
    $('#bagDrawer')?.setAttribute('aria-hidden', 'false');
    $('#drawerBackdrop')?.classList.add('is-open');
    document.body.classList.add('no-scroll');
    syncFloatingBagBar();
  };

  const openMobileNav = () => {
    closeAllOverlays();
    hideSocialProofToast();
    $('#mobileDrawer')?.classList.add('is-open');
    $('#mobileDrawer')?.setAttribute('aria-hidden', 'false');
    $('#drawerBackdrop')?.classList.add('is-open');
    document.body.classList.add('no-scroll');
    syncFloatingBagBar();
  };

  const jumpToCategory = (slug) => {
    state.activeCategory = slug || 'all';
    trackClarity('category_filter', 'active_category', state.activeCategory);
    trackEvent('category_view', { category: state.activeCategory });
    applyFilters(true);
    const section = $('#coleccion');
    if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  /* Keep compact 4-question collapsed FAQ from index.html untouched */
  const hydrateEditorialData = () => {};

  /* -------------------- Event Delegation -------------------- */
  const bindEvents = () => {
    // Header & Overlays
    $('#openBagBtn')?.addEventListener('click', openBagDrawer);
    $('#floatingBagTrigger')?.addEventListener('click', openBagDrawer);
    $('#closeBagBtn')?.addEventListener('click', closeAllOverlays);
    $('#openMobileNav')?.addEventListener('click', openMobileNav);
    $('#closeMobileNav')?.addEventListener('click', closeAllOverlays);
    $('#closeProductModal')?.addEventListener('click', closeAllOverlays);
    $('#closeBoutiqueSheet')?.addEventListener('click', closeAllOverlays);
    $('#drawerBackdrop')?.addEventListener('click', closeAllOverlays);

    // Boutique Sheet CTA -> jump straight to Votum Sport (Marca Propia)
    $('#sheetVotumSportBtn')?.addEventListener('click', () => {
      closeAllOverlays();
      jumpToCategory('votum-sport');
    });

    // Social Proof Toast clicks
    $('#spCloseBtn')?.addEventListener('click', () => {
      state.spDismissed = true;
      clearTimeout(state.spTimeout);
      hideSocialProofToast();
    });
    $('#spCardBtn')?.addEventListener('click', () => {
      if (state.spCurrentSku) openProductModal(state.spCurrentSku);
    });

    // Desktop exit-intent (after 8s) & 22s luxury boutique sheet trigger (once/session)
    document.addEventListener('mouseleave', (e) => {
      if (window.innerWidth > 820 && e.clientY <= 12 && (Date.now() - state.pageLoadedAt) >= 8000) {
        openBoutiqueSheet(false);
      }
    });
    setTimeout(() => openBoutiqueSheet(false), 22000);

    $('#headerSearchBtn')?.addEventListener('click', () => {
      const input = $('#catalogSearch');
      $('#coleccion')?.scrollIntoView({ behavior: 'smooth' });
      setTimeout(() => input?.focus(), 350);
    });

    $('#modalSizeGuideLink')?.addEventListener('click', closeAllOverlays);

    // Desktop Nav & Universe / Footer Jump Links
    $$('[data-nav-filter]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        jumpToCategory(el.dataset.navFilter);
      });
    });

    $$('[data-jump-category]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        jumpToCategory(el.dataset.jumpCategory);
      });
    });

    $$('[data-mobile-cat]').forEach((el) => {
      el.addEventListener('click', () => {
        closeAllOverlays();
        jumpToCategory(el.dataset.mobileCat);
      });
    });

    $$('.mobile-close-link').forEach((el) => {
      el.addEventListener('click', closeAllOverlays);
    });

    // Category Tabs
    $('#categoryTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.cat-pill');
      if (!btn) return;
      state.activeCategory = btn.dataset.cat;
      trackClarity('category_filter', 'active_category', state.activeCategory);
      trackEvent('category_view', { category: state.activeCategory });
      applyFilters(true);
    });

    // Search
    const searchInput = $('#catalogSearch');
    const clearBtn = $('#clearSearchBtn');
    let searchTimer = null;
    searchInput?.addEventListener('input', () => {
      clearBtn?.classList.toggle('is-visible', searchInput.value.length > 0);
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.searchQuery = searchInput.value;
        applyFilters(true);
      }, 160);
      clearTimeout(searchTrackTimer);
      const q = searchInput.value.trim();
      if (q.length >= 2) {
        searchTrackTimer = setTimeout(() => trackEvent('search_query', { query: q }), 900);
      }
    });

    clearBtn?.addEventListener('click', () => {
      if (searchInput) searchInput.value = '';
      clearBtn.classList.remove('is-visible');
      state.searchQuery = '';
      applyFilters(true);
    });

    // Size Filter Chips
    $('#sizeFilterGroup')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.size-chip');
      if (!btn) return;
      $$('#sizeFilterGroup .size-chip').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      state.activeSize = btn.dataset.size;
      if (state.activeSize && state.activeSize !== 'ALL') {
        trackEvent('size_filter', { size: state.activeSize });
      }
      applyFilters(true);
    });

    // Sort
    $('#catalogSort')?.addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      applyFilters(true);
    });

    // Product Grid Delegation (Quick-Size Add, Mobile +, Modal Open, Reset)
    $('#productGrid')?.addEventListener('click', (e) => {
      const resetBtn = e.target.closest('#resetFiltersBtn');
      if (resetBtn) {
        state.activeCategory = 'all';
        state.activeSize = 'ALL';
        state.searchQuery = '';
        if ($('#catalogSearch')) $('#catalogSearch').value = '';
        $('#clearSearchBtn')?.classList.remove('is-visible');
        $$('#sizeFilterGroup .size-chip').forEach((b) => b.classList.toggle('is-active', b.dataset.size === 'ALL'));
        applyFilters(true);
        return;
      }

      const quickBtn = e.target.closest('[data-quick-add]');
      if (quickBtn) {
        e.stopPropagation();
        const prod = state.products.find((x) => Number(x.id) === Number(quickBtn.dataset.quickAdd));
        addToCart(prod, quickBtn.dataset.size);
        quickBtn.closest('.product-card')?.classList.remove('is-quick-open');
        return;
      }

      const mobQuick = e.target.closest('[data-mobile-quick]');
      if (mobQuick) {
        e.stopPropagation();
        const card = mobQuick.closest('.product-card');
        $$('.product-card.is-quick-open').forEach((c) => { if (c !== card) c.classList.remove('is-quick-open'); });
        card?.classList.toggle('is-quick-open');
        return;
      }

      const modalTrigger = e.target.closest('[data-open-modal]');
      if (modalTrigger) {
        openProductModal(modalTrigger.dataset.openModal);
      }
    });

    // Product Detail Modal Gallery (Arrows, Thumbnails & iPhone Swipe)
    $('#modalPrevImg')?.addEventListener('click', () => renderModalGalleryImage(state.modalImgIdx - 1));
    $('#modalNextImg')?.addEventListener('click', () => renderModalGalleryImage(state.modalImgIdx + 1));
    $('#modalThumbs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-modal-thumb]');
      if (!btn) return;
      renderModalGalleryImage(Number(btn.dataset.modalThumb));
    });
    const modalMediaStage = $('#modalMediaStage');
    if (modalMediaStage) {
      let mTouchX = 0;
      let mTouchY = 0;
      modalMediaStage.addEventListener('touchstart', (e) => {
        const t = e.touches && e.touches[0];
        if (!t) return;
        mTouchX = t.clientX;
        mTouchY = t.clientY;
      }, { passive: true });
      modalMediaStage.addEventListener('touchend', (e) => {
        if (state.modalImages.length <= 1) return;
        const t = e.changedTouches && e.changedTouches[0];
        if (!t) return;
        const dx = t.clientX - mTouchX;
        const dy = t.clientY - mTouchY;
        if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.15) {
          renderModalGalleryImage(dx < 0 ? state.modalImgIdx + 1 : state.modalImgIdx - 1);
        }
      }, { passive: true });
    }

    // Product Detail Modal Actions
    $('#modalSizes')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-modal-size]');
      if (!btn || !state.modalProduct) return;
      state.modalSize = btn.dataset.modalSize;
      $$('#modalSizes .modal-size-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
      const vStk = btn.dataset.variantStock;
      updateModalUrgency(state.modalProduct, vStk !== undefined && vStk !== '' ? Number(vStk) : null);
      $('#modalWaBtn').href = buildSingleProductWaUrl(state.modalProduct, state.modalSize);
    });

    $('#modalAddBtn')?.addEventListener('click', () => {
      if (!state.modalProduct) return;
      addToCart(state.modalProduct, state.modalSize);
      closeAllOverlays();
      openBagDrawer();
    });

    $('#modalWaBtn')?.addEventListener('click', () => {
      if (state.modalProduct) {
        trackClarity('whatsapp_inquiry', 'inquiry_sku', `${getProductCode(state.modalProduct)} | ${state.modalSize || ''}`);
        trackEvent('whatsapp_inquiry', {
          sku: getProductCode(state.modalProduct),
          size: state.modalSize || '',
          value_usd: Number(state.modalProduct.price_usd || 0)
        }, true);
      }
    });

    $('#floatingWaBtn')?.addEventListener('click', () => {
      trackClarity('whatsapp_inquiry', 'inquiry_source', 'floating_wa_btn');
      trackEvent('whatsapp_float_click', {}, true);
    });

    document.addEventListener('click', (e) => {
      const mapLink = e.target.closest('a[href*="google.com/maps"]');
      if (mapLink) trackEvent('maps_click', {}, true);
    });

    // Bag Drawer Delegation
    $('#bagDrawer')?.addEventListener('click', (e) => {
      if (e.target.closest('#emptyBagExploreBtn')) {
        closeAllOverlays();
        $('#coleccion')?.scrollIntoView({ behavior: 'smooth' });
        return;
      }
      const rem = e.target.closest('[data-remove-key]');
      if (rem) {
        removeFromCart(rem.dataset.removeKey);
        return;
      }
      const qtyBtn = e.target.closest('[data-qty-key]');
      if (qtyBtn) {
        updateCartQty(qtyBtn.dataset.qtyKey, Number(qtyBtn.dataset.delta));
        return;
      }
      const crossBtn = e.target.closest('[data-cross-add]');
      if (crossBtn) {
        const prod = state.products.find((x) => Number(x.id) === Number(crossBtn.dataset.crossAdd));
        addToCart(prod, crossBtn.dataset.size);
      }
    });

    $('#deliverySelect')?.addEventListener('change', (e) => {
      state.delivery = e.target.value;
      renderBag();
    });

    $('#paymentPills')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pay-mode]');
      if (!btn) return;
      state.paymentMode = btn.dataset.payMode;
      trackClarity('payment_method', 'payment_mode', state.paymentMode);
      trackEvent('payment_method', { method: state.paymentMode });
      renderBag();
    });

    $('#giftWrapCheck')?.addEventListener('change', (e) => {
      state.giftWrap = Boolean(e.target.checked);
      if (state.giftWrap) trackEvent('gift_wrap_toggle', {});
    });

    $('#whatsappCheckoutBtn')?.addEventListener('click', openWhatsAppCheckout);

    // FAQ Accordion
    $('#faqAccordion')?.addEventListener('click', (e) => {
      const trigger = e.target.closest('.faq-trigger');
      if (!trigger) return;
      const item = trigger.closest('.faq-item');
      const willOpen = !item.classList.contains('is-open');
      $$('#faqAccordion .faq-item').forEach((el) => {
        el.classList.remove('is-open');
        el.querySelector('.faq-trigger')?.setAttribute('aria-expanded', 'false');
      });
      if (willOpen) {
        item.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
      }
    });

    // Keyboard Escape
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllOverlays();
    });
  };

  /* -------------------- Editorial 3-Act Crossfade Hero -------------------- */
  const HERO_ACTS = [
    {
      indexLabel: '01 / 03',
      eyebrow: 'Marca Propia',
      titleHtml: 'Votum <em>Sport</em>',
      sub: 'Control de abdomen y caderas · Comodidad y seguridad para acompañarte en el gym y todo tu día.',
      scarcity: 'Ediciones limitadas · Pocas unidades por talla',
      cta: 'Explorar Votum Sport',
      category: 'votum-sport'
    },
    {
      indexLabel: '02 / 03',
      eyebrow: 'Pijamas para cualquier ocasión · Presentación de regalo · Aptas para post parto y post operatorios',
      titleHtml: 'Pijamas <em>para Dama</em>',
      sub: 'Elástica suave tiro alto y tela gentil con tu piel · Presentación de regalo sin costo adicional.',
      scarcity: 'Las más buscadas en tienda · Pocas unidades por talla',
      cta: 'Ver Pijamas',
      category: 'pijamas'
    },
    {
      indexLabel: '03 / 03',
      eyebrow: 'Importada de Los Ángeles',
      titleHtml: 'Ropa <em>Casual</em>',
      sub: 'Jeans, bodies, vestidos y sets seleccionados para hacerte sentir segura y radiante.',
      scarcity: 'Piezas seleccionadas · Stock limitado por talla',
      cta: 'Descubrir Ropa Casual',
      category: 'casual'
    }
  ];

  let heroCurrent = 0;
  let heroTimer = null;
  const HERO_DURATION_MS = 5000;

  const restartHeroAutoTimer = () => {
    clearInterval(heroTimer);
    heroTimer = setInterval(() => {
      if (document.hidden) return;
      renderHeroAct(heroCurrent + 1, false);
    }, HERO_DURATION_MS);
  };

  const renderHeroAct = (idx, resetTimer = false) => {
    const heroEl = $('#editorialHero');
    if (!heroEl) return;

    const nextIdx = ((idx % HERO_ACTS.length) + HERO_ACTS.length) % HERO_ACTS.length;
    heroCurrent = nextIdx;
    const act = HERO_ACTS[nextIdx];

    // Crossfade portrait slides
    $$('#heroMediaStage .hero-slide').forEach((slide, i) => {
      const active = i === nextIdx;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', String(!active));
    });

    // Update chapter buttons & restart 5s progress bar cleanly
    $$('#heroChapters .hero-chapter-btn').forEach((btn, i) => {
      const active = i === nextIdx;
      btn.classList.remove('is-active');
      btn.setAttribute('aria-selected', String(active));
      if (active) {
        void btn.offsetWidth;
        btn.classList.add('is-active');
      }
    });

    const stage = $('#heroActStage');
    const applyCopy = () => {
      const eyebrowEl = $('#heroActEyebrow');
      const titleEl = $('#heroActTitle');
      const subEl = $('#heroActSub');
      const scarcityEl = $('#heroActScarcity');
      const ctaEl = $('#heroPrimaryCta');
      const idxEl = $('#heroSlideIndex');

      if (eyebrowEl) eyebrowEl.textContent = act.eyebrow;
      if (titleEl) titleEl.innerHTML = act.titleHtml;
      if (subEl) subEl.textContent = act.sub;
      if (scarcityEl) {
        const span = scarcityEl.querySelector('span:last-child');
        if (span) span.textContent = act.scarcity;
      }
      if (ctaEl) {
        ctaEl.textContent = act.cta;
        ctaEl.dataset.heroCat = act.category;
      }
      if (idxEl) idxEl.textContent = act.indexLabel;
    };

    if (stage && resetTimer !== null) {
      stage.classList.add('is-switching');
      setTimeout(() => {
        applyCopy();
        stage.classList.remove('is-switching');
      }, 150);
    } else {
      applyCopy();
    }

    if (resetTimer) {
      restartHeroAutoTimer();
    }
  };

  const initEditorialHero = () => {
    const heroEl = $('#editorialHero');
    if (!heroEl) return;

    renderHeroAct(0, null);

    // Chapter tabs click: jump immediately & keep auto-advancing cleanly from fresh 5s timer
    $('#heroChapters')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-hero-slide]');
      if (!btn) return;
      renderHeroAct(Number(btn.dataset.heroSlide), true);
    });

    // Primary CTA filters straight to active world
    $('#heroPrimaryCta')?.addEventListener('click', (e) => {
      const cat = e.currentTarget.dataset.heroCat || HERO_ACTS[heroCurrent].category;
      jumpToCategory(cat);
    });

    // Smooth touch swipe left/right on mobile (resets 5s timer and continues auto-advancing)
    let touchStartX = 0;
    let touchStartY = 0;
    heroEl.addEventListener('touchstart', (e) => {
      const t = e.touches && e.touches[0];
      if (!t) return;
      touchStartX = t.clientX;
      touchStartY = t.clientY;
    }, { passive: true });

    heroEl.addEventListener('touchend', (e) => {
      const t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - touchStartX;
      const dy = t.clientY - touchStartY;
      if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        renderHeroAct(dx < 0 ? heroCurrent + 1 : heroCurrent - 1, true);
      }
    }, { passive: true });

    // Always-on smooth 5s auto rotation (even on Windows laptops with reduced-motion enabled, zero hover freeze)
    restartHeroAutoTimer();
  };

  /* -------------------- Boutique Tour Video Controls -------------------- */
  const initBoutiqueTourVideo = () => {
    const vid = $('#boutiqueTourVideo');
    const btn = $('#boutiqueVideoToggle');
    if (!vid) return;

    const syncToggleUi = () => {
      if (!btn) return;
      const isPaused = vid.paused;
      const pauseIcon = btn.querySelector('.icon-pause');
      const playIcon = btn.querySelector('.icon-play');
      if (pauseIcon) pauseIcon.hidden = isPaused;
      if (playIcon) playIcon.hidden = !isPaused;
      btn.setAttribute('aria-pressed', String(isPaused));
      btn.setAttribute('aria-label', isPaused ? 'Reproducir video de tienda' : 'Pausar video de tienda');
    };

    // Graceful poster fallback if boutique_tour_poster.jpg is not uploaded yet
    const probePoster = new Image();
    probePoster.onerror = () => { vid.poster = 'assets/brand/boutique-mykonos.webp'; };
    probePoster.src = vid.getAttribute('poster') || 'assets/brand/boutique_tour_poster.jpg';

    vid.muted = true;
    vid.addEventListener('play', syncToggleUi);
    vid.addEventListener('pause', syncToggleUi);

    btn?.addEventListener('click', () => {
      if (vid.paused) {
        vid.play().catch(() => {});
      } else {
        vid.pause();
      }
      syncToggleUi();
    });

    // Attempt silent autoplay cleanly
    const p = vid.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => { syncToggleUi(); });
    }
    syncToggleUi();
  };

  /* -------------------- Bootstrap -------------------- */
  const init = async () => {
    loadCart();
    bindEvents();
    initEditorialHero();
    initBoutiqueTourVideo();

    try {
      // Load daily pricing config (file + localStorage override from /admin.html)
      try {
        const pRes = await fetch('data/pricing_config.json', { cache: 'no-cache' });
        if (pRes.ok) {
          const pData = await pRes.json();
          state.pricing = { ...state.pricing, ...pData };
        }
      } catch { /* fallback defaults */ }
      try {
        const pLocal = JSON.parse(localStorage.getItem(STORAGE_PRICING) || 'null');
        if (pLocal && typeof pLocal === 'object') {
          state.pricing = { ...state.pricing, ...pLocal };
          if (Number(pLocal.cop_rate) > 0) state.hasLocalCopOverride = true;
        }
      } catch { /* ignore */ }

      // Live catalog loader: pulls latest published catalog from GitHub Pages (~20-30s live updates) with instant local fallback
      const isLocalHost = ['127.0.0.1', 'localhost'].includes(window.location.hostname);
      const liveCatalogBase = state.pricing?.live_catalog_url || 'https://isabeloyon-sys.github.io/votum-web/data/catalog.json';
      const tBucket = Math.floor(Date.now() / 30000);
      let data = null;

      if (!isLocalHost && liveCatalogBase) {
        try {
          const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
          const liveRes = await fetch(`${liveCatalogBase}?t=${tBucket}`, {
            cache: 'no-store',
            signal: ctrl ? ctrl.signal : undefined
          });
          if (timer) clearTimeout(timer);
          if (liveRes.ok) {
            const liveJson = await liveRes.json();
            if (liveJson && Array.isArray(liveJson.products) && liveJson.products.length > 0) {
              data = liveJson;
            }
          }
        } catch { /* graceful fallback to local catalog.json */ }
      }

      if (!data) {
        const res = await fetch(`data/catalog.json?t=${tBucket}`, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
      }

      // Apply local advisor draft overrides saved in /admin.html on this device if newer than cloud catalog
      // (preserves edited sizes/prices AND deleted product IDs instantaneously while GitHub Pages CDN refreshes)
      try {
        const overrideRaw = localStorage.getItem(STORAGE_OVERRIDE);
        if (overrideRaw) {
          const overrideData = JSON.parse(overrideRaw);
          if (overrideData && Array.isArray(overrideData.products)) {
            const localTs = Number(overrideData.meta?.saved_at_ms || 0);
            const cloudTs = Number(data.meta?.saved_at_ms || 0);
            if (!cloudTs || !localTs || localTs >= cloudTs) {
              data = overrideData;
            } else {
              // Cloud catalog is newer than local draft -> clear stale draft cleanly
              localStorage.removeItem(STORAGE_OVERRIDE);
            }
          }
        }
      } catch { /* ignore invalid localStorage */ }

      state.catalog = data;
      state.brand = data.brand || {};
      state.categories = data.categories || [];
      state.products = await applySheetsCSV(data.products || [], state.categories);

      hydrateEditorialData();
      renderCategories();
      applyFilters(true);
      renderBag();

      // Non-blocking 1-hour live FX refresh (also checks remote clarity_project_id & telemetry_endpoint) & subtle social proof
      initClarity(state.pricing?.clarity_project_id);
      setTelemetryEndpoint(state.pricing?.telemetry_endpoint);
      trackEvent('page_view', {
        device: window.innerWidth <= 820 ? 'mobile' : 'desktop',
        referrer: document.referrer || 'direct'
      });
      refreshLiveFxIfNeeded();
      scheduleSocialProof();

      // Deep-link support: /?prenda=VTM-0035 opens the exact product modal automatically
      const prendaParam = new URLSearchParams(window.location.search).get('prenda');
      if (prendaParam) {
        const linkedProd = findProductByRef(prendaParam);
        if (linkedProd) openProductModal(linkedProd.sku || linkedProd.id);
      }
    } catch (err) {
      console.error('Error loading Votum catalog:', err);
      const grid = $('#productGrid');
      if (grid) {
        grid.innerHTML = `
          <div class="empty-state">
            <h3>No pudimos cargar el catálogo</h3>
            <p>Abre la web usando el servidor local (ABRIR_WEB_VOTUM.bat) o recarga la página.</p>
          </div>
        `;
      }
    }
  };

  /* Public API bridge for conversion testing & external triggers */
  window.VotumStore = {
    addProductBySku: (skuOrId, size, openBag = true) => {
      const prod = findProductByRef(skuOrId);
      if (!prod) return false;
      addToCart(prod, size || getDefaultVariantLabel(prod));
      if (openBag) openBagDrawer();
      return true;
    },
    openProduct: (skuOrId) => openProductModal(skuOrId),
    triggerProof: () => showSocialProofItem(true),
    triggerBoutiqueSheet: () => openBoutiqueSheet(true),
    setHeroSlide: (idx) => renderHeroAct(idx, true)
  };

  document.addEventListener('DOMContentLoaded', init);
})();

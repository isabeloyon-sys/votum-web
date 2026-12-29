/* ==========================================================================
   VOTUM STORE & SPORT — Panel de Asesoras (Zero-Code Mobile-First Admin)
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_OVERRIDE = 'votum_catalog_override_v1';
  const STORAGE_SHEETS_URL = 'votum_sheets_csv_url';
  const STORAGE_PRICING = 'votum_pricing_config_v4';
  const STORAGE_LIVE_FX = 'votum_live_fx_v1';
  const STORAGE_GH_PUB_KEY = 'votum_gh_pub_key_v1';
  const STORAGE_PIN = 'votum_admin_pin_v1';
  const SESSION_UNLOCK = 'votum_admin_unlocked';
  const DEFAULT_PIN = '2026';
  const ADMIN_PAGE_SIZE = 30;
  const LIVE_GH_REPO = 'isabeloyon-sys/votum-web';
  const LIVE_GH_CATALOG_PATH = 'data/catalog.json';
  const LIVE_CATALOG_URL = 'https://isabeloyon-sys.github.io/votum-web/data/catalog.json';
  const BCV_EURO_API_URL = 'https://ve.dolarapi.com/v1/euros/oficial';
  const CRIPTOYA_P2P_URL = 'https://criptoya.com/api/binancep2p/usdt/ves/1';
  const DOLARAPI_FALLBACK_URL = 'https://ve.dolarapi.com/v1/dolares/paralelo';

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
    clarity_project_id: '',
    divisas_methods: ['Efectivo USD', 'Zelle', 'Zinli', 'Binance', 'Mercantil Panamá', 'Bancolombia'],
    updated_at: new Date().toISOString().slice(0, 10)
  };

  const state = {
    catalog: null,
    products: [],
    categories: [],
    pricing: { ...DEFAULT_PRICING },
    liveFx: null,
    search: '',
    catFilter: 'all',
    statusFilter: 'all',
    visibleCount: ADMIN_PAGE_SIZE,
    addPhotoSlots: ['', '', ''],
    editPhotoSlots: ['', '', ''],
    editModalProduct: null,
    editAvailDirty: false,
    pendingDeleteId: null,
    pendingDeleteTimer: null,
    publishQueue: Promise.resolve(),
    replacedPhotos: {},
    toastTimer: null
  };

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

  const showToast = (msg) => {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2500);
  };

  const isAvailable = (p) => {
    if (typeof p.available === 'boolean') return p.available;
    return Number(p.total_stock ?? 1) > 0;
  };

  /* -------------------- Multi-Image Helpers (Max 3 Photos · Backward Compatible) -------------------- */
  const MAX_PRODUCT_IMAGES = 3;

  const getProductImages = (p) => {
    const raw = (Array.isArray(p?.images) && p.images.length)
      ? p.images
      : (p?.image ? [p.image] : []);
    const out = [];
    for (const u of raw) {
      const s = String(u || '').trim();
      if (s && !out.includes(s)) out.push(s);
      if (out.length >= MAX_PRODUCT_IMAGES) break;
    }
    return out;
  };

  const normalizeSlotsToImages = (slots, fallbackImg = 'assets/brand/hero-8.webp') => {
    const out = [];
    for (const u of (slots || [])) {
      const s = String(u || '').trim();
      if (s && !out.includes(s)) out.push(s);
      if (out.length >= MAX_PRODUCT_IMAGES) break;
    }
    if (!out.length && fallbackImg) out.push(fallbackImg);
    return out;
  };

  const syncProductImages = (p, imgs) => {
    const clean = normalizeSlotsToImages(imgs, p?.image || 'assets/brand/hero-8.webp');
    p.images = clean;
    p.image = clean[0];
    return clean;
  };

  const renderPhotoSlots = (containerSel, slotsArr, mode) => {
    const wrap = $(containerSel);
    if (!wrap) return;
    const labels = ['Foto 1 (Principal)', 'Foto 2 (Opcional)', 'Foto 3 (Opcional)'];
    wrap.innerHTML = [0, 1, 2].map((idx) => {
      const src = String(slotsArr[idx] || '').trim();
      const hasPhoto = Boolean(src);
      return `
        <div class="photo-slot-card ${hasPhoto ? 'has-photo' : ''}" data-slot-idx="${idx}">
          <span class="photo-slot-label">${labels[idx]}</span>
          <div class="photo-slot-preview">
            ${hasPhoto ? `<img src="${esc(src)}" alt="${labels[idx]}" />` : '<span>Sin foto</span>'}
          </div>
          <div class="photo-slot-actions">
            <label class="photo-slot-upload">
              <span>${hasPhoto ? 'Cambiar' : '+ Subir'}</span>
              <input type="file" accept="image/*" multiple data-slot-upload="${mode}" data-slot-idx="${idx}" aria-label="${labels[idx]}" />
            </label>
            <button type="button" class="photo-slot-remove" data-slot-remove="${mode}" data-slot-idx="${idx}" ${hasPhoto ? '' : 'hidden'}>&times; Quitar</button>
          </div>
        </div>
      `;
    }).join('');
  };

  /* -------------------- Image Compression Helper (max 900px, JPEG 0.82) -------------------- */
  const compressImageFile = (file, maxWidth = 900, quality = 0.82) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la foto'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagen no soportado'));
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w > maxWidth) {
          h = Math.round((h * maxWidth) / w);
          w = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FAF8F5';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  /* -------------------- Persistence -------------------- */
  const persistCatalog = () => {
    if (!state.catalog) return;
    state.catalog.products = state.products;
    state.catalog.meta = {
      ...(state.catalog.meta || {}),
      generated_at: new Date().toISOString().slice(0, 10),
      saved_at_ms: Date.now(),
      total_products: state.products.length
    };
    try {
      localStorage.setItem(STORAGE_OVERRIDE, JSON.stringify(state.catalog));
    } catch (err) {
      showToast('Aviso: espacio local lleno. Descarga catalog.json para guardar.');
      console.warn(err);
    }
    syncLivePubUI();
    renderStats();
  };

  /* -------------------- 1-Tap #setup=<key> Magic Link Activation -------------------- */
  const processMagicSetupHash = () => {
    const hash = String(window.location.hash || '');
    const m = hash.match(/#?setup=([^&]+)/i);
    if (!m || !m[1]) return false;
    const key = decodeURIComponent(m[1]).trim();
    if (!key) return false;
    try { localStorage.setItem(STORAGE_GH_PUB_KEY, key); } catch { /* ignore */ }
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch {
      window.location.hash = '';
    }
    const box = $('#livePubStatus');
    if (box) {
      box.hidden = false;
      box.className = 'status-banner is-ok';
      box.textContent = '✅ Publicación EN VIVO activada en este teléfono (los cambios se ven en todo el país en ~20s).';
    }
    showToast('✅ Publicación EN VIVO activada en este teléfono');
    return true;
  };

  /* -------------------- Variant & Availability Sync Engine -------------------- */
  const parseSizesText = (str) => {
    const raw = String(str || '').trim();
    if (!raw) return [];
    const out = [];
    raw.split(/[,;|]+/).forEach((tok) => {
      const clean = tok.trim().replace(/^tallas?\s*:?\s*/i, '').trim();
      if (clean && !out.includes(clean)) out.push(clean);
    });
    return out;
  };

  const formatSizeDisplay = (sz) => {
    const s = String(sz || '').trim();
    if (!s || /^(única|unica)$/i.test(s)) return 'Única';
    return s;
  };

  const getCleanVariantColor = (v) => {
    const raw = String(v?.color || v?.color_name || '').trim();
    return /^(único|unico|estándar|estandar|varios|surtido|n\/a|-)$/i.test(raw) ? '' : raw;
  };

  const computeProductAvailabilityText = (p) => {
    if (p?.availability_summary && String(p.availability_summary).trim()) {
      return String(p.availability_summary).trim();
    }
    if (Array.isArray(p?.variants) && p.variants.length) {
      const byCol = new Map();
      let hasColor = false;
      p.variants.forEach((v) => {
        if (!v || (v.stock != null && Number(v.stock) <= 0)) return;
        const c = getCleanVariantColor(v);
        const s = formatSizeDisplay(v.size);
        if (c) hasColor = true;
        const k = c || '__S__';
        if (!byCol.has(k)) byCol.set(k, []);
        if (!byCol.get(k).includes(s)) byCol.get(k).push(s);
      });
      if (hasColor) {
        const parts = [];
        for (const [col, szs] of byCol.entries()) {
          if (col === '__S__') continue;
          const nonU = szs.filter((x) => !/^(única|unica)$/i.test(x));
          if (!nonU.length) parts.push(col);
          else if (nonU.length === 1) parts.push(`${col} talla ${nonU[0]}`);
          else parts.push(`${col}: tallas ${nonU.join(', ')}`);
        }
        if (parts.length) return parts.join(' · ');
      }
    }
    const sz = (p?.sizes && p.sizes.length) ? p.sizes : ['Única'];
    return (sz.length === 1 && /^(única|unica)$/i.test(sz[0])) ? 'Talla Única' : `Tallas: ${sz.join(', ')}`;
  };

  const parseAvailabilityToVariants = (availText, fallbackSizes, totalStock, isAvail) => {
    const raw = String(availText || '').trim();
    const variants = [];
    const seen = new Set();

    const pushVar = (color, size) => {
      const cleanColor = String(color || '').trim().replace(/[:\-–—·]+$/, '').trim();
      const cleanSize = formatSizeDisplay(size);
      const isUnica = /^(única|unica)$/i.test(cleanSize);
      const label = cleanColor
        ? (isUnica ? cleanColor : `${cleanColor} · Talla ${cleanSize}`)
        : (isUnica ? 'Talla Única' : `Talla ${cleanSize}`);
      const key = `${cleanColor.toLowerCase()}__${cleanSize.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      variants.push({
        label,
        color: cleanColor,
        color_name: cleanColor || 'Único',
        size: cleanSize,
        stock: isAvail ? 1 : 0
      });
    };

    if (raw) {
      // Split by middle-dot / bullet / pipe / semicolon, while keeping "Beige · Talla S" intact as 1 segment
      const rawTokens = raw.split(/\s*(?:[·•|;]+|\n)\s*/).map((t) => t.trim()).filter(Boolean);
      const segments = [];
      for (let i = 0; i < rawTokens.length; i++) {
        const cur = rawTokens[i];
        const next = rawTokens[i + 1];
        if (next && /^tallas?\b/i.test(next) && !/\btallas?\b/i.test(cur)) {
          segments.push(`${cur} ${next}`);
          i++;
        } else {
          segments.push(cur);
        }
      }

      segments.forEach((seg) => {
        // Pattern 1: "Color: tallas 5, 7, 9" or "Color tallas M, L" or "Color talla S"
        const m = seg.match(/^(.+?)(?:\s*:\s*|\s+)tallas?\s*:?\s*(.+)$/i);
        if (m) {
          const colorPart = m[1].trim();
          const szList = m[2].split(/\s*(?:,|\/|\by\b)\s*/i).map((x) => x.trim()).filter(Boolean);
          if (szList.length) {
            szList.forEach((sz) => pushVar(colorPart, sz));
            return;
          }
        }
        // Pattern 2: "Tallas: S, M, L" or "Talla S" (no color)
        const mSizeOnly = seg.match(/^tallas?\s*:?\s*(.+)$/i);
        if (mSizeOnly) {
          const szList = mSizeOnly[1].split(/\s*(?:,|\by\b)\s*/i).map((x) => x.trim()).filter(Boolean);
          szList.forEach((sz) => pushVar('', sz));
          return;
        }
        // Pattern 3: "Color: S, M, L"
        const mColon = seg.match(/^([^:]+):\s*(.+)$/);
        if (mColon) {
          const colorPart = mColon[1].trim();
          const szList = mColon[2].split(/\s*(?:,|\by\b)\s*/i).map((x) => x.trim()).filter(Boolean);
          if (szList.length) {
            szList.forEach((sz) => pushVar(colorPart, sz));
            return;
          }
        }
        // Pattern 4: Pure color or single label
        if (/^(xs|s|m|l|xl|xxl|xxs|\d{1,2}|s\/m|m\/l|l\/xl|única|unica)$/i.test(seg)) {
          pushVar('', seg);
        } else {
          pushVar(seg, 'Única');
        }
      });
    }

    if (!variants.length) {
      const szs = (fallbackSizes && fallbackSizes.length) ? fallbackSizes : ['Única'];
      szs.forEach((sz) => pushVar('', sz));
    }

    // Distribute total stock cleanly across variants
    const effTotal = isAvail ? Math.max(variants.length, Number(totalStock || 0) || variants.length) : 0;
    if (isAvail && variants.length) {
      const baseEach = Math.max(1, Math.floor(effTotal / variants.length));
      let rem = Math.max(0, effTotal - baseEach * variants.length);
      variants.forEach((v) => {
        v.stock = baseEach + (rem > 0 ? 1 : 0);
        if (rem > 0) rem--;
      });
    } else {
      variants.forEach((v) => { v.stock = 0; });
    }
    return variants;
  };

  const rebuildProductVariants = (p, sizesText, availText, stockVal, forceAvailBool = null) => {
    const parsedSizes = parseSizesText(sizesText);
    const nextAvail = forceAvailBool !== null ? Boolean(forceAvailBool) : isAvailable(p);
    const parsedStock = (stockVal !== undefined && stockVal !== '' && !Number.isNaN(Number(stockVal)))
      ? Math.max(0, Math.round(Number(stockVal)))
      : (nextAvail ? Math.max(1, Number(p.total_stock || 0) || 1) : 0);
    const effectiveAvail = nextAvail && parsedStock > 0;

    let cleanAvailText = String(availText ?? '').trim();

    // If advisor only changed inline sizes (no explicit color text given), preserve single color if present
    if (!cleanAvailText && parsedSizes.length) {
      const existingColors = Array.from(new Set(
        (Array.isArray(p.variants) ? p.variants : []).map(getCleanVariantColor).filter(Boolean)
      ));
      if (existingColors.length === 1) {
        const col = existingColors[0];
        const nonU = parsedSizes.filter((x) => !/^(única|unica)$/i.test(x));
        if (!nonU.length) cleanAvailText = col;
        else if (nonU.length === 1) cleanAvailText = `${col} talla ${nonU[0]}`;
        else cleanAvailText = `${col}: tallas ${nonU.join(', ')}`;
      } else {
        cleanAvailText = (parsedSizes.length === 1 && /^(única|unica)$/i.test(parsedSizes[0]))
          ? 'Talla Única'
          : `Tallas: ${parsedSizes.join(', ')}`;
      }
    }

    const rebuiltVariants = parseAvailabilityToVariants(
      cleanAvailText,
      parsedSizes.length ? parsedSizes : (p.sizes || ['Única']),
      parsedStock,
      effectiveAvail
    );

    const uniqueSizes = [];
    rebuiltVariants.forEach((v) => {
      if (v.size && !uniqueSizes.includes(v.size)) uniqueSizes.push(v.size);
    });
    parsedSizes.forEach((sz) => {
      const f = formatSizeDisplay(sz);
      if (!uniqueSizes.includes(f)) uniqueSizes.push(f);
    });

    p.sizes = uniqueSizes.length ? uniqueSizes : ['Única'];
    p.variants = rebuiltVariants;
    p.availability_summary = cleanAvailText || computeProductAvailabilityText(p);
    p.total_stock = effectiveAvail ? Math.max(1, parsedStock) : 0;
    p.available = effectiveAvail;
  };

  const syncSizePillsFromInput = (inputSel, pickerSel) => {
    const tokens = new Set(parseSizesText($(inputSel)?.value || '').map((s) => s.toUpperCase()));
    $$(`${pickerSel} .size-pill-check`).forEach((btn) => {
      btn.classList.toggle('is-selected', tokens.has(btn.dataset.sz.toUpperCase()));
    });
  };

  const toggleSizeInInput = (sz, inputSel, pickerSel) => {
    const input = $(inputSel);
    if (!input) return;
    const current = parseSizesText(input.value);
    const upper = sz.toUpperCase();
    const idx = current.findIndex((x) => x.toUpperCase() === upper);
    if (idx >= 0) current.splice(idx, 1);
    else current.push(sz);
    input.value = current.join(', ');
    syncSizePillsFromInput(inputSel, pickerSel);
  };

  /* -------------------- Stats & Filters -------------------- */
  const renderStats = () => {
    const total = state.products.length;
    const avail = state.products.filter(isAvailable).length;
    const soldout = total - avail;
    const avg = total
      ? state.products.reduce((s, p) => s + Number(p.price_usd || 0), 0) / total
      : 0;

    $('#statTotal').textContent = String(total);
    $('#statAvail').textContent = String(avail);
    $('#statSoldout').textContent = String(soldout);
    $('#statAvg').textContent = `$${avg.toFixed(0)}`;
  };

  const OFFICIAL_CATEGORIES = [
    { id: 1, slug: 'votum-sport', name: 'Votum Sport', brand_line: 'sport' },
    { id: 2, slug: 'pijamas', name: 'Pijamas', brand_line: 'store' },
    { id: 3, slug: 'casual', name: 'Ropa Casual', brand_line: 'store' },
    { id: 4, slug: 'deportivo', name: 'Otros Deportivos', brand_line: 'sport' },
    { id: 5, slug: 'accesorios', name: 'Accesorios', brand_line: 'both' },
    { id: 6, slug: 'bolsos', name: 'Bolsos y Carteras', brand_line: 'store' },
    { id: 7, slug: 'belleza', name: 'Fragancias y Belleza', brand_line: 'store' },
    { id: 8, slug: 'franelas', name: 'Franelas', brand_line: 'store' }
  ];

  const populateCategorySelects = () => {
    const knownSlugs = new Set(OFFICIAL_CATEGORIES.map((c) => c.slug));
    const extras = (state.categories || []).filter((c) => !knownSlugs.has(c.slug) && c.slug !== 'franelas-y-otros');
    const cats = [...OFFICIAL_CATEGORIES, ...extras];
    const opts = cats.map((c) => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join('');
    $('#adminCatFilter').innerHTML = `<option value="all">Todas las categorías</option>${opts}`;
    $('#addCategory').innerHTML = opts;
    $('#editCategory').innerHTML = opts;
  };

  const getFilteredProducts = () => {
    const q = norm(state.search);
    return state.products.filter((p) => {
      if (state.catFilter !== 'all' && p.category_slug !== state.catFilter && p.secondary_category !== state.catFilter) return false;
      const avail = isAvailable(p);
      if (state.statusFilter === 'available' && !avail) return false;
      if (state.statusFilter === 'soldout' && avail) return false;
      if (q) {
        const hay = norm(`${p.name} ${p.sku} ${p.category_name}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  };

  const renderInventory = () => {
    const listEl = $('#adminInventoryList');
    const loadMoreBtn = $('#adminLoadMore');
    const filtered = getFilteredProducts();

    if (!filtered.length) {
      listEl.innerHTML = `<div class="status-banner">No hay prendas que coincidan con tu búsqueda.</div>`;
      loadMoreBtn.hidden = true;
      return;
    }

    const slice = filtered.slice(0, state.visibleCount);
    listEl.innerHTML = slice.map((p) => {
      const avail = isAvailable(p);
      const sizesTxt = (p.sizes && p.sizes.length) ? p.sizes.join(', ') : 'Única';
      const availTxt = computeProductAvailabilityText(p);
      const stockNum = Number(p.total_stock ?? (avail ? 1 : 0));
      const imgs = getProductImages(p);
      const primaryImg = imgs[0] || p.image || 'assets/brand/hero-8.webp';
      const photoBadge = imgs.length > 1 ? `<span class="inv-photo-count tnum">${imgs.length} fotos</span>` : '';
      return `
        <article class="inv-row ${avail ? '' : 'is-soldout'}" data-id="${p.id}">
          <div class="inv-thumb-col">
            <img src="${esc(primaryImg)}" alt="${esc(p.name)}" class="inv-thumb" id="thumb-${p.id}" loading="lazy" />
            <button type="button" class="photo-replace-btn" data-edit-id="${p.id}" title="Gestionar hasta 3 fotos de esta prenda">
              + Fotos (${imgs.length}/3)
            </button>
          </div>
          <div>
            <div class="inv-meta-top">${esc(p.sku || '')} &middot; ${esc(p.category_name)}${photoBadge}</div>
            <div class="inv-name">${esc(p.name)}</div>
            <div class="inv-avail-line" id="avail-line-${p.id}">${esc(availTxt)}</div>
            <div class="inv-inline-controls">
              <label class="inline-price-wrap" title="Editar Precio Divisas (USD)">
                <span>$</span>
                <input type="number" step="0.01" min="0.5" class="inline-price-input tnum" data-inline-price="${p.id}" value="${Number(p.price_usd || 0).toFixed(2)}" aria-label="Precio USD de ${esc(p.name)}" />
              </label>
              <label class="inline-price-wrap" title="Precio Cashea / FINA Ref. (vacío = fórmula general)">
                <span>FINA:</span>
                <input type="number" step="0.01" min="0" class="inline-price-input tnum" data-inline-cashea="${p.id}" value="${p.cashea_usd != null ? Number(p.cashea_usd).toFixed(2) : ''}" placeholder="Auto" aria-label="Precio Cashea FINA de ${esc(p.name)}" />
              </label>
              <label class="inline-price-wrap" title="Editar tallas separadas por coma (ej: S, M, L o 5, 7, 9)">
                <span>Tallas:</span>
                <input type="text" class="inline-sizes-input" data-inline-sizes="${p.id}" value="${esc(sizesTxt)}" placeholder="S, M, L" aria-label="Tallas de ${esc(p.name)}" />
              </label>
              <label class="inline-price-wrap" title="Editar unidades en stock">
                <span>Uds:</span>
                <input type="number" step="1" min="0" class="inline-stock-input tnum" data-inline-stock="${p.id}" value="${stockNum}" aria-label="Stock de ${esc(p.name)}" />
              </label>
            </div>
          </div>
          <div class="inv-actions">
            <button type="button" class="avail-toggle ${avail ? '' : 'is-off'}" data-toggle-avail="${p.id}">
              ${avail ? 'Disponible' : 'Agotado'}
            </button>
            <div class="inv-mini-btns">
              <button type="button" class="mini-btn" data-edit-id="${p.id}">Editar</button>
              <button type="button" class="mini-btn mini-btn-danger" data-delete-id="${p.id}">Eliminar</button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    const remaining = filtered.length - slice.length;
    if (remaining > 0) {
      loadMoreBtn.hidden = false;
      loadMoreBtn.textContent = `Mostrar más prendas (${remaining} restantes)`;
    } else {
      loadMoreBtn.hidden = true;
    }
  };

  /* -------------------- Add / Edit / Delete -------------------- */
  const getSelectedSizes = (containerSel) => {
    const selected = $$(`${containerSel} .size-pill-check.is-selected`).map((b) => b.dataset.sz);
    return selected.length ? selected : ['Única'];
  };

  const handleAddProduct = (e) => {
    e.preventDefault();
    const name = $('#addName').value.trim();
    const catSlug = $('#addCategory').value;
    const price = parseFloat($('#addPrice').value);
    const casheaVal = parseFloat($('#addCasheaPrice')?.value);
    const compare = parseFloat($('#addComparePrice').value);
    const desc = $('#addDesc').value.trim();
    const photoUrl = $('#addPhotoUrl').value.trim();

    if (!name || Number.isNaN(price) || price <= 0) {
      showToast('Completa el nombre y un precio válido');
      return;
    }

    const catObj = OFFICIAL_CATEGORIES.find((c) => c.slug === catSlug)
      || state.categories.find((c) => c.slug === catSlug)
      || OFFICIAL_CATEGORIES[0];
    const maxId = state.products.reduce((m, p) => Math.max(m, Number(p.id) || 0), 0);
    const newId = maxId + 1;
    const sku = `VTM-${String(newId).padStart(4, '0')}`;
    const sizesText = $('#addSizesText')?.value.trim() || getSelectedSizes('#addSizePicker').join(', ');
    const availText = $('#addAvailabilitySummary')?.value.trim() || '';
    const stockNum = Math.max(0, parseInt($('#addStock')?.value || '5', 10) || 5);
    const mergedSlots = [...state.addPhotoSlots];
    if (!mergedSlots[0] && photoUrl) mergedSlots[0] = photoUrl;
    const cleanImgs = normalizeSlotsToImages(mergedSlots, 'assets/brand/hero-8.webp');

    const newProduct = {
      id: newId,
      sku,
      name,
      slug: norm(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `prenda-${newId}`,
      category_id: catObj ? catObj.id : 1,
      category: catObj ? catObj.slug : 'votum-sport',
      category_name: catObj ? catObj.name : 'Votum Sport',
      category_slug: catObj ? catObj.slug : 'votum-sport',
      brand_line: catObj && catObj.brand_line === 'sport' ? 'sport' : 'store',
      brand_own: Boolean(catObj && catObj.slug === 'votum-sport'),
      is_votum_sport: Boolean(catObj && catObj.slug === 'votum-sport'),
      sort_rank: 0,
      price_usd: price,
      cashea_usd: (!Number.isNaN(casheaVal) && casheaVal > 0) ? casheaVal : null,
      compare_price_usd: (!Number.isNaN(compare) && compare > price) ? compare : null,
      currency: 'USD',
      badge: (!Number.isNaN(compare) && compare > price) ? `${Math.round((1 - price / compare) * 100)}% OFF` : null,
      badge_style: 'mocha',
      is_featured: true,
      description: desc || `Nueva prenda ${name} disponible en Votum Store & Sport.`,
      image: cleanImgs[0],
      images: cleanImgs,
      sizes: ['Única'],
      variants: [],
      availability_summary: '',
      colors: [{ name: 'Único', hex: '#6A493A' }],
      total_stock: stockNum,
      available: stockNum > 0
    };

    rebuildProductVariants(newProduct, sizesText, availText, stockNum, stockNum > 0);

    state.products.unshift(newProduct);
    persistCatalog();
    renderInventory();

    // Reset form
    $('#addProductForm').reset();
    if ($('#addSizesText')) $('#addSizesText').value = 'S, M, L';
    syncSizePillsFromInput('#addSizesText', '#addSizePicker');
    state.addPhotoSlots = ['', '', ''];
    renderPhotoSlots('#addPhotoSlots', state.addPhotoSlots, 'add');
    switchTab('inventory');
    triggerAutoPublishAfterMutation(`Prenda agregada: ${name}`);
  };

  const buildAutoSummaryForSizes = (product, sizesText) => {
    const parsedSizes = parseSizesText(sizesText);
    if (!parsedSizes.length) return 'Talla Única';
    const existingColors = Array.from(new Set(
      (Array.isArray(product?.variants) ? product.variants : []).map(getCleanVariantColor).filter(Boolean)
    ));
    if (existingColors.length === 1) {
      const col = existingColors[0];
      const nonU = parsedSizes.filter((x) => !/^(única|unica)$/i.test(x));
      if (!nonU.length) return col;
      if (nonU.length === 1) return `${col} talla ${nonU[0]}`;
      return `${col}: tallas ${nonU.join(', ')}`;
    }
    if (parsedSizes.length === 1 && /^(única|unica)$/i.test(parsedSizes[0])) return 'Talla Única';
    return `Tallas: ${parsedSizes.join(', ')}`;
  };

  const syncEditAvailFromSizesIfClean = () => {
    if (state.editAvailDirty) return;
    const availInput = $('#editAvailabilitySummary');
    const sizesInput = $('#editSizesText');
    if (!availInput || !sizesInput) return;
    availInput.value = buildAutoSummaryForSizes(state.editModalProduct, sizesInput.value);
  };

  const openEditModal = (id) => {
    const p = state.products.find((x) => Number(x.id) === Number(id));
    if (!p) return;

    const existingImgs = getProductImages(p);
    state.editPhotoSlots = [existingImgs[0] || '', existingImgs[1] || '', existingImgs[2] || ''];
    renderPhotoSlots('#editPhotoSlots', state.editPhotoSlots, 'edit');

    state.editModalProduct = p;
    state.editAvailDirty = false;
    $('#editId').value = p.id;
    $('#editName').value = p.name;
    $('#editPrice').value = Number(p.price_usd || 0).toFixed(2);
    if ($('#editCasheaPrice')) {
      $('#editCasheaPrice').value = p.cashea_usd != null ? Number(p.cashea_usd).toFixed(2) : '';
    }
    $('#editCategory').value = p.category_slug || p.category || 'votum-sport';
    if ($('#editStock')) {
      $('#editStock').value = String(Number(p.total_stock ?? (isAvailable(p) ? 1 : 0)));
    }
    if ($('#editAvailable')) {
      $('#editAvailable').value = isAvailable(p) ? 'true' : 'false';
    }
    if ($('#editSizesText')) {
      $('#editSizesText').value = (p.sizes && p.sizes.length) ? p.sizes.join(', ') : 'Única';
      syncSizePillsFromInput('#editSizesText', '#editSizePicker');
    }
    if ($('#editAvailabilitySummary')) {
      $('#editAvailabilitySummary').value = computeProductAvailabilityText(p);
    }
    $('#editDesc').value = p.description || '';

    $('#editModal').classList.add('is-open');
    const modalBox = $('#editModal .edit-modal-box');
    if (modalBox) modalBox.scrollTop = 0;
  };

  const applyEditModalChanges = () => {
    const id = Number($('#editId').value);
    const p = state.products.find((x) => Number(x.id) === id);
    if (!p) return null;

    const catSlug = $('#editCategory').value;
    const catObj = OFFICIAL_CATEGORIES.find((c) => c.slug === catSlug)
      || state.categories.find((c) => c.slug === catSlug);
    const price = parseFloat($('#editPrice').value);
    const casheaRaw = $('#editCasheaPrice')?.value.trim();
    const casheaVal = casheaRaw ? parseFloat(casheaRaw) : NaN;
    const stockVal = $('#editStock')?.value;
    const availBool = $('#editAvailable') ? ($('#editAvailable').value === 'true') : isAvailable(p);
    const sizesText = $('#editSizesText')?.value.trim() || getSelectedSizes('#editSizePicker').join(', ');
    const availText = state.editAvailDirty
      ? ($('#editAvailabilitySummary')?.value.trim() || '')
      : buildAutoSummaryForSizes(p, sizesText);

    p.name = $('#editName').value.trim() || p.name;
    if (!Number.isNaN(price) && price > 0) p.price_usd = price;
    if (!Number.isNaN(casheaVal) && casheaVal > 0) {
      p.cashea_usd = casheaVal;
      delete p.cashea_base_usd;
    } else if (casheaRaw === '') {
      delete p.cashea_usd;
      delete p.cashea_base_usd;
    }
    if (catObj) {
      p.category_id = catObj.id;
      p.category = catObj.slug;
      p.category_name = catObj.name;
      p.category_slug = catObj.slug;
      p.brand_line = catObj.brand_line === 'sport' ? 'sport' : 'store';
      p.brand_own = catObj.slug === 'votum-sport';
      p.is_votum_sport = catObj.slug === 'votum-sport';
    }

    const finalStock = availBool ? Math.max(1, parseInt(stockVal || '1', 10) || 1) : 0;
    rebuildProductVariants(p, sizesText, availText, finalStock, availBool);

    p.description = $('#editDesc').value.trim();
    const updatedImgs = syncProductImages(p, state.editPhotoSlots);
    if (updatedImgs[0] && updatedImgs[0].startsWith('data:image/')) {
      state.replacedPhotos[p.sku || `VTM-${String(p.id).padStart(4, '0')}`] = {
        relPath: `assets/products_updated/${p.slug || `prenda-${p.id}`}.jpg`,
        dataUrl: updatedImgs[0]
      };
    }

    persistCatalog();
    renderInventory();
    $('#editModal').classList.remove('is-open');
    state.editModalProduct = null;
    state.editAvailDirty = false;
    return p;
  };

  const handleEditSubmit = (e) => {
    e.preventDefault();
    const p = applyEditModalChanges();
    if (p) triggerAutoPublishAfterMutation(`Actualizada: ${p.name} (${p.availability_summary})`);
  };

  /* -------------------- Cloudflare Ready ZIP Package Export -------------------- */
  const buildProductOgHtml = (p, relImgPath) => {
    const code = p.sku || `VTM-${String(p.id).padStart(4, '0')}`;
    const price = Number(p.price_usd || 0);
    const priceStr = Number.isInteger(price) ? String(price) : price.toFixed(2);
    const title = `${p.name} — $${priceStr} | Votum`;
    const desc = 'Precio Especial Divisas · Disponible con Cashea y Pago Móvil';
    const imgUrl = `https://votumstore.com/${String(relImgPath || p.image).replace(/^\/+/, '')}`;
    const target = `../?prenda=${encodeURIComponent(code)}`;
    return `<!DOCTYPE html><html lang="es-VE"><head><meta charset="UTF-8" /><title>${esc(title)}</title><meta property="og:type" content="product" /><meta property="og:title" content="${esc(title)}" /><meta property="og:description" content="${esc(desc)}" /><meta property="og:image" content="${esc(imgUrl)}" /><meta property="og:url" content="https://votumstore.com/p/${encodeURIComponent(code)}.html" /><meta name="twitter:card" content="summary_large_image" /><meta http-equiv="refresh" content="0;url=${esc(target)}" /><script>window.location.replace(${JSON.stringify(target)});</script></head><body><a href="${esc(target)}">Ver ${esc(p.name)}</a></body></html>`;
  };

  const downloadCloudflareZip = async () => {
    persistCatalog();
    persistPricing(true);

    if (typeof window.JSZip === 'undefined') {
      downloadCatalogJson();
      downloadPricingJson();
      showToast('Modo sin internet: se descargaron catalog.json y pricing_config.json');
      return;
    }

    try {
      const zip = new window.JSZip();
      const exportCatalog = JSON.parse(JSON.stringify(state.catalog));

      for (const p of exportCatalog.products) {
        const code = p.sku || `VTM-${String(p.id).padStart(4, '0')}`;
        const slug = p.slug || `prenda-${p.id}`;
        const isDataUrl = typeof p.image === 'string' && p.image.startsWith('data:image/');
        if (isDataUrl) {
          const relPath = `assets/products_updated/${slug}.jpg`;
          const base64Data = p.image.split(',')[1];
          zip.file(relPath, base64Data, { base64: true });
          p.image = relPath;
          zip.file(`p/${code}.html`, buildProductOgHtml(p, relPath));
        } else if (state.replacedPhotos[code]) {
          zip.file(`p/${code}.html`, buildProductOgHtml(p, p.image));
        }
      }

      zip.file('data/catalog.json', JSON.stringify(exportCatalog, null, 2) + '\n');
      zip.file('data/pricing_config.json', JSON.stringify(state.pricing, null, 2) + '\n');
      zip.file('LEEME_COMO_PUBLICAR.txt', [
        'VOTUM STORE & SPORT — ACTUALIZACIÓN RÁPIDA CLOUDFLARE PAGES',
        '1. Descomprime este ZIP dentro de tu carpeta web_votum/ (reemplazando archivos existentes).',
        '2. Arrastra la carpeta web_votum/ a Cloudflare Pages o sube los archivos a GitHub.',
        '3. Listo: tus fotos nuevas, precios, tallas y tasa Euro BCV quedan publicados en 15 segundos.'
      ].join('\n'));

      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `votum_cloudflare_${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast('Paquete listo para Cloudflare (ZIP) descargado');
    } catch (err) {
      console.error(err);
      downloadCatalogJson();
      showToast('Se descargó catalog.json actualizado');
    }
  };

  /* -------------------- Export JSON & CSV Template -------------------- */
  const triggerDownload = (filename, content, mime) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const downloadCatalogJson = () => {
    persistCatalog();
    const pretty = JSON.stringify(state.catalog, null, 2);
    triggerDownload('catalog.json', pretty, 'application/json;charset=utf-8');
    showToast('catalog.json descargado');
  };

  /* -------------------- Daily Euro BCV & Option 3 Pricing Control -------------------- */
  const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
  const fmtVE = (n) => {
    const [ip, dp] = round2(n).toFixed(2).split('.');
    return `${ip.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dp}`;
  };
  const fmtCOPInt = (n) => Math.round(Number(n || 0)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');

  const clampNum = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const calcSampleFina = (divisasUsd, euroRate, pmPct, casheaPmPct, casheaExtraPct, ivaPct) => {
    const ivaMult = 1 + ivaPct / 100;
    const pmRef = round2(divisasUsd * (1 + pmPct / 100));
    const pmBs = round2(pmRef * euroRate);
    const casheaUsd = Math.round(divisasUsd * (1 + casheaPmPct / 100) * (1 + casheaExtraPct / 100) * ivaMult);
    const finaBase = round2(casheaUsd / ivaMult);
    const casheaBs = round2(Math.max(casheaUsd, finaBase * ivaMult) * euroRate);
    return { pmRef, pmBs, casheaUsd, casheaBs };
  };

  const computeEffectiveLivePct = (rawPct) => {
    const cushion = Number(state.pricing.auto_fx_cushion_pct ?? state.pricing.pm_cushion_pct ?? 0);
    const floorPct = Number(state.pricing.pm_min_floor_pct ?? 5.0);
    const capPct = Number(state.pricing.pm_max_cap_pct ?? 35.0);
    const roundedInt = Math.floor(Number(rawPct || 0) + cushion + 0.5);
    return clampNum(roundedInt, floorPct, capPct);
  };

  const getVetStatus = () => {
    const now = new Date();
    const vetHour = (now.getUTCHours() + 20) % 24;
    const vetMin = now.getUTCMinutes();
    const vetDate = new Date(now.getTime() - 4 * 3600 * 1000);
    const ymdh = vetDate.toISOString().slice(0, 13).replace(/[-T]/g, '');
    const h12 = vetHour % 12 === 0 ? 12 : vetHour % 12;
    const ampm = vetHour >= 12 ? 'p. m.' : 'a. m.';
    const timeStr = `${String(h12).padStart(2, '0')}:${String(vetMin).padStart(2, '0')} ${ampm} VET`;
    const startH = Number(state.pricing.auto_fx_start_hour_vet ?? 8);
    const endH = Number(state.pricing.auto_fx_end_hour_vet ?? 20);
    const inWindow = vetHour >= startH && vetHour < endH;
    return { vetHour, ymdh, timeStr, inWindow };
  };

  const renderPricingUI = () => {
    const staticEuro = Number(state.pricing.euro_bcv_rate ?? DEFAULT_PRICING.euro_bcv_rate);
    const copRate = Number(state.pricing.cop_rate ?? DEFAULT_PRICING.cop_rate);
    const staticPmPct = Number(state.pricing.pago_movil_factor_pct ?? DEFAULT_PRICING.pago_movil_factor_pct);
    const casheaExtraPct = Number(state.pricing.cashea_extra_pct ?? DEFAULT_PRICING.cashea_extra_pct);
    const ivaPct = Number(state.pricing.iva_pct ?? DEFAULT_PRICING.iva_pct);
    const autoLive = state.pricing.auto_live_fx !== false;
    const casheaFollows = Boolean(state.pricing.cashea_follows_live_fx);
    const cushion = Number(state.pricing.auto_fx_cushion_pct ?? state.pricing.pm_cushion_pct ?? 0);
    const floorPct = Number(state.pricing.pm_min_floor_pct ?? 5.0);
    const capPct = Number(state.pricing.pm_max_cap_pct ?? 35.0);

    if ($('#euroBcvInput')) $('#euroBcvInput').value = staticEuro.toFixed(2);
    if ($('#copRateInput')) $('#copRateInput').value = String(Math.round(copRate));
    if ($('#pmFactorInput')) $('#pmFactorInput').value = String(staticPmPct);
    if ($('#casheaExtraInput')) $('#casheaExtraInput').value = String(casheaExtraPct);
    if ($('#ivaPctInput')) $('#ivaPctInput').value = String(ivaPct);
    if ($('#autoLiveFxToggle')) $('#autoLiveFxToggle').checked = autoLive;
    if ($('#casheaLiveToggle')) $('#casheaLiveToggle').checked = casheaFollows;
    if ($('#pmCushionInput')) $('#pmCushionInput').value = String(cushion);
    if ($('#pmFloorInput')) $('#pmFloorInput').value = String(floorPct);
    if ($('#pmCapInput')) $('#pmCapInput').value = String(capPct);
    const clarityId = String(state.pricing.clarity_project_id || state.liveFx?.clarity_project_id || '').trim();
    if ($('#clarityIdInput')) $('#clarityIdInput').value = clarityId;
    const clarityStatus = $('#clarityStatusVal');
    if (clarityStatus) {
      const active = /^[a-z0-9]{6,20}$/i.test(clarityId);
      clarityStatus.textContent = active ? `Activo (${clarityId})` : 'Pendiente de activar';
      clarityStatus.style.color = active ? 'var(--success)' : 'var(--ink-muted)';
    }

    const vet = getVetStatus();
    const banner = $('#fxScheduleBanner');
    const badge = $('#fxScheduleBadge');
    const clockEl = $('#fxVetClockStatus');
    if (banner) banner.classList.toggle('is-overnight', !vet.inWindow || !autoLive);
    if (badge) {
      badge.textContent = autoLive
        ? 'AUTOMÁTICO ACTIVO · 8:00 AM – 8:00 PM (Hora Venezuela)'
        : 'MODO MANUAL · Actualización automática pausada';
    }
    if (clockEl) {
      const modeDesc = !autoLive
        ? 'Usando valores manuales'
        : (vet.inWindow ? 'Ventana activa (actualiza cada hora)' : 'Horario nocturno · Tasa de cierre 8:00 PM congelada');
      clockEl.textContent = `${vet.timeStr} · ${modeDesc}`;
    }

    const hasLive = Boolean(state.liveFx && state.liveFx.euro_bcv > 0);
    const livePmPct = hasLive
      ? (state.liveFx.raw_pct != null ? computeEffectiveLivePct(state.liveFx.raw_pct) : Number(state.liveFx.live_pm_pct || staticPmPct))
      : null;

    if ($('#liveEuroVal')) $('#liveEuroVal').textContent = `Bs. ${fmtVE(hasLive ? state.liveFx.euro_bcv : staticEuro)}`;
    if ($('#liveWindowVal')) {
      $('#liveWindowVal').textContent = vet.inWindow
        ? 'En vivo (8 AM – 8 PM)'
        : 'Cierre 8:00 PM (congelada)';
    }
    if ($('#livePctVal')) {
      $('#livePctVal').textContent = hasLive
        ? `${Math.round(livePmPct)}% (base ${fmtVE(state.liveFx.raw_pct ?? livePmPct)}%)`
        : `${Math.round(staticPmPct)}% (respaldo)`;
    }
    if ($('#liveTimeVal')) {
      $('#liveTimeVal').textContent = (hasLive && state.liveFx.updated_vet)
        ? state.liveFx.updated_vet
        : ((hasLive && state.liveFx.ts)
          ? new Date(state.liveFx.ts).toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })
          : '—');
    }

    const useLiveNow = autoLive && hasLive;
    const effEuro = useLiveNow ? state.liveFx.euro_bcv : staticEuro;
    const effPm = useLiveNow ? livePmPct : staticPmPct;
    const effCasheaPm = (useLiveNow && casheaFollows) ? livePmPct : staticPmPct;

    const preview = $('#fxPreview');
    if (preview) {
      const s50 = calcSampleFina(50, effEuro, effPm, effCasheaPm, casheaExtraPct, ivaPct);
      const s30 = calcSampleFina(30, effEuro, effPm, effCasheaPm, casheaExtraPct, ivaPct);
      const cop50 = fmtCOPInt(50 * copRate);
      const cop30 = fmtCOPInt(30 * copRate);
      preview.innerHTML =
        `Prenda <strong>$50</strong> &rarr; Divisas: <strong>$50,00</strong> | Pesos: <strong>$${cop50} COP</strong> | Pago Móvil (${Math.round(effPm)}%): <strong>Bs. ${fmtVE(s50.pmBs)}</strong> | Cashea: <strong>Ref. ${fmtVE(s50.casheaUsd)}</strong> (<strong>Bs. ${fmtVE(s50.casheaBs)}</strong>)<br />` +
        `Prenda <strong>$30</strong> &rarr; Divisas: <strong>$30,00</strong> | Pesos: <strong>$${cop30} COP</strong> | Pago Móvil (${Math.round(effPm)}%): <strong>Bs. ${fmtVE(s30.pmBs)}</strong> | Cashea: <strong>Ref. ${fmtVE(s30.casheaUsd)}</strong> (<strong>Bs. ${fmtVE(s30.casheaBs)}</strong>)`;
    }
  };

  const readPricingFromInputs = () => {
    const euroRate = parseFloat($('#euroBcvInput')?.value);
    const copRate = parseFloat($('#copRateInput')?.value);
    const pmPct = parseFloat($('#pmFactorInput')?.value);
    const casheaExtraPct = parseFloat($('#casheaExtraInput')?.value);
    const ivaPct = parseFloat($('#ivaPctInput')?.value);
    const cushion = parseFloat($('#pmCushionInput')?.value);
    const floorPct = parseFloat($('#pmFloorInput')?.value);
    const capPct = parseFloat($('#pmCapInput')?.value);
    state.pricing = {
      ...DEFAULT_PRICING,
      ...state.pricing,
      euro_bcv_rate: Number.isNaN(euroRate) ? DEFAULT_PRICING.euro_bcv_rate : Math.max(0, euroRate),
      cop_rate: Number.isNaN(copRate) ? DEFAULT_PRICING.cop_rate : Math.max(500, Math.round(copRate)),
      pago_movil_factor_pct: Number.isNaN(pmPct) ? DEFAULT_PRICING.pago_movil_factor_pct : Math.max(0, pmPct),
      cashea_extra_pct: Number.isNaN(casheaExtraPct) ? DEFAULT_PRICING.cashea_extra_pct : Math.max(0, casheaExtraPct),
      iva_pct: Number.isNaN(ivaPct) ? DEFAULT_PRICING.iva_pct : Math.max(0, ivaPct),
      auto_live_fx: Boolean($('#autoLiveFxToggle')?.checked),
      cashea_follows_live_fx: Boolean($('#casheaLiveToggle')?.checked),
      auto_fx_cushion_pct: Number.isNaN(cushion) ? 0 : Math.max(0, cushion),
      pm_cushion_pct: Number.isNaN(cushion) ? 0 : Math.max(0, cushion),
      pm_min_floor_pct: Number.isNaN(floorPct) ? 5.0 : Math.max(0, floorPct),
      pm_max_cap_pct: Number.isNaN(capPct) ? 35.0 : Math.max(1, capPct),
      clarity_project_id: String($('#clarityIdInput')?.value || '').trim().replace(/[^a-zA-Z0-9]/g, ''),
      updated_at: new Date().toISOString().slice(0, 10)
    };
  };

  const persistPricing = (silent = false) => {
    readPricingFromInputs();
    try {
      localStorage.setItem(STORAGE_PRICING, JSON.stringify(state.pricing));
    } catch { /* ignore */ }
    renderPricingUI();
    if (!silent) showToast('Configuración de precios y tasas guardada');
  };

  const refreshLiveRatesAdmin = async (force = true) => {
    const btn = $('#refreshLiveFxBtn');
    if (btn && force) {
      btn.disabled = true;
      btn.textContent = 'Consultando...';
    }
    try {
      const vet = getVetStatus();
      if (!force) {
        // Load automatic cloud/local feed first on page open
        const isLocal = ['127.0.0.1', 'localhost'].includes(window.location.hostname);
        const feedUrl = isLocal
          ? `data/live_fx.json?h=${vet.ymdh}`
          : `${state.pricing.auto_fx_feed_url || DEFAULT_PRICING.auto_fx_feed_url}?h=${vet.ymdh}`;
        try {
          const fRes = await fetch(feedUrl, { cache: 'no-store' });
          if (fRes.ok) {
            const fd = await fRes.json();
            if (Number(fd?.euro_bcv) > 0) {
              const rawBase = fd.base_pct != null ? Number(fd.base_pct) : Number(fd.pm_pct || 0);
              state.liveFx = {
                euro_bcv: Number(fd.euro_bcv),
                raw_pct: rawBase,
                live_pm_pct: computeEffectiveLivePct(rawBase),
                clarity_project_id: fd.clarity_project_id || '',
                updated_vet: fd.updated_vet || '',
                ts: Date.now()
              };
              renderPricingUI();
              return;
            }
          }
        } catch { /* fallback to cache or live */ }
      }

      const [eurRes, p2pRes] = await Promise.all([
        fetch(BCV_EURO_API_URL, { cache: 'no-store' }),
        fetch(CRIPTOYA_P2P_URL, { cache: 'no-store' }).catch(() => null)
      ]);
      if (!eurRes.ok) throw new Error(`Euro BCV HTTP ${eurRes.status}`);
      const eurData = await eurRes.json();
      const euroBcv = Number(eurData?.promedio);
      if (!euroBcv || euroBcv <= 0) throw new Error('Euro BCV inválido');

      let usdtBuy = null;
      if (p2pRes && p2pRes.ok) {
        const p2pData = await p2pRes.json();
        const v = Number(p2pData?.totalAsk || p2pData?.ask);
        if (v > 0) usdtBuy = v;
      }
      if (!usdtBuy) {
        const fbRes = await fetch(DOLARAPI_FALLBACK_URL, { cache: 'no-store' });
        if (fbRes.ok) {
          const fbData = await fbRes.json();
          const v = Number(fbData?.promedio);
          if (v > 0) usdtBuy = v;
        }
      }
      if (!usdtBuy) throw new Error('Referencia no disponible');

      const rawPct = round2(((usdtBuy / euroBcv) - 1) * 100);
      const livePmPct = computeEffectiveLivePct(rawPct);
      state.liveFx = {
        euro_bcv: euroBcv,
        ref_buy: usdtBuy,
        raw_pct: rawPct,
        live_pm_pct: livePmPct,
        updated_vet: `${vet.timeStr} (manual)`,
        ts: Date.now(),
        updated_at: new Date().toISOString()
      };
      if ($('#euroBcvInput')) $('#euroBcvInput').value = euroBcv.toFixed(2);
      try { localStorage.setItem(STORAGE_LIVE_FX, JSON.stringify(state.liveFx)); } catch { /* ignore */ }
      renderPricingUI();
      if (force) showToast(`Tasas actualizadas: Euro Bs. ${fmtVE(euroBcv)} · PM +${livePmPct.toFixed(2)}%`);
    } catch (err) {
      if (force) showToast(`No se pudo actualizar (${err.message}). Usando cierre guardado.`);
      renderPricingUI();
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Refrescar Tasas En Vivo Ahora';
      }
    }
  };

  const downloadPricingJson = () => {
    persistPricing(true);
    triggerDownload('pricing_config.json', JSON.stringify(state.pricing, null, 2) + '\n', 'application/json;charset=utf-8');
    showToast('pricing_config.json descargado');
  };

  const downloadCsvTemplate = () => {
    const csvEsc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['sku', 'nombre', 'precio_divisas', 'precio_fina_cashea', 'categoria', 'tallas', 'disponible', 'imagen', 'descripcion'].join(',');
    const rows = state.products.map((p) => [
      csvEsc(p.sku),
      csvEsc(p.name),
      csvEsc(Number(p.price_usd || 0).toFixed(2)),
      csvEsc(p.cashea_usd != null ? Number(p.cashea_usd).toFixed(2) : ''),
      csvEsc(p.category_slug),
      csvEsc((p.sizes || ['Única']).join('|')),
      csvEsc(isAvailable(p) ? 'SI' : 'NO'),
      csvEsc(p.image),
      csvEsc(p.description || '')
    ].join(','));
    triggerDownload('votum_inventario_fina.csv', `\uFEFF${header}\n${rows.join('\n')}`, 'text/csv;charset=utf-8');
    showToast(`Plantilla CSV con ${state.products.length} prendas descargada`);
  };

  /* -------------------- FINA CSV / Excel Bulk Import -------------------- */
  const parseCsvRows = (text) => {
    const sep = (text.split(/\r?\n/)[0] || '').includes(';') && !(text.split(/\r?\n/)[0] || '').includes(',') ? ';' : ',';
    const rows = [];
    let row = [];
    let field = '';
    let inQ = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      const next = text[i + 1];
      if (inQ) {
        if (c === '"' && next === '"') { field += '"'; i++; }
        else if (c === '"') inQ = false;
        else field += c;
      } else if (c === '"') inQ = true;
      else if (c === sep) { row.push(field.trim()); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && next === '\n') i++;
        row.push(field.trim());
        if (row.some((v) => v !== '')) rows.push(row);
        row = []; field = '';
      } else field += c;
    }
    if (field !== '' || row.length > 0) {
      row.push(field.trim());
      if (row.some((v) => v !== '')) rows.push(row);
    }
    return rows;
  };

  const handleFinaCsvImport = async (file) => {
    const box = $('#finaImportStatus');
    if (box) { box.hidden = false; box.className = 'status-banner'; box.textContent = 'Procesando archivo CSV de FINA...'; }
    try {
      const text = (await file.text()).replace(/^\uFEFF/, '');
      const rows = parseCsvRows(text);
      if (rows.length < 2) throw new Error('El CSV debe tener encabezados y al menos 1 producto');

      const hdr = rows[0].map((h) => norm(h));
      const findCol = (aliases) => {
        for (const a of aliases) {
          const i = hdr.findIndex((h) => h === norm(a) || h.includes(norm(a)));
          if (i !== -1) return i;
        }
        return -1;
      };

      const iSku = findCol(['sku', 'codigo', 'cod']);
      const iName = findCol(['nombre', 'producto', 'prenda', 'descripcion', 'articulo']);
      const iDiv = findCol(['precio divisas', 'precio_divisas', 'divisas', 'precio_usd', 'precio usd']);
      const iCashea = findCol(['precio fina cashea', 'precio_fina_cashea', 'cashea_usd', 'precio cashea', 'fina']);
      const iCasheaBase = findCol(['cashea base', 'cashea_base', 'base imponible']);
      const iStock = findCol(['stock', 'cantidad', 'existencia', 'disponible']);

      const bySku = new Map(state.products.map((p) => [String(p.sku || '').toUpperCase(), p]));
      const byName = new Map(state.products.map((p) => [norm(p.name), p]));
      const parseNum = (v) => {
        if (!v) return NaN;
        const clean = String(v).replace(/[^0-9.,]/g, '');
        if (clean.includes(',') && clean.includes('.')) {
          return parseFloat(clean.replace(/\./g, '').replace(',', '.'));
        }
        return parseFloat(clean.replace(',', '.'));
      };

      let matched = 0;
      for (let r = 1; r < rows.length; r++) {
        const cols = rows[r];
        const skuVal = iSku >= 0 ? String(cols[iSku] || '').trim().toUpperCase() : '';
        const nameVal = iName >= 0 ? String(cols[iName] || '').trim() : '';
        const target = (skuVal && bySku.get(skuVal)) || (nameVal && byName.get(norm(nameVal)));
        if (!target) continue;

        if (iDiv >= 0) {
          const d = parseNum(cols[iDiv]);
          if (!Number.isNaN(d) && d > 0) target.price_usd = d;
        }
        if (iCasheaBase >= 0) {
          const cb = parseNum(cols[iCasheaBase]);
          if (!Number.isNaN(cb) && cb > 0) {
            target.cashea_base_usd = cb;
            target.cashea_usd = round2(cb * (1 + Number(state.pricing.iva_pct || 16) / 100));
          }
        }
        if (iCashea >= 0) {
          const c = parseNum(cols[iCashea]);
          if (!Number.isNaN(c) && c > 0) {
            target.cashea_usd = c;
            delete target.cashea_base_usd;
          }
        }
        if (iStock >= 0 && cols[iStock] !== '') {
          const rawS = norm(cols[iStock]);
          if (['no', '0', 'agotado', 'false'].includes(rawS)) {
            target.available = false;
            target.total_stock = 0;
          } else {
            const n = parseInt(rawS, 10);
            target.available = Number.isNaN(n) ? true : n > 0;
            target.total_stock = Number.isNaN(n) ? Math.max(1, target.total_stock || 5) : Math.max(0, n);
          }
        }
        matched++;
      }

      persistCatalog();
      renderInventory();
      if (box) {
        box.className = 'status-banner is-ok';
        box.textContent = `¡Listo! Se actualizaron ${matched} prendas desde tu archivo FINA. Recuerda descargar el Paquete Cloudflare (ZIP) al terminar.`;
      }
      showToast(`${matched} prendas sincronizadas desde FINA`);
    } catch (err) {
      if (box) {
        box.className = 'status-banner is-err';
        box.textContent = `Error leyendo CSV de FINA: ${err.message}`;
      }
    }
  };

  /* -------------------- Google Sheets Live Validator -------------------- */
  const testAndSaveSheets = async () => {
    const url = $('#sheetsUrlInput').value.trim();
    const box = $('#sheetsStatus');
    box.hidden = false;

    if (!url || !url.startsWith('http')) {
      box.className = 'status-banner is-err';
      box.textContent = 'Pega un enlace válido (https://docs.google.com/...output=csv).';
      return;
    }

    box.className = 'status-banner';
    box.textContent = 'Probando conexión con Google Sheets...';

    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const lines = text.trim().split(/\r?\n/).filter(Boolean);
      if (lines.length < 2) throw new Error('El CSV está vacío o tiene menos de 2 filas');

      localStorage.setItem(STORAGE_SHEETS_URL, url);
      box.className = 'status-banner is-ok';
      box.textContent = `¡Conectado! Se detectaron ${lines.length - 1} filas activas. La tienda leerá tu Google Sheet en vivo automáticamente.`;
      showToast('Google Sheets conectado en vivo');
    } catch (err) {
      box.className = 'status-banner is-err';
      box.textContent = `No se pudo leer el CSV (${err.message}). Verifica que la hoja esté publicada como CSV público.`;
    }
  };

  /* -------------------- Live Publish to GitHub Pages (~20s Live for All Customers) -------------------- */
  const getSavedPubKey = () => {
    try { return (localStorage.getItem(STORAGE_GH_PUB_KEY) || '').trim(); }
    catch { return ''; }
  };

  const syncLivePubUI = () => {
    const hasKey = Boolean(getSavedPubKey());
    const hasDraft = Boolean(localStorage.getItem(STORAGE_OVERRIDE));
    const badge = $('#livePubBadge');
    const clearKeyBtn = $('#clearPubKeyBtn');
    const clearDraftBtn = $('#clearLocalDraftBtn');
    const keyInput = $('#livePubKeyInput');

    if (badge) {
      badge.classList.toggle('is-ready', hasKey);
      badge.textContent = hasKey
        ? 'Publicación en vivo lista'
        : 'Vista previa local';
    }
    if (clearKeyBtn) clearKeyBtn.hidden = !hasKey;
    if (clearDraftBtn) clearDraftBtn.hidden = !hasDraft;
    if (keyInput && hasKey && !keyInput.value) {
      keyInput.placeholder = 'Llave guardada en este dispositivo (lista para publicar)';
    }
  };

  const utf8ToBase64 = (str) => {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    const chunkSize = 8192;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(bin);
  };

  /* Upload pending base64 product photos to GitHub static assets (ZERO base64 bloat in catalog.json!) */
  const uploadPendingDataImagesToGitHub = async (explicitRepo, headers, statusBox) => {
    const pendingJobs = [];
    for (const p of state.products) {
      const imgs = getProductImages(p);
      imgs.forEach((src, idx) => {
        if (typeof src === 'string' && src.startsWith('data:image/')) {
          pendingJobs.push({ p, imgs, idx, src });
        }
      });
    }
    if (!pendingJobs.length) return 0;

    const [owner, repoName] = String(explicitRepo || LIVE_GH_REPO).split('/');
    const pagesBase = `https://${owner}.github.io/${repoName}`;
    let uploaded = 0;

    for (let i = 0; i < pendingJobs.length; i++) {
      const job = pendingJobs[i];
      if (statusBox) {
        statusBox.textContent = `Subiendo foto ${i + 1}/${pendingJobs.length}...`;
      }
      const base64Data = job.src.split(',')[1];
      if (!base64Data) continue;
      const safeSlug = String(job.p.slug || job.p.sku || `prenda-${job.p.id}`)
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-|-$/g, '') || `prenda-${job.p.id}`;
      const filename = `${safeSlug}-${job.idx + 1}-${Date.now()}.jpg`;
      const relPath = `assets/products/uploads/${filename}`;
      const imgApi = `https://api.github.com/repos/${explicitRepo}/contents/${relPath}`;

      const putImg = await fetch(imgApi, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          message: `Panel Asesoras: subir foto ${job.idx + 1} de ${job.p.name}`,
          content: base64Data
        })
      });
      if (!putImg.ok) {
        const errBody = await putImg.json().catch(() => ({}));
        throw new Error(`Foto ${i + 1}: ${errBody.message || `HTTP ${putImg.status}`}`);
      }
      const publicUrl = `${pagesBase}/${relPath}`;
      job.imgs[job.idx] = publicUrl;
      syncProductImages(job.p, job.imgs);
      uploaded++;
    }

    if (uploaded > 0) {
      persistCatalog();
      renderInventory();
    }
    return uploaded;
  };

  const publishCatalogLive = async (explicitToken = null, explicitRepo = LIVE_GH_REPO, explicitPath = LIVE_GH_CATALOG_PATH, statusBoxSel = '#livePubStatus') => {
    persistCatalog();
    const box = $(statusBoxSel);
    const token = (explicitToken || $('#livePubKeyInput')?.value.trim() || getSavedPubKey()).trim();

    if (!token) {
      const msg = 'Guardado en vista previa de este teléfono. Para publicarlo a todas las clientas, pega tu Llave de Publicación arriba (solo 1 vez) o usa /talla en Telegram.';
      if (box) {
        box.hidden = false;
        box.className = 'status-banner';
        box.textContent = msg;
      }
      showToast('Guardado en vista previa local (falta Llave para publicar en vivo)');
      return false;
    }

    if (box) {
      box.hidden = false;
      box.className = 'status-banner';
      box.textContent = 'Publicando cambios en vivo para todas las clientas...';
    }

    const btn = $('#publishLiveBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Publicando en vivo...'; }

    try {
      const apiBase = `https://api.github.com/repos/${explicitRepo}/contents/${explicitPath}`;
      const headers = {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json'
      };

      // Step 1: Upload any newly added compressed photos as static JPEGs (zero base64 bloat in catalog.json)
      await uploadPendingDataImagesToGitHub(explicitRepo, headers, box);

      if (box) box.textContent = 'Publicando catálogo actualizado en vivo...';

      let sha = undefined;
      const getRes = await fetch(apiBase, { headers });
      if (getRes.ok) {
        const existing = await getRes.json();
        sha = existing.sha;
      } else if (getRes.status === 401 || getRes.status === 403) {
        throw new Error('Llave de publicación inválida o sin permiso de escritura');
      }

      const jsonStr = JSON.stringify(state.catalog, null, 2) + '\n';
      const contentB64 = utf8ToBase64(jsonStr);

      const putRes = await fetch(apiBase, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          message: `Panel Asesoras: actualizar catálogo Votum (${state.products.length} prendas)`,
          content: contentB64,
          sha
        })
      });

      if (!putRes.ok) {
        const errBody = await putRes.json().catch(() => ({}));
        throw new Error(errBody.message || `HTTP ${putRes.status}`);
      }

      // Keep local draft with matching saved_at_ms so this phone sees updates immediately during the ~20s CDN propagation;
      // store.js clears it cleanly once GitHub Pages serves the same/newer timestamp.
      syncLivePubUI();

      if (box) {
        box.className = 'status-banner is-ok';
        box.textContent = '✅ Publicado EN VIVO para todas las clientas (~20 seg en votumstore.com).';
      }
      showToast('✅ Publicado EN VIVO para todas las clientas (~20 seg)');
      return true;
    } catch (err) {
      if (box) {
        box.className = 'status-banner is-err';
        box.textContent = `No se pudo publicar en vivo (${err.message}). Tus cambios siguen guardados en vista previa local.`;
      }
      showToast(`Error publicando: ${err.message}`);
      return false;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Guardar y Publicar en Vivo'; }
    }
  };

  const triggerAutoPublishAfterMutation = (localMessage) => {
    const token = getSavedPubKey();
    if (token) {
      showToast(`${localMessage} · Publicando en vivo...`);
      state.publishQueue = state.publishQueue
        .then(() => publishCatalogLive(token))
        .catch(() => false);
      return;
    }
    showToast(`${localMessage} (vista previa local)`);
    const box = $('#livePubStatus');
    if (box) {
      box.hidden = false;
      box.className = 'status-banner';
      box.textContent = 'Guardado en vista previa de este teléfono. Para publicar en vivo para todo el país, activa este teléfono en 1 clic con tu enlace privado de Telegram o pega tu Llave arriba.';
    }
  };

  /* -------------------- Optional 1-Click GitHub Publish (Tab 4) -------------------- */
  const publishToGitHub = async () => {
    const repo = $('#ghRepo')?.value.trim() || LIVE_GH_REPO;
    const path = $('#ghPath')?.value.trim() || LIVE_GH_CATALOG_PATH;
    const token = $('#ghToken')?.value.trim() || getSavedPubKey();
    return publishCatalogLive(token, repo, path, '#ghPublishStatus');
  };

  /* -------------------- Tabs & PIN Gate -------------------- */
  const switchTab = (tabName) => {
    $$('.admin-tab').forEach((t) => t.classList.toggle('is-active', t.dataset.tab === tabName));
    $$('.admin-panel').forEach((p) => p.classList.toggle('is-active', p.id === `tab-${tabName}`));
  };

  const unlockAdmin = () => {
    sessionStorage.setItem(SESSION_UNLOCK, '1');
    $('#pinGate').style.display = 'none';
    $('#adminShell').classList.add('is-unlocked');
  };

  const lockAdmin = () => {
    sessionStorage.removeItem(SESSION_UNLOCK);
    $('#adminShell').classList.remove('is-unlocked');
    $('#pinGate').style.display = 'flex';
    $('#pinInput').value = '';
    $('#pinInput').focus();
  };

  /* -------------------- Events & Init -------------------- */
  const bindEvents = () => {
    // PIN Submit
    $('#pinForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const savedPin = localStorage.getItem(STORAGE_PIN) || DEFAULT_PIN;
      const entered = $('#pinInput').value.trim();
      if (entered === savedPin) {
        $('#pinError').textContent = '';
        unlockAdmin();
      } else {
        $('#pinError').textContent = 'PIN incorrecto. Intenta de nuevo.';
        $('#pinInput').select();
      }
    });

    $('#lockBtn')?.addEventListener('click', lockAdmin);

    // Tabs
    $$('.admin-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Inventory filters
    $('#adminSearch')?.addEventListener('input', (e) => {
      state.search = e.target.value;
      state.visibleCount = ADMIN_PAGE_SIZE;
      renderInventory();
    });
    $('#adminCatFilter')?.addEventListener('change', (e) => {
      state.catFilter = e.target.value;
      state.visibleCount = ADMIN_PAGE_SIZE;
      renderInventory();
    });
    $('#adminStatusFilter')?.addEventListener('change', (e) => {
      state.statusFilter = e.target.value;
      state.visibleCount = ADMIN_PAGE_SIZE;
      renderInventory();
    });
    $('#adminLoadMore')?.addEventListener('click', () => {
      state.visibleCount += ADMIN_PAGE_SIZE;
      renderInventory();
    });

    // Inventory list actions (1-tap Disponible/Agotado, Edit, 2-tap Delete without blocked window.confirm)
    $('#adminInventoryList')?.addEventListener('click', (e) => {
      const toggleBtn = e.target.closest('[data-toggle-avail]');
      if (toggleBtn) {
        const id = Number(toggleBtn.dataset.toggleAvail);
        const p = state.products.find((x) => Number(x.id) === id);
        if (!p) return;
        const nextAvail = !isAvailable(p);
        const nextStock = nextAvail ? Math.max(5, Number(p.total_stock || 0)) : 0;
        rebuildProductVariants(p, (p.sizes || []).join(', '), computeProductAvailabilityText(p), nextStock, nextAvail);
        persistCatalog();
        renderInventory();
        triggerAutoPublishAfterMutation(`${p.name}: ${nextAvail ? 'Disponible' : 'Agotado'}`);
        return;
      }

      const editBtn = e.target.closest('[data-edit-id]');
      if (editBtn) {
        openEditModal(editBtn.dataset.editId);
        return;
      }

      const delBtn = e.target.closest('[data-delete-id]');
      if (delBtn) {
        const id = Number(delBtn.dataset.deleteId);
        const p = state.products.find((x) => Number(x.id) === id);
        if (!p) return;

        // 2-tap mobile-safe confirmation (NEVER blocked in iOS/WhatsApp/Telegram WebViews!)
        if (state.pendingDeleteId !== id) {
          $$('#adminInventoryList [data-delete-id].is-confirming').forEach((b) => {
            b.classList.remove('is-confirming');
            b.textContent = 'Eliminar';
          });
          state.pendingDeleteId = id;
          delBtn.classList.add('is-confirming');
          delBtn.textContent = '¿Confirmar?';
          clearTimeout(state.pendingDeleteTimer);
          state.pendingDeleteTimer = setTimeout(() => {
            state.pendingDeleteId = null;
            delBtn.classList.remove('is-confirming');
            delBtn.textContent = 'Eliminar';
          }, 4500);
          showToast(`Toca "¿Confirmar?" para eliminar ${p.name}`);
          return;
        }

        clearTimeout(state.pendingDeleteTimer);
        state.pendingDeleteId = null;
        state.products = state.products.filter((x) => Number(x.id) !== id);
        persistCatalog();
        renderInventory();
        triggerAutoPublishAfterMutation(`Eliminada: ${p.name}`);
      }
    });

    $('#adminInventoryList')?.addEventListener('change', async (e) => {
      const priceInput = e.target.closest('[data-inline-price]');
      if (priceInput) {
        const id = Number(priceInput.dataset.inlinePrice);
        const val = parseFloat(priceInput.value);
        const p = state.products.find((x) => Number(x.id) === id);
        if (!p || Number.isNaN(val) || val <= 0) return;
        p.price_usd = val;
        persistCatalog();
        triggerAutoPublishAfterMutation(`Precio actualizado: $${val.toFixed(2)}`);
        return;
      }

      const casheaInput = e.target.closest('[data-inline-cashea]');
      if (casheaInput) {
        const id = Number(casheaInput.dataset.inlineCashea);
        const p = state.products.find((x) => Number(x.id) === id);
        if (!p) return;
        const raw = casheaInput.value.trim();
        if (raw === '') {
          delete p.cashea_usd;
          delete p.cashea_base_usd;
          persistCatalog();
          triggerAutoPublishAfterMutation(`Cashea FINA automático: ${p.name}`);
        } else {
          const val = parseFloat(raw);
          if (!Number.isNaN(val) && val > 0) {
            p.cashea_usd = val;
            delete p.cashea_base_usd;
            persistCatalog();
            triggerAutoPublishAfterMutation(`FINA Cashea actualizado: Ref. ${val.toFixed(2)}`);
          }
        }
        return;
      }

      const sizesInput = e.target.closest('[data-inline-sizes]');
      if (sizesInput) {
        const id = Number(sizesInput.dataset.inlineSizes);
        const p = state.products.find((x) => Number(x.id) === id);
        if (!p) return;
        rebuildProductVariants(p, sizesInput.value, '', p.total_stock, isAvailable(p));
        sizesInput.value = p.sizes.join(', ');
        const availLine = $(`#avail-line-${p.id}`);
        if (availLine) availLine.textContent = p.availability_summary;
        persistCatalog();
        triggerAutoPublishAfterMutation(`Tallas actualizadas: ${p.availability_summary}`);
        return;
      }

      const stockInput = e.target.closest('[data-inline-stock]');
      if (stockInput) {
        const id = Number(stockInput.dataset.inlineStock);
        const p = state.products.find((x) => Number(x.id) === id);
        if (!p) return;
        const n = Math.max(0, parseInt(stockInput.value || '0', 10) || 0);
        rebuildProductVariants(p, (p.sizes || []).join(', '), computeProductAvailabilityText(p), n, n > 0);
        persistCatalog();
        renderInventory();
        triggerAutoPublishAfterMutation(`Stock actualizado: ${p.name} (${n} uds)`);
        return;
      }

      const photoInput = e.target.closest('[data-replace-photo]');
      if (photoInput) {
        const file = photoInput.files?.[0];
        if (!file) return;
        const id = Number(photoInput.dataset.replacePhoto);
        const p = state.products.find((x) => Number(x.id) === id);
        if (!p) return;
        try {
          const dataUrl = await compressImageFile(file, 900, 0.82);
          const curImgs = getProductImages(p);
          curImgs[0] = dataUrl;
          syncProductImages(p, curImgs);
          const code = p.sku || `VTM-${String(p.id).padStart(4, '0')}`;
          state.replacedPhotos[code] = {
            relPath: `assets/products_updated/${p.slug || `prenda-${p.id}`}.jpg`,
            dataUrl
          };
          const thumbEl = $(`#thumb-${p.id}`);
          if (thumbEl) thumbEl.src = dataUrl;
          persistCatalog();
          triggerAutoPublishAfterMutation(`Foto reemplazada: ${p.name}`);
        } catch (err) {
          showToast(err.message);
        }
      }
    });

    // Size picker toggles synced bidirectionally with freeform sizes & availability summary
    $('#addSizePicker')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.size-pill-check');
      if (!btn) return;
      toggleSizeInInput(btn.dataset.sz, '#addSizesText', '#addSizePicker');
    });
    $('#addSizesText')?.addEventListener('input', () => syncSizePillsFromInput('#addSizesText', '#addSizePicker'));

    $('#editSizePicker')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.size-pill-check');
      if (!btn) return;
      toggleSizeInInput(btn.dataset.sz, '#editSizesText', '#editSizePicker');
      syncEditAvailFromSizesIfClean();
    });
    $('#editSizesText')?.addEventListener('input', () => {
      syncSizePillsFromInput('#editSizesText', '#editSizePicker');
      syncEditAvailFromSizesIfClean();
    });
    $('#editAvailabilitySummary')?.addEventListener('input', (e) => {
      state.editAvailDirty = true;
      const parsedVars = parseAvailabilityToVariants(e.target.value, [], 1, true);
      const szs = Array.from(new Set(parsedVars.map((v) => v.size).filter(Boolean)));
      if (szs.length && $('#editSizesText')) {
        $('#editSizesText').value = szs.join(', ');
        syncSizePillsFromInput('#editSizesText', '#editSizePicker');
      }
    });

    // Live Publish Key & Action buttons
    $('#savePubKeyBtn')?.addEventListener('click', () => {
      const val = $('#livePubKeyInput')?.value.trim() || '';
      if (!val) {
        showToast('Pega tu Llave de Publicación primero');
        return;
      }
      try { localStorage.setItem(STORAGE_GH_PUB_KEY, val); } catch { /* ignore */ }
      if ($('#livePubKeyInput')) $('#livePubKeyInput').value = '';
      syncLivePubUI();
      showToast('Llave guardada en este teléfono — lista para publicar en vivo');
    });

    $('#clearPubKeyBtn')?.addEventListener('click', () => {
      try { localStorage.removeItem(STORAGE_GH_PUB_KEY); } catch { /* ignore */ }
      if ($('#livePubKeyInput')) {
        $('#livePubKeyInput').value = '';
        $('#livePubKeyInput').placeholder = 'Llave de publicación directa (pegar solo 1 vez en este teléfono)';
      }
      syncLivePubUI();
      showToast('Llave eliminada de este dispositivo');
    });

    $('#publishLiveBtn')?.addEventListener('click', () => publishCatalogLive());

    $('#clearLocalDraftBtn')?.addEventListener('click', () => {
      try { localStorage.removeItem(STORAGE_OVERRIDE); } catch { /* ignore */ }
      window.location.reload();
    });

    $('#saveAndPublishEditBtn')?.addEventListener('click', async () => {
      const p = applyEditModalChanges();
      if (p) await publishCatalogLive();
    });

    // 3-Slot Mobile Multi-Photo Manager (Add & Edit, strictly max 3 photos!)
    const handleSlotFiles = async (mode, startIdx, filesList) => {
      const files = Array.from(filesList || []).slice(0, MAX_PRODUCT_IMAGES);
      if (!files.length) return;
      const slotsArr = mode === 'edit' ? state.editPhotoSlots : state.addPhotoSlots;
      const containerSel = mode === 'edit' ? '#editPhotoSlots' : '#addPhotoSlots';

      try {
        let cursor = Number(startIdx) || 0;
        for (const f of files) {
          if (cursor >= MAX_PRODUCT_IMAGES) break;
          const dataUrl = await compressImageFile(f, 900, 0.82);
          slotsArr[cursor] = dataUrl;
          cursor++;
        }
        // Compact empty leading slot cleanly while preserving up to 3 photos
        const compacted = slotsArr.filter((x) => Boolean(String(x || '').trim())).slice(0, MAX_PRODUCT_IMAGES);
        slotsArr[0] = compacted[0] || '';
        slotsArr[1] = compacted[1] || '';
        slotsArr[2] = compacted[2] || '';
        renderPhotoSlots(containerSel, slotsArr, mode);
        showToast(files.length > 1 ? `${Math.min(files.length, 3)} fotos optimizadas (máx. 3)` : 'Foto optimizada y lista');
      } catch (err) {
        showToast(err.message || 'No se pudo procesar la foto');
      }
    };

    const handleSlotRemove = (mode, idx) => {
      const slotsArr = mode === 'edit' ? state.editPhotoSlots : state.addPhotoSlots;
      const containerSel = mode === 'edit' ? '#editPhotoSlots' : '#addPhotoSlots';
      slotsArr[idx] = '';
      // Promote remaining photos cleanly so Foto 1 stays filled if Foto 2/3 exists
      const compacted = slotsArr.filter((x) => Boolean(String(x || '').trim())).slice(0, MAX_PRODUCT_IMAGES);
      slotsArr[0] = compacted[0] || '';
      slotsArr[1] = compacted[1] || '';
      slotsArr[2] = compacted[2] || '';
      renderPhotoSlots(containerSel, slotsArr, mode);
      showToast('Foto removida');
    };

    ['#addPhotoSlots', '#editPhotoSlots'].forEach((sel) => {
      $(sel)?.addEventListener('change', (e) => {
        const inp = e.target.closest('[data-slot-upload]');
        if (!inp || !inp.files?.length) return;
        handleSlotFiles(inp.dataset.slotUpload, Number(inp.dataset.slotIdx), inp.files);
        inp.value = '';
      });
      $(sel)?.addEventListener('click', (e) => {
        const remBtn = e.target.closest('[data-slot-remove]');
        if (!remBtn) return;
        handleSlotRemove(remBtn.dataset.slotRemove, Number(remBtn.dataset.slotIdx));
      });
    });

    $('#addPhotoUrl')?.addEventListener('change', (e) => {
      const val = e.target.value.trim();
      if (val && !state.addPhotoSlots[0]) {
        state.addPhotoSlots[0] = val;
        renderPhotoSlots('#addPhotoSlots', state.addPhotoSlots, 'add');
      }
    });

    // Add & Edit forms
    $('#addProductForm')?.addEventListener('submit', handleAddProduct);
    $('#editProductForm')?.addEventListener('submit', handleEditSubmit);
    $('#closeEditModal')?.addEventListener('click', () => $('#editModal').classList.remove('is-open'));
    $('#cancelEditBtn')?.addEventListener('click', () => $('#editModal').classList.remove('is-open'));

    // Google Sheets & FINA CSV Import
    $('#saveSheetsBtn')?.addEventListener('click', testAndSaveSheets);
    $('#downloadCsvTemplateBtn')?.addEventListener('click', downloadCsvTemplate);
    $('#finaCsvFile')?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) handleFinaCsvImport(f);
      e.target.value = '';
    });
    $('#clearSheetsBtn')?.addEventListener('click', () => {
      localStorage.removeItem(STORAGE_SHEETS_URL);
      $('#sheetsUrlInput').value = '';
      const box = $('#sheetsStatus');
      box.hidden = false;
      box.className = 'status-banner';
      box.textContent = 'Google Sheets desconectado. La tienda usará el catálogo local.';
      showToast('Google Sheets desconectado');
    });

    // Daily Euro BCV, COP & 1-Hour Live FX controls
    ['#euroBcvInput', '#copRateInput', '#pmFactorInput', '#casheaExtraInput', '#ivaPctInput', '#pmCushionInput', '#pmFloorInput', '#pmCapInput', '#clarityIdInput'].forEach((sel) => {
      $(sel)?.addEventListener('input', () => { readPricingFromInputs(); renderPricingUI(); });
    });
    ['#autoLiveFxToggle', '#casheaLiveToggle'].forEach((sel) => {
      $(sel)?.addEventListener('change', () => persistPricing(false));
    });
    $('#refreshLiveFxBtn')?.addEventListener('click', () => refreshLiveRatesAdmin(true));
    $('#savePricingBtn')?.addEventListener('click', () => persistPricing(false));
    $('#downloadPricingBtn')?.addEventListener('click', downloadPricingJson);

    // Publish & Settings
    $('#downloadZipBtn')?.addEventListener('click', downloadCloudflareZip);
    $('#quickZipExportBtn')?.addEventListener('click', downloadCloudflareZip);
    $('#downloadJsonBtn')?.addEventListener('click', downloadCatalogJson);
    $('#ghPublishBtn')?.addEventListener('click', publishToGitHub);

    $('#resetCatalogBtn')?.addEventListener('click', () => {
      localStorage.removeItem(STORAGE_OVERRIDE);
      window.location.reload();
    });

    $('#savePinBtn')?.addEventListener('click', () => {
      const pin = $('#newPinInput').value.trim();
      if (!/^\d{4,8}$/.test(pin)) {
        showToast('El PIN debe tener entre 4 y 8 dígitos numéricos');
        return;
      }
      localStorage.setItem(STORAGE_PIN, pin);
      $('#newPinInput').value = '';
      showToast('Nuevo PIN guardado correctamente');
    });
  };

  const init = async () => {
    bindEvents();
    processMagicSetupHash();

    if (sessionStorage.getItem(SESSION_UNLOCK) === '1') {
      unlockAdmin();
    }

    const savedSheets = localStorage.getItem(STORAGE_SHEETS_URL) || '';
    if (savedSheets && $('#sheetsUrlInput')) {
      $('#sheetsUrlInput').value = savedSheets;
    }

    try {
      // Load pricing_config.json + localStorage override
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
        }
      } catch { /* ignore */ }
      renderPricingUI();
      refreshLiveRatesAdmin(false);

      const isLocalHost = ['127.0.0.1', 'localhost'].includes(window.location.hostname);
      const liveUrl = state.pricing?.live_catalog_url || LIVE_CATALOG_URL;
      const tBucket = Math.floor(Date.now() / 30000);
      let data = null;

      if (!isLocalHost && liveUrl) {
        try {
          const liveRes = await fetch(`${liveUrl}?t=${tBucket}`, { cache: 'no-store' });
          if (liveRes.ok) {
            const liveJson = await liveRes.json();
            if (liveJson && Array.isArray(liveJson.products) && liveJson.products.length > 0) {
              data = liveJson;
            }
          }
        } catch { /* fallback to local catalog.json */ }
      }

      if (!data) {
        const res = await fetch(`data/catalog.json?t=${tBucket}`, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
      }

      try {
        const overrideRaw = localStorage.getItem(STORAGE_OVERRIDE);
        if (overrideRaw) {
          const parsed = JSON.parse(overrideRaw);
          if (parsed && Array.isArray(parsed.products)) {
            const localTs = Number(parsed.meta?.saved_at_ms || 0);
            const cloudTs = Number(data.meta?.saved_at_ms || 0);
            if (!cloudTs || !localTs || localTs >= cloudTs) {
              data = parsed;
            } else {
              localStorage.removeItem(STORAGE_OVERRIDE);
            }
          }
        }
      } catch { /* ignore */ }

      state.catalog = data;
      state.categories = data.categories || [];
      state.products = data.products || [];

      if ($('#ghRepo') && !$('#ghRepo').value) $('#ghRepo').value = LIVE_GH_REPO;
      renderPhotoSlots('#addPhotoSlots', state.addPhotoSlots, 'add');
      syncLivePubUI();
      populateCategorySelects();
      renderStats();
      renderInventory();
    } catch (err) {
      console.error('Error cargando catálogo en Panel de Asesoras:', err);
      $('#adminInventoryList').innerHTML = `<div class="status-banner is-err">Error cargando data/catalog.json. Abre la web mediante servidor local (ABRIR_WEB_VOTUM.bat).</div>`;
    }
  };

  document.addEventListener('DOMContentLoaded', init);
})();

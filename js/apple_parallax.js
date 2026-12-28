/* ==========================================================================
   VOTUM STUDIO — Apple-Style Scroll-Driven Parallax Set Deconstruction
   60 FPS GPU translate3d/scale choreography · Zero external dependencies
   ========================================================================== */

(() => {
  'use strict';

  const SETS = [
    {
      key: 'indy',
      tabLabel: 'Set Indy',
      sku: 'VTM-0054',
      name: 'Set Indy',
      category: 'Votum Sport · Set 2 Piezas',
      priceUsd: 55.0,
      sizes: ['M', 'L'],
      image: 'assets/products/set-indy.webp',
      heroCropClass: 'crop-sport',
      revealEyebrow: 'Votum Sport · Ingeniería en Silueta',
      revealHeadline: 'Diseñado para moverte. <em>Pensado para destacar.</em>',
      revealSub: 'Set Indy en tono piedra atemporal. Deconstruye cada capa al deslizar.',
      layerTop: {
        kicker: 'Capa 01 · Top & Sujeción',
        title: 'Escote Halter Anatómico',
        desc: 'Corte anatómico · Soporte sin marcas para entrenamiento o ciudad.',
        imgStyle: 'object-position: 50% 42%; transform: scale(1.85); transform-origin: 50% 42%;'
      },
      layerBottom: {
        kicker: 'Capa 02 · Pantalón Tiro Alto',
        title: 'Cintura Ajustable Wide-Leg',
        desc: 'Tiro alto moldeador · Cero transparencias y caída fluida.',
        imgStyle: 'object-position: 50% 82%; transform: scale(1.65); transform-origin: 50% 82%;'
      },
      layerFabric: {
        kicker: 'Capa 03 · Tejido & Detalle',
        title: 'Confort Segunda Piel',
        desc: 'Elástico en 4 direcciones con recuperación instantánea tras cada lavado.',
        specs: ['Tela Segunda Piel', '4-Way Stretch', 'Tallas M–L', '$55 Divisas']
      }
    },
    {
      key: 'fiore',
      tabLabel: 'Set Fiore Sport',
      sku: 'VTM-0060',
      name: 'Set Fiore',
      category: 'Votum Sport · Alta Compresión',
      priceUsd: 55.0,
      sizes: ['S', 'M', 'L'],
      image: 'assets/products/set-fiore.webp',
      heroCropClass: 'crop-sport',
      revealEyebrow: 'Votum Sport · Alta Compresión',
      revealHeadline: 'Esculpido al cuerpo. <em>Firme en cada movimiento.</em>',
      revealSub: 'Set Fiore azul noche manga larga. Explora su estructura capa por capa.',
      layerTop: {
        kicker: 'Capa 01 · Crop Manga Larga',
        title: 'Compresión Graduada',
        desc: 'Corte anatómico · Soporte sin marcas con manga estilizada.',
        imgStyle: 'object-position: 50% 41%; transform: scale(1.75); transform-origin: 50% 41%;'
      },
      layerBottom: {
        kicker: 'Capa 02 · Legging Tiro Alto',
        title: 'Pretina Alta Moldeadora',
        desc: 'Tiro alto moldeador · Cero transparencias (Squat-Proof).',
        imgStyle: 'object-position: 50% 78%; transform: scale(1.65); transform-origin: 50% 78%;'
      },
      layerFabric: {
        kicker: 'Capa 03 · Tejido & Detalle',
        title: 'Ingeniería Deportiva',
        desc: 'Secado rápido, suavidad mate y compresión que estiliza la silueta.',
        specs: ['Alta Compresión', 'Squat-Proof', 'Tallas S–L', '$55 Divisas']
      }
    },
    {
      key: 'pijama',
      tabLabel: 'Pijama Durazno',
      sku: 'VTM-0040',
      name: 'Pijama Piel de Durazno Rosa Corazones',
      category: 'Pijamas & Homewear · Salón B',
      priceUsd: 30.0,
      sizes: ['S'],
      image: 'assets/products_updated/pijama-piel-de-durazno-pantalon-rosa-lunares.webp',
      heroCropClass: 'crop-pijama',
      revealEyebrow: 'Votum Homewear · Descanso de Lujo',
      revealHeadline: 'Suavidad que abraza. <em>Frescura toda la noche.</em>',
      revealSub: 'Pijama Piel de Durazno con pequeños corazones. Desliza para descubrir sus detalles.',
      layerTop: {
        kicker: 'Capa 01 · Camisa Botonada',
        title: 'Solapa Clásica Boutique',
        desc: 'Caída ligera y botones delicados pensados para el clima venezolano.',
        imgStyle: 'object-position: 50% 47%; transform: scale(2.15); transform-origin: 50% 47%;'
      },
      layerBottom: {
        kicker: 'Capa 02 · Pantalón Largo',
        title: 'Calce Relajado sin Presión',
        desc: 'Cintura elástica suave con estampado exclusivo de pequeños corazones.',
        imgStyle: 'object-position: 50% 78%; transform: scale(2.05); transform-origin: 50% 78%;'
      },
      layerFabric: {
        kicker: 'Capa 03 · Tejido & Detalle',
        title: 'Textura Piel de Durazno',
        desc: 'Tacto ultra aterciopelado, transpirable y listo para obsequiar.',
        specs: ['Piel de Durazno', 'Ultra Fresca', 'Talla S', '$30 Divisas']
      }
    }
  ];

  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (edge0, edge1, x) => {
    const t = clamp01((x - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
  };

  let activeIdx = 0;
  let selectedSize = SETS[0].sizes[0];
  let rafId = null;
  let targetProgress = 0;
  let currentProgress = 0;

  const $ = (id) => document.getElementById(id);

  const renderActiveSetContent = () => {
    const s = SETS[activeIdx];
    selectedSize = s.sizes[0];

    const heroImg = $('apHeroImg');
    if (heroImg) {
      heroImg.src = s.image;
      heroImg.alt = `${s.name} — Votum Store & Sport`;
      heroImg.className = `ap-hero-img ${s.heroCropClass}`;
    }

    if ($('apRevealEyebrow')) $('apRevealEyebrow').textContent = s.revealEyebrow;
    if ($('apRevealTitle')) $('apRevealTitle').innerHTML = s.revealHeadline;
    if ($('apRevealSub')) $('apRevealSub').textContent = s.revealSub;

    // Layer 01 (Top)
    if ($('apTopImg')) {
      $('apTopImg').src = s.image;
      $('apTopImg').alt = `${s.name} — ${s.layerTop.title}`;
      $('apTopImg').setAttribute('style', s.layerTop.imgStyle);
    }
    if ($('apTopKicker')) $('apTopKicker').textContent = s.layerTop.kicker;
    if ($('apTopTitle')) $('apTopTitle').textContent = s.layerTop.title;
    if ($('apTopDesc')) $('apTopDesc').textContent = s.layerTop.desc;

    // Layer 02 (Bottom)
    if ($('apBottomImg')) {
      $('apBottomImg').src = s.image;
      $('apBottomImg').alt = `${s.name} — ${s.layerBottom.title}`;
      $('apBottomImg').setAttribute('style', s.layerBottom.imgStyle);
    }
    if ($('apBottomKicker')) $('apBottomKicker').textContent = s.layerBottom.kicker;
    if ($('apBottomTitle')) $('apBottomTitle').textContent = s.layerBottom.title;
    if ($('apBottomDesc')) $('apBottomDesc').textContent = s.layerBottom.desc;

    // Layer 03 (Fabric)
    if ($('apFabricKicker')) $('apFabricKicker').textContent = s.layerFabric.kicker;
    if ($('apFabricTitle')) $('apFabricTitle').textContent = s.layerFabric.title;
    if ($('apFabricDesc')) $('apFabricDesc').textContent = s.layerFabric.desc;
    if ($('apSpecPills')) {
      $('apSpecPills').innerHTML = s.layerFabric.specs
        .map((sp) => `<span class="ap-spec-pill">${sp}</span>`)
        .join('');
    }

    // Phase 3 Closer
    if ($('apCloserCat')) $('apCloserCat').textContent = s.category;
    if ($('apCloserTitle')) $('apCloserTitle').textContent = s.name;
    if ($('apCloserPrice')) $('apCloserPrice').textContent = `$${s.priceUsd.toFixed(2)}`;
    if ($('apCloserSizes')) {
      $('apCloserSizes').innerHTML = s.sizes.map((sz, i) => `
        <button type="button" class="ap-size-btn ${i === 0 ? 'is-active' : ''}" data-ap-size="${sz}">${sz}</button>
      `).join('');
    }

    document.querySelectorAll('.ap-switch-btn').forEach((btn, idx) => {
      const isAct = idx === activeIdx;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-pressed', String(isAct));
    });
  };

  const applyFrame = (p) => {
    const isMobile = window.innerWidth <= 820;

    // 3 Smooth Editorial Phases:
    // Phase 1 (Reveal): 0.00 -> 0.25
    // Phase 2 (Exploded Parallax): 0.25 -> 0.70
    // Phase 3 (Re-Assembly & Conversion Closer): 0.70 -> 1.00
    const revealAlpha = 1 - smoothstep(0.14, 0.27, p);
    const explodeIn = smoothstep(0.22, 0.36, p);
    const explodeOut = 1 - smoothstep(0.64, 0.76, p);
    const explodeFactor = explodeIn * explodeOut;
    const closerAlpha = smoothstep(0.70, 0.84, p);

    // Hero Centerpiece Transform
    const heroEl = $('apHeroFrame');
    if (heroEl) {
      let heroScale = 1.04 - 0.04 * smoothstep(0, 0.22, p);
      heroScale -= 0.10 * explodeFactor;
      let heroX = 0;
      let heroY = 0;
      if (isMobile) {
        heroScale -= 0.22 * closerAlpha;
        heroY = lerp(-30, -108, closerAlpha) + lerp(0, 38, explodeFactor);
      } else {
        heroX = lerp(0, -210, closerAlpha);
      }
      const heroOpacity = 1 - (isMobile ? 0.58 : 0.34) * explodeFactor;
      heroEl.style.transform = `translate3d(${heroX.toFixed(1)}px, ${heroY.toFixed(1)}px, 0) scale(${heroScale.toFixed(3)})`;
      heroEl.style.opacity = heroOpacity.toFixed(3);
    }

    // Phase 1 Reveal Overlay
    const revealEl = $('apPhaseReveal');
    if (revealEl) {
      const revY = lerp(0, -28, 1 - revealAlpha);
      revealEl.style.opacity = revealAlpha.toFixed(3);
      revealEl.style.transform = `translate3d(0, ${revY.toFixed(1)}px, 0)`;
    }

    // Phase 2 Exploded Multi-Depth Parallax Layers (velocities 0.45x, 0.85x, 1.2x)
    const drift = (p - 0.48) * (isMobile ? 28 : 76);

    const topEl = $('apLayerTop');
    if (topEl) {
      const tx = isMobile ? lerp(-16, 0, explodeIn) : lerp(48, 0, explodeIn);
      const ty = lerp(24, 0, explodeIn) + drift * 0.45;
      topEl.style.opacity = explodeFactor.toFixed(3);
      topEl.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${lerp(0.94, 1, explodeIn).toFixed(3)})`;
    }

    const botEl = $('apLayerBottom');
    if (botEl) {
      const bx = isMobile ? lerp(16, 0, explodeIn) : lerp(-48, 0, explodeIn);
      const by = lerp(-24, 0, explodeIn) - drift * 0.85;
      botEl.style.opacity = explodeFactor.toFixed(3);
      botEl.style.transform = `translate3d(${bx.toFixed(1)}px, ${by.toFixed(1)}px, 0) scale(${lerp(0.94, 1, explodeIn).toFixed(3)})`;
    }

    const fabEl = $('apLayerFabric');
    if (fabEl) {
      const fx = isMobile ? 0 : lerp(-36, 0, explodeIn);
      const fy = lerp(26, 0, explodeIn) + drift * (isMobile ? 0.25 : 1.15);
      fabEl.style.opacity = explodeFactor.toFixed(3);
      fabEl.style.transform = `translate3d(${fx.toFixed(1)}px, ${fy.toFixed(1)}px, 0) scale(${lerp(0.95, 1, explodeIn).toFixed(3)})`;
    }

    // Phase 3 Conversion Closer
    const closerEl = $('apPhaseCloser');
    if (closerEl) {
      if (isMobile) {
        const cy = lerp(28, 0, closerAlpha);
        closerEl.style.transform = `translate3d(0, ${cy.toFixed(1)}px, 0)`;
      } else {
        const cx = lerp(34, 0, closerAlpha);
        closerEl.style.transform = `translate3d(${cx.toFixed(1)}px, -50%, 0)`;
      }
      closerEl.style.opacity = closerAlpha.toFixed(3);
      closerEl.classList.toggle('is-interactive', closerAlpha > 0.45);
    }

    // Bottom Progress Rail & Phase Indicators
    const bar = $('apProgressFill');
    if (bar) {
      bar.style.transform = `scaleX(${Math.max(0.03, p).toFixed(4)})`;
    }

    const cue = $('apScrollCue');
    if (cue) {
      cue.style.opacity = (1 - smoothstep(0.06, 0.2, p)).toFixed(3);
    }

    const stepIdx = p < 0.25 ? 0 : (p < 0.70 ? 1 : 2);
    document.querySelectorAll('.ap-step').forEach((el, idx) => {
      el.classList.toggle('is-active', idx === stepIdx);
    });
  };

  const computeScrollProgress = () => {
    const track = $('appleParallaxTrack');
    const sticky = $('appleStickyViewport');
    if (!track || !sticky) return 0;
    const rect = track.getBoundingClientRect();
    const headerH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 68;
    const scrollable = Math.max(1, track.offsetHeight - sticky.offsetHeight);
    const scrolled = headerH - rect.top;
    return clamp01(scrolled / scrollable);
  };

  const tick = () => {
    targetProgress = computeScrollProgress();
    const diff = targetProgress - currentProgress;
    if (Math.abs(diff) > 0.0008) {
      currentProgress += diff * 0.22;
      applyFrame(currentProgress);
      rafId = requestAnimationFrame(tick);
    } else {
      currentProgress = targetProgress;
      applyFrame(currentProgress);
      rafId = null;
    }
  };

  const scheduleTick = () => {
    if (!rafId) rafId = requestAnimationFrame(tick);
  };

  const init = () => {
    if (!$('appleParallaxTrack')) return;

    renderActiveSetContent();
    currentProgress = computeScrollProgress();
    applyFrame(currentProgress);

    window.addEventListener('scroll', scheduleTick, { passive: true });
    window.addEventListener('resize', () => {
      currentProgress = computeScrollProgress();
      applyFrame(currentProgress);
    }, { passive: true });

    // Set Switcher Pills
    document.querySelectorAll('.ap-switch-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.apSet);
        if (!Number.isNaN(idx) && SETS[idx]) {
          activeIdx = idx;
          renderActiveSetContent();
          applyFrame(currentProgress);
        }
      });
    });

    // Closer Size Pills
    $('apCloserSizes')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ap-size]');
      if (!btn) return;
      selectedSize = btn.dataset.apSize;
      document.querySelectorAll('#apCloserSizes .ap-size-btn').forEach((b) => {
        b.classList.toggle('is-active', b === btn);
      });
    });

    // Add Complete Set to Real Shopping Bag
    $('apAddSetBtn')?.addEventListener('click', () => {
      const s = SETS[activeIdx];
      if (window.VotumStore && typeof window.VotumStore.addProductBySku === 'function') {
        window.VotumStore.addProductBySku(s.sku, selectedSize, true);
      }
    });
  };

  document.addEventListener('DOMContentLoaded', init);
})();

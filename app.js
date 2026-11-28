(() => {
  'use strict';

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const select = (sel, parent = document) => parent.querySelector(sel);
  const all = (sel, parent = document) => [...parent.querySelectorAll(sel)];

  // =========================================================
  // 1. MOBILE NAVIGATION DRAWER
  // =========================================================
  function initMenu() {
    const toggle = select('.menu-toggle');
    const nav = select('#navigation');
    const header = select('.site-header');
    const mobile = matchMedia('(max-width: 860px)');
    if (!toggle || !nav) return;

    const isOpen = () => toggle.getAttribute('aria-expanded') === 'true';
    function setOpen(value, returnFocus = false) {
      toggle.setAttribute('aria-expanded', String(value));
      const sr = select('.sr-only', toggle);
      if (sr) sr.textContent = value ? 'Close menu' : 'Open menu';
      nav.classList.toggle('is-open', value);
      if (returnFocus) toggle.focus();
    }

    toggle.addEventListener('click', () => setOpen(!isOpen()));
    nav.addEventListener('click', (event) => {
      const link = event.target.closest('a');
      if (!link || !isOpen()) return;
      setOpen(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && isOpen()) setOpen(false, true);
    });
    document.addEventListener('pointerdown', (event) => {
      if (isOpen() && header && !header.contains(event.target)) setOpen(false);
    });
    mobile.addEventListener('change', () => setOpen(false));
  }

  // =========================================================
  // 2. SINGLE-STATE TECHNICAL 3D STAGE + TEXT CHOREOGRAPHY
  // =========================================================
  function initShotStage() {
    const stageEl = select('#stage');
    const viewportEl = select('#stage-viewport');
    const canvas = select('#shot-canvas');
    const fallback = select('#shot-fallback');
    const chapters = all('.chapter', stageEl);
    const kineticLines = chapters.map((ch) => select('.kinetic-line', ch));

    const telemetryLayer = select('#telemetry-layer');
    const telemetryLine = select('#telemetry-line');
    const telemetryDot = select('#telemetry-dot');
    const telemetryCard = select('#telemetry-card');
    const telemetryLabel = select('#telemetry-label');
    const telemetryValue = select('#telemetry-value');
    const mobileReadout = select('#mobile-telemetry-readout');

    let shotController = null;
    let activeBeat = 0;
    let trackStart = 0;
    let trackSpan = 1;
    let scrollRaf = 0;

    // Cached stage-relative exclusion boxes (expanded by 24px) & telemetry card dimensions
    let chapterBoxes = [null, null, null];
    let cardW = 164;
    let cardH = 44;
    let lastLabelText = '';
    let lastValueText = '';
    let lastMobileText = '';

    // Mobile play-once playback state (~4.6s, then holds rebound)
    let mobilePlayed = false;
    let mobileRaf = 0;
    let mobileStartTs = 0;
    let mobileManual = false;
    const MOBILE_DURATION_MS = 4600;

    const isDesktop = () => window.innerWidth > 960;

    function measureLayout() {
      if (!stageEl || !viewportEl) return;
      const navHeight = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-height')) || 70;
      const stageRect = stageEl.getBoundingClientRect();
      const vpRect = viewportEl.getBoundingClientRect();

      trackStart = stageRect.top + window.scrollY - navHeight;
      trackSpan = Math.max(stageEl.offsetHeight - vpRect.height - navHeight, 1);

      // Measure stage-local exclusion rects for each chapter (expanded by 24px)
      if (isDesktop()) {
        chapterBoxes = chapters.map((ch) => {
          const r = ch.getBoundingClientRect();
          return {
            left: r.left - vpRect.left - 24,
            top: r.top - vpRect.top - 24,
            right: r.right - vpRect.left + 24,
            bottom: r.bottom - vpRect.top + 24,
          };
        });
        if (telemetryCard) {
          const cr = telemetryCard.getBoundingClientRect();
          if (cr.width > 20) cardW = cr.width;
          if (cr.height > 14) cardH = cr.height;
        }
      }
    }

    function rectsOverlap(a, b) {
      return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    }

    function updateChapters(shotS) {
      // Exact chapter transitions synced to physical shot events:
      // Beat 0: s in [0.00, 0.20]
      // Beat 1: s in [0.20, 0.54]
      // Beat 2: s in [0.54, 1.00]
      const nextBeat = shotS < 0.20 ? 0 : shotS < 0.54 ? 1 : 2;
      activeBeat = nextBeat;

      if (!isDesktop()) {
        chapters.forEach((ch, i) => {
          ch.classList.toggle('is-active', i === 0);
          ch.style.opacity = '';
        });
        kineticLines.forEach((el) => {
          if (!el) return;
          el.style.transform = '';
          el.style.letterSpacing = '';
        });
        return;
      }

      const op0 = 1.0 - smoothstep(0.15, 0.21, shotS);
      const op1 = smoothstep(0.19, 0.25, shotS) * (1.0 - smoothstep(0.49, 0.55, shotS));
      const op2 = smoothstep(0.53, 0.59, shotS);
      const ops = [op0, op1, op2];

      chapters.forEach((ch, i) => {
        ch.style.opacity = ops[i].toFixed(3);
        ch.classList.toggle('is-active', ops[i] > 0.35);
      });

      if (reduced.matches) {
        kineticLines.forEach((el) => {
          if (!el) return;
          el.style.transform = '';
          el.style.letterSpacing = '';
        });
        return;
      }

      // Beat 0: Emphasized line lifts up to 16px as ball climbs off release
      if (kineticLines[0]) {
        const climb = smoothstep(0.0, 0.20, shotS);
        kineticLines[0].style.transform = `translate3d(0, ${(-16 * climb).toFixed(2)}px, 0)`;
      }

      // Beat 1: Copper headline opens up to +0.015em in tracking around the apex (s ~ 0.356)
      if (kineticLines[1]) {
        const apexFocus = 1.0 - clamp(Math.abs(shotS - 0.356) / 0.16, 0, 1);
        const trackEm = 0.015 * apexFocus * apexFocus;
        kineticLines[1].style.letterSpacing = `${trackEm.toFixed(4)}em`;
      }

      // Beat 2: Emphasized line dips 12px with ball's drop, then returns 4px on rebound keyed to s = 0.85
      if (kineticLines[2]) {
        const dropDip = smoothstep(0.60, 0.85, shotS) * 12.0;
        const reboundLift = shotS >= 0.85 ? smoothstep(0.85, 0.91, shotS) * 4.0 : 0;
        const dy = dropDip - reboundLift;
        kineticLines[2].style.transform = `translate3d(0, ${dy.toFixed(2)}px, 0)`;
      }
    }

    function updateTelemetry(frame) {
      const { shotS, speedMps, heightM, entryDeg, restitution, telemetry, width, height } = frame;

      // Mobile reserved caption line (no overlays over mobile figure)
      if (!isDesktop()) {
        if (mobileReadout) {
          let nextMobile = `Ball speed ${speedMps.toFixed(1)} m/s`;
          if (shotS >= 0.85) nextMobile = `Restitution ${restitution.toFixed(2)}`;
          else if (shotS >= 0.724) nextMobile = 'Made basket';
          else if (shotS >= 0.54) nextMobile = `Entry angle ${entryDeg.toFixed(1)}°`;
          else if (shotS >= 0.20) nextMobile = `Ball height ${heightM.toFixed(2)} m`;

          if (nextMobile !== lastMobileText) {
            lastMobileText = nextMobile;
            mobileReadout.textContent = nextMobile;
          }
        }
        return;
      }

      if (!telemetryLayer || !telemetryCard || !telemetryLine || !telemetryDot) return;
      if (!telemetry || telemetry.alpha <= 0.01) {
        telemetryLayer.style.opacity = '0';
        return;
      }

      // Update text only when rounded value changes, and refresh measured card size when label changes
      let textChanged = false;
      if (telemetry.label !== lastLabelText) {
        lastLabelText = telemetry.label;
        telemetryLabel.textContent = telemetry.label;
        textChanged = true;
      }
      if (telemetry.value !== lastValueText) {
        lastValueText = telemetry.value;
        telemetryValue.textContent = telemetry.value;
        textChanged = true;
      }
      if (textChanged) {
        cardW = telemetryCard.offsetWidth || cardW;
        cardH = telemetryCard.offsetHeight || cardH;
      }

      // Compute card placement anchored cleanly to the left or right of the projected 3D point
      const ax = telemetry.x;
      const ay = telemetry.y;
      const preferLeft = telemetry.side === 'left';
      let cx = preferLeft ? ax - cardW - telemetry.gapX : ax + telemetry.gapX;
      let cy = ay + telemetry.offsetY;

      cx = clamp(cx, 16, Math.max(16, width - cardW - 16));
      cy = clamp(cy, 16, Math.max(16, height - cardH - 16));

      const cardRect = { left: cx, top: cy, right: cx + cardW, bottom: cy + cardH };
      const activeBox = chapterBoxes[activeBeat];
      if (activeBox && rectsOverlap(cardRect, activeBox)) {
        const flippedX = clamp(
          preferLeft ? ax + telemetry.gapX : ax - cardW - telemetry.gapX,
          16,
          Math.max(16, width - cardW - 16),
        );
        const flippedRect = { left: flippedX, top: cy, right: flippedX + cardW, bottom: cy + cardH };
        if (rectsOverlap(flippedRect, activeBox)) {
          telemetryLayer.style.opacity = '0';
          return;
        }
        cx = flippedX;
      }

      // Leader connects 3D anchor dot directly to the nearer vertical edge of the card
      const targetX = cx > ax ? cx : cx + cardW;
      const targetY = cy + cardH * 0.5;

      telemetryDot.setAttribute('cx', ax.toFixed(1));
      telemetryDot.setAttribute('cy', ay.toFixed(1));
      telemetryLine.setAttribute('x1', ax.toFixed(1));
      telemetryLine.setAttribute('y1', ay.toFixed(1));
      telemetryLine.setAttribute('x2', targetX.toFixed(1));
      telemetryLine.setAttribute('y2', targetY.toFixed(1));
      telemetryCard.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
      telemetryLayer.style.opacity = telemetry.alpha.toFixed(3);
    }

    function applyProgress(p) {
      if (!shotController) return;
      shotController.renderProgress(p);
    }

    function syncDesktopScroll() {
      scrollRaf = 0;
      if (!isDesktop()) return;
      const p = clamp((window.scrollY - trackStart) / trackSpan, 0, 1);
      applyProgress(p);
    }

    function scheduleDesktopSync() {
      if (!isDesktop()) return;
      if (!scrollRaf) scrollRaf = requestAnimationFrame(syncDesktopScroll);
    }

    // Mobile: play the full shot once (~4.6s) when entering view, then hold cleanly on rebound
    function stepMobile(ts) {
      mobileRaf = 0;
      if (isDesktop() || mobileManual || reduced.matches) return;
      if (!mobileStartTs) mobileStartTs = ts;
      const elapsed = ts - mobileStartTs;
      const p = clamp(elapsed / MOBILE_DURATION_MS, 0, 1);
      applyProgress(p);
      if (p < 1) {
        mobileRaf = requestAnimationFrame(stepMobile);
      }
    }

    function startMobileOnce() {
      if (isDesktop() || mobilePlayed || mobileManual) return;
      mobilePlayed = true;
      if (reduced.matches) {
        applyProgress(0.68);
        return;
      }
      mobileStartTs = 0;
      mobileRaf = requestAnimationFrame(stepMobile);
    }

    if (window.TreoShot3D && typeof window.TreoShot3D.mountShotStage === 'function') {
      shotController = window.TreoShot3D.mountShotStage({
        canvas,
        onReady: () => {
          measureLayout();
          if (isDesktop()) {
            syncDesktopScroll();
          } else if (reduced.matches) {
            applyProgress(0.68);
          } else {
            applyProgress(0.0);
          }
        },
        onFallback: () => {
          if (canvas) canvas.hidden = true;
          if (fallback) fallback.hidden = false;
          if (telemetryLayer) telemetryLayer.hidden = true;
        },
        onFrameUpdate: (frame) => {
          updateChapters(frame.shotS);
          updateTelemetry(frame);
        },
      });
    } else if (fallback) {
      fallback.hidden = false;
    }

    // Observe mobile canvas entry to play once
    if (canvas) {
      new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting && !isDesktop()) startMobileOnce();
      }, { threshold: 0.25 }).observe(canvas);
    }

    measureLayout();
    document.fonts?.ready.then(() => {
      measureLayout();
      if (isDesktop()) syncDesktopScroll();
    });

    window.addEventListener('scroll', scheduleDesktopSync, { passive: true });
    window.addEventListener('resize', () => {
      cancelAnimationFrame(mobileRaf);
      mobileRaf = 0;
      measureLayout();
      if (isDesktop()) {
        syncDesktopScroll();
      } else if (!mobileManual) {
        applyProgress(reduced.matches ? 0.68 : (mobilePlayed ? 1.0 : 0.0));
      }
    }, { passive: true });

    reduced.addEventListener('change', () => {
      cancelAnimationFrame(mobileRaf);
      mobileRaf = 0;
      if (isDesktop()) syncDesktopScroll();
      else applyProgress(0.68);
    });

    window.__TREO_V2__ = {
      isReady: () => Boolean(shotController && shotController.isLoaded()),
      setProgress: (p) => {
        const clamped = clamp(Number(p) || 0, 0, 1);
        if (isDesktop()) {
          measureLayout();
          const targetY = Math.round(trackStart + trackSpan * clamped);
          window.scrollTo({ top: targetY, behavior: 'instant' });
          applyProgress(clamped);
        } else {
          mobileManual = true;
          cancelAnimationFrame(mobileRaf);
          mobileRaf = 0;
          applyProgress(clamped);
        }
      },
      getBeat: () => activeBeat,
      getShotS: () => (shotController ? shotController.getShotS() : 0),
    };
  }

  // =========================================================
  // 3. CAPABILITIES TICKER (OFFSCREEN-PAUSED)
  // =========================================================
  function initTicker() {
    const track = select('.ticker-track');
    const group = track && select('.ticker-group', track);
    if (!track || !group) return;

    let width = 1;
    let phase = 0;
    let lastTime = 0;
    let raf = 0;
    let active = false;

    function tick(now) {
      raf = 0;
      if (!active || reduced.matches || document.hidden) return;
      const dt = lastTime ? clamp((now - lastTime) / 1000, 0.001, 0.05) : 1 / 60;
      lastTime = now;
      phase = (phase + 42 * dt) % width;
      track.style.transform = `translate3d(${(-phase).toFixed(2)}px,0,0)`;
      wake();
    }

    function wake() {
      if (!raf && active && !reduced.matches && !document.hidden) {
        raf = requestAnimationFrame(tick);
      }
    }

    function resize() {
      width = Math.max(group.getBoundingClientRect().width, 1);
      const needed = Math.max(2, Math.ceil(track.parentElement.clientWidth / width) + 1);
      while (track.children.length < needed) track.append(group.cloneNode(true));
      while (track.children.length > needed) track.lastElementChild.remove();
    }

    function reset() {
      cancelAnimationFrame(raf);
      raf = 0;
      lastTime = 0;
      const animate = !reduced.matches;
      track.classList.toggle('is-moving', animate);
      track.style.transform = animate ? '' : 'none';
      wake();
    }

    new ResizeObserver(resize).observe(track.parentElement);
    document.fonts?.ready.then(resize);
    new IntersectionObserver(([entry]) => {
      active = entry.isIntersecting;
      reset();
    }).observe(track);
    document.addEventListener('visibilitychange', reset);
    reduced.addEventListener('change', reset);
    resize();
    reset();
  }

  // =========================================================
  // 4. PURE OBSERVER-DRIVEN MUTED AUTOPLAY FOR ALL VIDEOS
  // =========================================================
  function initVideos() {
    const players = all('[data-video-frame]').map((frame) => {
      const video = select('video', frame);
      const soundBtn = select('[data-sound-toggle]', frame);
      video.muted = true;
      video.defaultMuted = true;
      video.loop = true;
      video.playsInline = true;
      video.removeAttribute('controls');
      return { video, soundBtn, visible: false, pending: false, userUnmuted: false };
    });

    function syncSoundBtn(p) {
      if (!p.soundBtn) return;
      const unmuted = !p.video.muted;
      p.soundBtn.setAttribute('aria-pressed', String(unmuted));
      p.soundBtn.setAttribute('aria-label', unmuted ? 'Mute showreel' : 'Unmute showreel');
    }

    async function tryPlay(p) {
      if (p.pending || !p.video.paused) return;
      if (!p.userUnmuted) {
        p.video.muted = true;
        p.video.defaultMuted = true;
      }
      p.video.loop = true;
      p.pending = true;
      try {
        await p.video.play();
      } catch {
        // Fallback to muted playback if browser blocks unmuted resume
        p.video.muted = true;
        p.userUnmuted = false;
        syncSoundBtn(p);
        try { await p.video.play(); } catch { /* noop */ }
      } finally {
        p.pending = false;
      }
    }

    function syncPlayback(p) {
      if (document.hidden || reduced.matches) {
        if (!p.video.paused) p.video.pause();
        return;
      }
      if (p.visible) {
        tryPlay(p);
      } else if (!p.video.paused) {
        p.video.pause();
      }
    }

    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const p = players.find((item) => item.video === entry.target);
        if (!p) continue;
        p.visible = entry.isIntersecting;
        syncPlayback(p);
      }
    }, { rootMargin: '220px 0px', threshold: 0.01 });

    players.forEach((p) => {
      if (reduced.matches) {
        p.video.removeAttribute('autoplay');
        p.video.pause();
      }
      if (p.soundBtn) {
        p.soundBtn.addEventListener('click', () => {
          p.video.muted = !p.video.muted;
          p.userUnmuted = !p.video.muted;
          syncSoundBtn(p);
          if (p.video.paused) tryPlay(p);
        });
        syncSoundBtn(p);
      }
      ['loadeddata', 'canplay'].forEach((ev) => {
        p.video.addEventListener(ev, () => syncPlayback(p));
      });
      io.observe(p.video);
    });

    const syncAll = () => players.forEach(syncPlayback);
    document.addEventListener('visibilitychange', syncAll);
    reduced.addEventListener('change', syncAll);
  }

  // =========================================================
  // 5. PROCESS RAIL (UPDATE ONLY WHEN ACTIVE STEP CHANGES)
  // =========================================================
  function initProcessRail() {
    const rail = select('.process');
    if (!rail) return;
    const steps = all('.process-step', rail);
    let active = -1;
    let raf = 0;

    function update() {
      raf = 0;
      const focus = window.innerHeight * 0.58;
      const next = steps.reduce((idx, step, i) => (step.getBoundingClientRect().top <= focus ? i : idx), 0);
      if (next !== active) {
        active = next;
        steps.forEach((step, i) => {
          step.classList.toggle('is-active', i === active);
          step.classList.toggle('is-past', i < active);
        });
        rail.style.setProperty('--rail-height', `${steps[active].offsetTop}px`);
      }
    }

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update);
    };
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', () => {
      active = -1;
      schedule();
    }, { passive: true });
    schedule();
  }

  initMenu();
  initShotStage();
  initTicker();
  initVideos();
  initProcessRail();
})();

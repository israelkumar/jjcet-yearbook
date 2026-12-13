/* "Reel": one portrait at a time beside its name, nickname and quote.
   Progressive enhancement: without JS the markup is a scroll strip.
   Layout is done in CSS from data-pos / data-dir; no inline styles (the site CSP forbids them). */
(function () {
  'use strict';
  document.documentElement.classList.remove('no-js');
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  document.querySelectorAll('[data-reel]').forEach(function (root) {
    var stage = root.querySelector('.reel-stage');
    var cards = Array.prototype.slice.call(root.querySelectorAll('.reel-card'));
    var caption = root.querySelector('.reel-caption');
    var count = root.querySelector('.reel-count');
    var bar = root.querySelector('.reel-progress span');
    var playBtn = root.querySelector('[data-reel-play]');
    var n = cards.length;
    if (!n) return;
    var open = null;
    if (caption) {
      open = document.createElement('a');
      open.className = 'btn';
      open.textContent = 'Open full profile';
      caption.appendChild(open);
    }

    var start = Number(root.getAttribute('data-start')) || 0;
    var current = Math.min(Math.max(start, 0), n - 1);
    var interval = Number(root.getAttribute('data-interval')) || 5000;
    var playing = !reduceMotion && root.getAttribute('data-autoplay') !== 'false';
    var raf = null, hoverPause = false;

    function offset(i) {
      var d = i - current;
      if (d > n / 2) d -= n;
      if (d < -n / 2) d += n;
      return d;
    }

    function layout() {
      cards.forEach(function (card, i) {
        var d = offset(i);
        card.setAttribute('data-pos', String(d));
        card.setAttribute('data-dir', d < 0 ? '-1' : d > 0 ? '1' : '0');
        card.setAttribute('aria-hidden', d === 0 ? 'false' : 'true');
        var link = card.querySelector('a');
        if (link) link.tabIndex = d === 0 ? 0 : -1;
        // Photos load when they are one or two places from the front, not all 44 up front.
        if (Math.abs(d) <= 2) {
          var pending = card.querySelector('img[data-src]');
          if (pending) { pending.src = pending.getAttribute('data-src'); pending.removeAttribute('data-src'); }
        }
      });
      updateCaption();
    }

    var shown = -1;
    function updateCaption() {
      var c = cards[current];
      if (caption && shown !== current) {
        shown = current;
        caption.classList.remove('swap');
        void caption.offsetWidth; // restart animation
        caption.querySelector('.num').textContent = c.getAttribute('data-num') || '';
        caption.querySelector('h2').textContent = c.getAttribute('data-name') || '';
        var nick = c.getAttribute('data-nick');
        caption.querySelector('.nick').textContent = nick ? '“' + nick + '”' : '';
        caption.querySelector('.quote').textContent = c.getAttribute('data-quote') || '';
        var link = c.querySelector('a');
        if (open && link) open.setAttribute('href', link.getAttribute('href'));
        caption.classList.add('swap');
      }
      if (count) count.textContent = (current + 1) + ' / ' + n;
    }

    function go(i, user) {
      current = (i + n) % n;
      layout();
      if (user) restart();
    }

    var elapsed = 0, last = 0;
    function tick(now) {
      var dt = last ? now - last : 0;
      last = now;
      if (playing && !hoverPause && !document.hidden) {
        elapsed += dt;
        if (elapsed >= interval) { elapsed = 0; go(current + 1); }
        if (bar) bar.style.width = (elapsed / interval * 100) + '%';
      }
      raf = requestAnimationFrame(tick);
    }
    function restart() { elapsed = 0; if (bar) bar.style.width = '0%'; }
    function setPlaying(on) {
      playing = on;
      root.setAttribute('data-playing', on ? 'true' : 'false');
      if (caption) caption.setAttribute('aria-live', on ? 'off' : 'polite');
      if (playBtn) {
        playBtn.setAttribute('aria-label', on ? 'Pause slideshow' : 'Play slideshow');
        playBtn.innerHTML = on
          ? '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>';
      }
      if (!on && bar) bar.style.width = '0%';
      restart();
    }

    // Pausing while the pointer or focus is inside, so nobody chases a moving target.
    stage.addEventListener('mouseenter', function () { hoverPause = true; });
    stage.addEventListener('mouseleave', function () { hoverPause = false; });
    root.addEventListener('focusin', function () { hoverPause = true; });
    root.addEventListener('focusout', function (e) { if (!root.contains(e.relatedTarget)) hoverPause = false; });

    root.querySelector('[data-reel-prev]').addEventListener('click', function () { go(current - 1, true); });
    root.querySelector('[data-reel-next]').addEventListener('click', function () { go(current + 1, true); });
    if (playBtn) playBtn.addEventListener('click', function () { setPlaying(!playing); });
    // The home page's "Start the carousel" button: begin at the first classmate and play.
    root.addEventListener('reel:start', function () {
      go(0, true);
      if (!reduceMotion) setPlaying(true);
    });

    cards.forEach(function (card, i) {
      card.addEventListener('click', function (e) {
        if (offset(i) !== 0) { e.preventDefault(); go(i, true); }
      });
    });

    root.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight') { e.preventDefault(); go(current + 1, true); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); go(current - 1, true); }
      else if (e.key === 'Home') { e.preventDefault(); go(0, true); }
      else if (e.key === 'End') { e.preventDefault(); go(n - 1, true); }
    });

    // Swipe / drag
    var sx = null, sy = null, moved = false;
    stage.addEventListener('pointerdown', function (e) { sx = e.clientX; sy = e.clientY; moved = false; });
    stage.addEventListener('pointermove', function (e) { if (sx !== null && Math.abs(e.clientX - sx) > 8) moved = true; });
    stage.addEventListener('pointerup', function (e) {
      if (sx === null) return;
      var dx = e.clientX - sx, dy = e.clientY - sy;
      sx = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) go(current + (dx < 0 ? 1 : -1), true);
    });
    stage.addEventListener('click', function (e) { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);

    window.addEventListener('resize', layout);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) restart(); });

    layout();
    setPlaying(playing);
    raf = requestAnimationFrame(tick);
  });

  // Profile pages: arrow keys move between classmates.
  var pager = document.querySelector('[data-pager]');
  if (pager) {
    document.addEventListener('keydown', function (e) {
      if (e.target.closest('input, textarea, select')) return;
      var a = e.key === 'ArrowLeft' ? pager.querySelector('[rel=prev]') : e.key === 'ArrowRight' ? pager.querySelector('[rel=next]') : null;
      if (a) window.location.href = a.href;
    });
  }
})();

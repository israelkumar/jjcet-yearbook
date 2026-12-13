/* Home globe: the class as a ball of portraits. Drag or swipe to spin, it drifts on its own.
   Layout is set through CSS properties from script (no inline style attributes, so the CSP holds).
   The globe is decorative for screen readers; "See everyone" is the accessible way in.
   Also wires the "Start the carousel" button: scroll to the reel and start it. */
(function () {
  'use strict';
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- Start the carousel ----
  var start = document.querySelector('[data-start-reel]');
  if (start) {
    start.addEventListener('click', function (e) {
      var reel = document.getElementById('reel');
      if (!reel) return;
      e.preventDefault();
      reel.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      setTimeout(function () {
        reel.dispatchEvent(new CustomEvent('reel:start'));
        try { reel.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
      }, reduce ? 0 : 450);
    });
  }

  // ---- The globe ----
  var root = document.querySelector('[data-globe]');
  if (!root) return;
  var stage = root.querySelector('.globe-stage');
  var ball = root.querySelector('.globe-ball');
  var tiles = Array.prototype.slice.call(ball.querySelectorAll('.globe-tile'));
  var label = root.querySelector('[data-globe-name]');
  var n = tiles.length;
  if (!n) return;
  var hint = label ? label.textContent : '';

  var rotX = -14, rotY = 0, vel = 0, dragging = false, hovering = false, onScreen = true;
  var moved = 0, lastX = 0, lastY = 0, last = 0, raf = 0;

  // Fibonacci lattice: n points spread evenly over a sphere.
  var pts = tiles.map(function (_, i) {
    var y = 1 - 2 * (i + 0.5) / n;
    var r = Math.sqrt(1 - y * y);
    var th = i * Math.PI * (3 - Math.sqrt(5));
    return { x: Math.cos(th) * r, y: y, z: Math.sin(th) * r };
  });

  function layout() {
    var R = stage.clientWidth * 0.4;
    var w = Math.round(R * 0.44);
    stage.style.setProperty('--tile-w', w + 'px');
    stage.style.setProperty('--tile-h', Math.round(w * 1.25) + 'px');
    tiles.forEach(function (t, i) {
      var p = pts[i];
      var lat = Math.asin(p.y) * 180 / Math.PI;
      var lon = Math.atan2(p.x, p.z) * 180 / Math.PI;
      t.style.transform = 'translate(-50%, -50%) rotateY(' + lon.toFixed(2) + 'deg) rotateX(' + lat.toFixed(2) +
        'deg) translateZ(' + R.toFixed(1) + 'px)';
    });
    paint();
  }

  function paint() {
    ball.style.transform = 'rotateX(' + rotX.toFixed(2) + 'deg) rotateY(' + rotY.toFixed(2) + 'deg)';
    var cy = Math.cos(rotY * Math.PI / 180), sy = Math.sin(rotY * Math.PI / 180);
    var cx = Math.cos(rotX * Math.PI / 180), sx = Math.sin(rotX * Math.PI / 180);
    for (var i = 0; i < n; i++) {
      var p = pts[i];
      var z1 = -p.x * sy + p.z * cy;           // after the spin
      var z2 = -p.y * sx + z1 * cx;            // after the tilt (screen y points down, so up is -y)
      var facing = Math.max(0, z2);
      tiles[i].style.opacity = (0.3 + 0.7 * facing).toFixed(2);
    }
  }

  function frame(now) {
    raf = 0;
    var dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    if (!dragging) {
      if (Math.abs(vel) > 0.02) { rotY += vel; vel *= 0.94; }
      else if (!hovering && !reduce) { rotY += 7 * dt; }
      paint();
    }
    if (onScreen && !document.hidden && !reduce) raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf && onScreen) { last = 0; raf = requestAnimationFrame(frame); } }

  // Drag to spin. Window listeners, not pointer capture, so taps still reach the tile links.
  stage.addEventListener('pointerdown', function (e) {
    dragging = true; moved = 0; vel = 0; lastX = e.clientX; lastY = e.clientY;
    stage.classList.add('is-dragging');
    function onMove(ev) {
      var dx = ev.clientX - lastX, dy = ev.clientY - lastY;
      lastX = ev.clientX; lastY = ev.clientY;
      moved += Math.abs(dx) + Math.abs(dy);
      rotY += dx * 0.35;
      rotX = Math.max(-45, Math.min(45, rotX - dy * 0.25));
      vel = dx * 0.35;
      paint();
    }
    function onUp() {
      dragging = false;
      stage.classList.remove('is-dragging');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      kick();
    }
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
  // A drag is not a tap on whichever face it ended over.
  stage.addEventListener('click', function (e) {
    if (moved > 6) { e.preventDefault(); e.stopPropagation(); moved = 0; }
  }, true);

  stage.addEventListener('mouseenter', function () { hovering = true; });
  stage.addEventListener('mouseleave', function () { hovering = false; if (label) label.textContent = hint; kick(); });
  tiles.forEach(function (t) {
    t.addEventListener('mouseenter', function () { if (label) label.textContent = t.getAttribute('data-name'); });
  });

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      onScreen = entries[0].isIntersecting;
      if (onScreen) kick();
    }).observe(stage);
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) kick(); });
  window.addEventListener('resize', layout);

  layout();
  kick();

  // The first faces load with the page. The rest follow in small batches once the page is done,
  // so the screen is usable sooner and the first requests are not crowded out.
  var later = tiles.map(function (t) { return t.querySelector('img[data-src]'); }).filter(Boolean);
  function loadBatch() {
    later.splice(0, 8).forEach(function (img) { img.src = img.getAttribute('data-src'); img.removeAttribute('data-src'); });
    if (later.length) setTimeout(loadBatch, 150);
  }
  function startLater() { if (later.length) setTimeout(loadBatch, 200); }
  if (document.readyState === 'complete') startLater(); else window.addEventListener('load', startLater);
})();

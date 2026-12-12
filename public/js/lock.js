/* Lock screen: live date and time, and a slide-to-open control.
   Mouse, touch and keyboard all work. Without this script the login form is simply there. */
(function () {
  'use strict';
  var root = document.documentElement;
  var lock = document.querySelector('[data-lock]');
  if (!lock) return;

  var login = document.querySelector('.login');
  var skip = document.querySelector('.skip');
  var knob = lock.querySelector('[data-lock-knob]');
  var track = lock.querySelector('[data-lock-slide]');
  var label = lock.querySelector('.lock-slide-label');
  var dateEl = lock.querySelector('[data-lock-date]');
  var timeEl = lock.querySelector('[data-lock-time]');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function setInert(on) {
    [login, skip].forEach(function (el) {
      if (!el) return;
      if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert');
    });
  }

  function tickClock() {
    var now = new Date();
    try {
      dateEl.textContent = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    } catch (e) { dateEl.textContent = now.toDateString(); }
    var h = String(now.getHours()).padStart(2, '0');
    var m = String(now.getMinutes()).padStart(2, '0');
    timeEl.textContent = h + ':' + m;
  }

  var clock = null;
  function finish() {
    root.classList.remove('lock-on', 'lock-leaving');
    setInert(false);
    if (clock) clearInterval(clock);
    try { sessionStorage.setItem('jjcet-unlocked', '1'); } catch (e) { /* ignore */ }
    var user = document.querySelector('input[name=username]');
    if (user) user.focus();
  }

  function unlock() {
    if (!root.classList.contains('lock-on') || root.classList.contains('lock-leaving')) return;
    if (reduce) { finish(); return; }
    root.classList.add('lock-leaving');
    lock.addEventListener('transitionend', function done(e) {
      if (e.target !== lock) return;
      lock.removeEventListener('transitionend', done);
      finish();
    });
    setTimeout(function () { if (root.classList.contains('lock-leaving')) finish(); }, 800); // safety net
  }

  if (!root.classList.contains('lock-on')) return;
  setInert(true);
  tickClock();
  clock = setInterval(tickClock, 15000);

  // ---- slide to open ----
  var startX = null, startLeft = 0, max = 0, x = 0, moved = false;

  function measure() {
    var pad = 6;
    max = Math.max(0, track.clientWidth - knob.offsetWidth - pad * 2);
  }
  function paint(px) {
    x = Math.max(0, Math.min(max, px));
    knob.style.transform = 'translateX(' + x + 'px)';
    if (label) label.style.opacity = String(Math.max(0, 1 - (x / (max || 1)) * 1.6));
  }

  knob.addEventListener('pointerdown', function (e) {
    measure();
    startX = e.clientX; startLeft = x; moved = false;
    knob.classList.add('is-dragging');
    knob.setPointerCapture(e.pointerId);
  });
  knob.addEventListener('pointermove', function (e) {
    if (startX === null) return;
    var dx = e.clientX - startX;
    if (Math.abs(dx) > 4) moved = true;
    paint(startLeft + dx);
  });
  function release() {
    if (startX === null) return;
    startX = null;
    knob.classList.remove('is-dragging');
    if (x >= max * 0.8 && max > 0) { paint(max); unlock(); }
    else {
      paint(0);
      if (!moved) { // a plain tap: show how it works
        knob.classList.remove('nudge'); void knob.offsetWidth; knob.classList.add('nudge');
      }
    }
  }
  knob.addEventListener('pointerup', release);
  knob.addEventListener('pointercancel', release);

  // Keyboard and screen readers: Enter, Space or Right Arrow opens it.
  knob.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') {
      e.preventDefault();
      measure(); paint(max); unlock();
    }
  });
  knob.addEventListener('click', function (e) { e.preventDefault(); });
  window.addEventListener('resize', function () { measure(); paint(0); });
  knob.focus({ preventScroll: true });
})();

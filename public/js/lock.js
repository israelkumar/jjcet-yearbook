/* Phone and tablet intro: slide to unlock, then a passcode keypad (or the username form).
   Mouse, touch and keyboard all work. Without this script the login form is simply there.
   No inline styles are written as attributes, so the site's CSP still holds. */
(function () {
  'use strict';
  var root = document.documentElement;
  var lock = document.querySelector('[data-lock]');
  if (!lock || !root.classList.contains('lock-on')) return;

  var login = document.querySelector('.login');
  var skip = document.querySelector('.skip');
  var knob = lock.querySelector('[data-lock-knob]');
  var track = lock.querySelector('[data-lock-slide]');
  var label = lock.querySelector('.lock-slide-label');
  var pinPane = lock.querySelector('[data-pin]');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var usedKeyboard = false;

  function setInert(on) {
    [login, skip].forEach(function (el) {
      if (!el) return;
      if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert');
    });
  }
  setInert(true);

  // ---- leaving the lock for the username form ----
  function finish() {
    root.classList.remove('lock-on', 'lock-leaving');
    setInert(false);
    try { sessionStorage.setItem('jjcet-unlocked', '1'); } catch (e) { /* ignore */ }
    var user = document.querySelector('input[name=username]');
    if (user) user.focus();
  }
  function leave() {
    if (root.classList.contains('lock-leaving')) return;
    if (reduce) { finish(); return; }
    root.classList.add('lock-leaving');
    lock.addEventListener('transitionend', function done(e) {
      if (e.target !== lock) return;
      lock.removeEventListener('transitionend', done);
      finish();
    });
    setTimeout(function () { if (root.classList.contains('lock-leaving')) finish(); }, 800); // safety net
  }

  // "Skip to login" goes straight to the username form, with no slide and no keypad.
  var skipBtn = lock.querySelector('[data-lock-skip]');
  if (skipBtn) skipBtn.addEventListener('click', leave);

  // ---- slide to unlock ----
  var startX = null, startLeft = 0, max = 0, x = 0, moved = false;
  function measure() {
    max = Math.max(0, track.clientWidth - knob.offsetWidth - 12);
  }
  function paint(px) {
    x = Math.max(0, Math.min(max, px));
    knob.style.transform = 'translateX(' + x + 'px)';
    if (label) label.style.opacity = String(Math.max(0, 1 - (x / (max || 1)) * 1.6));
  }
  function slideDone() {
    if (pinPane) showPin(); else leave();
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
    if (x >= max * 0.8 && max > 0) { paint(max); slideDone(); }
    else {
      paint(0);
      if (!moved) { knob.classList.remove('nudge'); void knob.offsetWidth; knob.classList.add('nudge'); }
    }
  }
  knob.addEventListener('pointerup', release);
  knob.addEventListener('pointercancel', release);
  knob.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight') {
      usedKeyboard = true;
      e.preventDefault(); measure(); paint(max); slideDone();
    }
  });
  knob.addEventListener('click', function (e) { e.preventDefault(); });
  window.addEventListener('resize', function () { measure(); if (!lock.classList.contains('is-pin')) paint(0); });

  // ---- passcode keypad ----
  if (!pinPane) return;
  var len = Number(pinPane.getAttribute('data-len')) || 4;
  var dots = pinPane.querySelector('[data-pin-dots]');
  var dotEls = Array.prototype.slice.call(dots.querySelectorAll('.pin-dot'));
  var msg = pinPane.querySelector('[data-pin-msg]');
  var backBtn = pinPane.querySelector('[data-pin-back]');
  var altBtn = pinPane.querySelector('[data-pin-alt]');
  var digits = '';
  var busy = false;

  function nextUrl() {
    var n = document.querySelector('input[name=next]');
    return (n && n.value) || '/';
  }
  function render() {
    dotEls.forEach(function (d, i) { d.classList.toggle('is-on', i < digits.length); });
    dots.setAttribute('aria-label', digits.length + ' of ' + len + ' digits entered');
    backBtn.textContent = digits.length ? 'Delete' : 'Cancel';
  }
  function showPin() {
    lock.classList.add('is-pin');
    digits = ''; msg.textContent = ''; render();
    // Touch users get a clean keypad. Only someone using a keyboard gets key 1 focused.
    if (usedKeyboard) {
      var first = pinPane.querySelector('[data-key="1"]');
      if (first) first.focus({ preventScroll: true });
    } else if (document.activeElement && document.activeElement.blur) {
      document.activeElement.blur();
    }
  }
  function showSlide() {
    lock.classList.remove('is-pin');
    paint(0);
    knob.focus({ preventScroll: true });
  }
  function fail(text) {
    msg.textContent = text;
    dots.classList.remove('shake'); void dots.offsetWidth; dots.classList.add('shake');
    if (navigator.vibrate) navigator.vibrate(120);
    digits = ''; busy = false;
    setTimeout(render, 350);
  }
  function submit() {
    busy = true;
    fetch('/pin', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: 'pin=' + encodeURIComponent(digits) + '&next=' + encodeURIComponent(nextUrl()),
    }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok && j.ok, j: j }; });
    }).then(function (res) {
      if (res.ok) {
        msg.textContent = '';
        pinPane.classList.add('is-done');
        window.location.assign(res.j.next || '/');
      } else {
        fail((res.j && res.j.error) || 'That did not work. Try again.');
      }
    }).catch(function () { fail('No connection. Try again.'); });
  }
  function press(d) {
    if (busy || digits.length >= len) return;
    msg.textContent = '';
    digits += d; render();
    if (digits.length === len) submit();
  }
  function del() {
    if (busy) return;
    if (digits.length) { digits = digits.slice(0, -1); render(); } else { showSlide(); }
  }

  pinPane.addEventListener('pointerdown', function (e) {
    var k = e.target.closest('[data-key]');
    if (k) { e.preventDefault(); press(k.getAttribute('data-key')); }
  });
  pinPane.addEventListener('click', function (e) {
    var k = e.target.closest('[data-key]');
    if (k && e.detail === 0) press(k.getAttribute('data-key')); // keyboard (Enter or Space) on a focused key
  });
  backBtn.addEventListener('click', del);
  altBtn.addEventListener('click', function () { if (!busy) leave(); });
  document.addEventListener('keydown', function (e) {
    if (!lock.classList.contains('is-pin')) return;
    if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press(e.key); }
    else if (e.key === 'Backspace') { e.preventDefault(); del(); }
  });
})();

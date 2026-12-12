// Phone intro: drag the knob to the end (or press it, or Skip) to open the yearbook.
(function () {
  var root = document.documentElement;
  var intro = document.getElementById('intro');
  if (!intro || !root.classList.contains('intro-on')) return;
  var track = intro.querySelector('[data-intro-track]');
  var knob = intro.querySelector('[data-intro-knob]');
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var opener = document.activeElement;
  var done = false;

  function close() {
    if (done) return; done = true;
    try { sessionStorage.setItem('yb-intro', '1'); } catch (e) {}
    intro.classList.add('leaving');
    setTimeout(function () {
      root.classList.remove('intro-on');
      var main = document.getElementById('main');
      if (main) { main.setAttribute('tabindex', '-1'); main.focus({ preventScroll: true }); }
      else if (opener && opener.focus) opener.focus();
    }, reduce ? 0 : 650);
  }

  intro.querySelectorAll('[data-intro-close]').forEach(function (b) { b.addEventListener('click', close); });
  intro.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') close();
    if (e.key === 'Tab') { // keep focus inside the dialog
      var f = [intro.querySelector('.intro-skip'), knob];
      var i = f.indexOf(document.activeElement);
      e.preventDefault(); f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
    }
  });

  var startX = 0, x = 0, max = 0, dragging = false, moved = false;
  function setX(v) { x = Math.max(0, Math.min(max, v)); knob.style.transform = 'translateX(' + x + 'px)'; track.style.setProperty('--p', max ? x / max : 0); }
  knob.addEventListener('pointerdown', function (e) {
    dragging = true; moved = false; startX = e.clientX - x;
    max = track.clientWidth - knob.offsetWidth - 12;
    knob.setPointerCapture(e.pointerId); track.classList.add('dragging');
  });
  knob.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    if (Math.abs(e.clientX - startX - x) > 3) moved = true;
    setX(e.clientX - startX);
  });
  function release() {
    if (!dragging) return; dragging = false; track.classList.remove('dragging');
    if (x > max * 0.82) { setX(max); close(); } else { setX(0); }
  }
  knob.addEventListener('pointerup', release);
  knob.addEventListener('pointercancel', release);
  // A tap or Enter/Space on the knob opens too (keyboard and switch users).
  knob.addEventListener('click', function () { if (!moved) close(); });

  setTimeout(function () { knob.focus({ preventScroll: true }); }, 50);
})();

// Home page college pictures: moves on by itself, waits while pointed at or focused, and can be paused or swiped.
document.querySelectorAll('[data-campus]').forEach(function (root) {
  var slides = root.querySelectorAll('.campus-slide');
  var count = root.querySelector('[data-campus-count]');
  var play = root.querySelector('[data-campus-play]');
  var at = 0, paused = false, held = false, x = null;

  function show(n) {
    slides[at].classList.remove('on');
    at = (n + slides.length) % slides.length;
    slides[at].classList.add('on');
    count.textContent = (at + 1) + ' / ' + slides.length;
  }

  root.querySelector('[data-campus-prev]').addEventListener('click', function () { show(at - 1); });
  root.querySelector('[data-campus-next]').addEventListener('click', function () { show(at + 1); });
  play.addEventListener('click', function () {
    paused = !paused;
    play.textContent = paused ? 'Play' : 'Pause';
  });

  var stage = root.querySelector('.campus-stage');
  stage.addEventListener('mouseenter', function () { held = true; });
  stage.addEventListener('mouseleave', function () { held = false; });
  stage.addEventListener('touchstart', function (e) { x = e.touches[0].clientX; }, { passive: true });
  stage.addEventListener('touchend', function (e) {
    var moved = x === null ? 0 : e.changedTouches[0].clientX - x;
    if (Math.abs(moved) > 40) show(at + (moved < 0 ? 1 : -1));
    x = null;
  });

  setInterval(function () { if (!paused && !held && !document.hidden) show(at + 1); }, 4000);
});

// Runs before first paint.
// 1. The home hero animates on the first page of a visit only.
// 2. On phones, the lock-screen intro shows once per visit.
(function () {
  try {
    var d = document.documentElement;
    if (sessionStorage.getItem('yb-entered')) d.classList.add('entered');
    else window.addEventListener('pageshow', function () { sessionStorage.setItem('yb-entered', '1'); });
    var phone = window.matchMedia && window.matchMedia('(max-width: 820px)').matches;
    if (phone && !sessionStorage.getItem('yb-intro')) d.classList.add('intro-on');
  } catch (e) { /* storage blocked: no intro, keep the animation */ }
})();

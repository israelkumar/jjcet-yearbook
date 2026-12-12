// Runs before first paint: the home hero animates on the first page of a visit only.
(function () {
  try {
    var d = document.documentElement;
    if (sessionStorage.getItem('yb-entered')) d.classList.add('entered');
    else window.addEventListener('pageshow', function () { sessionStorage.setItem('yb-entered', '1'); });
  } catch (e) { /* storage blocked: keep the animation */ }
})();

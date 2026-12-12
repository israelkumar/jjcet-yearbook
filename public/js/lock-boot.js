/* Runs before first paint on /login. On phones and tablets (touch is the main input,
   or the screen is narrow) show the lock screen once per browser tab.
   Desktop goes straight to the login form. */
(function () {
  try {
    var touch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    var narrow = window.matchMedia('(max-width: 900px)').matches;
    if ((touch || narrow) && sessionStorage.getItem('jjcet-unlocked') !== '1') {
      document.documentElement.classList.add('lock-on');
    }
  } catch (e) { /* storage blocked: show the form, never trap anyone behind the lock */ }
})();

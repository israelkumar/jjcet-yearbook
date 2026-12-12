/* Runs before first paint on /login. On phones and tablets (touch is the main input),
   show the lock screen once per browser tab. Everyone else goes straight to the login form. */
(function () {
  try {
    var touch = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
    if (touch && sessionStorage.getItem('jjcet-unlocked') !== '1') {
      document.documentElement.classList.add('lock-on');
    }
  } catch (e) { /* storage blocked: show the form, never trap anyone behind the lock */ }
})();

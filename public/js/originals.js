// Sends each original photo to the server, matched to its profile by file name.
(function () {
  var box = document.querySelector('[data-originals]');
  if (!box) return;
  var input = box.querySelector('input');
  var status = box.querySelector('[data-originals-status]');

  function idFor(name) {
    var m = /page_(\d+)_photo_(\d)/.exec(name);
    if (!m) return null;
    var page = Number(m[1]), k = Number(m[2]);
    if (page === 2) return 'leader_0' + k;
    var n = (page - 6) * 2 + k;
    return n >= 1 && n <= 44 ? 'student_' + (n < 10 ? '0' + n : n) : null;
  }

  input.addEventListener('change', function () {
    var files = Array.prototype.slice.call(input.files || []);
    var done = 0, failed = 0;
    function next() {
      if (!files.length) { status.textContent = 'Done: ' + done + ' saved, ' + failed + ' skipped.'; return; }
      var f = files.shift(), id = idFor(f.name);
      if (!id) { failed++; return next(); }
      status.textContent = 'Saving ' + (done + failed + 1) + '…';
      fetch('/admin/originals/' + id, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-CSRF-Token': box.getAttribute('data-csrf') }, body: f, credentials: 'same-origin' })
        .then(function (r) { r.ok ? done++ : failed++; }).catch(function () { failed++; }).then(next);
    }
    next();
  });
})();

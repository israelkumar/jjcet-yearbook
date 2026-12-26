// Photo upload: shrinks the picture in the browser (phone photos are huge), then sends it for checking.
document.querySelectorAll('[data-photo-upload]').forEach(function (box) {
  var input = box.querySelector('input[type=file]');
  var status = box.querySelector('[data-photo-status]');
  var MAX = 1600;

  function say(text, bad) {
    status.textContent = text;
    status.className = 'note' + (bad ? ' bad' : '');
  }

  function toBlob(file) {
    return createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bmp) {
      var k = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
      var c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k);
      c.height = Math.round(bmp.height * k);
      var g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(bmp, 0, 0, c.width, c.height);
      return new Promise(function (resolve, reject) {
        c.toBlob(function (b) { b ? resolve(b) : reject(new Error('blob')); }, 'image/jpeg', 0.9);
      });
    });
  }

  input.addEventListener('change', function () {
    var file = input.files && input.files[0];
    if (!file) return;
    say('Checking your photo…');
    toBlob(file).then(function (blob) {
      return fetch(box.getAttribute('data-action'), {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg', 'X-CSRF-Token': box.getAttribute('data-csrf') },
        body: blob,
        credentials: 'same-origin',
      });
    }).then(function (res) {
      return res.json().catch(function () { return { ok: false, message: 'Something went wrong. Please try again.' }; });
    }).then(function (out) {
      say(out.message, !out.ok);
      if (out.ok) setTimeout(function () { location.hash = box.closest('article[id]') ? box.closest('article').id : box.id || 'photo'; location.reload(); }, 1500);
    }).catch(function () {
      say('We could not read that picture. Please try a JPG or PNG photo.', true);
    }).then(function () { input.value = ''; });
  });
});

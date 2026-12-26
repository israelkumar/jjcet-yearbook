// Gallery: pick several photos, shrink them in the browser, send them one by one; full-screen viewer.
(function () {
  'use strict';
  document.addEventListener('submit', function (e) {
    var ask = e.target.getAttribute('data-confirm');
    if (ask && !window.confirm(ask)) e.preventDefault();
  });

  var all = document.querySelector('[data-select-all]');
  if (all) all.addEventListener('click', function () {
    document.querySelectorAll('input[name=id]').forEach(function (c) { c.checked = true; });
  });

  var box = document.querySelector('[data-gallery-upload]');
  if (box) upload(box);
  var dialog = document.querySelector('[data-viewer]');
  if (dialog && dialog.showModal) viewer(dialog);

  function upload(box) {
    var input = box.querySelector('input[type=file]');
    var list = box.querySelector('[data-picked]');
    var status = box.querySelector('[data-status]');
    var send = box.querySelector('[data-send]');
    var batchYear = box.querySelector('[data-batch-year]');
    var batchCategory = box.querySelector('[data-batch-category]');
    var max = Number(box.getAttribute('data-batch'));
    var items = [];
    var busy = false;

    function say(text, bad) { status.textContent = text; status.className = bad ? 'error' : 'note'; }

    function shrink(file) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).then(function (bmp) {
        var k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
        var c = document.createElement('canvas');
        c.width = Math.round(bmp.width * k);
        c.height = Math.round(bmp.height * k);
        var g = c.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(bmp, 0, 0, c.width, c.height);
        return c;
      });
    }

    function field(label, el) {
      var l = document.createElement('label');
      l.textContent = label;
      l.appendChild(el);
      return l;
    }
    function copyOf(select) {
      var s = select.cloneNode(true);
      s.removeAttribute('data-batch-year');
      s.removeAttribute('data-batch-category');
      s.value = select.value;
      return s;
    }
    function textBox(max) {
      var i = document.createElement('input');
      i.maxLength = max;
      return i;
    }

    function add(canvas) {
      var li = document.createElement('li');
      var form = document.createElement('div');
      form.className = 'form';
      var item = { canvas: canvas, li: li, year: copyOf(batchYear), category: copyOf(batchCategory), caption: textBox(200), place: textBox(80) };
      item.note = document.createElement('p');
      item.note.className = 'error';
      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'linkish';
      remove.textContent = 'Leave this one out';
      remove.addEventListener('click', function () {
        if (busy) return;
        items.splice(items.indexOf(item), 1);
        li.remove();
        send.hidden = !items.length;
      });
      form.append(field('Year', item.year), field('Category', item.category), field('Caption (optional)', item.caption), field('Place (optional)', item.place));
      li.append(canvas, form, item.note, remove);
      list.appendChild(li);
      items.push(item);
      send.hidden = false;
    }

    batchYear.addEventListener('change', function () { items.forEach(function (i) { i.year.value = batchYear.value; }); });
    batchCategory.addEventListener('change', function () { items.forEach(function (i) { i.category.value = batchCategory.value; }); });

    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      input.value = '';
      var room = max - items.length;
      say(files.length > room ? 'Only ' + max + ' at a time. The rest were left out.' : '', files.length > room);
      files.slice(0, room).reduce(function (chain, file) {
        return chain.then(function () { return shrink(file); }).then(function (c) {
          if (items.length < max) add(c);
        }).catch(function () { say('Could not read ' + file.name + '. Please use a JPG or PNG photo.', true); });
      }, Promise.resolve());
    });

    function sendOne(item) {
      return new Promise(function (resolve) { item.canvas.toBlob(resolve, 'image/jpeg', 0.9); }).then(function (blob) {
        var q = new URLSearchParams({ year: item.year.value, category: item.category.value, caption: item.caption.value, place: item.place.value });
        return fetch('/gallery/photos?' + q, {
          method: 'POST',
          headers: { 'Content-Type': 'image/jpeg', 'X-CSRF-Token': box.getAttribute('data-csrf') },
          body: blob,
          credentials: 'same-origin',
        });
      }).then(function (res) { return res.json(); })
        .catch(function () { return { ok: false, message: 'Could not send. Please try again.' }; });
    }

    send.addEventListener('click', function () {
      if (busy) return;
      if (items.some(function (i) { return !i.year.value || !i.category.value; })) {
        say('Choose a year and a category for every photo.', true);
        return;
      }
      busy = true;
      send.disabled = true;
      var queue = items.slice();
      var failed = 0;
      queue.reduce(function (chain, item, n) {
        return chain.then(function () {
          say('Sending ' + (n + 1) + ' of ' + queue.length + '…');
          return sendOne(item);
        }).then(function (out) {
          if (out.ok) {
            items.splice(items.indexOf(item), 1);
            item.li.remove();
          } else {
            failed++;
            item.note.textContent = out.message;
          }
        });
      }, Promise.resolve()).then(function () {
        busy = false;
        send.disabled = false;
        if (failed) say(failed + ' could not be added. See the note under each.', true);
        else location.reload();
      });
    });
  }

  function viewer(dialog) {
    var links = Array.prototype.slice.call(document.querySelectorAll('[data-viewer-list] a'));
    var img = dialog.querySelector('[data-v-img]');
    var del = dialog.querySelector('[data-v-delete]');
    var at = 0;

    function show(i) {
      at = (i + links.length) % links.length;
      var a = links[at];
      img.src = a.getAttribute('href');
      img.alt = a.querySelector('img').alt;
      dialog.querySelector('[data-v-caption]').textContent = a.getAttribute('data-caption');
      dialog.querySelector('[data-v-about]').textContent = a.getAttribute('data-about');
      dialog.querySelector('[data-v-by]').textContent = a.getAttribute('data-by');
      var action = a.getAttribute('data-delete');
      del.hidden = !action;
      if (action) del.setAttribute('action', action);
    }
    links.forEach(function (a, i) {
      a.addEventListener('click', function (e) { e.preventDefault(); show(i); dialog.showModal(); });
    });
    dialog.querySelector('[data-v-prev]').addEventListener('click', function () { show(at - 1); });
    dialog.querySelector('[data-v-next]').addEventListener('click', function () { show(at + 1); });
    dialog.querySelector('[data-v-close]').addEventListener('click', function () { dialog.close(); });
    dialog.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight') show(at + 1);
      else if (e.key === 'ArrowLeft') show(at - 1);
    });
    var sx = null;
    img.addEventListener('pointerdown', function (e) { sx = e.clientX; });
    img.addEventListener('pointerup', function (e) {
      if (sx !== null && Math.abs(e.clientX - sx) > 40) show(at + (e.clientX < sx ? 1 : -1));
      sx = null;
    });
  }
})();

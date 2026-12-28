// Messages form: the department box shows only for a Head of Department.
document.querySelectorAll('[data-role-select]').forEach(function (select) {
  var box = select.closest('form').querySelector('[data-department]');
  function sync() { box.hidden = select.value !== 'hod'; }
  select.addEventListener('change', sync);
  sync();
});

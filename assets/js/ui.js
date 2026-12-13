/* ==========================================================================
   تحصيل — أدوات الواجهة المشتركة
   تنسيق الأرقام والتواريخ، التنبيهات، النافذة السفلية، تصدير CSV، ضغط الصور
   ========================================================================== */
(function (global) {
  'use strict';

  var MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
    'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  var DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

  var METHODS = {
    cash: { label: 'كاش', badge: 'cash' },
    fawry: { label: 'فوري', badge: 'fawry' },
    wallet: { label: 'محفظة', badge: 'wallet' },
    transfer: { label: 'تحويل', badge: 'fawry' },
    goods: { label: 'بضاعة', badge: '' }
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function money(n) {
    var v = Number(n || 0);
    var s = v.toLocaleString('en-US', { maximumFractionDigits: 2 });
    return s;
  }

  function moneyEG(n) { return money(n) + ' ج.م'; }

  function parseDate(s) {
    var p = String(s || '').split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]), 12, 0, 0);
  }

  function dateShort(s) {
    if (!s) return '—';
    var d = parseDate(s);
    return d.getDate() + ' ' + MONTHS[d.getMonth()];
  }

  function dateFull(s) {
    if (!s) return '—';
    var d = parseDate(s);
    return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }

  function timeOf(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var h = d.getHours();
    var m = String(d.getMinutes()).padStart(2, '0');
    var ampm = h < 12 ? 'ص' : 'م';
    var hh = h % 12 || 12;
    return hh + ':' + m + ' ' + ampm;
  }

  function methodLabel(m) { return (METHODS[m] || { label: m }).label; }
  function methodBadge(m) {
    var x = METHODS[m] || { label: m, badge: '' };
    return '<span class="badge ' + x.badge + '">' + x.label + '</span>';
  }

  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/);
    return (parts[0] || '؟').slice(0, 1) + (parts[1] ? parts[1].slice(0, 1) : '');
  }

  /* ------------------------------------------------------------- تنبيه */

  var toastTimer = null;
  function toast(msg, isError) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast show' + (isError ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, 3600);
  }

  /* -------------------------------------------------- نافذة سفلية (Sheet) */

  var sheetEl = null;

  function openSheet(opts) {
    closeSheet();
    var mask = document.createElement('div');
    mask.className = 'sheet-mask';
    mask.innerHTML =
      '<div class="sheet" role="dialog" aria-modal="true">' +
      '<div class="sheet-grip"></div>' +
      '<div class="sheet-head">' +
      '<div><div class="sheet-title">' + esc(opts.title || '') + '</div>' +
      (opts.sub ? '<div class="sheet-sub">' + esc(opts.sub) + '</div>' : '') + '</div>' +
      '<button class="sheet-close" data-sheet-close aria-label="إغلاق">✕</button>' +
      '</div>' +
      '<div class="sheet-body">' + (opts.body || '') + '</div>' +
      '</div>';
    mask.addEventListener('click', function (e) {
      if (e.target === mask) closeSheet();
    });
    mask.addEventListener('click', function (e) {
      if (e.target.closest('[data-sheet-close]')) closeSheet();
    });
    document.body.appendChild(mask);
    sheetEl = mask;
    if (typeof opts.onMount === 'function') opts.onMount(mask);
    return mask;
  }

  function closeSheet() {
    if (sheetEl && sheetEl.parentNode) sheetEl.parentNode.removeChild(sheetEl);
    sheetEl = null;
  }

  /* --------------------------------------------------------- تصدير CSV */

  function downloadCsv(filename, header, rows) {
    var lines = [header].concat(rows).map(function (r) {
      return r.map(function (cell) {
        var v = String(cell == null ? '' : cell).replace(/"/g, '""');
        return '"' + v + '"';
      }).join(',');
    });
    // BOM عشان إكسيل يقرأ العربي صح
    var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  /* ------------------------------------------------- ضغط صورة الإيصال */

  function compressImage(file, maxSide, quality) {
    maxSide = maxSide || 1000;
    quality = quality || 0.72;
    return new Promise(function (resolve, reject) {
      if (!file) return reject(new Error('مفيش صورة'));
      if (!/^image\//.test(file.type)) return reject(new Error('الملف مش صورة'));
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('مش قادر أقرأ الصورة')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('الصورة تالفة')); };
        img.onload = function () {
          var w = img.width, h = img.height;
          var scale = Math.min(1, maxSide / Math.max(w, h));
          var cw = Math.round(w * scale), ch = Math.round(h * scale);
          var canvas = document.createElement('canvas');
          canvas.width = cw; canvas.height = ch;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  /* --------------------------------------------------------- أرقام عربية */

  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  /* ------------------------------------------------------------ أيقونات */

  var ICONS = {
    collect: '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="m9.5 14 2 2 3.5-4"/>',
    store: '<path d="M3.5 9.5h17L18.5 4h-13l-2 5.5Z"/><path d="M4.5 9.5V20h15V9.5"/><path d="M9.5 20v-5.5h5V20"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10.5h18"/>',
    chart: '<path d="M3.5 3v17.5H21"/><path d="M7.5 15v3M12 9.5v8.5M16.5 5.5v12.5"/>',
    list: '<path d="M8.5 6h12M8.5 12h12M8.5 18h12M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    cash: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 12h.01M18 12h.01"/>',
    lock: '<rect x="4.5" y="10" width="15" height="10.5" rx="2"/><path d="M8.5 10V7.2a3.5 3.5 0 0 1 7 0V10"/>',
    logout: '<path d="M9.5 21H5.5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16.5 16.5 4.5-4.5-4.5-4.5"/><path d="M21 12H9.5"/>',
    plus: '<path d="M12 5.5v13M5.5 12h13"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4"/>',
    camera: '<path d="M3 8.5a2 2 0 0 1 2-2h2.2l1.4-2h6.8l1.4 2H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><circle cx="12" cy="13" r="3.4"/>',
    back: '<path d="m9 5.5 6.5 6.5L9 18.5"/>',
    download: '<path d="M12 3.5v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4.5 20.5h15"/>',
    check: '<path d="m4.5 12.5 5 5 10-11"/>',
    users: '<circle cx="9" cy="8" r="3.4"/><path d="M2.5 20.5v-1.8a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v1.8"/><path d="M17 4.8a3.4 3.4 0 0 1 0 6.6"/><path d="M21.5 20.5v-1.6a4.4 4.4 0 0 0-3-4.1"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    alert: '<path d="M12 3.5 21.5 20H2.5Z"/><path d="M12 9.5v4.5M12 17h.01"/>',
    in: '<path d="M12 4v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4.5 20h15"/>',
    out: '<path d="M12 20V9"/><path d="m7.5 13.5 4.5-4.5 4.5 4.5"/><path d="M4.5 4h15"/>',
    ret: '<path d="M9 7H5.5v-3.5"/><path d="M5.9 7.4A8 8 0 1 1 4 12"/>'
  };

  function icon(name, size) {
    var s = size || 20;
    var path = ICONS[name] || '';
    return '<svg class="ico" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ' +
      'aria-hidden="true">' + path + '</svg>';
  }

  global.UI = {
    esc: esc, money: money, moneyEG: moneyEG, icon: icon,
    dateShort: dateShort, dateFull: dateFull, timeOf: timeOf, parseDate: parseDate,
    methodLabel: methodLabel, methodBadge: methodBadge, METHODS: METHODS,
    initials: initials, toast: toast,
    openSheet: openSheet, closeSheet: closeSheet,
    downloadCsv: downloadCsv, compressImage: compressImage, uuid: uuid
  };
})(window);

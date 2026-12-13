/* ==========================================================================
   تحصيل — استيراد التجار من ملف قديم (HTML / CSV / JSON)
   لصق أو رفع الملف → قراءة الأعمدة → مطابقة تلقائية → معاينة وتكرارات → تأكيد
   ========================================================================== */
(function (global) {
  'use strict';

  var UI = global.UI, API = global.API, App = global.App;
  var Views = global.Views, Actions = global.Actions;
  var R = global.AppRouter;

  var TARGETS = [
    { key: 'name', label: 'اسم المحل', required: true, hints: ['اسم المحل', 'المحل', 'اسم', 'shop', 'name', 'merchant', 'store'] },
    { key: 'ownerName', label: 'صاحب المحل', hints: ['صاحب المحل', 'المالك', 'صاحب', 'owner', 'contact'] },
    { key: 'phone', label: 'التليفون', hints: ['التليفون', 'الهاتف', 'الموبايل', 'فون', 'تليفون', 'phone', 'mobile', 'tel'] },
    { key: 'area', label: 'المنطقة', hints: ['المنطقة', 'منطقة', 'الحي', 'area', 'region', 'zone'] },
    { key: 'balance', label: 'الرصيد / بعتله', hints: ['الرصيد', 'رصيد', 'المستحق', 'بعتله', 'المبلغ', 'balance', 'amount', 'due', 'total'] }
  ];

  function norm(s) {
    return String(s == null ? '' : s)
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
      .replace(/[^\w\u0600-\u06FF]+/g, ' ')
      .trim().toLowerCase();
  }

  /* ------------------------------------------------------------- قراءة */

  function parseHtml(text) {
    var doc = new DOMParser().parseFromString(text, 'text/html');
    var table = doc.querySelector('table');
    if (!table) return null;
    var trs = Array.prototype.slice.call(table.querySelectorAll('tr'));
    var grid = trs.map(function (tr) {
      return Array.prototype.slice.call(tr.querySelectorAll('th,td')).map(function (c) {
        return (c.textContent || '').replace(/\s+/g, ' ').trim();
      });
    }).filter(function (r) { return r.length; });
    if (!grid.length) return null;

    var first = grid[0];
    var looksHeader = first.every(function (c) { return !/^-?[\d.,\s]+$/.test(c) || c === ''; });
    var columns, rows;
    if (looksHeader) {
      columns = first;
      rows = grid.slice(1);
    } else {
      columns = first.map(function (_, i) { return 'عمود ' + (i + 1); });
      rows = grid;
    }
    return { columns: columns, rows: rows, source: 'HTML' };
  }

  function parseCsv(text) {
    var lines = text.replace(/\r\n?/g, '\n').split('\n').filter(function (l) { return l.trim() !== ''; });
    if (!lines.length) return null;
    var delim = ',';
    var counts = { ',': 0, ';': 0, '\t': 0 };
    lines[0].split('').forEach(function (ch) { if (ch in counts) counts[ch]++; });
    Object.keys(counts).forEach(function (k) { if (counts[k] > counts[delim]) delim = k; });

    function splitLine(line) {
      var out = [], cur = '', inQ = false;
      for (var i = 0; i < line.length; i++) {
        var ch = line[i];
        if (ch === '"') {
          if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
          else inQ = !inQ;
        } else if (ch === delim && !inQ) { out.push(cur); cur = ''; }
        else cur += ch;
      }
      out.push(cur);
      return out.map(function (c) { return c.trim(); });
    }

    var grid = lines.map(splitLine);
    var columns = grid[0];
    var rows = grid.slice(1);
    if (!rows.length) { columns = columns.map(function (_, i) { return 'عمود ' + (i + 1); }); rows = grid; }
    return { columns: columns, rows: rows, source: 'CSV' };
  }

  function parseJson(text) {
    var data = JSON.parse(text);
    var arr = Array.isArray(data) ? data : (data.merchants || data.rows || data.items || null);
    if (!Array.isArray(arr) || !arr.length) return null;
    if (typeof arr[0] !== 'object') {
      return { columns: arr[0].map(function (_, i) { return 'عمود ' + (i + 1); }), rows: arr, source: 'JSON' };
    }
    var columns = [];
    arr.forEach(function (o) {
      Object.keys(o).forEach(function (k) { if (columns.indexOf(k) === -1) columns.push(k); });
    });
    var rows = arr.map(function (o) {
      return columns.map(function (c) { return o[c] == null ? '' : String(o[c]); });
    });
    return { columns: columns, rows: rows, source: 'JSON' };
  }

  function parseAny(text) {
    var t = String(text || '').trim();
    if (!t) return null;
    try {
      if (t[0] === '[' || t[0] === '{') return parseJson(t);
      if (/<table|<tr|<td|<th/i.test(t)) return parseHtml(t);
      return parseCsv(t);
    } catch (e) { return null; }
  }

  function guessMap(columns) {
    var map = {};
    var used = {};
    TARGETS.forEach(function (t) {
      var idx = -1;
      for (var i = 0; i < columns.length; i++) {
        if (used[i]) continue;
        var c = norm(columns[i]);
        var hit = t.hints.some(function (h) { var n = norm(h); return n && (c === n || c.indexOf(n) > -1); });
        if (hit) { idx = i; break; }
      }
      map[t.key] = idx;
      if (idx > -1) used[idx] = true;
    });
    return map;
  }

  /* ------------------------------------------------------------- الشاشة */

  function imp() { return App.state.imp; }

  Views['import'] = function () {
    var st = imp();
    var body;

    if (st.stage === 1) {
      body =
        '<div class="page-head"><div><div class="page-title">استيراد تجار</div>' +
          '<div class="page-sub">من ملف قديم: HTML أو CSV أو JSON</div></div>' +
          '<a class="btn ghost sm" href="#/merchants">رجوع</a></div>' +

        '<div class="card">' +
          '<div class="field"><label for="impText">الصق الجدول هنا (من الملف القديم أو من إكسيل)</label>' +
            '<textarea id="impText" style="min-height:140px;font-size:12.5px" placeholder="اسم المحل, صاحب المحل, التليفون, المنطقة, الرصيد&#10;بقالة النور, صابر محمود, 01123456701, سموحة, 2400"></textarea>' +
            '<div class="hint">بيشتغل مع كود HTML فيه جدول، أو CSV/TSV، أو JSON.</div></div>' +
          '<div class="field"><label for="impFile">أو ارفع الملف</label>' +
            '<input type="file" id="impFile" accept=".html,.htm,.csv,.tsv,.txt,.json"></div>' +
          '<button class="btn block" data-action="impParse">اقرأ البيانات</button>' +
        '</div>' +

        '<div class="card tight"><div class="small muted">مفيش استيراد من غير معاينة: هتشوف الأعمدة والصفوف والتكرارات قبل أي حفظ.</div></div>';
    } else if (st.stage === 2) {
      var map = st.map;
      var selects = TARGETS.map(function (t) {
        return '<div class="field" style="margin-bottom:10px">' +
          '<label>' + t.label + (t.required ? ' <span style="color:var(--danger)">*</span>' : '') + '</label>' +
          '<select data-imp-map="' + t.key + '">' +
            '<option value="-1">— مش موجود —</option>' +
            st.columns.map(function (c, i) {
              return '<option value="' + i + '"' + (map[t.key] === i ? ' selected' : '') + '>' + UI.esc(c) + '</option>';
            }).join('') +
          '</select></div>';
      }).join('');

      var preview = st.preview || [];
      var rowsHtml = preview.slice(0, 12).map(function (r, i) {
        var status = r.dupe
          ? '<select data-imp-mode="' + i + '" style="padding:5px 8px;font-size:12px">' +
              '<option value="skip"' + (r.mode === 'skip' ? ' selected' : '') + '>موجود — تخطي</option>' +
              '<option value="update"' + (r.mode === 'update' ? ' selected' : '') + '>موجود — تحديث</option>' +
            '</select>'
          : '<span class="badge ok">جديد</span>';
        return '<tr><td><b>' + UI.esc(r.name || '—') + '</b>' +
            (r.ownerName ? '<div class="tiny muted">' + UI.esc(r.ownerName) + '</div>' : '') + '</td>' +
          '<td class="num">' + UI.esc(r.phone || '—') + '</td>' +
          '<td class="tiny">' + UI.esc(r.area || '—') + '</td>' +
          '<td class="num">' + (r.balance ? UI.money(r.balance) : '0') + '</td>' +
          '<td>' + status + '</td></tr>';
      }).join('');

      var dupes = preview.filter(function (r) { return r.dupe; }).length;
      var willImport = preview.filter(function (r) { return !r.dupe || r.mode === 'update'; }).length;

      body =
        '<div class="page-head"><div><div class="page-title">مراجعة الاستيراد</div>' +
          '<div class="page-sub">' + st.rows.length + ' صف · ' + st.columns.length + ' عمود · مصدر ' + UI.esc(st.source) + '</div></div>' +
          '<button class="btn ghost sm" data-action="impReset">من الأول</button></div>' +

        '<div class="card">' +
          '<div class="card-head"><div class="card-title">مطابقة الأعمدة</div>' +
            '<span class="tiny muted">اتخمنّاها — عدّلها لو غلط</span></div>' +
          selects +
        '</div>' +

        '<div class="card">' +
          '<div class="card-head"><div class="card-title">معاينة</div>' +
            '<span class="badge">' + preview.length + ' صف</span></div>' +
          '<div class="table-wrap"><table style="min-width:520px">' +
            '<thead><tr><th>المحل</th><th class="num">التليفون</th><th>المنطقة</th><th class="num">الرصيد</th><th>الحالة</th></tr></thead>' +
            '<tbody>' + (rowsHtml || '<tr><td colspan="5" class="muted">مفيش صفوف قابلة للقراءة</td></tr>') + '</tbody>' +
          '</table></div>' +
          (preview.length > 12 ? '<div class="tiny muted" style="margin-top:8px">وباقي ' + (preview.length - 12) + ' صف هيتستوردوا برضه.</div>' : '') +
          (dupes ? '<div class="tiny" style="margin-top:8px;color:#8a6508">' + dupes + ' تاجر موجود عندك بالفعل — اختار لكل واحد تخطي أو تحديث.</div>' : '') +
        '</div>' +

        '<div class="card">' +
          '<div class="card-head"><div class="card-title">التأكيد</div></div>' +
          '<div class="small" style="margin-bottom:10px">هيتم إنشاء <b class="num">' + willImport + '</b> تاجر' +
            (dupes ? ' (منهم <b class="num">' + preview.filter(function (r) { return r.dupe && r.mode === 'update'; }).length + '</b> تحديث لموجود)' : '') +
            '. الرصيد بيتسجل كأول حركة «إرسال» باسم «رصيد افتتاحي (استيراد)».</div>' +
          '<div class="small muted" style="margin-bottom:12px">التحديث بيغيّر بيانات الاتصال والمنطقة بس — مش بيلمس رصيد تاجر موجود.</div>' +
          '<button class="btn block" data-action="impConfirm">استورد ' + willImport + ' تاجر</button>' +
        '</div>';
    } else {
      var r = st.result || {};
      body =
        '<div class="page-head"><div><div class="page-title">تم الاستيراد</div></div></div>' +
        '<div class="card">' +
          '<div class="stack-8 small">' +
            '<div class="flex-between"><span class="muted">تجار جداد</span><b class="num">' + (r.created || 0) + '</b></div>' +
            '<div class="flex-between"><span class="muted">اتحدّثوا</span><b class="num">' + (r.updated || 0) + '</b></div>' +
            '<div class="flex-between"><span class="muted">اتخطّوا</span><b class="num">' + (r.skipped || 0) + '</b></div>' +
          '</div>' +
          (r.errors && r.errors.length ? '<div class="divider"></div><div class="tiny" style="color:var(--danger)">' + r.errors.slice(0, 6).map(UI.esc).join('<br>') + '</div>' : '') +
          '<div class="btn-row" style="margin-top:14px">' +
            '<a class="btn" style="flex:1" href="#/merchants">شوف التجار</a>' +
            '<button class="btn ghost" data-action="impReset">استيراد تاني</button>' +
          '</div>' +
        '</div>';
    }

    document.getElementById('app').innerHTML = R.shell(body, { active: 'merchants' });
  };

  /* ------------------------------------------------------------- أفعال */

  Actions.impReset = function () {
    App.state.imp = { stage: 1, columns: [], rows: [], map: {}, preview: [], source: '', result: null };
    Views['import']();
  };

  Actions.impParse = function () {
    var text = (document.getElementById('impText') || {}).value || '';
    var parsed = parseAny(text);
    if (!parsed || !parsed.rows.length) {
      UI.toast('مش قادر أقرأ بيانات من النص ده — تأكد إن فيه جدول أو صفوف', true);
      return;
    }
    App.state.imp = {
      stage: 2, columns: parsed.columns, rows: parsed.rows,
      map: guessMap(parsed.columns), source: parsed.source,
      preview: [], result: null
    };
    buildPreview();
  };

  function buildPreview() {
    var st = imp();
    return API.listMerchants({}).then(function (existing) {
      var byPhone = {}, byName = {};
      existing.forEach(function (m) {
        if (m.phone) byPhone[m.phone] = m;
        byName[norm(m.name)] = m;
      });

      st.preview = st.rows.map(function (row) {
        function val(key) {
          var i = st.map[key];
          if (i == null || i < 0) return '';
          return String(row[i] == null ? '' : row[i]).replace(/\s+/g, ' ').trim();
        }
        var name = val('name');
        var phone = val('phone').replace(/\D/g, '');
        var dupe = (phone && byPhone[phone]) || byName[norm(name)] || null;
        return {
          name: name, ownerName: val('ownerName'), phone: phone,
          area: val('area'), balance: Number(val('balance').replace(/[^\d.-]/g, '')) || 0,
          dupe: !!dupe, mode: 'skip'
        };
      }).filter(function (r) { return r.name; });

      Views['import']();
    });
  }

  Actions.impConfirm = function () {
    if (!writable()) return;
    var st = imp();
    var items = st.preview.map(function (r) {
      return { name: r.name, ownerName: r.ownerName, phone: r.phone, area: r.area, balance: r.balance, mode: r.mode };
    });
    if (!items.length) { UI.toast('مفيش صفوف للاستيراد', true); return; }
    API.importMerchants({ items: items }).then(function (res) {
      st.stage = 3;
      st.result = res;
      Views['import']();
      UI.toast('اتستورد ' + res.created + ' تاجر');
    }).catch(function (err) { UI.toast(err.message, true); });
  };

  /* --------------------------------------------------------- أحداث الصفحة */

  document.addEventListener('change', function (e) {
    var st = imp();
    if (!st) return;

    if (e.target.id === 'impFile') {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var parsed = parseAny(reader.result);
        if (!parsed || !parsed.rows.length) { UI.toast('الملف مفيهوش جدول مفهوم', true); return; }
        App.state.imp = {
          stage: 2, columns: parsed.columns, rows: parsed.rows,
          map: guessMap(parsed.columns), source: parsed.source, preview: [], result: null
        };
        buildPreview();
      };
      reader.readAsText(file, 'utf-8');
      return;
    }

    var mapSel = e.target.closest('[data-imp-map]');
    if (mapSel && st.stage === 2) {
      st.map[mapSel.getAttribute('data-imp-map')] = Number(mapSel.value);
      buildPreview();
      return;
    }

    var modeSel = e.target.closest('[data-imp-mode]');
    if (modeSel && st.stage === 2) {
      var idx = Number(modeSel.getAttribute('data-imp-mode'));
      if (st.preview[idx]) st.preview[idx].mode = modeSel.value;
      Views['import']();
    }
  });
})(window);

/* ==========================================================================
   تحصيل — السجل: كل الحركات بفلترة بالتاريخ والتاجر والمنطقة، والأيام المحفوظة
   ========================================================================== */
(function (global) {
  'use strict';

  var UI = global.UI, API = global.API, App = global.App;
  var Views = global.Views, Actions = global.Actions;
  var R = global.AppRouter;

  var searchTimer = null;

  Views.history = function () {
    var f = App.state.hist || {};
    return Promise.all([
      API.history({ search: f.search, area: f.area, type: f.type, from: f.from, to: f.to }),
      API.listDays()
    ]).then(function (res) {
      var h = res[0], days = res[1];
      var areas = App.user.areas || [];

      // تجميع بالتاريخ
      var byDate = {};
      h.rows.forEach(function (r) {
        if (!byDate[r.date]) byDate[r.date] = [];
        byDate[r.date].push(r);
      });
      var dateKeys = Object.keys(byDate).sort().reverse();

      var groupsHtml = dateKeys.map(function (d) {
        var rows = byDate[d];
        var dayTotal = rows.reduce(function (s, r) { return s + (r.type === 'collect' ? r.amount : -r.amount); }, 0);
        return '<div class="flex-between" style="margin:16px 2px 8px">' +
            '<div style="font-weight:800">' + UI.dateFull(d) + ' <span class="tiny muted">(' + rows.length + ')</span></div>' +
            '<div class="small"><b class="num">' + UI.money(dayTotal) + '</b> <span class="muted">صافي</span></div>' +
          '</div>' +
          '<div class="list">' + rows.map(function (r) {
            var isSend = r.type === 'send';
            return '<div class="row">' +
              '<div class="avatar" style="' + (isSend ? 'background:#eef2f7;color:#40546d' : '') + '">' +
                UI.icon(isSend ? 'out' : 'in', 18) + '</div>' +
              '<div class="body"><div class="title">' + UI.esc(r.merchantName) + '</div>' +
                '<div class="sub">' + UI.timeOf(r.createdAt) + ' · ' + UI.esc(r.area || '') +
                (r.note ? ' · ' + UI.esc(r.note) : '') + '</div></div>' +
              '<div class="side"><div class="amount num" style="' + (isSend ? 'color:#40546d' : '') + '">' +
                (isSend ? '+' : '') + UI.money(r.amount) + '</div>' +
                '<div class="lbl">' + (isSend ? 'إرسال' : UI.methodLabel(r.method)) + '</div></div>' +
            '</div>';
          }).join('') + '</div>';
      }).join('');

      var areaChips = '<div class="chips" style="margin-bottom:10px">' +
        '<button type="button" class="chip' + (!f.area ? ' on' : '') + '" data-hist-area="">كل المناطق</button>' +
        areas.map(function (a) {
          return '<button type="button" class="chip' + (f.area === a ? ' on' : '') + '" data-hist-area="' + UI.esc(a) + '">' + UI.esc(a) + '</button>';
        }).join('') + '</div>';

      var typeChips = '<div class="chips" style="margin-bottom:10px">' +
        ['', 'collect', 'send'].map(function (t) {
          var label = t === '' ? 'الكل' : (t === 'collect' ? 'تحصيل' : 'إرسال');
          return '<button type="button" class="chip' + ((f.type || '') === t ? ' on' : '') + '" data-hist-type="' + t + '">' + label + '</button>';
        }).join('') + '</div>';

      var daysHtml = days.slice(0, 20).map(function (x) {
        return '<div class="row click" data-action="openReport" data-date="' + x.date + '">' +
          '<div class="body"><div class="title">' + UI.dateFull(x.date) + '</div>' +
            '<div class="sub">' + (x.closedAt ? (x.auto ? 'اتقفل تلقائيًا' : 'اتقفل') : 'مفتوح') +
            ' · افتتاحية ' + UI.money(x.opening) + '</div></div>' +
          '<div class="side"><div class="amount num">' + UI.money(x.collected) + '</div><div class="lbl">محصَّل</div></div>' +
        '</div>';
      }).join('');

      var body =
        '<div class="page-head"><div><div class="page-title">السجل</div>' +
          '<div class="page-sub">' + h.count + ' حركة · كل اللي سجلته</div></div></div>' +

        '<div class="card">' +
          '<div class="field" style="margin-bottom:10px">' +
            '<input type="search" id="histSearch" value="' + UI.esc(f.search || '') + '" placeholder="ابحث باسم التاجر أو ملاحظة">' +
          '</div>' +
          '<div class="filters" style="margin-bottom:10px">' +
            '<input type="date" id="histFrom" value="' + UI.esc(f.from || '') + '" max="' + API.today() + '">' +
            '<input type="date" id="histTo" value="' + UI.esc(f.to || '') + '" max="' + API.today() + '">' +
          '</div>' +
          typeChips +
          areaChips +
          '<div class="kpi-grid" style="margin:0">' +
            '<div class="kpi"><div class="k-label">إرسال</div><div class="k-value num">' + UI.money(h.sent) + '</div></div>' +
            '<div class="kpi accent"><div class="k-label">تحصيل</div><div class="k-value num">' + UI.money(h.collected) + '</div></div>' +
          '</div>' +
          (h.from || h.to || f.search || f.area || f.type
            ? '<div class="btn-row" style="margin-top:10px"><button class="btn ghost sm" data-action="clearHistoryFilters">مسح الفلاتر</button></div>'
            : '') +
        '</div>' +

        (h.count
          ? '<div class="card">' + groupsHtml + '</div>'
          : '<div class="card">' + R.emptyState('search', 'مفيش حركات بالفلتر ده', 'جرّب توسّع المدة أو تمسح الفلاتر') + '</div>') +

        '<div class="section-title">الأيام المحفوظة</div>' +
        '<div class="list">' + (daysHtml || R.emptyState('calendar', 'مفيش أيام محفوظة لسه', 'أول حركة هتفتح يومها هنا')) + '</div>';

      document.getElementById('app').innerHTML = R.shell(body, { active: 'history' });

      if (App.state.histFocus) {
        var el = document.getElementById('histSearch');
        if (el) { el.focus(); el.selectionStart = el.selectionEnd = el.value.length; }
        App.state.histFocus = false;
      }
    });
  };

  Actions.clearHistoryFilters = function () {
    App.state.hist = { search: '', area: '', type: '', from: '', to: '' };
    Views.history();
  };

  document.addEventListener('input', function (e) {
    if (e.target.id !== 'histSearch') return;
    App.state.hist.search = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      App.state.histFocus = true;
      Views.history();
    }, 420);
  });

  document.addEventListener('change', function (e) {
    if (e.target.id === 'histFrom') { App.state.hist.from = e.target.value; Views.history(); }
    if (e.target.id === 'histTo') { App.state.hist.to = e.target.value; Views.history(); }
  });

  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-hist-area]');
    if (a) {
      App.state.hist.area = a.getAttribute('data-hist-area');
      Views.history();
      return;
    }
    var t = e.target.closest('[data-hist-type]');
    if (t) {
      App.state.hist.type = t.getAttribute('data-hist-type');
      Views.history();
    }
  });
})(window);

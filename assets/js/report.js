/* ==========================================================================
   تحصيل — شاشة اليوم وكشف نهاية اليوم (والتصدير والطباعة)
   ========================================================================== */
(function (global) {
  'use strict';

  var UI = global.UI, API = global.API, App = global.App;
  var Views = global.Views, Actions = global.Actions;
  var R = global.AppRouter;

  /* --------------------------------------------------------- شاشة اليوم */

  Views.day = function () {
    var date = App.state.dayDate || API.today();
    return API.daySheet(date).then(function (d) {
      var mvRows = d.movements.map(function (x) {
        var isSend = x.type === 'send';
        return '<div class="row">' +
          '<div class="avatar" style="' + (isSend ? 'background:#eef2f7;color:#40546d' : '') + '">' +
            UI.icon(isSend ? 'out' : 'in', 18) + '</div>' +
          '<div class="body"><div class="title">' + UI.esc(x.merchantName) + '</div>' +
            '<div class="sub">' + UI.timeOf(x.createdAt) + ' · ' + (isSend ? 'إرسال' : 'تحصيل') +
            (x.note ? ' · ' + UI.esc(x.note) : '') + (x.receipt ? ' · إيصال' : '') + '</div></div>' +
          '<div class="side"><div class="amount num" style="' + (isSend ? 'color:#40546d' : '') + '">' +
            (isSend ? '+' : '') + UI.money(x.amount) + '</div>' +
            '<div class="lbl">' + UI.methodLabel(x.method) + '</div></div>' +
        '</div>';
      }).join('');

      var hands = d.handovers.map(function (h) {
        return '<div class="row">' +
          '<div class="body"><div class="title">تسليم نقدية</div>' +
            '<div class="sub">' + UI.dateShort(h.date) + ' · ' + UI.timeOf(h.createdAt) + (h.note ? ' · ' + UI.esc(h.note) : '') + '</div></div>' +
          '<div class="side"><div class="amount num">' + UI.money(h.amount) + '</div></div>' +
        '</div>';
      }).join('');

      var isToday = date === API.today();

      var snapRows = d.snapshot ? [
        ['افتتاحية اليوم', d.snapshot.opening],
        ['إرسال اليوم', d.snapshot.sent],
        ['تحصيل اليوم', d.snapshot.collected],
        ['اتسلّم عند القفل', d.snapshot.handed],
        ['نقدية اترحّلت', d.snapshot.closingCash],
        ['مرتجع وقت القفل', d.snapshot.balanceTotal]
      ].map(function (r) {
        return '<div class="flex-between"><span class="muted">' + r[0] + '</span><b class="num">' + UI.money(r[1]) + ' ج.م</b></div>';
      }).join('') : '';

      var closedBanner = d.closed
        ? '<div class="card tight" style="border-color:#f2e2bb;background:var(--gold-soft);margin-bottom:14px">' +
          '<div class="flex-between"><div><b>' + (d.closedAuto ? 'اتقفل تلقائيًا عند نص الليل' : 'اليوم ده مقفول') + '</b>' +
          '<div class="tiny" style="color:#8a6508">' + (d.closedAt ? 'وقت القفل ' + UI.timeOf(d.closedAt) + ' · ' : '') +
          'للعرض والتصدير بس — مش ممكن التعديل</div></div>' +
          '<span class="badge warn">' + UI.icon('lock', 12) + ' مقفول</span></div></div>' +
          (snapRows ? '<div class="card"><div class="card-head"><div class="card-title">ملخص الإقفال</div>' +
            '<span class="badge ok">' + UI.icon('check', 12) + ' اتقفل</span></div>' +
            '<div class="stack-8 small">' + snapRows + '</div></div>' : '')
        : '';

      var openingCard = (!d.closed && !d.hasOpening)
        ? '<form class="card" data-form="opening" novalidate>' +
            '<div class="card-head"><div class="card-title">ابدأ يومك: النقدية اللي معاك</div></div>' +
            '<div class="field" style="margin-bottom:10px">' +
              '<label for="opAmount">كاش في إيدك أول اليوم</label>' +
              '<div class="amount-input"><input id="opAmount" name="opening" type="number" inputmode="decimal" step="0.01" min="0" value="' + d.opening + '"><span class="cur">ج.م</span></div>' +
              '<div class="hint">لو مش معاك حاجة سيبه صفر. الرقم ده أساس حساب اللي في إيدك آخر اليوم.</div></div>' +
            '<button class="btn block" type="submit">حفظ الافتتاحية</button>' +
          '</form>'
        : (d.hasOpening && !d.closed
          ? '<div class="card tight" style="margin-bottom:14px"><div class="flex-between">' +
            '<div><div class="small muted">افتتاحية اليوم</div><b class="num">' + UI.money(d.opening) + ' ج.م</b></div>' +
            '<button class="btn xs ghost" data-action="editOpening">تعديل</button></div></div>'
          : '');

      var body =
        '<div class="page-head"><div><div class="page-title">يومي</div>' +
          '<div class="page-sub">' + UI.dateFull(date) + '</div></div>' +
          '<input type="date" id="dayDate" value="' + date + '" max="' + API.today() + '" style="width:auto;padding:9px 11px;font-size:13px">' +
        '</div>' +

        closedBanner +
        openingCard +

        '<div class="money-hero">' +
          '<div class="label">النقدية في يدك</div>' +
          '<div class="value num">' + UI.money(d.cashInHand) + ' <small>ج.م</small></div>' +
          '<div class="foot">' +
            '<div><span>افتتاحية اليوم</span><b class="num">' + UI.money(d.opening) + '</b></div>' +
            '<div><span>كاش اليوم</span><b class="num">' + UI.money(d.cash) + '</b></div>' +
            '<div><span>مسلَّم</span><b class="num">' + UI.money(d.handedAll) + '</b></div>' +
          '</div>' +
        '</div>' +

        '<div class="card tight" style="margin-bottom:14px;text-align:center">' +
          '<div class="small muted">افتتاحية + كاش اليوم − المسلَّم = المفروض في اليد</div>' +
          '<div style="font-weight:800;margin-top:2px" class="num">' + UI.money(d.opening) + ' + ' +
            UI.money(d.cash) + ' − ' + UI.money(d.handedAll) + ' = ' + UI.money(d.cashInHand) + ' ج.م</div>' +
        '</div>' +

        '<div class="kpi-grid">' +
          '<div class="kpi accent"><div class="k-label">' + UI.icon('store', 13) + ' إرسال اليوم</div><div class="k-value num">' + UI.money(d.sent) + '</div></div>' +
          '<div class="kpi"><div class="k-label">' + UI.icon('collect', 13) + ' تحصيل اليوم</div><div class="k-value num">' + UI.money(d.collected) + '</div></div>' +
          '<div class="kpi"><div class="k-label">مرتجع اليوم</div><div class="k-value num">' + UI.money(d.returns) + '</div></div>' +
          '<div class="kpi"><div class="k-label">عدد التجار</div><div class="k-value num">' + d.merchantsCount + '</div></div>' +
        '</div>' +

        '<div class="card tight" style="margin-bottom:14px"><div class="flex-between">' +
          '<div><div class="small muted">إجمالي المرتجع على التجار</div>' +
          '<div style="font-weight:800;font-size:18px" class="num">' + UI.money(d.balanceTotal) + ' ج.م</div></div>' +
          '<div style="text-align:left"><div class="small muted">' + (d.overage > 0 ? 'زيادة تحصيل' : 'تجار عليهم مرتجع') + '</div>' +
          '<div style="font-weight:800;font-size:18px;' + (d.overage > 0 ? 'color:var(--danger)' : '') + '" class="num">' +
          UI.money(d.overage > 0 ? d.overage : d.merchantsWithBalance) + '</div></div>' +
        '</div></div>' +

        (d.byArea && d.byArea.length > 1
          ? '<div class="card">' +
            '<div class="card-head"><div class="card-title">التوزيع على المناطق</div>' +
              '<span class="small muted">' + UI.dateShort(date) + '</span></div>' +
            '<div class="table-wrap"><table>' +
              '<thead><tr><th>المنطقة</th><th class="num">إرسال</th><th class="num">تحصيل</th><th class="num">مرتجعات</th></tr></thead>' +
              '<tbody>' + d.byArea.map(function (a) {
                return '<tr><td><b>' + UI.esc(a.area) + '</b></td>' +
                  '<td class="num">' + UI.money(a.sent) + '</td>' +
                  '<td class="num" style="font-weight:700">' + UI.money(a.collected) + '</td>' +
                  '<td class="num">' + UI.money(a.balance) + '</td></tr>';
              }).join('') + '</tbody></table></div></div>'
          : '') +

        '<div class="btn-row" style="margin-bottom:14px">' +
          (d.canClose
            ? '<button class="btn" style="flex:1" data-action="openCloseDay">' + UI.icon('lock', 15) + ' قفل اليوم</button>'
            : (d.canReopen ? '<button class="btn ghost" style="flex:1" data-action="reopenDay">فتح اليوم</button>' : '')) +
          '<button class="btn ghost" style="flex:1" data-action="shareDay">' + UI.icon('download', 15) + ' مشاركة</button>' +
          '<button class="btn ghost" style="flex:1" data-action="exportDay">CSV</button>' +
        '</div>' +

        (!d.closed && d.cashInHand > 0
          ? '<button class="btn block gold" data-action="openHandover" style="margin-bottom:14px">' +
            UI.icon('cash', 16) + ' تسليم نقدية</button>'
          : (!d.closed
            ? '<div class="card tight" style="text-align:center;color:var(--ok);font-weight:700;margin-bottom:14px">' +
              UI.icon('check', 15) + ' مفيش نقدية في يدك</div>'
            : '')) +

        '<div class="card">' +
          '<div class="card-head"><div class="card-title">حركات ' + (isToday ? 'النهاردة' : UI.dateShort(date)) + '</div>' +
            '<span class="badge">' + d.movementsCount + ' حركة</span></div>' +
          '<div class="list">' + (mvRows || R.emptyState('collect', 'مفيش حركات في اليوم ده', '')) + '</div>' +
        '</div>' +

        '<div class="section-title">سجل التسليمات</div>' +
        '<div class="list">' + (hands || R.emptyState('cash', 'مفيش تسليمات لسه', 'لما تسلّم النقدية هتتسجل هنا')) + '</div>';

      document.getElementById('app').innerHTML = R.shell(body, { active: 'day' });
    });
  };

  /* ---------------------------------------------------- كشف نهاية اليوم */

  Views.report = function () {
    var date = App.state.reportDate || API.today();
    return Promise.all([API.report(date), API.listDays()]).then(function (res) {
      var r = res[0], days = res[1];

      var rows = r.rows.map(function (x, i) {
        return '<tr>' +
          '<td class="c">' + (i + 1) + '</td>' +
          '<td><b>' + UI.esc(x.merchantName) + '</b>' +
            (x.ownerName ? '<div class="tiny muted">' + UI.esc(x.ownerName) + '</div>' : '') + '</td>' +
          '<td class="tiny muted">' + UI.esc(x.area || '—') + '</td>' +
          '<td class="num">' + UI.money(x.sentToday) + '</td>' +
          '<td class="num"><b>' + UI.money(x.collectedToday) + '</b></td>' +
          '<td class="num" style="' + (x.returnsToday < 0 ? 'color:#b8382c;font-weight:700' : '') + '">' +
            UI.money(x.returnsToday) + '</td>' +
          '<td class="num">' + UI.money(x.balance) + '</td>' +
          '<td class="tiny">' + (x.methods.length ? x.methods.map(UI.methodLabel).join(' + ') : '—') + '</td>' +
        '</tr>';
      }).join('');

      var figures = [
        ['افتتاحية اليوم', UI.money(r.opening)],
        ['إرسال اليوم', UI.money(r.sent)],
        ['تحصيل اليوم', UI.money(r.collected)],
        ['منه كاش', UI.money(r.cash)],
        ['منه محفظة', UI.money(r.wallet)],
        ['منه فوري', UI.money(r.fawry)],
        ['عدد التجار', String(r.merchantsCount)],
        ['عدد الحركات', String(r.transactionsCount)],
        ['المفروض في اليد', UI.money(r.expectedInHand)]
      ].map(function (f) {
        return '<div class="rep-fig"><span>' + f[0] + '</span><b class="num">' + f[1] + '</b></div>';
      }).join('');

      var sheet =
        '<div class="report-sheet" id="reportSheet">' +
          '<div class="rep-head">' +
            '<div class="rep-brand"><div class="rep-logo">ت</div>' +
              '<div><div class="rep-app">تحصيل</div><div class="tiny muted">دفتر تحصيل المندوب</div></div></div>' +
            '<div class="rep-title"><h2>كشف تحصيل يومي</h2>' +
              '<div class="tiny muted">' + UI.dateFull(r.date) + '</div></div>' +
          '</div>' +
          '<div class="rep-meta">' +
            '<div><span>المندوب</span><b>' + UI.esc(r.rep.name) + '</b></div>' +
            '<div><span>الموبايل</span><b class="num">' + UI.esc(r.rep.phone) + '</b></div>' +
            '<div><span>المناطق</span><b>' + UI.esc(r.areasCovered.length ? r.areasCovered.join(' · ') : R.areasLabel(r.rep.areas)) + '</b></div>' +
            '<div><span>الحالة</span><b>' + (r.closed ? 'مقفول' : 'مفتوح') + '</b></div>' +
          '</div>' +
          '<div class="rep-figures">' + figures + '</div>' +
          '<div class="table-wrap"><table class="rep-table">' +
            '<thead><tr><th class="c">#</th><th>التاجر</th><th>المنطقة</th>' +
              '<th class="num">إرسال اليوم</th><th class="num">تحصيل اليوم</th>' +
              '<th class="num">مرتجع اليوم</th><th class="num">الرصيد الحالي</th><th>الدفع</th></tr></thead>' +
            '<tbody>' + (rows || '<tr><td colspan="8" class="muted">مفيش حركات في اليوم ده</td></tr>') + '</tbody>' +
            '<tfoot><tr><td colspan="3">الإجمالي</td>' +
              '<td class="num">' + UI.money(r.sentTotal) + '</td>' +
              '<td class="num">' + UI.money(r.collectedTotal) + '</td>' +
              '<td class="num">' + UI.money(r.returnsTotal - r.overageTotal) + '</td>' +
              '<td class="num">' + UI.money(r.balanceTotal) + '</td><td></td></tr></tfoot>' +
          '</table></div>' +
          '<div class="rep-totals">' +
            '<div><span>إجمالي المرتجع</span><b class="num">' + UI.money(r.returnsTotal) + ' ج.م</b></div>' +
            '<div><span>زيادة تحصيل</span><b class="num"' + (r.overageTotal > 0 ? ' style="color:#b8382c"' : '') + '>' +
              UI.money(r.overageTotal) + ' ج.م</b></div>' +
            '<div><span>صافي المرتجع</span><b class="num">' + UI.money(r.returnsTotal - r.overageTotal) + ' ج.م</b></div>' +
          '</div>' +
          '<div class="rep-notes">' +
            '<div class="rep-notes-title">ملاحظات</div>' +
            '<div class="rep-notes-body">' + (r.note ? UI.esc(r.note) : '<span class="muted">—</span>') + '</div>' +
            (r.notVisitedCount ? '<div class="tiny muted" style="margin-top:6px">تجار عليهم مرتجع ولم يتم تحصيل منهم: ' +
              r.notVisitedCount + ' (' + UI.esc(r.notVisited.slice(0, 4).join('، ')) + (r.notVisited.length > 4 ? '…' : '') + ')</div>' : '') +
          '</div>' +
          '<div class="rep-sign">' +
            '<div>توقيع المندوب: ..................................</div>' +
            '<div class="tiny muted">' + UI.esc(r.rep.name) + '</div>' +
          '</div>' +
        '</div>';

      var pastDays = days.filter(function (x) { return x.date !== r.date; }).slice(0, 10);
      var pastHtml = pastDays.map(function (x) {
        return '<div class="row click" data-action="openReport" data-date="' + x.date + '">' +
          '<div class="body"><div class="title">' + UI.dateFull(x.date) + '</div>' +
            '<div class="sub">' + (x.closedAt ? (x.auto ? 'اتقفل تلقائيًا' : 'اتقفل') : 'مفتوح') +
            ' · افتتاحية ' + UI.money(x.opening) + '</div></div>' +
          '<div class="side"><div class="amount num">' + UI.money(x.collected) + '</div><div class="lbl">محصَّل</div></div>' +
        '</div>';
      }).join('');

      var body =
        '<div class="page-head no-print"><div><div class="page-title">كشف اليوم</div>' +
          '<div class="page-sub">' + UI.dateFull(r.date) + '</div></div>' +
          '<input type="date" id="reportDate" value="' + r.date + '" max="' + API.today() + '" style="width:auto;padding:9px 11px;font-size:13px">' +
        '</div>' +

        '<div class="btn-row no-print" style="margin-bottom:14px">' +
          '<button class="btn" style="flex:1" data-action="printReport">' + UI.icon('download', 15) + ' طباعة / PDF</button>' +
          '<button class="btn ghost" style="flex:1" data-action="exportReport">' + UI.icon('download', 15) + ' Excel / CSV</button>' +
          '<button class="btn ghost" data-action="shareReport">مشاركة</button>' +
        '</div>' +

        sheet +

        '<form class="card no-print" data-form="dayNote" novalidate style="margin-top:14px">' +
          '<div class="card-head"><div class="card-title">ملاحظات اليوم</div>' +
            '<span class="tiny muted">بتظهر في الكشف</span></div>' +
          '<textarea name="note" placeholder="مثال: تاجر الموبايلات طلب تأجيل ليوم الخميس" ' +
            (r.closed ? 'readonly' : '') + '>' + UI.esc(r.note) + '</textarea>' +
          (r.closed ? '' : '<button class="btn sm" type="submit" style="margin-top:10px">حفظ الملاحظة</button>') +
        '</form>' +

        '<div class="section-title no-print">كشوف تانية محفوظة</div>' +
        '<div class="list no-print">' + (pastHtml || R.emptyState('calendar', 'مفيش كشوف قديمة', 'أول ما تقفل يوم، كشفه بيتحفظ هنا')) + '</div>';

      document.getElementById('app').innerHTML = R.shell(body, { active: 'report' });
      App.state.reportDate = r.date;
    });
  };

  /* ------------------------------------------------------ تسليم النقدية */

  function openHandoverSheet() {
    API.daySheet(API.today()).then(function (d) {
      if (d.cashInHand <= 0) return UI.toast('مفيش نقدية في يدك لتسليمها', true);
      var body =
        '<form data-form="handover" novalidate data-client-id="' + UI.uuid() + '">' +
          '<div class="merchant-strip">' +
            '<div><div class="ms-name">تسليم نقدية</div>' +
              '<div class="small muted">' + UI.esc(d.rep.name) + ' · ' + UI.esc(R.areasLabel(d.rep.areas)) + '</div></div>' +
            '<div class="ms-bal"><b><span class="num">' + UI.money(d.cashInHand) + '</span></b><span>في يدك الآن</span></div>' +
          '</div>' +
          '<div class="field"><label for="handAmount">المبلغ المسلَّم</label>' +
            '<div class="amount-input"><input id="handAmount" name="amount" type="number" inputmode="decimal" step="0.01" value="' + d.cashInHand + '"><span class="cur">ج.م</span></div>' +
            '<div class="hint">بيقل من النقدية اللي في يدك، وبيتسجل بالتاريخ في كشف اليوم.</div></div>' +
          '<div class="field"><label for="handNote">ملاحظة (اختياري)</label>' +
            '<input id="handNote" name="note" type="text" placeholder="مثال: تسليم نهاية اليوم"></div>' +
          '<button class="btn block gold" type="submit">تأكيد التسليم</button>' +
        '</form>';
      UI.openSheet({ title: 'تسليم نقدية', sub: 'بيتسجل باسمك وتاريخ النهاردة', body: body });
    });
  }

  /* ------------------------------------------------- قفل اليوم وافتتاحيته */

  Actions.openHandover = function () {
    if (!writable()) return; openHandoverSheet(); };

  Actions.submit_handover = function (form) {
    var btn = form.querySelector('button[type="submit"]');
    var amount = Number(form.amount.value);
    if (!(amount > 0)) { UI.toast('اكتب مبلغ صحيح', true); return; }
    btn.disabled = true;
    btn.textContent = 'بيتسجل...';
    API.createHandover({ amount: amount, note: form.note.value, clientId: form.dataset.clientId })
      .then(function () {
        UI.closeSheet();
        UI.toast('تم تسجيل التسليم');
        Views.day();
      }).catch(function (err) {
        btn.disabled = false;
        btn.textContent = 'تأكيد التسليم';
        UI.toast(err.message, true);
      });
  };

  Actions.editOpening = function () {
    if (!writable()) return;
    API.daySheet(API.today()).then(function (d) {
      var body = '<form data-form="opening" novalidate>' +
        '<div class="field"><label for="opAmount">كاش في إيدك أول اليوم</label>' +
          '<div class="amount-input"><input id="opAmount" name="opening" type="number" inputmode="decimal" step="0.01" min="0" value="' + d.opening + '"><span class="cur">ج.م</span></div></div>' +
        '<button class="btn block" type="submit">حفظ</button></form>';
      UI.openSheet({ title: 'تعديل افتتاحية اليوم', body: body });
    });
  };

  Actions.submit_opening = function (form) {
    var btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    API.setOpening({ opening: form.opening.value })
      .then(function () {
        UI.closeSheet();
        UI.toast('اتحفظت الافتتاحية');
        Views.day();
      }).catch(function (err) {
        btn.disabled = false;
        UI.toast(err.message, true);
      });
  };

  Actions.openCloseDay = function () {
    if (!writable()) return;
    var date = App.state.dayDate || API.today();
    API.daySheet(date).then(function (d) {
      if (!d.canClose) return UI.toast('اليوم ده مش قابل للقفل', true);
      var rows = [
        ['افتتاحية اليوم', d.opening],
        ['كاش اليوم', d.cash],
        ['إجمالي التحصيل', d.collected],
        ['نقدية في اليد', d.cashInHand]
      ].map(function (r) {
        return '<div class="flex-between"><span class="muted">' + r[0] + '</span><b class="num">' + UI.money(r[1]) + ' ج.م</b></div>';
      }).join('');

      var body = '<form data-form="closeDay" novalidate data-date="' + date + '">' +
        '<div class="merchant-strip">' +
          '<div><div class="ms-name">قفل ' + UI.dateShort(date) + '</div>' +
            '<div class="small muted">' + UI.esc(d.rep.name) + '</div></div>' +
          '<div class="ms-bal"><b class="num">' + UI.money(d.cashInHand) + '</b><span>في اليد</span></div>' +
        '</div>' +
        '<div class="stack-8 small" style="margin-bottom:14px">' + rows + '</div>' +
        '<div class="field"><label for="cdAmount">المبلغ اللي هتسلّمه للشركة</label>' +
          '<div class="amount-input"><input id="cdAmount" name="handoverAmount" type="number" inputmode="decimal" step="0.01" min="0" value="' + d.cashInHand + '"><span class="cur">ج.م</span></div>' +
          '<div class="hint">أي مبلغ تسيبه في إيدك بيفضل معاك، وانت اللي بتكتبه بنفسك كافتتاحية ليوم بكرة.</div></div>' +
        '<div class="field"><label for="cdNote">ملاحظة (اختياري)</label>' +
          '<input id="cdNote" name="note" type="text" placeholder="مثال: تسليم نهاية اليوم"></div>' +
        '<button class="btn block" type="submit">' + UI.icon('lock', 15) + ' قفل اليوم</button></form>';

      UI.openSheet({ title: 'قفل اليوم', sub: 'الكشف بيتحفظ بلقطة ثابتة ومش هيتعدل بعد كده', body: body });
    });
  };

  Actions.submit_closeDay = function (form) {
    var btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = 'بيتقفل...';
    API.closeDay({
      date: form.dataset.date,
      handoverAmount: form.handoverAmount.value,
      note: form.note.value
    }).then(function (rec) {
      UI.closeSheet();
      UI.toast('تم قفل اليوم — اتسلّم ' + UI.money(rec.snapshot.handed) + ' ج.م');
      App.state.dayDate = null;
      Views.day();
    }).catch(function (err) {
      btn.disabled = false;
      btn.textContent = 'قفل اليوم';
      UI.toast(err.message, true);
    });
  };

  Actions.reopenDay = function () {
    if (!confirm('فتح يوم النهاردة تاني؟ هتقدر تسجل حركات جديدة، وهتقفله من جديد لما تخلص.')) return;
    API.reopenDay(API.today()).then(function () {
      UI.toast('اليوم مفتوح تاني');
      Views.day();
    }).catch(function (err) { UI.toast(err.message, true); });
  };

  /* --------------------------------------------------- مشاركة وتصدير */

  Actions.shareDay = function () {
    var date = App.state.dayDate || API.today();
    API.daySheet(date).then(function (d) {
      var lines = [
        'كشف تحصيل — ' + UI.dateFull(d.date),
        'المندوب: ' + d.rep.name,
        'المناطق: ' + R.areasLabel(d.rep.areas),
        '',
        'افتتاحية اليوم: ' + UI.money(d.opening) + ' ج.م',
        'إرسال اليوم: ' + UI.money(d.sent) + ' ج.م',
        'تحصيل اليوم: ' + UI.money(d.collected) + ' ج.م (كاش ' + UI.money(d.cash) + ' · محفظة ' + UI.money(d.wallet) + ' · فوري ' + UI.money(d.fawry) + ')',
        'مرتجع اليوم: ' + UI.money(d.returns) + ' ج.م',
        'إجمالي المرتجع على التجار: ' + UI.money(d.balanceTotal) + ' ج.م',
        'عدد التجار: ' + d.merchantsCount + ' · عدد الحركات: ' + d.movementsCount,
        'مسلَّم: ' + UI.money(d.handedAll) + ' ج.م',
        'النقدية في اليد: ' + UI.money(d.cashInHand) + ' ج.م'
      ];
      if (d.movements.length) {
        lines.push('');
        d.movements.forEach(function (x, i) {
          lines.push((i + 1) + '. ' + (x.type === 'send' ? 'إرسال لـ ' : 'تحصيل من ') + x.merchantName +
            ' — ' + UI.money(x.amount) + ' ج.م (' + UI.methodLabel(x.method) + ')');
        });
      }
      var text = lines.join('\n');

      if (navigator.share) {
        navigator.share({ title: 'كشف تحصيل ' + UI.dateShort(d.date), text: text }).catch(function () { });
        return;
      }
      var body = '<div class="field"><label>انسخ الكشف</label>' +
        '<textarea id="shareText" style="min-height:220px;font-size:13px" readonly>' + UI.esc(text) + '</textarea></div>' +
        '<div class="btn-row"><button class="btn" style="flex:1" data-action="copyShare">نسخ النص</button>' +
        '<a class="btn ghost" style="flex:1" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(text) + '">واتساب</a></div>';
      UI.openSheet({ title: 'مشاركة كشف اليوم', body: body });
    });
  };

  Actions.copyShare = function () {
    var ta = document.getElementById('shareText');
    if (!ta) return;
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    if (navigator.clipboard) navigator.clipboard.writeText(ta.value).catch(function () { });
    UI.toast('اتنسخ الكشف');
  };

  Actions.exportDay = function () {
    var date = App.state.dayDate || API.today();
    API.report(date).then(function (r) {
      UI.downloadCsv('tahseel-' + date + '.csv',
        ['التاريخ', 'التاجر', 'المنطقة', 'إرسال اليوم', 'تحصيل اليوم', 'مرتجع اليوم', 'الرصيد الحالي', 'الدفع', 'ملاحظة'],
        r.rows.map(function (x) {
          return [date, x.merchantName, x.area, x.sentToday, x.collectedToday, x.returnsToday,
            x.balance, x.methods.map(UI.methodLabel).join(' + '), x.note || ''];
        }).concat([
          [],
          ['الإجمالي', '', '', r.sentTotal, r.collectedTotal, r.returnsTotal - r.overageTotal, r.balanceTotal, '', ''],
          ['افتتاحية اليوم', r.opening],
          ['كاش', r.cash], ['محفظة', r.wallet], ['فوري', r.fawry],
          ['مسلَّم', r.handed], ['المفروض في اليد', r.expectedInHand],
          ['إجمالي المرتجع', r.returnsTotal], ['زيادة تحصيل', r.overageTotal]
        ]));
      UI.toast('تم تصدير كشف ' + UI.dateShort(date));
    });
  };

  Actions.exportReport = function () { Actions.exportDay(); };

  Actions.shareReport = function () {
    App.state.dayDate = App.state.reportDate;
    Actions.shareDay();
  };

  Actions.printReport = function () { window.print(); };

  Actions.openReport = function (el) {
    App.state.reportDate = el.getAttribute('data-date');
    Views.report();
  };

  Actions.submit_dayNote = function (form) {
    var btn = form.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    API.setDayNote(App.state.reportDate || API.today(), form.note.value)
      .then(function () {
        UI.toast('اتحفظت الملاحظة');
        Views.report();
      }).catch(function (err) {
        if (btn) btn.disabled = false;
        UI.toast(err.message, true);
      });
  };

  /* ------------------------------------------------------ فلاتر التواريخ */

  document.addEventListener('change', function (e) {
    if (e.target.id === 'dayDate') {
      App.state.dayDate = e.target.value || API.today();
      Views.day();
    }
    if (e.target.id === 'reportDate') {
      App.state.reportDate = e.target.value || API.today();
      Views.report();
    }
  });
})(window);

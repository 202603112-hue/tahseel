/* ==========================================================================
   تحصيل — التطبيق: التوجيه، الدخول، شاشات المندوب (تحصيل / تجار / حركات)
   ========================================================================== */
(function (global) {
  'use strict';

  var UI = global.UI, API = global.API;

  var App = {
    user: null,
    cache: { merchants: [] },
    state: {
      dayDate: null, reportDate: null, authMode: 'login',
      signupAreas: [], profileAreas: [], areaFilter: '', today: null,
      hist: { search: '', area: '', type: '', from: '', to: '' }, outbox: { online: true, pending: 0 },
      imp: { stage: 1, columns: [], rows: [], map: {}, preview: [], source: '', result: null }
    }
  };
  global.App = App;
  global.Views = global.Views || {};
  global.Actions = global.Actions || {};
  var Views = global.Views, Actions = global.Actions;

  /* ------------------------------------------------ حالة الوصول (الاشتراك) */

  function accessState() {
    return (App.user && App.user.access) || { canWrite: true, accessUntil: null, daysLeft: null };
  }

  function openRenewSheet() {
    var a = accessState();
    UI.openSheet({
      title: 'تجديد الاشتراك',
      sub: a.accessUntil ? ('الاشتراك واقف على ' + UI.dateShort(a.accessUntil)) : 'الحساب لسه ماتفعّلش',
      body: '<div class="card tight" style="margin-bottom:12px"><div class="small">الحساب دلوقتي <b>قراءة بس</b>: بتشوف بياناتك وتصدّرها، بس مش بتسجل حركة جديدة. دخّل كود التجديد اللي جالك من صاحب الحساب.</div></div>' +
        '<div class="field"><label for="renCode">كود التجديد</label>' +
        '<input id="renCode" type="text" autocapitalize="characters" placeholder="THS-XXXX-XXXX" style="direction:ltr;text-align:center;letter-spacing:3px;font-weight:700"></div>' +
        '<button class="btn block" data-action="redeemCode">تفعيل الكود</button>'
    });
  }

  Actions.openRenew = function () { openRenewSheet(); };

  Actions.redeemCode = function () {
    var input = document.getElementById('renCode');
    var code = input ? input.value : '';
    API.redeemCode(code).then(function (r) {
      UI.closeSheet();
      UI.toast('الاشتراك اتفعّل لحد ' + UI.dateShort(r.accessUntil));
      App.user = Object.assign({}, App.user, { access: r.access });
      if (location.hash === '#/activate') location.hash = '#/collect';
      else render();
    }).catch(function (e) { UI.toast(e.message, true); });
  };

  function writable() {
    if (accessState().canWrite) return true;
    openRenewSheet();
    return false;
  }

  function accessBanner() {
    var a = accessState();
    if (!a.canWrite) {
      return '<div class="card tight" style="border-color:var(--danger);margin-bottom:12px">' +
        '<div class="small"><b>الحساب قراءة بس.</b> ' +
        (a.accessUntil ? ('الاشتراك وقف على ' + UI.dateShort(a.accessUntil) + '. ') : 'الحساب لسه ماتفعّلش. ') +
        'تقدر تشوف بياناتك وتصدّرها، ومش هتقدر تسجل حركة جديدة.</div>' +
        '<button class="btn sm" style="margin-top:8px" data-action="openRenew">دخّل كود تجديد</button></div>';
    }
    if (a.daysLeft != null && a.daysLeft <= 5) {
      return '<div class="card tight" style="margin-bottom:12px"><div class="small">الاشتراك شغال فاضل ' +
        a.daysLeft + ' يوم — جدد من صاحب الحساب قبل ما يخلص.</div></div>';
    }
    return '';
  }

  /* ------------------------------------------------------------- أدوات */

  function parts() {
    return (location.hash || '').replace(/^#\/?/, '').split('/').filter(Boolean);
  }

  function go(hash) {
    if (location.hash === hash) render();
    else location.hash = hash;
  }

  function setTabs(on) { document.body.classList.toggle('no-tabs', !on); }

  function areasLabel(areas) {
    areas = areas || [];
    if (!areas.length) return 'من غير منطقة';
    if (areas.length <= 2) return areas.join(' / ');
    return areas.slice(0, 2).join(' / ') + ' +' + (areas.length - 2);
  }

  function renderAreaChips(boxId, stateKey, removeAction) {
    var box = document.getElementById(boxId);
    if (!box) return;
    var list = App.state[stateKey] || [];
    box.innerHTML = list.length
      ? list.map(function (a, i) {
        return '<span class="chip on" style="display:inline-flex;gap:6px;align-items:center">' + UI.esc(a) +
          ' <b data-action="' + removeAction + '" data-i="' + i + '" style="cursor:pointer">×</b></span>';
      }).join('')
      : '<span class="tiny muted">مفيش مناطق مضافة</span>';
  }

  var TABS = [
    { key: 'collect', href: '#/collect', icon: 'collect', label: 'تحصيل' },
    { key: 'merchants', href: '#/merchants', icon: 'store', label: 'عملاء' },
    { key: 'day', href: '#/day', icon: 'calendar', label: 'يومي' },
    { key: 'report', href: '#/report', icon: 'list', label: 'الكشف' },
    { key: 'history', href: '#/history', icon: 'clock', label: 'السجل' }
  ];

  function shell(body, opts) {
    opts = opts || {};
    var me = App.user;
    var tabs = opts.noTabs ? '' : '<nav class="tabbar">' + TABS.map(function (t) {
      return '<a href="' + t.href + '" class="' + (t.key === opts.active ? 'active' : '') + '">' +
        '<span class="ti">' + UI.icon(t.icon, 21) + '</span><span>' + t.label + '</span></a>';
    }).join('') + '</nav>';
    setTabs(!!tabs);
    return '' +
      '<header class="topbar">' +
        '<div class="brand">' +
          '<div class="brand-mark">ت</div>' +
          '<div class="brand-text">' +
            '<div class="brand-name">تحصيل</div>' +
            '<div class="brand-sub">' + UI.esc(me ? me.name : '') + (me && me.areas && me.areas.length ? ' · ' + UI.esc(areasLabel(me.areas)) : '') + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="topbar-spacer"></div>' +
        '<button class="icon-btn" data-action="openProfile" title="حسابي">' + UI.icon('users', 15) + '</button>' +
        '<button class="icon-btn" data-action="logout" title="خروج">' + UI.icon('logout', 15) + '</button>' +
      '</header>' +
      '<main class="wrap">' + accessBanner() + body + '</main>' + tabs;
  }

  function backLink(href, label) {
    return '<a class="btn ghost sm" href="' + href + '" style="margin-bottom:10px">' + UI.icon('back', 14) + ' ' + label + '</a>';
  }

  function emptyState(icon, title, sub, actionHtml) {
    return '<div class="empty"><div class="ico">' + UI.icon(icon, 26) + '</div>' +
      '<div class="t">' + UI.esc(title) + '</div>' +
      (sub ? '<div class="small">' + UI.esc(sub) + '</div>' : '') +
      (actionHtml ? '<div style="margin-top:14px">' + actionHtml + '</div>' : '') + '</div>';
  }

  function balanceLabel(b) {
    if (b > 0) return '<div class="lbl">مرتجع</div>';
    if (b < 0) return '<div class="lbl" style="color:var(--danger)">زيادة تحصيل</div>';
    return '<div class="lbl">مسدد</div>';
  }

  function balanceClass(b) {
    if (b > 0) return 'amount num';
    if (b < 0) return 'amount num neg';
    return 'amount num zero';
  }

  /* -------------------------------------------------- الدخول / حساب جديد */

  Views.welcome = function (mode) {
    setTabs(false);
    App.state.authMode = mode || 'login';
    var app = document.getElementById('app');

    app.innerHTML =
      '<div class="login-wrap"><div class="login-card">' +
        '<div class="login-logo">ت</div>' +
        '<h1 class="login-title">تحصيل</h1>' +
        '<p class="login-sub">دفتر تحصيل المندوب</p>' +
        '<div class="login-err" id="authErr"></div>' +
        '<div id="authForm"></div>' +
        '<div class="demo-box">' +
          '<div class="demo-item" data-action="ownerEntry"><span class="dn">دخول المالك</span><span class="dp">أكواد المناديب وحساباتهم</span></div>' +
        '</div>' +
      '</div></div>';

    renderAuthForm();
  };

  function renderAuthForm() {
    var box = document.getElementById('authForm');
    if (!box) return;
    var mode = App.state.authMode;
    var areas = ['سموحة — الإسكندرية', 'سيدي بشر — الإسكندرية', 'العجمي — الإسكندرية', 'محرم بك — الإسكندرية',
      'المنتزه — الإسكندرية', 'العصافرة — الإسكندرية', 'المعادي — القاهرة', 'مدينة نصر — القاهرة',
      'الهرم — الجيزة', 'طنطا — الغربية', 'المنصورة — الدقهلية'];

    if (mode === 'login') {
      box.innerHTML =
        '<form data-form="login" novalidate>' +
          '<div class="field"><label for="loginUser">اسم المستخدم</label>' +
            '<input id="loginUser" name="username" type="text" autocomplete="username" autocapitalize="none" placeholder="مثال: maamin"></div>' +
          '<div class="field"><label for="loginPass">كلمة السر</label>' +
            '<input id="loginPass" name="password" type="password" autocomplete="current-password" placeholder="••••••"></div>' +
          '<button class="btn block" type="submit" id="authBtn">دخول</button>' +
        '</form>' +
        '<div class="hint" style="text-align:center;margin-top:12px">الحساب بيتعمل من عند صاحب الحساب. لو معاك كود تفعيل، سجّل دخول الأول وبعدها هتلاقي مكان الكود.</div>' +
        '<div style="text-align:center;margin-top:8px"><a href="#/activate" class="small">معايا كود تفعيل / تجديد</a></div>';
    } else if (mode === 'signup') {
      box.innerHTML =
        '<div class="card tight"><div class="small">التسجيل مقفول: حساب المندوب بيتعمل من عند صاحب الحساب (اسم + كلمة سر)، وبعدها بيدخل من هنا. ' +
        'الكود اللي بيجي بعد كده هو اللي بيفعّل الشغل (تفعيل أول مرة أو تجديد شهري).</div></div>' +
        '<div style="text-align:center;margin-top:12px"><a href="#/login" data-action="authLogin" class="small">رجوع للدخول</a></div>';
    } else {
      box.innerHTML =
        '<div class="card tight"><div class="small">استرجاع كلمة السر بقى من عند صاحب الحساب: هو اللي بيعمل reset للحساب من لوحة الباك إند. ' +
        'مفيش رسايل SMS في التطبيق.</div></div>' +
        '<div style="text-align:center;margin-top:12px"><a href="#/login" data-action="authLogin" class="small">رجوع للدخول</a></div>';
    }
    renderAreaChips('areaChips', 'signupAreas', 'removeArea');
  }


  /* ------------------------------------------------ شاشة التفعيل / التجديد */

  Views.activate = function () {
    setTabs(false);
    var a = accessState();
    var head = a.canWrite
      ? '<div class="card tight" style="margin-bottom:12px"><div class="small">حسابك شغال لحد ' +
          (a.accessUntil ? UI.dateShort(a.accessUntil) : '—') + '. لو معاك كود تجديد جديد، دخّله هنا.</div></div>'
      : (!a.accessUntil
        ? '<div class="card tight" style="margin-bottom:12px"><div class="small"><b>أهلاً، حسابك جاهز.</b> ' +
            'دخّل الكود اللي جاله من صاحب الحساب وتبدأ تسجل شغلك. لحد ما تدخّله، تقدر تشوف وتصدّر بس.</div></div>'
        : '<div class="card tight" style="border-color:var(--danger);margin-bottom:12px"><div class="small">' +
          '<b>حسابك قراءة بس.</b> ' +
          (a.accessUntil ? ('الاشتراك وقف على ' + UI.dateShort(a.accessUntil) + '. ') : 'الحساب لسه ماتفعّلش. ') +
          'تقدر تشوف بياناتك وتصدّرها من غير نت، بس مش هتقدر تسجل حركة جديدة لحد ما تفعّل كود.</div></div>');

    var body =
      '<header class="topbar">' +
        '<div class="brand"><div class="brand-mark">ت</div>' +
          '<div class="brand-text"><div class="brand-name">التفعيل</div>' +
          '<div class="brand-sub">' + UI.esc(App.user ? App.user.name : '') + '</div></div></div>' +
        '<div class="topbar-spacer"></div>' +
        '<button class="icon-btn" data-action="logout" title="خروج">' + UI.icon('logout', 15) + '</button>' +
      '</header>' +
      '<main class="wrap">' + head +
        '<div class="card">' +
          '<div class="card-head"><div class="card-title">كود التفعيل / التجديد</div></div>' +
          '<div class="field"><label for="actCode">الكود</label>' +
            '<input id="actCode" type="text" autocapitalize="characters" placeholder="THS-XXXX-XXXX" ' +
            'style="direction:ltr;text-align:center;letter-spacing:3px;font-weight:700"></div>' +
          '<button class="btn block" data-action="redeemCodeFromPage">تفعيل</button>' +
          '<div class="hint" style="margin-top:8px">الكود بيجي من صاحب الحساب، وبيتستخدم مرة واحدة.</div>' +
        '</div>' +
        '<div class="card"><div class="small">تقدر تفتح كشفك وتصدّره في أي وقت حتى وأنت قراءة بس: ' +
          '<a href="#/report">الكشف</a> · <a href="#/history">السجل</a></div></div>' +
      '</main>';
    document.getElementById('app').innerHTML = body;
  };

  Actions.redeemCodeFromPage = function () {
    var input = document.getElementById('actCode');
    API.redeemCode(input ? input.value : '').then(function (r) {
      UI.toast('الاشتراك اتفعّل لحد ' + UI.dateShort(r.accessUntil));
      App.user = Object.assign({}, App.user, { access: r.access });
      location.hash = '#/collect';
      render();
    }).catch(function (e) { UI.toast(e.message, true); });
  };

  /* -------------------------------------------------------- شاشة التحصيل */

  Views.collect = function () {
    return Promise.all([API.daySheet(API.today()), API.listMerchants({}), API.outbox()]).then(function (res) {
      var day = res[0], list = res[1], outbox = res[2];
      App.state.outbox = outbox;
      App.cache.merchants = list;
      var active = list.slice();

      var rows = active.map(function (m) {
        return '<div class="row click" data-action="openMerchant" data-id="' + m.id + '" data-area="' + UI.esc(m.area) + '" data-q="' + UI.esc(m.name + ' ' + m.ownerName + ' ' + m.phone) + '">' +
          '<div class="avatar">' + UI.esc(UI.initials(m.name)) + '</div>' +
          '<div class="body"><div class="title">' + UI.esc(m.name) + '</div>' +
            '<div class="sub">' + UI.esc(m.area || '') + (m.phone ? ' · <span class="num">' + UI.esc(m.phone) + '</span>' : '') + '</div></div>' +
          '<div class="side"><div class="' + balanceClass(m.balance) + '">' + UI.money(Math.abs(m.balance)) + '</div>' + balanceLabel(m.balance) + '</div>' +
        '</div>';
      }).join('');

      var myAreas = App.user.areas || [];
      var areaChips = '<div class="chips chips-scroll" style="margin-bottom:12px">' +
        '<button type="button" class="chip' + (App.state.areaFilter ? '' : ' on') + '" data-area-filter="">كل المناطق</button>' +
        myAreas.map(function (a) {
          return '<button type="button" class="chip' + (App.state.areaFilter === a ? ' on' : '') + '" data-area-filter="' + UI.esc(a) + '">' + UI.esc(a) + '</button>';
        }).join('') + '</div>';

      var netChip = !outbox.online
        ? '<span class="badge warn">بدون نت' + (outbox.pending ? ' · ' + outbox.pending + ' مستني' : '') + '</span>'
        : (outbox.pending ? '<span class="badge">' + outbox.pending + ' اتسجلت بدون نت</span>' : '<span class="badge ok">متصل</span>');

      var localBanner =
        '<div class="card tight" style="border-color:#f2e2bb;background:var(--gold-soft);margin-bottom:14px">' +
          '<div class="flex-between" style="gap:10px">' +
            '<div><b class="small">' + UI.icon('alert', 12) + ' بياناتك على الجهاز ده بس</b>' +
              '<div class="tiny" style="color:#8a6508">مفيش سيرفر متوصل لسه — لو الجهاز ضاع أو اتمسح، الشغل بيضيع معاه. اعمل نسخة بضغطة.</div></div>' +
            '<button class="btn xs ghost" data-action="backupJson">تصدير</button>' +
          '</div>' +
        '</div>';

      var body =
        '<div class="page-head"><div><div class="page-title">تحصيل</div>' +
          '<div class="page-sub">' + UI.dateFull(API.today()) + ' · ' + netChip + '</div></div>' +
          '<button class="btn sm" data-action="openAddMerchant">' + UI.icon('plus', 14) + ' عميل</button></div>' +

        localBanner +

        '<div class="money-hero">' +
          '<div class="label">النقدية في يدك الآن</div>' +
          '<div class="value num">' + UI.money(day.cashInHand) + ' <small>ج.م</small></div>' +
          '<div class="foot">' +
            '<div><span>افتتاحية اليوم</span><b class="num">' + UI.money(day.opening) + '</b></div>' +
            '<div><span>محصّل النهاردة</span><b class="num">' + UI.money(day.collected) + '</b></div>' +
            '<div><span>مرتجع</span><b class="num">' + UI.money(day.balanceTotal) + '</b></div>' +
          '</div>' +
        '</div>' +

        (day.overage > 0
          ? '<div class="card tight" style="border-color:#f6c9c4;background:var(--danger-soft);margin-bottom:14px">' +
            '<div class="small" style="color:var(--danger);font-weight:700">زيادة تحصيل: <span class="num">' + UI.money(day.overage) + '</span> ج.م</div>' +
            '<div class="tiny" style="color:var(--danger)">فيه عميل اتحصّل منه أكتر من اللي اتبعتله — موجود في القائمة تحت.</div></div>'
          : '') +

        (list.length
          ? '<div class="card">' +
              '<div class="card-head"><div class="card-title">عملاء</div>' +
                '<span class="badge">' + active.length + ' عليهم حركة</span></div>' +
              (list.length > 4 ? '<div class="field" style="margin-bottom:12px"><input type="search" data-filter="merchants" placeholder="ابحث باسم العميل أو الفون"></div>' : '') +
              areaChips +
              '<div class="list" id="merchantList">' +
                (rows || '<div class="empty"><div class="t">كل التجار مسددين</div><div class="small">مفيش أرصدة مفتوحة دلوقتي</div></div>') +
              '</div>' +
              '<div class="empty hidden" id="filterEmpty"><div class="ico">' + UI.icon('search', 24) + '</div><div class="t">مفيش نتائج</div></div>' +
            '</div>'
          : '<div class="card">' + emptyState('store', 'ابدأ بإضافة عملاء',
              'ضيف أول عميل والرصيد اللي عليه، وبعدها سجّل «بعت كام» و«حصلت كام» بضغطة.',
              '<button class="btn" data-action="openAddMerchant">' + UI.icon('plus', 14) + ' إضافة عميل</button>' +
              '<div style="margin-top:10px"><a class="small" href="#/import">أو استورد قائمة تجار من ملف قديم</a></div>') + '</div>') +

        '<div class="card tight"><div class="flex-between">' +
          '<span class="small muted">' + list.length + ' عميل · ' + day.merchantsWithBalance + ' عليهم مرتجع</span>' +
          '<a class="small" href="#/merchants">كل التجار</a></div></div>';

      document.getElementById('app').innerHTML = shell(body, { active: 'collect' });
    });
  };

  /* --------------------------------------------------------- تاب عملاء */

  Views.merchants = function () {
    return API.listMerchants({}).then(function (list) {
      App.cache.merchants = list;
      var myAreas = App.user.areas || [];
      var groups = myAreas.map(function (a) {
        return { area: a, list: list.filter(function (m) { return m.area === a; }) };
      });
      var other = list.filter(function (m) { return myAreas.indexOf(m.area) === -1; });
      if (other.length) groups.push({ area: 'مناطق تانية', list: other });

      function row(m) {
        return '<div class="row click" data-action="openMerchant" data-id="' + m.id + '" data-q="' + UI.esc(m.name + ' ' + m.ownerName + ' ' + m.phone) + '">' +
          '<div class="avatar">' + UI.esc(UI.initials(m.name)) + '</div>' +
          '<div class="body"><div class="title">' + UI.esc(m.name) + '</div>' +
            '<div class="sub">' + UI.esc(m.ownerName || '') + ' · ' + m.movementsCount + ' حركة</div></div>' +
          '<div class="side"><div class="' + balanceClass(m.balance) + '">' + UI.money(Math.abs(m.balance)) + '</div>' + balanceLabel(m.balance) + '</div>' +
        '</div>';
      }

      var groupsHtml = groups.filter(function (g) { return g.list.length; }).map(function (g) {
        var total = g.list.reduce(function (s, m) { return s + Math.max(0, m.balance); }, 0);
        return '<div class="flex-between" style="margin:16px 2px 8px">' +
            '<div style="font-weight:800">' + UI.esc(g.area) + ' <span class="tiny muted">(' + g.list.length + ')</span></div>' +
            '<div class="small"><b class="num">' + UI.money(total) + '</b> <span class="muted">مرتجعات</span></div>' +
          '</div>' +
          '<div class="list">' + g.list.map(row).join('') + '</div>';
      }).join('');

      var body =
        '<div class="page-head"><div><div class="page-title">عملاء</div>' +
          '<div class="page-sub">' + list.length + ' عميل · ' + UI.money(list.reduce(function (s, m) { return s + Math.max(0, m.balance); }, 0)) + ' ج.م مرتجعات</div></div>' +
          '<div class="btn-row"><a class="btn ghost sm" href="#/import">استيراد</a>' +
          '<button class="btn sm" data-action="openAddMerchant">' + UI.icon('plus', 14) + ' عميل</button></div></div>' +

        '<div class="card">' +
          '<div class="field" style="margin-bottom:4px"><input type="search" data-filter="merchants" placeholder="ابحث باسم العميل أو الفون"></div>' +
          '<div id="merchantList">' + (groupsHtml || emptyState('store', 'مفيش عملاء لسه', 'أضف أول عميل من الزر فوق')) + '</div>' +
          '<div class="empty hidden" id="filterEmpty"><div class="t">مفيش نتائج</div></div>' +
        '</div>';

      document.getElementById('app').innerHTML = shell(body, { active: 'merchants' });
    });
  };

  /* ------------------------------------------------------ تفاصيل التاجر */

  Views.merchant = function (id) {
    return API.getMerchant(id).then(function (m) {
      var ledger = m.movements.map(function (x) {
        var isSend = x.type === 'send';
        var isRet = x.type === 'ret';
        return '<div class="row">' +
          '<div class="avatar" style="' + (isSend ? 'background:#eef2f7;color:#40546d' : (isRet ? 'background:#fdf3dc;color:#8a6508' : '')) + '">' +
            UI.icon(isSend ? 'out' : (isRet ? 'ret' : 'in'), 18) + '</div>' +
          '<div class="body">' +
            '<div class="title"><span class="num">' + UI.money(x.amount) + '</span> ج.م ' +
              (isSend ? '<span class="badge">بعت</span>' : (x.type === 'ret' ? '<span class="badge warn">مرتجع</span>' : UI.methodBadge(x.method))) + '</div>' +
            '<div class="sub">' + UI.dateShort(x.date) + ' · ' + UI.timeOf(x.createdAt) +
              (isSend ? ' · ' + UI.methodLabel(x.method) : '') + '</div>' +
            (x.note ? '<div class="sub">' + UI.esc(x.note) + '</div>' : '') +
          '</div>' +
          '<div class="side"><div class="tiny muted">الرصيد بعد</div>' +
            '<div class="amount num" style="' + (x.runningBalance < 0 ? 'color:var(--danger)' : '') + '">' +
            UI.money(x.runningBalance) + '</div></div>' +
        '</div>';
      }).join('');

      var body =
        backLink('#/merchants', 'رجوع') +
        '<div class="page-head"><div><div class="page-title">' + UI.esc(m.name) + '</div>' +
          '<div class="page-sub">' + UI.esc(m.ownerName || '') + (m.area ? ' · ' + UI.esc(m.area) : '') + '</div></div></div>' +

        '<div class="money-hero' + (m.balance < 0 ? ' neg' : '') + '">' +
          '<div class="label">' + (m.balance < 0 ? 'زيادة تحصيل (اتحصّل أكتر من اللي اتبعت)' : 'مرتجع العميل (الرصيد الحالي)') + '</div>' +
          '<div class="value num">' + UI.money(Math.abs(m.balance)) + ' <small>ج.م</small></div>' +
          '<div class="foot">' +
            '<div><span>بعتله</span><b class="num">' + UI.money(m.sent) + '</b></div>' +
            '<div><span>حصّلت منه</span><b class="num">' + UI.money(m.collected) + '</b></div>' +
            '<div><span>عدد الحركات</span><b class="num">' + m.movements.length + '</b></div>' +
          '</div>' +
        '</div>' +

        '<div class="btn-row" style="margin-bottom:14px">' +
          '<button class="btn" style="flex:1" data-action="openSend" data-id="' + m.id + '">بعت كام؟</button>' +
          '<button class="btn soft" style="flex:1" data-action="openCollect" data-id="' + m.id + '">حصلت كام؟</button>' +
          '<button class="btn ghost" data-action="openRet" data-id="' + m.id + '">مرتجع</button>' +
        '</div>' +

        '<div class="card">' +
          '<div class="card-head"><div class="card-title">بيانات العميل</div>' +
            '<button class="btn xs ghost" data-action="openEditMerchant" data-id="' + m.id + '">تعديل</button></div>' +
          '<div class="stack-8 small">' +
            '<div class="flex-between"><span class="muted">صاحب المحل</span><b>' + UI.esc(m.ownerName || '—') + '</b></div>' +
            '<div class="flex-between"><span class="muted">الموبايل</span>' + (m.phone ? '<a class="num" href="tel:' + UI.esc(m.phone) + '">' + UI.esc(m.phone) + '</a>' : '<b>—</b>') + '</div>' +
            '<div class="flex-between"><span class="muted">المنطقة</span><b>' + UI.esc(m.area || '—') + '</b></div>' +
            (m.notes ? '<div class="flex-between"><span class="muted">ملاحظات</span><b style="max-width:65%;text-align:left">' + UI.esc(m.notes) + '</b></div>' : '') +
          '</div>' +
        '</div>' +

        '<div class="section-title">دفتر الحركات <span class="tiny muted">— من الأقدم للأحدث</span></div>' +
        '<div class="list">' + (ledger || emptyState('collect', 'مفيش حركات لسه', 'أول إرسال أو تحصيل هيظهر هنا')) + '</div>';

      document.getElementById('app').innerHTML = shell(body, { active: 'merchants' });
    }).catch(function (err) {
      document.getElementById('app').innerHTML = shell(backLink('#/merchants', 'رجوع') + emptyState('alert', err.message, ''), { active: 'merchants' });
    });
  };

  /* ------------------------------------------------- ورقة الحركة */

  var mvDraft = null;

  function openMovementSheet(merchantId, type) {
    if (!writable()) return;
    API.getMerchant(merchantId).then(function (m) {
      mvDraft = { merchant: m, type: ['send', 'collect', 'ret'].indexOf(type) > -1 ? type : 'collect', clientId: UI.uuid(), receipt: null, method: null };
      UI.openSheet({
        title: mvDraft.type === 'send' ? 'بعت كام للعميل؟' : (mvDraft.type === 'ret' ? 'مرتجع من العميل' : 'حصلت كام من العميل؟'),
        sub: 'الحركة بتتسجل مرة واحدة — مفيش تكرار بالضغط مرتين',
        body: '<div id="mvWrap"></div>'
      });
      renderMovementForm();
    }).catch(function (err) { UI.toast(err.message, true); });
  }

  function renderMovementForm() {
    var wrap = document.getElementById('mvWrap');
    if (!wrap || !mvDraft) return;
    var m = mvDraft.merchant;
    var isCollect = mvDraft.type === 'collect';
    if (!mvDraft.method) mvDraft.method = isCollect ? 'cash' : 'cash';

    var isRet = mvDraft.type === 'ret';
    var methods = isRet ? ['goods'] : (isCollect ? API.COLLECT_METHODS : API.SEND_METHODS);
    var seg = methods.map(function (k) {
      var ico = k === 'cash' ? 'cash' : (k === 'transfer' ? 'card' : (k === 'goods' ? 'store' : 'phone'));
      return '<button type="button" class="' + (mvDraft.method === k ? 'on' : '') + '" data-mvmethod="' + k + '">' +
        '<span class="seg-ico">' + UI.icon(ico, 17) + '</span>' + UI.methodLabel(k) + '</button>';
    }).join('');

    var quick = [];
    if (isCollect && m.balance > 0) {
      quick.push('<button type="button" class="chip" data-mvquick="' + m.balance + '">الرصيد كامل (' + UI.money(m.balance) + ')</button>');
      [100, 500, 1000].forEach(function (v) {
        if (v < m.balance) quick.push('<button type="button" class="chip" data-mvquick="' + v + '">' + UI.money(v) + '</button>');
      });
    }
    if (!isCollect) {
      [500, 1000, 2000].forEach(function (v) {
        quick.push('<button type="button" class="chip" data-mvquick="' + v + '">' + UI.money(v) + '</button>');
      });
    }

    wrap.innerHTML =
      '<div class="seg" style="margin-bottom:14px" id="mvType">' +
        '<button type="button" class="' + (mvDraft.type === 'send' ? 'on' : '') + '" data-mvtype="send">بعت كام؟</button>' +
        '<button type="button" class="' + (mvDraft.type === 'collect' ? 'on' : '') + '" data-mvtype="collect">حصلت كام؟</button>' +
        '<button type="button" class="' + (mvDraft.type === 'ret' ? 'on' : '') + '" data-mvtype="ret">مرتجع</button>' +
      '</div>' +
      '<div class="merchant-strip">' +
        '<div><div class="ms-name">' + UI.esc(m.name) + '</div>' +
        '<div class="small muted">' + UI.esc(m.ownerName || '') + ' · ' + UI.esc(m.area || '') + '</div></div>' +
        '<div class="ms-bal"><b class="num">' + UI.money(Math.abs(m.balance)) + '</b><span>' +
          (m.balance < 0 ? 'زيادة تحصيل' : 'مرتجع') + '</span></div>' +
      '</div>' +
      '<form data-form="movement" novalidate>' +
        '<div class="field">' +
          '<label for="mvAmount">' + (isCollect ? 'المبلغ المحصَّل' : 'المبلغ المرسل') + '</label>' +
          '<div class="amount-input"><input id="mvAmount" name="amount" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0"><span class="cur">ج.م</span></div>' +
          '<div class="chips">' + quick.join('') + '</div>' +
          '<div class="err">اكتب مبلغ أكبر من صفر.</div>' +
        '</div>' +
        (isRet ? '' :
          '<div class="field"><label>' + (isCollect ? 'طريقة التحصيل' : 'طريقة الإرسال') + '</label>' +
          '<div class="seg" id="mvMethod">' + seg + '</div></div>') +
        '<div class="field"><label for="mvNote">ملاحظة (اختياري)</label>' +
          '<input id="mvNote" name="note" type="text" placeholder="' + (isCollect ? 'مثال: سداد جزئي' : 'مثال: بضاعة الشهر') + '"></div>' +
        (isCollect
          ? '<div class="field"><label>صورة الإيصال (اختياري)</label>' +
            '<div class="receipt-box">' +
              '<img id="receiptThumb" class="receipt-thumb hidden" alt="معاينة الإيصال">' +
              '<label class="receipt-drop" for="receiptInput"><span class="ico">' + UI.icon('camera', 16) + '</span> صوّر الإيصال أو ارفعه من الموبايل</label>' +
              '<input id="receiptInput" type="file" accept="image/*" capture="environment" class="hidden">' +
            '</div>' +
            '<div class="hint" id="receiptHint">الصورة بتتصغّر تلقائيًا قبل الحفظ.</div></div>'
          : '') +
        '<div class="after-line" id="afterLine">' + afterLineText(0) + '</div>' +
        '<div id="mvOverage" class="hidden" style="border:1px solid #f6c9c4;background:var(--danger-soft);border-radius:12px;padding:11px 12px;margin-bottom:12px">' +
          '<div class="small" style="color:var(--danger);font-weight:700" id="mvOverageText"></div>' +
          '<label class="small" style="display:flex;gap:8px;align-items:center;margin-top:8px;cursor:pointer">' +
            '<input type="checkbox" id="mvConfirm" style="width:18px;height:18px"> أؤكد إن التحصيل الزايد ده صح' +
          '</label>' +
        '</div>' +
        '<button class="btn block" type="submit" id="saveMv">' + (isCollect ? 'تسجيل «حصلت كام»' : (mvDraft.type === 'ret' ? 'تسجيل المرتجع' : 'تسجيل «بعت كام»')) + '</button>' +
      '</form>';

    var thumb = document.getElementById('receiptThumb');
    if (thumb && mvDraft.receipt) { thumb.src = mvDraft.receipt; thumb.classList.remove('hidden'); }
  }

  function afterLineText(amount) {
    if (!mvDraft) return '';
    var m = mvDraft.merchant;
    var isCollect = mvDraft.type === 'collect';
    var isRet = mvDraft.type === 'ret';
    var after = isCollect ? m.balance - amount : (isRet ? m.balance - amount : m.balance + amount);
    var line = 'الرصيد بعد الحركة: <span class="num">' + UI.money(Math.abs(after)) + '</span> ج.م';
    if (after < 0) {
      return '<span style="color:var(--danger)">هيطلع زيادة تحصيل بقيمة <span class="num">' + UI.money(-after) +
        '</span> ج.م (اتحصّل أكتر من اللي اتبعت)</span>';
    }
    return line;
  }

  function updateAfterLine() {
    var input = document.getElementById('mvAmount');
    var line = document.getElementById('afterLine');
    if (!input || !line || !mvDraft) return;
    var v = Number(input.value || 0);
    if (!isFinite(v)) v = 0;
    line.innerHTML = afterLineText(v);

    var box = document.getElementById('mvOverage');
    var txt = document.getElementById('mvOverageText');
    var btn = document.getElementById('saveMv');
    var chk = document.getElementById('mvConfirm');
    var bal = mvDraft.merchant.balance;
    var over = mvDraft.type === 'collect' && bal >= 0 && v > bal;
    if (over) {
      line.innerHTML = 'الرصيد بعد الحركة: <span class="num">' + UI.money(Math.abs(bal - v)) + '</span> ج.م (زيادة)';
    }
    if (box) box.classList.toggle('hidden', !over);
    if (over && txt) {
      txt.innerHTML = 'المبلغ أكبر من رصيد العميل (' + UI.money(bal) + ' ج.م) بـ ' +
        '<span class="num">' + UI.money(v - bal) + '</span> ج.م. لو الرقم غلط عدّله، ولو صح أكّده تحت.';
    }
    if (btn) btn.disabled = !!(over && chk && !chk.checked);
  }

  /* -------------------------------------------------- إضافة/تعديل تاجر */

  function merchantForm(m) {
    m = m || {};
    return '<form data-form="merchant" novalidate data-id="' + (m.id || '') + '">' +
      '<div class="field"><label for="mfName">اسم المحل</label>' +
        '<input id="mfName" name="name" type="text" value="' + UI.esc(m.name || '') + '" placeholder="مثال: بقالة النور"><div class="err">اكتب اسم المحل.</div></div>' +
      '<div class="field"><label for="mfOwner">صاحب المحل</label>' +
        '<input id="mfOwner" name="ownerName" type="text" value="' + UI.esc(m.ownerName || '') + '"></div>' +
      '<div class="field"><label for="mfPhone">الموبايل</label>' +
        '<input id="mfPhone" name="phone" type="tel" inputmode="numeric" value="' + UI.esc(m.phone || '') + '" placeholder="01xxxxxxxxx"><div class="err">رقم الموبايل لازم 11 رقم.</div></div>' +
      '<div class="field"><label for="mfArea">المنطقة</label>' +
        '<input id="mfArea" name="area" type="text" list="repAreaList" value="' + UI.esc(m.area || ((App.user && App.user.areas && App.user.areas[0]) || '')) + '">' +
        '<datalist id="repAreaList">' + ((App.user && App.user.areas) || []).map(function (a) {
          return '<option value="' + UI.esc(a) + '">';
        }).join('') + '</datalist>' +
        '<div class="hint">العميل بيتبع منطقة واحدة — اختار من مناطقك أو اكتب منطقة جديدة.</div></div>' +
      (m.id ? '' :
        '<div class="field"><label for="mfOpening">الرصيد اللي عليه حاليًا (بعتله كام)</label>' +
          '<div class="amount-input"><input id="mfOpening" name="openingBalance" type="number" inputmode="decimal" step="0.01" min="0" value="0"><span class="cur">ج.م</span></div>' +
          '<div class="hint">بيتسجل كأول حركة «إرسال». لو مش عليه حاجة سيبه صفر.</div></div>') +
      '<div class="field"><label for="mfNotes">ملاحظات</label>' +
        '<textarea id="mfNotes" name="notes" placeholder="مثال: بيستلم على يوم 25">' + UI.esc(m.notes || '') + '</textarea></div>' +
      '<button class="btn block" type="submit">حفظ</button>' +
    '</form>';
  }

  /* ------------------------------------------------------------- حسابي */

  Actions.openProfile = function () {
    var me = App.user;
    var body = '<form data-form="profile" novalidate>' +
      '<div class="field"><label for="pfName">الاسم</label>' +
        '<input id="pfName" name="name" type="text" value="' + UI.esc(me.name) + '"></div>' +
      '<div class="field"><label>مناطقك</label>' +
        '<div style="display:flex;gap:8px">' +
          '<input id="pfArea" type="text" placeholder="ضيف منطقة">' +
          '<button type="button" class="btn sm" data-action="addProfileArea">إضافة</button>' +
        '</div>' +
        '<div class="chips" id="profileAreaChips" style="margin-top:8px"></div></div>' +
      '<div class="field"><label>اسم المستخدم (للدخول)</label>' +
        '<input type="text" value="' + UI.esc(me.username || '') + '" readonly style="background:#f6f8fb"></div>' +
      '<div class="field"><label for="pfCur">كلمة السر الحالية</label>' +
        '<input id="pfCur" name="current" type="password" autocomplete="current-password" placeholder="••••••"></div>' +
      '<div class="field"><label for="pfNew">كلمة سر جديدة (اتركها فاضية لو مش عايز تغيّرها)</label>' +
        '<input id="pfNew" name="newpass" type="password" autocomplete="new-password" placeholder="••••••"></div>' +
      '<div class="field"><label>الموبايل</label>' +
        '<input type="text" value="' + UI.esc(me.phone) + '" readonly style="background:#f6f8fb"></div>' +
      '<button class="btn block" type="submit">حفظ</button></form>' +
      '<div class="divider"></div>' +
      '<div class="btn-row"><button class="btn ghost sm" data-action="backupJson">' + UI.icon('download', 13) + ' نسخة احتياطية JSON</button>' +
      '<button class="btn ghost sm" data-action="logout">خروج</button></div>' +
      '<div class="divider"></div>' +
      '<div class="tiny muted" style="margin-bottom:6px">مسح بيانات الجهاز</div>' +
      '<div class="small" style="margin-bottom:8px">بيمسح الدخول والنسخة المحلية من جهازك. بياناتك على السيرفر مش بتتمسح.</div>' +
      '<button class="btn ghost sm" data-action="resetAll" style="color:var(--danger)">مسح بيانات الجهاز</button>';
    UI.openSheet({
      title: 'حسابي', sub: 'بياناتك على السيرفر، ونسخة منها على الجهاز', body: body,
      onMount: function () {
        App.state.profileAreas = (me.areas || []).slice();
        renderAreaChips('profileAreaChips', 'profileAreas', 'removeProfileArea');
      }
    });
  };

  /* ------------------------------------------------------------- أفعال */

  Actions.authLogin = function () { location.hash = '#/login'; };
  Actions.authSignup = function () { location.hash = '#/signup'; };
  Actions.authRecover = function () { location.hash = '#/recover'; };
  Actions.ownerEntry = function () { location.hash = App.ownerExists ? '#/owner/login' : '#/owner/setup'; };

  Actions.resetAll = function () {
    API.outbox().then(function (ob) {
      if (ob && ob.pending > 0) {
        UI.toast('فيه ' + ob.pending + ' حركة لسه مطلعوش للسيرفر — استنى النت يرجع وبعدين امسح.', true);
        return;
      }
      if (!confirm('هيتمسح الدخول والنسخة المحلية من الجهاز ده. بياناتك على السيرفر مش بتتمسح. متأكد؟')) return;
      API.resetAll().then(function () {
        App.user = null;
        App.owner = null;
        location.hash = '';
        Views.welcome('login');
        UI.toast('اتمسحت بيانات الجهاز');
      }).catch(function (e) { UI.toast(e.message, true); });
    }).catch(function (e) { UI.toast(e.message, true); });
  };

  Actions.logout = function () {
    API.logout().then(function () {
      App.user = null;
      location.hash = '';
      Views.welcome('login');
      UI.toast('تم تسجيل الخروج');
    });
  };

  Actions.backupJson = function () {
    API.exportJson().then(function (data) {
      var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'tahseel-backup-' + API.today() + '.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      UI.toast('تم تنزيل النسخة الاحتياطية');
    });
  };

  Actions.addArea = function () {
    var input = document.getElementById('suArea');
    var v = (input.value || '').trim();
    if (!v) return;
    App.state.signupAreas = App.state.signupAreas || [];
    if (App.state.signupAreas.indexOf(v) === -1) App.state.signupAreas.push(v);
    input.value = '';
    input.focus();
    renderAreaChips('areaChips', 'signupAreas', 'removeArea');
  };

  Actions.removeArea = function (el) {
    App.state.signupAreas.splice(Number(el.getAttribute('data-i')), 1);
    renderAreaChips('areaChips', 'signupAreas', 'removeArea');
  };

  Actions.addProfileArea = function () {
    var input = document.getElementById('pfArea');
    var v = (input.value || '').trim();
    if (!v) return;
    App.state.profileAreas = App.state.profileAreas || [];
    if (App.state.profileAreas.indexOf(v) === -1) App.state.profileAreas.push(v);
    input.value = '';
    input.focus();
    renderAreaChips('profileAreaChips', 'profileAreas', 'removeProfileArea');
  };

  Actions.removeProfileArea = function (el) {
    App.state.profileAreas.splice(Number(el.getAttribute('data-i')), 1);
    renderAreaChips('profileAreaChips', 'profileAreas', 'removeProfileArea');
  };

  Actions.openMerchant = function (el) { go('#/merchant/' + el.getAttribute('data-id')); };
  Actions.openCollect = function (el) { openMovementSheet(el.getAttribute('data-id'), 'collect'); };
  Actions.openSend = function (el) { openMovementSheet(el.getAttribute('data-id'), 'send'); };
  Actions.openRet = function (el) { openMovementSheet(el.getAttribute('data-id'), 'ret'); };
  Actions.collectFor = function (el) { openMovementSheet(el.getAttribute('data-id'), 'collect'); };

  Actions.viewReceipt = function (el) {
    var src = el.getAttribute('data-src') || '';
    var path = el.getAttribute('data-path');
    if (!src && path) {
      UI.toast('بيفتح الصورة...');
      API.receiptUrl(path).then(function (url) {
        UI.openSheet({ title: 'صورة الإيصال', body: '<img src="' + url + '" alt="إيصال" style="width:100%;border-radius:12px">' });
      }).catch(function (e) { UI.toast(e.message, true); });
      return;
    }
    UI.openSheet({ title: 'صورة الإيصال', body: '<img src="' + src + '" alt="إيصال" style="width:100%;border-radius:12px">' });
  };

  Actions.openAddMerchant = function () {
    if (!writable()) return;
    UI.openSheet({ title: 'عميل جديد', sub: 'بيظهر في قائمتك انت بس', body: merchantForm({}) });
  };

  Actions.openEditMerchant = function (el) {
    if (!writable()) return;
    API.getMerchant(el.getAttribute('data-id')).then(function (m) {
      UI.openSheet({ title: 'تعديل بيانات العميل', body: merchantForm(m) });
    }).catch(function (err) { UI.toast(err.message, true); });
  };

  Actions.submit_login = function (form) {
    var btn = document.getElementById('authBtn');
    var err = document.getElementById('authErr');
    err.classList.remove('show');
    if (!form.username.value || !form.password.value) {
      err.textContent = 'اكتب اسم المستخدم وكلمة السر.';
      err.classList.add('show');
      return;
    }
    btn.disabled = true; btn.textContent = 'بيدخل...';
    API.login({ username: form.username.value, password: form.password.value }).then(function (u) {
      App.user = u;
      App.state.dayDate = null;
      App.state.reportDate = null;
      location.hash = (u && u.access && u.access.canWrite === false) ? '#/activate' : '#/collect';
      render();
    }).catch(function (e2) {
      btn.disabled = false; btn.textContent = 'دخول';
      err.textContent = e2.message;
      err.classList.add('show');
    });
  };

  Actions.submit_signup = function (form) {
    var btn = document.getElementById('authBtn');
    var err = document.getElementById('authErr');
    err.classList.remove('show');
    if (form.password.value !== form.password2.value) {
      form.querySelector('#suPass2').closest('.field').classList.add('invalid');
      return;
    }
    btn.disabled = true; btn.textContent = 'بيتحفظ...';
    API.signup({
      code: form.code.value,
      name: form.name.value,
      username: form.username.value,
      phone: form.phone.value,
      areas: (App.state.signupAreas || []).concat((form.area.value || '').trim() ? [form.area.value.trim()] : []),
      password: form.password.value
    }).then(function (u) {
      App.user = u;
      App.state.signupAreas = [];
      var code = u.recoveryCode;
      location.hash = '#/collect';
      render();
      UI.openSheet({
        title: 'رمز الاسترجاع بتاعك',
        sub: 'هيظهر مرة واحدة بس — صوّره أو انسخه',
        body: '<div class="card tight" style="text-align:center;margin-bottom:12px">' +
            '<div class="tiny muted">لو نسيت كلمة السر، ده الطريق الوحيد لاسترجاع حسابك</div>' +
            '<div style="font-size:23px;font-weight:800;letter-spacing:2px;direction:ltr;margin-top:8px">' + UI.esc(code) + '</div></div>' +
          '<textarea id="recText" readonly style="min-height:56px;font-size:13px">' + UI.esc(code) + '</textarea>' +
          '<button class="btn block" style="margin-top:10px" data-action="copyRecovery">نسخ الرمز</button>' +
          '<div class="hint" style="text-align:center">مفيش SMS في التطبيق ده، فالرمز هو بديلها — ومخزّن مشفّر على الجهاز.</div>'
      });
    }).catch(function (e2) {
      btn.disabled = false; btn.textContent = 'إنشاء الحساب';
      err.textContent = e2.message;
      err.classList.add('show');
    });
  };

  Actions.copyRecovery = function () {
    var t = document.getElementById('recText');
    if (!t) return;
    t.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    if (navigator.clipboard) navigator.clipboard.writeText(t.value).catch(function () { });
    UI.toast('اتنسخ رمز الاسترجاع');
  };

  Actions.submit_recover = function (form) {
    var btn = document.getElementById('authBtn');
    var err = document.getElementById('authErr');
    err.classList.remove('show');
    btn.disabled = true; btn.textContent = 'بيتحقق...';
    API.recover({ username: form.username.value, code: form.code.value, password: form.password.value })
      .then(function () {
        location.hash = '#/login';
        UI.toast('اتغيرت كلمة السر — ادخل بيها');
      }).catch(function (e2) {
        btn.disabled = false; btn.textContent = 'تغيير كلمة السر';
        err.textContent = e2.message;
        err.classList.add('show');
      });
  };

  Actions.submit_profile = function (form) {
    var btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    var done = function (u) {
      App.user = u;
      UI.closeSheet();
      UI.toast('تم حفظ البيانات');
      render();
    };
    API.updateProfile({ name: form.name.value, areas: App.state.profileAreas })
      .then(function (u) {
        App.user = u;
        if (form.newpass && form.newpass.value) {
          return API.changePassword({ current: form.current.value, password: form.newpass.value }).then(function () { return u; });
        }
        return u;
      }).then(done).catch(function (err) {
        btn.disabled = false;
        UI.toast(err.message, true);
      });
  };

  Actions.submit_merchant = function (form) {
    var btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    API.saveMerchant({
      id: form.dataset.id || null,
      name: form.name.value,
      ownerName: form.ownerName.value,
      phone: form.phone.value,
      area: form.area.value,
      notes: form.notes.value,
      openingBalance: form.openingBalance ? form.openingBalance.value : 0
    }).then(function (m) {
      UI.closeSheet();
      UI.toast('تم حفظ ' + m.name);
      if (parts()[0] === 'merchant') Views.merchant(m.id); else render();
    }).catch(function (err) {
      btn.disabled = false;
      UI.toast(err.message, true);
    });
  };

  Actions.submit_movement = function (form) {
    if (!mvDraft) return;
    var btn = form.querySelector('button[type="submit"]');
    var amount = Number(form.amount.value);
    if (!(amount > 0)) { form.querySelector('.field').classList.add('invalid'); return; }
    form.querySelector('.field').classList.remove('invalid');
    btn.disabled = true;
    btn.textContent = 'بيتحفظ...';

    API.createMovement({
      merchantId: mvDraft.merchant.id,
      type: mvDraft.type,
      amount: amount,
      method: mvDraft.method,
      note: form.note.value,
      receipt: mvDraft.receipt,
      clientId: mvDraft.clientId,
      confirmOverage: !!(form.mvConfirm && form.mvConfirm.checked)
    }).then(function (res) {
      UI.closeSheet();
      if (res.duplicate) UI.toast('الحركة دي متسجلة بالفعل — مفيش تكرار', true);
      else UI.toast((mvDraft.type === 'send' ? 'تم تسجيل إرسال ' : 'تم تسجيل تحصيل ') +
        UI.money(res.movement.amount) + ' ج.م · الرصيد بقى ' + UI.money(Math.abs(res.merchant.balance)) + ' ج.م');
      var mid = mvDraft.merchant.id;
      mvDraft = null;
      if (parts()[0] === 'merchant') Views.merchant(mid); else render();
    }).catch(function (err) {
      btn.disabled = false;
      btn.textContent = mvDraft && mvDraft.type === 'send' ? 'تسجيل الإرسال' : 'تسجيل التحصيل';
      UI.toast(err.message, true);
    });
  };

  /* ---------------------------------------------------- أحداث عامة */

  document.addEventListener('click', function (e) {
    var actionEl = e.target.closest('[data-action]');
    var link = e.target.closest('a[href]');
    if (link && !(actionEl && actionEl === link)) return;

    if (actionEl) {
      var fn = Actions[actionEl.getAttribute('data-action')];
      if (fn) { e.preventDefault(); fn(actionEl, e); return; }
    }

    var quick = e.target.closest('[data-mvquick]');
    if (quick) {
      var input = document.getElementById('mvAmount');
      if (input) { input.value = Number(quick.getAttribute('data-mvquick')); updateAfterLine(); }
      return;
    }

    var mBtn = e.target.closest('[data-mvmethod]');
    if (mBtn && mvDraft) {
      mvDraft.method = mBtn.getAttribute('data-mvmethod');
      Array.prototype.forEach.call(document.querySelectorAll('#mvMethod button'), function (b) {
        b.classList.toggle('on', b === mBtn);
      });
      return;
    }

    var tBtn = e.target.closest('[data-mvtype]');
    if (tBtn && mvDraft) {
      mvDraft.type = tBtn.getAttribute('data-mvtype');
      mvDraft.method = 'cash';
      renderMovementForm();
      return;
    }

    var areaBtn = e.target.closest('[data-area-filter]');
    if (areaBtn) {
      var val = areaBtn.getAttribute('data-area-filter');
      App.state.areaFilter = val;
      Array.prototype.forEach.call(document.querySelectorAll('[data-area-filter]'), function (b) {
        b.classList.toggle('on', b === areaBtn);
      });
      Array.prototype.forEach.call(document.querySelectorAll('#merchantList [data-area]'), function (row) {
        row.classList.toggle('hidden', !!val && row.getAttribute('data-area') !== val);
      });
    }
  });

  document.addEventListener('input', function (e) {
    if (e.target.id === 'mvAmount') updateAfterLine();
    if (e.target.matches('[data-filter="merchants"]')) {
      var q = e.target.value.trim();
      var shown = 0;
      Array.prototype.forEach.call(document.querySelectorAll('#merchantList [data-q]'), function (row) {
        var hit = !q || row.getAttribute('data-q').indexOf(q) > -1;
        row.classList.toggle('hidden', !hit);
        if (hit) shown++;
      });
      var empty = document.getElementById('filterEmpty');
      if (empty) empty.classList.toggle('hidden', shown > 0);
    }
  });

  document.addEventListener('change', function (e) {
    if (e.target.id === 'mvConfirm') updateAfterLine();
    if (e.target.id === 'receiptInput') {
      var file = e.target.files && e.target.files[0];
      if (!file || !mvDraft) return;
      UI.compressImage(file, 1000, 0.72).then(function (dataUrl) {
        mvDraft.receipt = dataUrl;
        var thumb = document.getElementById('receiptThumb');
        if (thumb) { thumb.src = dataUrl; thumb.classList.remove('hidden'); }
        var kb = Math.round(dataUrl.length * 0.75 / 1024);
        var hint = document.getElementById('receiptHint');
        if (hint) hint.textContent = 'اتجهزت الصورة (' + kb + ' كيلوبايت) — هتتحفظ مع الحركة.';
      }).catch(function (err) { UI.toast(err.message, true); });
    }
  });

  document.addEventListener('submit', function (e) {
    var form = e.target.closest('form[data-form]');
    if (!form) return;
    e.preventDefault();
    var fn = Actions['submit_' + form.getAttribute('data-form')];
    if (fn) fn(form);
  });

  /* ------------------------------------------------------------ التوجيه */

  function render() {
    var p = parts();

    if (!App.user) {
      if (p[0] === 'owner') {
        if (p[1] === 'setup') return Views.ownerSetup();
        if (App.owner && p[1] === 'rep' && p[2] && Views.ownerRep) return Views.ownerRep(p[2]);
        if (App.owner) return Views.owner();
        return Views.ownerLogin();
      }
      // شاشات الدخول والتسجيل متاحة دايمًا، حتى لو فيه جلسة مالك مفتوحة
      var authRoutes = ['signup', 'login', 'recover'];
      if (App.owner && authRoutes.indexOf(p[0]) === -1) { location.replace('#/owner'); return; }
      if (p[0] === 'signup') Views.welcome('signup');
      else if (p[0] === 'recover') Views.welcome('recover');
      else Views.welcome('login');
      return;
    }
    if (!p.length) { location.replace('#/collect'); return; }
    if (p[0] === 'activate') { Views.activate(); return; }
    if (p[0] === 'merchant') { Views.merchant(p[1]); return; }
    var fn = Views[p[0]];
    if (!fn) { Views.collect(); return; }
    fn();
  }

  function boot() {
    Promise.all([API.ownerExists(), API.ownerCurrent(), API.currentUser()]).then(function (res) {
      App.ownerExists = res[0];
      App.owner = res[1];
      App.user = res[2];
      App.state.today = API.today();
      window.addEventListener('hashchange', render);
      render();
      // لو التطبيق فاتح وقت تغيير اليوم: بنقفل اليوم القديم ونحدّث الشاشة
      window.addEventListener('online', function () {
        API.sync().then(function (r) {
          if (r.synced) UI.toast('النت رجع — ' + r.synced + ' حركة اتثبتت على الجهاز');
          render();
        });
      });
      window.addEventListener('offline', function () {
        UI.toast('مفيش نت — كل حاجة بتتحفظ على الجهاز');
        render();
      });
      setInterval(function () {
        if (!App.user) return;
        if (App.state.today === API.today()) return;
        App.state.today = API.today();
        Promise.all([API.ownerCurrent(), API.currentUser()]).then(function (r2) {
          App.owner = r2[0];
          App.user = r2[1];
          App.state.dayDate = null;
          App.state.reportDate = null;
          render();
        });
      }, 30000);
    }).catch(function (err) {
      console.error(err);
      render();
    });
  }

  global.render = render;
  global.AppRouter = { render: render, boot: boot, go: go, shell: shell, backLink: backLink, emptyState: emptyState, areasLabel: areasLabel };
  /* ------------------------------------------------------- تطبيق مثبّت */

  function showUpdateBar(worker) {
    if (document.getElementById('updateBar')) return;
    var bar = document.createElement('div');
    bar.id = 'updateBar';
    bar.className = 'update-bar';
    bar.innerHTML = '<span>فيه نسخة جديدة جاهزة</span><button type="button">تحديث</button>';
    bar.querySelector('button').addEventListener('click', function () {
      worker.postMessage('SKIP_WAITING');
      bar.remove();
    });
    document.body.appendChild(bar);
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js', { scope: './' }).then(function (reg) {
        reg.addEventListener('updatefound', function () {
          var nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', function () {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdateBar(nw);
          });
        });
      }).catch(function (err) {
        // لو التسجيل فشل، لازم يبان في الكونسول بدل ما يختفي
        console.warn('service worker registration failed:', err && err.message);
      });

      // أول تثبيت مش محتاج reload — بس التحديث الفعلي بعد ما يكون فيه controller
      var hadController = !!navigator.serviceWorker.controller;
      var reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!hadController || reloading) return;
        reloading = true;
        location.reload();
      });
    });
  }

  document.addEventListener('DOMContentLoaded', boot);
  if (document.readyState !== 'loading') boot();
})(window);

/* ==========================================================================
   تحصيل — شاشة صاحب الحساب
   --------------------------------------------------------------------------
   صاحب الحساب بيدخل بحسابه هو (من نفس الباك إند)، وبيصدر منه:
   - كود تفعيل لمندوب جديد (بيتفعّل بيه أول ما يدخل)
   - كود تجديد شهري لمندوب معيّن
   وبيشوف كل المناديب وحالة اشتراك كل واحد.

   حاجات لسه على السيرفر ومكتوب عليها صريح في الشاشة (مش بنزوّقها):
   - إنشاء حساب مندوب من التطبيق (محتاج دالة على السيرفر)
   - تحميل دفتر محمد أمين على حسابه من هنا (نفس السبب)
   ========================================================================== */
(function (global) {
  'use strict';

  var UI = global.UI, API = global.API, App = global.App;
  var Views = global.Views, Actions = global.Actions;

  function authShell(inner, sub) {
    return '<div class="login-wrap"><div class="login-card">' +
      '<div class="login-logo">ت</div>' +
      '<h1 class="login-title">تحصيل</h1>' +
      '<p class="login-sub">' + UI.esc(sub || 'حساب صاحب الشركة') + '</p>' +
      '<div class="login-err" id="authErr"></div>' +
      inner +
      '</div></div>';
  }

  Views.ownerSetup = function () {
    document.body.classList.add('no-tabs');
    document.getElementById('app').innerHTML = authShell(
      '<div class="card tight"><div class="small">حساب صاحب الشركة بيتعمل مرة واحدة من لوحة الباك إند ' +
      '(Authentication ← Users، وبعدها صف في جدول reps بـ is_owner = true). مش بيتعمل من التطبيق.</div></div>' +
      '<div style="text-align:center;margin-top:12px"><a href="#/owner/login" class="small">دخول صاحب الحساب</a></div>',
      'حساب صاحب الشركة'
    );
  };

  Views.ownerLogin = function () {
    document.body.classList.add('no-tabs');
    document.getElementById('app').innerHTML = authShell(
      '<form data-form="ownerLogin" novalidate>' +
        '<div class="field"><label for="olUser">اسم المستخدم</label>' +
          '<input id="olUser" name="username" type="text" autocapitalize="none"></div>' +
        '<div class="field"><label for="olPass">كلمة السر</label>' +
          '<input id="olPass" name="password" type="password" autocomplete="current-password"></div>' +
        '<button class="btn block" type="submit" id="authBtn">دخول</button>' +
      '</form>' +
      '<div style="text-align:center;margin-top:12px"><a href="#/login" class="small">رجوع لدخول المندوب</a></div>',
      'حساب صاحب الشركة'
    );
  };

  /* -------------------------------------------------------- شاشة المالك */

  function accessCell(r) {
    if (r.isOwner) return '<span class="badge ok">صاحب الحساب</span>';
    if (!r.accessUntil) return '<span class="badge warn">ماتفعّلش</span>';
    var today = API.today();
    if (r.accessUntil < today) return '<span class="badge bad">وقف ' + UI.dateShort(r.accessUntil) + '</span>';
    return '<span class="badge ok">شغال لحد ' + UI.dateShort(r.accessUntil) + '</span>';
  }

  Views.owner = function () {
    return Promise.all([API.listCodes(), API.listReps()]).then(function (res) {
      var codes = res[0] || [], reps = res[1] || [];
      var o = App.owner || {};

      var unused = codes.filter(function (c) { return c.state === 'unused'; });
      var repsWithoutOwner = reps.filter(function (r) { return !r.isOwner; });

      var codeRows = codes.map(function (c) {
        var badge = c.state === 'unused' ? '<span class="badge ok">متاح</span>'
          : c.state === 'used' ? '<span class="badge">اتستخدم</span>'
            : '<span class="badge bad">منتهي</span>';
        var kindLabel = c.kind === 'activation' ? 'تفعيل' : 'تجديد';
        var sub = kindLabel + ' · ' + c.periodDays + ' يوم' +
          (c.expiresAt ? ' · ينتهي ' + UI.dateShort(String(c.expiresAt).slice(0, 10)) : '') +
          (c.state === 'used' ? ' · اتستخدم' : '');
        return '<div class="row">' +
          '<div class="body"><div class="title" style="direction:ltr;text-align:left;letter-spacing:1.5px">' + UI.esc(c.code) + '</div>' +
            '<div class="sub">' + sub + '</div></div>' +
          '<div class="side" style="display:flex;gap:6px;align-items:center">' + badge +
            (c.state === 'unused'
              ? '<button class="btn xs ghost" data-action="copyCode" data-code="' + UI.esc(c.code) + '">نسخ</button>' +
                '<button class="btn xs ghost" data-action="revokeCode" data-id="' + UI.esc(c.code) + '">إلغاء</button>'
              : '') +
          '</div></div>';
      }).join('');

      var repRows = reps.map(function (r) {
        return '<div class="row"><div class="avatar">' + UI.esc(UI.initials(r.name)) + '</div>' +
          '<div class="body"><div class="title">' + UI.esc(r.name) + ' <span class="tiny muted">@' + UI.esc(r.username) + '</span></div>' +
            '<div class="sub">' + r.merchants + ' عميل · ' + accessCell(r) + '</div></div>' +
          '<div class="side">' + (r.isOwner ? '' :
            '<button class="btn xs ghost" data-action="openRep" data-id="' + r.id + '">فتح</button>') +
          '</div></div>';
      }).join('');

      var body =
        '<header class="topbar">' +
          '<div class="brand"><div class="brand-mark">ت</div>' +
            '<div class="brand-text"><div class="brand-name">حساب صاحب الشركة</div>' +
            '<div class="brand-sub">' + UI.esc(o.name || '') + ' · @' + UI.esc(o.username || '') + '</div></div></div>' +
          '<div class="topbar-spacer"></div>' +
          '<button class="icon-btn" data-action="ownerLogout" title="خروج">' + UI.icon('logout', 15) + '</button>' +
        '</header>' +
        '<main class="wrap">' +
          '<div class="page-head"><div><div class="page-title">المناديب والأكواد</div>' +
            '<div class="page-sub">' + unused.length + ' كود متاح · ' + repsWithoutOwner.length + ' مندوب</div></div></div>' +

          '<div class="card">' +
            '<div class="card-head"><div class="card-title">كود جديد</div>' +
              '<select id="codeKind" style="width:auto;padding:8px 11px;font-size:13px">' +
                '<option value="activation">تفعيل مندوب جديد</option>' +
                '<option value="renewal">تجديد شهر</option>' +
              '</select></div>' +
            '<div class="field"><label for="codeRep">لمندوب (للتجديد بس)</label>' +
              '<select id="codeRep">' + repsWithoutOwner.map(function (r) {
                return '<option value="' + UI.esc(r.id) + '">' + UI.esc(r.name) + '</option>';
              }).join('') + '</select></div>' +
            '<div class="field"><label for="codeDays">المدة</label>' +
              '<select id="codeDays">' +
                '<option value="30" selected>شهر (30 يوم)</option>' +
                '<option value="90">3 شهور</option>' +
                '<option value="365">سنة</option>' +
              '</select></div>' +
            '<button class="btn block" data-action="generateCode">إصدار الكود</button>' +
            '<div class="hint" style="margin-top:8px">الكود بيتستخدم مرة واحدة، وله مدة صلاحية. الحماية في قاعدة البيانات نفسها.</div>' +
          '</div>' +

          '<div class="card">' +
            '<div class="card-head"><div class="card-title">الأكواد</div><span class="badge">' + codes.length + '</span></div>' +
            '<div class="list">' + (codeRows || '<div class="empty"><div class="t">مفيش أكواد لسه</div><div class="small">أصدر أول كود وابعته للمندوب</div></div>') + '</div>' +
          '</div>' +

          '<div class="card">' +
            '<div class="card-head"><div class="card-title">المناديب</div><span class="badge">' + reps.length + '</span></div>' +
            '<div class="list">' + (repRows || '<div class="empty"><div class="t">مفيش مناديب مسجلين</div></div>') + '</div>' +
          '</div>' +

          '<div class="card">' +
            '<div class="card-head"><div class="card-title">حساب مندوب جديد</div></div>' +
            '<form data-form="createRep" novalidate>' +
              '<div class="field"><label for="crName">اسم المندوب</label>' +
                '<input id="crName" name="name" type="text" placeholder="مثال: محمد أمين"></div>' +
              '<div class="field"><label for="crUser">اسم المستخدم</label>' +
                '<input id="crUser" name="username" type="text" autocapitalize="none" placeholder="حروف إنجليزي وأرقام"></div>' +
              '<div class="field"><label for="crPhone">الموبايل (اختياري)</label>' +
                '<input id="crPhone" name="phone" type="tel" inputmode="numeric" placeholder="01xxxxxxxxx"></div>' +
              '<div class="field"><label for="crPass">كلمة السر</label>' +
                '<input id="crPass" name="password" type="text" autocapitalize="none" placeholder="6 حروف على الأقل"></div>' +
              '<div class="field"><label for="crDays">تفعيل لمدة</label>' +
                '<select id="crDays" name="accessDays">' +
                  '<option value="">من غير تفعيل (قراءة بس)</option>' +
                  '<option value="30" selected>شهر</option>' +
                  '<option value="90">3 شهور</option>' +
                  '<option value="365">سنة</option>' +
                '</select></div>' +
              '<button class="btn block" type="submit" id="crBtn">إنشاء الحساب</button>' +
              '<div class="hint" style="margin-top:8px">الحساب بيتعمل على السيرفر بمفتاح الإدارة (مش في التطبيق). ' +
                'بعد الإنشاء سلّم المندوب اسم المستخدم وكلمة السر، وهو يغيّرها بعد أول دخول.</div>' +
            '</form>' +
          '</div>' +

          '<div class="card">' +
            '<div class="card-head"><div class="card-title">عملاء محمد أمين</div>' +
              '<span class="badge">12 منطقة · 82 عميل</span></div>' +
            (repsWithoutOwner.length
              ? '<div class="field"><label for="seedRep">تحميل على حساب</label>' +
                  '<select id="seedRep">' + repsWithoutOwner.map(function (r) {
                    return '<option value="' + UI.esc(r.id) + '">' + UI.esc(r.name) + ' — ' + r.merchants + ' عميل</option>';
                  }).join('') + '</select></div>' +
                '<button class="btn block ghost" data-action="loadSeed">تحميل دفتر محمد أمين</button>' +
                '<div class="hint" style="margin-top:8px">بيتحمّل <b>مرة واحدة بس</b> على الحساب اللي تختاره، وأي محاولة تانية بترفض. ' +
                  'مفيش أي منطقة أو عميل بيظهر لمندوب تاني.</div>'
              : '<div class="empty"><div class="t">مفيش مندوب لسه</div>' +
                '<div class="small">اعمل حساب المندوب من الكارت اللي فوق، وبعدها حمّل دفتره من هنا.</div></div>') +
          '</div>' +

        '</main>';

      document.body.classList.add('no-tabs');
      document.getElementById('app').innerHTML = body;
    }).catch(function (e) {
      document.body.classList.add('no-tabs');
      document.getElementById('app').innerHTML =
        '<main class="wrap" style="padding-top:40px"><div class="card"><div class="card-title">مش عارف يفتح الشاشة</div>' +
        '<div class="small">' + UI.esc(e.message) + '</div>' +
        '<div style="margin-top:12px"><a class="btn ghost sm" href="#/login">رجوع</a></div></div></main>';
    });
  };

  /* ------------------------------------------------------------- أفعال */

  Actions.submit_ownerLogin = function (form) {
    var btn = document.getElementById('authBtn');
    var err = document.getElementById('authErr');
    err.classList.remove('show');
    btn.disabled = true; btn.textContent = 'بيدخل...';
    API.ownerLogin(form.username.value, form.password.value)
      .then(function (o) {
        App.owner = o;
        location.hash = '#/owner';
        render();
      }).catch(function (e) {
        btn.disabled = false; btn.textContent = 'دخول';
        err.textContent = e.message; err.classList.add('show');
      });
  };

  Actions.ownerLogout = function () {
    API.signOut().then(function () {
      App.owner = null;
      App.user = null;
      location.hash = '';
      render();
    });
  };

  Actions.submit_createRep = function (form) {
    var btn = document.getElementById('crBtn');
    btn.disabled = true; btn.textContent = 'بيعمل الحساب...';
    API.createRep({
      name: form.name.value, username: form.username.value, phone: form.phone.value,
      password: form.password.value, accessDays: form.accessDays.value || null
    }).then(function (res) {
      Views.owner();
      UI.openSheet({
        title: 'اتعمل الحساب',
        sub: 'سلّم البيانات دي للمندوب',
        body: '<div class="card tight" style="margin-bottom:10px">' +
            '<div class="flex-between"><span class="muted">اسم المستخدم</span><b style="direction:ltr">' + UI.esc(res.username || form.username.value) + '</b></div>' +
            '<div class="flex-between" style="margin-top:6px"><span class="muted">كلمة السر</span><b style="direction:ltr">' + UI.esc(form.password.value) + '</b></div>' +
            (res.email ? '<div class="flex-between" style="margin-top:6px"><span class="muted">الإيميل الداخلي</span><span class="tiny" style="direction:ltr">' + UI.esc(res.email) + '</span></div>' : '') +
          '</div>' +
          '<div class="hint">المندوب بيدخل باسم المستخدم ده من شاشة الدخول. لو مفيش تفعيل، هيفتح قراءة بس لحد ما تديله كود.</div>'
      });
    }).catch(function (e) {
      btn.disabled = false; btn.textContent = 'إنشاء الحساب';
      UI.toast(e.message, true);
    });
  };

  Actions.loadSeed = function () {
    var sel = document.getElementById('seedRep');
    var repId = sel && sel.value;
    if (!repId) return;
    var name = sel.options[sel.selectedIndex].text;
    API.moAminPreview().then(function (pv) {
      if (!confirm('هيتم تحميل ' + pv.merchantsTotal + ' عميل في ' + pv.areasTotal + ' منطقة على حساب ' + name +
        '.\n\nده بيحصل مرة واحدة بس لكل مندوب، ومش ممكن يتكرر. متأكد؟')) return;
      return API.loadMoAminSeed({ repId: repId }).then(function (r) {
        UI.toast('اتحمّل ' + r.clients + ' عميل في ' + r.areas + ' منطقة');
        Views.owner();
      });
    }).catch(function (e) { UI.toast(e.message, true); });
  };

  Actions.openRep = function (el) {
    location.hash = '#/owner/rep/' + el.getAttribute('data-id');
  };

  Views.ownerRep = function (id) {
    return Promise.all([API.listReps(), API.listCodes()]).then(function (res) {
      var reps = res[0] || [], codes = res[1] || [];
      var r = reps.filter(function (x) { return x.id === id; })[0];
      if (!r) {
        document.getElementById('app').innerHTML = '<main class="wrap" style="padding-top:40px"><div class="card">' +
          '<div class="card-title">المندوب مش موجود</div>' +
          '<div style="margin-top:12px"><a class="btn ghost sm" href="#/owner">رجوع</a></div></div></main>';
        return;
      }
      var hisCodes = codes.filter(function (c) { return c.repId === r.id; });

      var body =
        '<header class="topbar">' +
          '<div class="brand"><div class="brand-mark">ت</div>' +
            '<div class="brand-text"><div class="brand-name">' + UI.esc(r.name) + '</div>' +
            '<div class="brand-sub">@' + UI.esc(r.username) + '</div></div></div>' +
          '<div class="topbar-spacer"></div>' +
          '<a class="icon-btn" href="#/owner" title="رجوع">' + UI.icon('back', 15) + '</a>' +
        '</header>' +
        '<main class="wrap">' +
          '<div class="card">' +
            '<div class="flex-between"><span class="muted">حالة الاشتراك</span>' + accessCell(r) + '</div>' +
            '<div class="flex-between" style="margin-top:8px"><span class="muted">عدد العملاء</span><b>' + r.merchants + '</b></div>' +
            '<div class="flex-between" style="margin-top:8px"><span class="muted">الموبايل</span><b style="direction:ltr">' + UI.esc(r.phone || '—') + '</b></div>' +
          '</div>' +
          '<div class="card">' +
            '<div class="card-head"><div class="card-title">تجديد</div></div>' +
            '<button class="btn block" data-action="renewFor" data-id="' + r.id + '">إصدار كود تجديد شهر</button>' +
            '<div class="hint" style="margin-top:8px">الكود بيتستخدم مرة واحدة، وبيبدأ من تاريخ الانتهاء الحالي.</div>' +
          '</div>' +
          '<div class="card">' +
            '<div class="card-head"><div class="card-title">أكواده</div><span class="badge">' + hisCodes.length + '</span></div>' +
            '<div class="list">' + (hisCodes.map(function (c) {
              return '<div class="row"><div class="body"><div class="title" style="direction:ltr;text-align:left;letter-spacing:1.5px">' + UI.esc(c.code) + '</div>' +
                '<div class="sub">' + (c.kind === 'activation' ? 'تفعيل' : 'تجديد') + ' · ' +
                (c.state === 'used' ? 'اتستخدم' : (c.state === 'expired' ? 'منتهي' : 'متاح')) + '</div></div></div>';
            }).join('') || '<div class="empty"><div class="t">مفيش أكواد ليه</div></div>') + '</div>' +
          '</div>' +
          '<div class="card" style="border-color:var(--danger)">' +
            '<div class="card-head"><div class="card-title">حذف الحساب</div></div>' +
            '<div class="small">حذف نهائي: الحساب وكل عملائه وحركاته. مفيش رجوع بعد التأكيد.</div>' +
            '<button class="btn block ghost" style="margin-top:10px;color:var(--danger);border-color:var(--danger)" data-action="deleteRep" data-id="' + r.id + '" data-name="' + UI.esc(r.name) + '">حذف حساب ' + UI.esc(r.name) + '</button>' +
          '</div>' +
        '</main>';
      document.body.classList.add('no-tabs');
      document.getElementById('app').innerHTML = body;
    }).catch(function (e) { UI.toast(e.message, true); });
  };

  Actions.deleteRep = function (el) {
    var id = el.getAttribute('data-id');
    var name = el.getAttribute('data-name') || '';
    if (!confirm('حذف حساب ' + name + ' نهائيًا مع كل عملائه وحركاته؟ الحذف مش بيرجع.')) return;
    API.deleteRep({ repId: id }).then(function () {
      UI.toast('اتحذف الحساب');
      location.hash = '#/owner';
      render();
    }).catch(function (e) { UI.toast(e.message, true); });
  };

  Actions.generateCode = function () {
    var kind = document.getElementById('codeKind').value;
    var repId = document.getElementById('codeRep').value;
    var days = Number(document.getElementById('codeDays').value);
    API.generateCode({ kind: kind, repId: kind === 'renewal' ? repId : null, days: days, validDays: 30 })
      .then(function (c) {
        Views.owner();
        UI.openSheet({
          title: 'كود جديد',
          sub: (c.kind === 'activation' ? 'تفعيل' : 'تجديد') + ' · ' + c.periodDays + ' يوم',
          body: '<div class="card tight" style="text-align:center;margin-bottom:12px">' +
              '<div style="font-size:26px;font-weight:800;letter-spacing:4px;direction:ltr">' + UI.esc(c.code) + '</div></div>' +
            '<textarea id="recText" readonly style="min-height:52px;font-size:14px;direction:ltr;text-align:center">' + UI.esc(c.code) + '</textarea>' +
            '<button class="btn block" style="margin-top:10px" data-action="copyRecovery">نسخ الكود</button>'
        });
      }).catch(function (e) { UI.toast(e.message, true); });
  };

  Actions.renewFor = function (el) {
    var repId = el.getAttribute('data-id');
    API.generateCode({ kind: 'renewal', repId: repId, days: 30, validDays: 30 })
      .then(function (c) {
        Views.owner();
        UI.openSheet({
          title: 'كود تجديد',
          sub: 'شهر · للمندوب',
          body: '<div class="card tight" style="text-align:center;margin-bottom:12px">' +
              '<div style="font-size:26px;font-weight:800;letter-spacing:4px;direction:ltr">' + UI.esc(c.code) + '</div></div>' +
            '<textarea id="recText" readonly style="min-height:52px;font-size:14px;direction:ltr;text-align:center">' + UI.esc(c.code) + '</textarea>' +
            '<button class="btn block" style="margin-top:10px" data-action="copyRecovery">نسخ الكود</button>'
        });
      }).catch(function (e) { UI.toast(e.message, true); });
  };

  Actions.copyCode = function (el) {
    var code = el.getAttribute('data-code');
    if (navigator.clipboard) navigator.clipboard.writeText(code).catch(function () { });
    UI.toast('اتنسخ: ' + code);
  };

  Actions.copyRecovery = function () {
    var t = document.getElementById('recText');
    if (!t) return;
    t.select();
    try { document.execCommand('copy'); } catch (e) { /* ignore */ }
    if (navigator.clipboard) navigator.clipboard.writeText(t.value).catch(function () { });
    UI.toast('اتنسخ');
  };

  Actions.revokeCode = function (el) {
    if (!confirm('إلغاء الكود ده؟ مش هيقدر حد يستخدمه بعد كده.')) return;
    API.revokeCode(el.getAttribute('data-id')).then(function () {
      UI.toast('اتلغى الكود');
      Views.owner();
    }).catch(function (e) { UI.toast(e.message, true); });
  };
})(window);

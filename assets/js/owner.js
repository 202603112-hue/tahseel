/* ==========================================================================
   تحصيل — حساب المالك وأكواد التفعيل
   المالك هو اللي بيصدر كود التفعيل، ومحدش بيعمل حساب مندوب من غير كود.
   ========================================================================== */
(function (global) {
  'use strict';

  var UI = global.UI, API = global.API, App = global.App;
  var Views = global.Views, Actions = global.Actions;

  function authShell(inner) {
    return '<div class="login-wrap"><div class="login-card">' +
      '<div class="login-logo">ت</div>' +
      '<h1 class="login-title">تحصيل</h1>' +
      '<p class="login-sub">حساب المالك — إصدار أكواد تفعيل المناديب</p>' +
      '<div class="login-err" id="authErr"></div>' +
      inner +
      '</div></div>';
  }

  /* ------------------------------------------------------- إنشاء المالك */

  Views.ownerSetup = function () {
    document.body.classList.add('no-tabs');
    document.getElementById('app').innerHTML = authShell(
      '<form data-form="ownerSetup" novalidate>' +
        '<div class="field"><label for="owName">اسمك</label>' +
          '<input id="owName" name="name" type="text" placeholder="مثال: محمد أمين"></div>' +
        '<div class="field"><label for="owUser">اسم المستخدم</label>' +
          '<input id="owUser" name="username" type="text" autocapitalize="none" placeholder="حروف إنجليزي وأرقام"></div>' +
        '<div class="field"><label for="owPass">كلمة السر (6 حروف على الأقل)</label>' +
          '<input id="owPass" name="password" type="password" autocomplete="new-password"></div>' +
        '<div class="field"><label for="owPass2">تأكيد كلمة السر</label>' +
          '<input id="owPass2" name="password2" type="password" autocomplete="new-password"></div>' +
        '<button class="btn block" type="submit" id="authBtn">إنشاء حساب المالك</button>' +
      '</form>' +
      '<div class="hint" style="text-align:center;margin-top:12px">المالك هو الوحيد اللي بيصدر أكواد التفعيل — من غيره مفيش مندوب بيعمل حساب.</div>'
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
        '<button class="btn block" type="submit" id="authBtn">دخول المالك</button>' +
      '</form>' +
      '<div style="text-align:center;margin-top:12px"><a href="#/login" class="small">رجوع لدخول المندوب</a></div>'
    );
  };

  /* -------------------------------------------------------- شاشة المالك */

  Views.owner = function () {
    return Promise.all([API.listCodes(), API.listReps()]).then(function (res) {
      var codes = res[0], reps = res[1];
      var o = App.owner || {};

      var unused = codes.filter(function (c) { return c.state === 'unused'; });
      var rows = codes.map(function (c) {
        var badge = c.state === 'unused' ? '<span class="badge ok">متاح</span>'
          : c.state === 'used' ? '<span class="badge">اتستخدم</span>'
            : c.state === 'revoked' ? '<span class="badge bad">ملغي</span>'
              : '<span class="badge warn">منتهي</span>';
        var sub = c.state === 'used'
          ? 'اتستخدم بواسطة ' + UI.esc(c.usedByName || '—') + ' · ' + UI.dateShort(c.usedAt.slice(0, 10))
          : (c.state === 'unused' ? 'ينتهي ' + UI.dateShort(c.expiresAt.slice(0, 10)) : 'انتهى ' + UI.dateShort(c.expiresAt.slice(0, 10)));
        return '<div class="row">' +
          '<div class="body"><div class="title" style="direction:ltr;text-align:left;letter-spacing:1.5px">' + UI.esc(c.code) + '</div>' +
            '<div class="sub">' + sub + '</div></div>' +
          '<div class="side" style="display:flex;gap:6px;align-items:center">' + badge +
            (c.state === 'unused'
              ? '<button class="btn xs ghost" data-action="copyCode" data-code="' + UI.esc(c.code) + '">نسخ</button>' +
                '<button class="btn xs ghost" data-action="revokeCode" data-id="' + c.id + '">إلغاء</button>'
              : '') +
          '</div></div>';
      }).join('');

      var repRows = reps.map(function (r) {
        return '<div class="row"><div class="avatar">' + UI.esc(UI.initials(r.name)) + '</div>' +
          '<div class="body"><div class="title">' + UI.esc(r.name) + ' <span class="tiny muted">@' + UI.esc(r.username) + '</span></div>' +
            '<div class="sub">' + UI.esc((r.areas || []).join(' · ') || 'من غير منطقة') + ' · ' + r.merchants + ' عميل</div></div>' +
          '<div class="side"><div class="tiny muted">بكود</div><div class="small" style="direction:ltr">' + UI.esc(r.code || '—') + '</div></div></div>';
      }).join('');

      var body =
        '<header class="topbar">' +
          '<div class="brand"><div class="brand-mark">ت</div>' +
            '<div class="brand-text"><div class="brand-name">حساب المالك</div>' +
            '<div class="brand-sub">' + UI.esc(o.name || '') + ' · @' + UI.esc(o.username || '') + '</div></div></div>' +
          '<div class="topbar-spacer"></div>' +
          '<button class="icon-btn" data-action="ownerLogout" title="خروج">' + UI.icon('logout', 15) + '</button>' +
        '</header>' +
        '<main class="wrap">' +
          '<div class="page-head"><div><div class="page-title">أكواد التفعيل</div>' +
            '<div class="page-sub">' + unused.length + ' كود متاح · ' + reps.length + ' مندوب</div></div></div>' +

          '<div class="card">' +
            '<div class="card-head"><div class="card-title">كود جديد</div>' +
              '<select id="codeDays" style="width:auto;padding:8px 11px;font-size:13px">' +
                '<option value="1">يوم</option><option value="7" selected>٧ أيام</option><option value="30">٣٠ يوم</option>' +
              '</select></div>' +
            '<button class="btn block" data-action="generateCode">' + UI.icon('plus', 15) + ' إصدار كود تفعيل</button>' +
            '<div class="hint" style="margin-top:8px">الكود بيتستخدم مرة واحدة، ومحدش يقدر يعمل حساب مندوب من غيره.</div>' +
          '</div>' +

          '<div class="card">' +
            '<div class="card-head"><div class="card-title">الأكواد</div><span class="badge">' + codes.length + '</span></div>' +
            '<div class="list">' + (rows || '<div class="empty"><div class="t">مفيش أكواد لسه</div><div class="small">أصدر أول كود وابعته للمندوب</div></div>') + '</div>' +
          '</div>' +

          '<div class="card">' +
            '<div class="card-head"><div class="card-title">المناديب</div><span class="badge">' + reps.length + '</span></div>' +
            '<div class="list">' + (repRows || '<div class="empty"><div class="t">مفيش مناديب مسجلين</div></div>') + '</div>' +
          '</div>' +
        '</main>';

      document.body.classList.add('no-tabs');
      document.getElementById('app').innerHTML = body;
    });
  };

  /* ------------------------------------------------------------- أفعال */

  Actions.submit_ownerSetup = function (form) {
    var btn = document.getElementById('authBtn');
    var err = document.getElementById('authErr');
    if (form.password.value !== form.password2.value) {
      err.textContent = 'كلمتين السر مش متطابقين.';
      err.classList.add('show');
      return;
    }
    btn.disabled = true; btn.textContent = 'بيتحفظ...';
    API.createOwner({ name: form.name.value, username: form.username.value, password: form.password.value })
      .then(function (o) {
        App.owner = o;
        location.hash = '#/owner';
        render();
      }).catch(function (e) {
        btn.disabled = false; btn.textContent = 'إنشاء حساب المالك';
        err.textContent = e.message; err.classList.add('show');
      });
  };

  Actions.submit_ownerLogin = function (form) {
    var btn = document.getElementById('authBtn');
    var err = document.getElementById('authErr');
    btn.disabled = true; btn.textContent = 'بيدخل...';
    API.ownerLogin(form.username.value, form.password.value)
      .then(function (o) {
        App.owner = o;
        location.hash = '#/owner';
        render();
      }).catch(function (e) {
        btn.disabled = false; btn.textContent = 'دخول المالك';
        err.textContent = e.message; err.classList.add('show');
      });
  };

  Actions.ownerLogout = function () {
    API.signOut().then(function () {
      App.owner = null;
      location.hash = '#/owner/login';
      render();
    });
  };

  Actions.generateCode = function () {
    var sel = document.getElementById('codeDays');
    API.generateCode({ days: sel ? Number(sel.value) : 7 }).then(function (c) {
      Views.owner();
      UI.openSheet({
        title: 'كود تفعيل جديد',
        sub: 'مرة واحدة · ينتهي ' + UI.dateShort(c.expiresAt.slice(0, 10)),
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

  Actions.revokeCode = function (el) {
    if (!confirm('إلغاء الكود ده؟ مش هيقدر حد يستخدمه بعد كده.')) return;
    API.revokeCode(el.getAttribute('data-id')).then(function () {
      UI.toast('اتلغى الكود');
      Views.owner();
    }).catch(function (e) { UI.toast(e.message, true); });
  };
})(window);

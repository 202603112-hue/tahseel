/* ==========================================================================
   تحصيل — طبقة البيانات (Data API)
   --------------------------------------------------------------------------
   كل الشاشات بتتكلم مع الـ API ده بس، ومش بتلمس التخزين ولا تفاصيله.
   الشكل نفس شكل أي سيرفر: كل دالة async وبترجع Promise، وبترمي Error
   فيه .code عند الفشل.

   نموذج التاجر = دفتر حركات (movements):
     type = 'send'    «إرسال» فلوس للتاجر
     type = 'collect' «تحصيل» فلوس من التاجر
     رصيد التاجر = مجموع الإرسالات − مجموع التحصيلات = «المرتجعات»
     (لو التحصيل أكبر من الإرسال، الرصيد بيطلع بالسالب = زيادة تحصيل)

   كل البيانات مقصورة على المندوب اللي داخل (repId من الجلسة).
   نفس القاعدة بتتطبق في Supabase بـ RLS بعدين.
   ========================================================================== */
(function (global) {
  'use strict';

  var DB_KEY = 'tahseel.db.v6';
  var SESSION_KEY = 'tahseel.session.v6';
  var VERSION = 6;
  var NETWORK_DELAY = 120;
  var TZ = 'Africa/Cairo';

  var COLLECT_METHODS = ['cash', 'fawry', 'wallet'];
  var SEND_METHODS = ['cash', 'transfer', 'goods'];
  var RET_METHODS = ['goods'];

  /* ---------------------------------------------------------------- أدوات */

  function pad(n) { return String(n).padStart(2, '0'); }

  function localDate(d) {
    d = d || new Date();
    try {
      var s = new Intl.DateTimeFormat('en-CA', {
        timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(d);
      if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    } catch (e) { /* fallback */ }
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function addDays(dateStr, days) {
    var d = new Date(dateStr + 'T12:00:00');
    d.setDate(d.getDate() + days);
    return localDate(d);
  }

  function uid(prefix) {
    return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms || NETWORK_DELAY); }); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function fail(code, message) {
    var e = new Error(message);
    e.code = code;
    throw e;
  }

  function num(v) {
    var n = Number(String(v == null ? '' : v).replace(/[^\d.-]/g, ''));
    return isFinite(n) ? n : 0;
  }

  function round2(n) { return Math.round(n * 100) / 100; }
  function digits(s) { return String(s || '').replace(/\D/g, ''); }

  function sum(list, pick) {
    return round2(list.reduce(function (s, x) { return s + (pick ? pick(x) : x.amount); }, 0));
  }

  /* ------------------------------------------- الاتصال وطابور المزامنة */

  function isOnline() {
    try { return navigator.onLine !== false; } catch (e) { return true; }
  }

  // كل حركة بتتكتب على الجهاز على طول. لو مفيش نت، بنعلّمها إنها مستنية ترفع
  function markPending(rec) {
    if (!rec) return rec;
    if (isOnline()) delete rec.pendingSync;
    else rec.pendingSync = true;
    return rec;
  }

  function outboxState(d) {
    var pending = d.movements.filter(function (x) { return x.pendingSync; }).length +
      d.merchants.filter(function (x) { return x.pendingSync; }).length +
      d.handovers.filter(function (x) { return x.pendingSync; }).length;
    return { online: isOnline(), pending: pending };
  }

  /* --------------------------------------------------- كلمات السر (PBKDF2) */

  var PBKDF2_ITERATIONS = 210000;

  function b64(buf) {
    var bytes = new Uint8Array(buf), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function unb64(str) {
    var bin = atob(str), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function randomSalt() {
    var a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return b64(a);
  }

  function newRecoveryCode() {
    var a = new Uint8Array(9);
    crypto.getRandomValues(a);
    var s = b64(a).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12);
    return s.match(/.{1,4}/g).join('-');
  }

  function hashSecret(secret, saltB64, iterations) {
    var enc = new TextEncoder();
    return crypto.subtle.importKey('raw', enc.encode(String(secret)), 'PBKDF2', false, ['deriveBits'])
      .then(function (key) {
        return crypto.subtle.deriveBits({
          name: 'PBKDF2', salt: unb64(saltB64),
          iterations: iterations || PBKDF2_ITERATIONS, hash: 'SHA-256'
        }, key, 256);
      })
      .then(function (bits) { return b64(bits); });
  }

  function sameSecret(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    var diff = 0;
    for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  /* --------------------------------------------------------- التخزين */

  function readDb() {
    try {
      var raw = localStorage.getItem(DB_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function writeDb(db) {
    try {
      localStorage.setItem(DB_KEY, JSON.stringify(db));
    } catch (e) {
      fail('storage_full',
        'مساحة التخزين في المتصفح امتلت. صدّر كشوفك وامسح صور الإيصالات القديمة، أو اعمل نسخة احتياطية ثم إعادة تعيين.');
    }
  }

  function db() {
    var d = readDb();
    if (!d || d.version !== VERSION) {
      d = { version: VERSION, owner: null, codes: [], users: [], merchants: [], movements: [], handovers: [], days: [], createdAt: new Date().toISOString() };
      writeDb(d);
    }
    if (!d.days) d.days = [];
    if (!d.movements) d.movements = [];
    if (!d.codes) d.codes = [];
    if (d.owner === undefined) d.owner = null;
    return d;
  }

  /* --------------------------------------------------------- الجلسة */

  // الجلسة بتخلص مع بداية يوم جديد (نص ليل القاهرة) — نفس حدود كشف اليوم
  function sessionRaw() {
    try {
      var raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      var s = JSON.parse(raw);
      if (!s || !s.kind || !s.id) return null;
      if (s.day !== localDate()) { localStorage.removeItem(SESSION_KEY); return null; }
      return s;
    } catch (e) { return null; }
  }

  function sessionUserId() {
    var s = sessionRaw();
    return s && s.kind === 'rep' ? s.id : null;
  }

  function setSession(kind, id) {
    try {
      if (kind && id) localStorage.setItem(SESSION_KEY, JSON.stringify({ kind: kind, id: id, day: localDate() }));
      else localStorage.removeItem(SESSION_KEY);
    } catch (e) { /* ignore */ }
  }

  function currentUser(d) {
    var id = sessionUserId();
    if (!id) return null;
    var u = (d || db()).users.filter(function (x) { return x.id === id; })[0];
    return u ? clone(u) : null;
  }

  function requireUser(d) {
    var u = currentUser(d);
    if (!u) fail('unauthorized', 'لازم تسجل الدخول الأول.');
    return u;
  }

  function ownMerchants(d, repId) {
    return d.merchants.filter(function (m) { return m.repId === repId; });
  }

  /* ------------------------------------------------ حركات ورصيد التاجر */

  function movementsOf(d, merchantId) {
    return d.movements.filter(function (x) { return x.merchantId === merchantId; });
  }

  function merchantStats(d, m) {
    var mv = movementsOf(d, m.id);
    var sent = sum(mv.filter(function (x) { return x.type === 'send'; }));
    var collected = sum(mv.filter(function (x) { return x.type === 'collect'; }));
    var ret = sum(mv.filter(function (x) { return x.type === 'ret'; }));
    return {
      sent: sent,
      collected: collected,
      ret: ret,
      balance: round2(sent - collected - ret),
      movementsCount: mv.length
    };
  }

  function merchantOut(d, m) {
    var st = merchantStats(d, m);
    return {
      id: m.id, name: m.name, ownerName: m.ownerName || '', phone: m.phone || '',
      area: m.area || '', notes: m.notes || '', createdAt: m.createdAt,
      sent: st.sent, collected: st.collected, ret: st.ret, balance: st.balance,
      movementsCount: st.movementsCount
    };
  }

  function returnsTotals(d, repId) {
    var positive = 0, negative = 0, withBalance = 0;
    ownMerchants(d, repId).forEach(function (m) {
      var b = merchantStats(d, m).balance;
      if (b > 0) { positive += b; withBalance++; }
      else if (b < 0) negative += -b;
    });
    return {
      returns: round2(positive),
      overage: round2(negative),
      net: round2(positive - negative),
      merchantsWithBalance: withBalance
    };
  }

  /* ------------------------------------------------ دورة اليوم والأرصدة */

  function cashCollectedOn(d, repId, date) {
    return sum(d.movements.filter(function (x) {
      return x.repId === repId && x.type === 'collect' && x.method === 'cash' && x.date === date;
    }));
  }

  function handoversOn(d, repId, date) {
    return sum(d.handovers.filter(function (h) { return h.repId === repId && h.date === date; }));
  }

  function dayRecord(d, repId, date) {
    return d.days.filter(function (x) { return x.repId === repId && x.date === date; })[0] || null;
  }

  function openingFor(d, repId, date) {
    var rec = dayRecord(d, repId, date);
    return rec && rec.opening != null ? round2(rec.opening) : 0;
  }

  function ensureDayRecord(d, repId, date) {
    var rec = dayRecord(d, repId, date);
    if (rec) return rec;
    rec = {
      id: uid('day'), repId: repId, date: date, opening: 0, note: '',
      openedAt: new Date().toISOString(), closedAt: null, auto: false, snapshot: null
    };
    d.days.push(rec);
    return rec;
  }

  function isDayClosed(d, repId, date) {
    var rec = dayRecord(d, repId, date);
    return !!(rec && rec.closedAt) || date < localDate();
  }

  // النقدية الفعلية في اليد = افتتاحية اليوم + كاش اليوم − المسلَّم
  function cashInHandOn(d, repId, date) {
    return round2(openingFor(d, repId, date) + cashCollectedOn(d, repId, date) - handoversOn(d, repId, date));
  }

  function dayTotals(d, repId, date) {
    var mv = d.movements.filter(function (x) { return x.repId === repId && x.date === date; });
    var sends = mv.filter(function (x) { return x.type === 'send'; });
    var cols = mv.filter(function (x) { return x.type === 'collect'; });
    var rets = mv.filter(function (x) { return x.type === 'ret'; });
    var byMerchant = {};
    mv.forEach(function (x) { byMerchant[x.merchantId] = true; });
    return {
      movements: mv,
      sent: sum(sends),
      collected: sum(cols),
      ret: sum(rets),
      cash: sum(cols.filter(function (x) { return x.method === 'cash'; })),
      fawry: sum(cols.filter(function (x) { return x.method === 'fawry'; })),
      wallet: sum(cols.filter(function (x) { return x.method === 'wallet'; })),
      sendsCount: sends.length,
      collectsCount: cols.length,
      merchantsCount: Object.keys(byMerchant).length,
      returns: round2(sum(sends) - sum(cols) - sum(rets))
    };
  }

  function areaBreakdown(d, repId, date) {
    var merchants = ownMerchants(d, repId);
    var mv = d.movements.filter(function (x) { return x.repId === repId && x.date === date; });
    var me = d.users.filter(function (u) { return u.id === repId; })[0] || {};
    var myAreas = (me.areas || []).slice();

    function rowFor(areaName, list) {
      var ids = list.map(function (m) { return m.id; });
      var mine = mv.filter(function (x) { return ids.indexOf(x.merchantId) > -1; });
      return {
        area: areaName, merchants: list.length,
        count: mine.length,
        sent: sum(mine.filter(function (x) { return x.type === 'send'; })),
        collected: sum(mine.filter(function (x) { return x.type === 'collect'; })),
        balance: round2(list.reduce(function (s, m) { return s + Math.max(0, merchantStats(d, m).balance); }, 0))
      };
    }

    var out = myAreas.map(function (a) {
      return rowFor(a, merchants.filter(function (m) { return m.area === a; }));
    });
    var extra = merchants.filter(function (m) { return myAreas.indexOf(m.area) === -1; });
    if (extra.length) out.push(rowFor('مناطق تانية', extra));
    return out;
  }

  function closeDayInternal(d, rep, date, handoverAmount, auto, note) {
    var rec = ensureDayRecord(d, rep.id, date);
    var opening = openingFor(d, rep.id, date);
    var cash = cashCollectedOn(d, rep.id, date);
    var handedBefore = handoversOn(d, rep.id, date);
    var available = round2(opening + cash - handedBefore);
    var amount = round2(Math.min(Math.max(0, num(handoverAmount)), available));

    if (amount > 0) {
      d.handovers.push({
        id: uid('h'), clientId: uuid(), repId: rep.id, amount: amount, date: date,
        note: note || (auto ? 'تسليم تلقائي — إقفال اليوم' : 'تسليم عند قفل اليوم'),
        createdAt: new Date().toISOString(), dayClose: true
      });
    }

    var t = dayTotals(d, rep.id, date);
    var totals = returnsTotals(d, rep.id);
    var snap = {
      date: date,
      opening: opening,
      sent: t.sent,
      collected: t.collected,
      cash: t.cash,
      fawry: t.fawry,
      wallet: t.wallet,
      count: t.collectsCount,
      sendsCount: t.sendsCount,
      merchantsCount: t.merchantsCount,
      returns: t.returns,
      handed: round2(handedBefore + amount),
      closingCash: round2(available - amount),
      balanceTotal: totals.returns,
      overage: totals.overage,
      byArea: areaBreakdown(d, rep.id, date),
      closedAt: new Date().toISOString(),
      auto: !!auto
    };

    rec.closedAt = snap.closedAt;
    rec.auto = !!auto;
    rec.snapshot = snap;
    return clone(rec);
  }

  // إقفال تلقائي: أي يوم قديم عليه حركة واتنسي قفله، بيتقفل أول ما التطبيق يفتح
  function ensureAutoClose(d) {
    var me = currentUser(d);
    if (!me) return false;
    var today = localDate();
    var dates = d.movements.filter(function (x) { return x.repId === me.id && x.date < today; }).map(function (x) { return x.date; })
      .concat(d.handovers.filter(function (h) { return h.repId === me.id && h.date < today; }).map(function (h) { return h.date; }));
    var closed = d.days.filter(function (x) { return x.repId === me.id && x.closedAt; }).map(function (x) { return x.date; });
    var pending = dates.filter(function (dt, i, arr) { return closed.indexOf(dt) === -1 && arr.indexOf(dt) === i; }).sort();
    if (!pending.length) return false;
    pending.forEach(function (dt) {
      var rep = d.users.filter(function (u) { return u.id === me.id; })[0];
      closeDayInternal(d, rep, dt, 0, true, '');
    });
    writeDb(d);
    return true;
  }

  /* ----------------------------------------------------- بيانات تجريبية */

  /* ------------------------------------------------------------- الـ API */

  var API = {

    /* --- الحساب والجلسة --- */

    signup: function (payload) {
      return wait(80).then(function () {
        var d = db();
        var codeStr = String(payload.code || '').trim().toUpperCase();
        if (!codeStr) fail('code_required', 'لازم كود التفعيل اللي اداهالك صاحب الحساب.');
        var code = d.codes.filter(function (c) { return c.code === codeStr; })[0];
        if (!code) fail('code_invalid', 'كود التفعيل مش موجود.');
        if (code.revokedAt) fail('code_revoked', 'الكود ده اتلغى.');
        if (code.usedAt) fail('code_used', 'الكود ده استُخدم قبل كده.');
        if (code.expiresAt && code.expiresAt < new Date().toISOString()) fail('code_expired', 'صلاحية الكود خلصت — اطلب كود جديد.');
        var name = String(payload.name || '').trim();
        var username = String(payload.username || '').trim().toLowerCase();
        var phone = digits(payload.phone);
        var password = String(payload.password || '');
        var areas = (Array.isArray(payload.areas) ? payload.areas : String(payload.areas || payload.area || '').split(','))
          .map(function (a) { return String(a || '').trim(); })
          .filter(function (a, i, arr) { return a && arr.indexOf(a) === i; });

        if (name.length < 3) fail('invalid', 'اكتب اسمك بالكامل.');
        if (!/^[a-z0-9._-]{3,20}$/.test(username)) fail('invalid', 'اسم المستخدم 3–20 حرف إنجليزي أو أرقام (ونقطة أو شرطة).');
        if (phone.length !== 11) fail('invalid', 'رقم الموبايل لازم 11 رقم.');
        if (password.length < 6) fail('invalid', 'كلمة السر 6 حروف على الأقل.');
        if (!areas.length) fail('invalid', 'ضيف منطقة واحدة على الأقل.');
        if (d.users.some(function (u) { return u.username === username; })) {
          fail('duplicate', 'اسم المستخدم ده محجوز على الجهاز.');
        }
        if (d.users.some(function (u) { return digits(u.phone) === phone; })) {
          fail('duplicate', 'فيه حساب بالرقم ده على الجهاز.');
        }

        var salt = randomSalt();
        var recCode = newRecoveryCode();
        var recSalt = randomSalt();
        var user = {
          id: uid('u'), name: name, username: username, phone: phone, areas: areas,
          salt: salt, iterations: PBKDF2_ITERATIONS, passHash: null,
          recSalt: recSalt, recHash: null,
          createdAt: localDate(), isDemo: false
        };
        d.users.push(user);
        return hashSecret(password, salt, PBKDF2_ITERATIONS).then(function (h) {
          user.passHash = h;
          return hashSecret(recCode, recSalt, 60000);
        }).then(function (rh) {
          user.recHash = rh;
          code.usedAt = new Date().toISOString();
          code.usedBy = user.id;
          code.usedByName = user.name;
          writeDb(d);
          setSession('rep', user.id);
          var out = clone(user);
          delete out.passHash; delete out.salt; delete out.recHash; delete out.recSalt;
          out.recoveryCode = recCode;
          return out;
        });
      });
    },

    login: function (username, password) {
      return wait(120).then(function () {
        var d = db();
        var uname = String(username || '').trim().toLowerCase();
        var u = d.users.filter(function (x) { return x.username === uname; })[0];
        if (!u) fail('not_found', 'مفيش حساب باسم المستخدم ده على الجهاز.');
        return hashSecret(password, u.salt, u.iterations).then(function (h) {
          if (!sameSecret(h, u.passHash)) fail('bad_password', 'كلمة السر غلط.');
          setSession('rep', u.id);
          var out = clone(u);
          delete out.passHash; delete out.salt; delete out.recHash; delete out.recSalt;
          return out;
        });
      });
    },

    recover: function (payload) {
      return wait(150).then(function () {
        var d = db();
        var uname = String(payload.username || '').trim().toLowerCase();
        var u = d.users.filter(function (x) { return x.username === uname; })[0];
        if (!u) fail('not_found', 'مفيش حساب باسم المستخدم ده.');
        if (!u.recHash) fail('unsupported', 'الحساب ده مش مفعّل عليه رمز استرجاع.');
        var code = String(payload.code || '').trim().toUpperCase();
        var password = String(payload.password || '');
        if (password.length < 6) fail('invalid', 'كلمة السر الجديدة 6 حروف على الأقل.');
        return hashSecret(code, u.recSalt, 60000).then(function (h) {
          if (!sameSecret(h, u.recHash)) fail('bad_code', 'رمز الاسترجاع غلط.');
          var salt = randomSalt();
          u.salt = salt;
          u.iterations = PBKDF2_ITERATIONS;
          return hashSecret(password, salt, PBKDF2_ITERATIONS).then(function (nh) {
            u.passHash = nh;
            writeDb(d);
            return true;
          });
        });
      });
    },

    changePassword: function (payload) {
      return wait(150).then(function () {
        var d = db();
        var me = requireUser(d);
        var u = d.users.filter(function (x) { return x.id === me.id; })[0];
        if (String(payload.password || '').length < 6) fail('invalid', 'كلمة السر الجديدة 6 حروف على الأقل.');
        return hashSecret(String(payload.current || ''), u.salt, u.iterations).then(function (h) {
          if (!sameSecret(h, u.passHash)) fail('bad_password', 'كلمة السر الحالية غلط.');
          var salt = randomSalt();
          return hashSecret(String(payload.password), salt, PBKDF2_ITERATIONS).then(function (nh) {
            u.salt = salt;
            u.passHash = nh;
            u.iterations = PBKDF2_ITERATIONS;
            writeDb(d);
            return true;
          });
        });
      });
    },

    demoLogin: function () {
      return wait(80).then(function () {
        var d = db();
        var u = d.users.filter(function (x) { return x.isDemo; })[0];
        if (!u) {
          var seed = global.MO_AMIN_SEED || [];
          var seedAreas = Array.isArray(seed) ? seed : (seed.areas || []);
          u = {
            id: 'u_demo', name: 'محمد أمين', username: 'demo', phone: '01000000001',
            areas: seedAreas.map(function (a) { return a.name; }),
            salt: randomSalt(), iterations: PBKDF2_ITERATIONS, passHash: null,
            recSalt: randomSalt(), recHash: null,
            createdAt: addDays(localDate(), -60), isDemo: true
          };
          d.users.push(u);
          var n = 0;
          seedAreas.forEach(function (area) {
            (area.merchants || []).forEach(function (name) {
              n++;
              d.merchants.push({
                id: 'm_' + pad(n), repId: u.id, name: name, ownerName: '', phone: '',
                area: area.name, notes: '', createdAt: addDays(localDate(), -60)
              });
            });
          });
          writeDb(d);
        }
        setSession('rep', u.id);
        var out = clone(u);
        delete out.passHash; delete out.salt; delete out.recHash; delete out.recSalt;
        return out;
      });
    },

    logout: function () {
      return wait(50).then(function () { setSession(null); return true; });
    },

    signOut: function () {
      return wait(40).then(function () { setSession(null); return true; });
    },

    currentUser: function () {
      return wait(40).then(function () {
        var d = db();
        var u = currentUser(d);
        if (u) ensureAutoClose(d);
        return u;
      });
    },

    updateProfile: function (payload) {
      return wait(200).then(function () {
        var d = db();
        var me = requireUser(d);
        var u = d.users.filter(function (x) { return x.id === me.id; })[0];
        if (payload.name) u.name = String(payload.name).trim();
        if (payload.areas) {
          var areas = payload.areas.map(function (a) { return String(a || '').trim(); })
            .filter(function (a, i, arr) { return a && arr.indexOf(a) === i; });
          if (!areas.length) fail('invalid', 'لازم منطقة واحدة على الأقل.');
          u.areas = areas;
        }
        writeDb(d);
        var out = clone(u);
        delete out.passHash; delete out.salt; delete out.recHash; delete out.recSalt;
        return out;
      });
    },

    /* --- المالك وأكواد التفعيل --- */

    ownerExists: function () {
      return wait(30).then(function () { return !!db().owner; });
    },

    ownerCurrent: function () {
      return wait(30).then(function () {
        var s = sessionRaw();
        if (!s || s.kind !== 'owner') return null;
        var o = db().owner;
        return o && o.id === s.id ? { id: o.id, name: o.name, username: o.username } : null;
      });
    },

    createOwner: function (payload) {
      return wait(150).then(function () {
        var d = db();
        if (d.owner) fail('exists', 'فيه حساب مالك على الجهاز بالفعل.');
        var name = String(payload.name || '').trim();
        var username = String(payload.username || '').trim().toLowerCase();
        var password = String(payload.password || '');
        if (name.length < 3) fail('invalid', 'اكتب اسمك بالكامل.');
        if (!/^[a-z0-9._-]{3,20}$/.test(username)) fail('invalid', 'اسم المستخدم 3–20 حرف إنجليزي أو أرقام.');
        if (password.length < 6) fail('invalid', 'كلمة السر 6 حروف على الأقل.');
        var salt = randomSalt();
        var owner = { id: uid('o'), name: name, username: username, salt: salt, iterations: PBKDF2_ITERATIONS, passHash: null, createdAt: localDate() };
        return hashSecret(password, salt, PBKDF2_ITERATIONS).then(function (h) {
          owner.passHash = h;
          d.owner = owner;
          writeDb(d);
          setSession('owner', owner.id);
          return { id: owner.id, name: owner.name, username: owner.username };
        });
      });
    },

    ownerLogin: function (username, password) {
      return wait(140).then(function () {
        var d = db();
        var o = d.owner;
        if (!o) fail('not_found', 'مفيش حساب مالك على الجهاز.');
        if (String(username || '').trim().toLowerCase() !== o.username) fail('not_found', 'بيانات المالك غلط.');
        return hashSecret(String(password || ''), o.salt, o.iterations).then(function (h) {
          if (!sameSecret(h, o.passHash)) fail('bad_password', 'كلمة السر غلط.');
          setSession('owner', o.id);
          return { id: o.id, name: o.name, username: o.username };
        });
      });
    },

    generateCode: function (payload) {
      payload = payload || {};
      return wait(120).then(function () {
        var d = db();
        if (!d.owner) fail('not_found', 'مفيش حساب مالك.');
        var days = Number(payload.days || 7);
        if (!(days >= 1 && days <= 90)) days = 7;
        var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        var bytes = new Uint8Array(8);
        crypto.getRandomValues(bytes);
        var raw = '';
        for (var i = 0; i < bytes.length; i++) raw += alphabet[bytes[i] % alphabet.length];
        var code = raw.slice(0, 4) + '-' + raw.slice(4);
        var rec = {
          id: uid('ac'), code: code, createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + days * 24 * 3600 * 1000).toISOString(),
          usedAt: null, usedBy: null, usedByName: null, revokedAt: null
        };
        d.codes.push(rec);
        writeDb(d);
        return clone(rec);
      });
    },

    listCodes: function () {
      return wait(60).then(function () {
        var d = db();
        var now = new Date().toISOString();
        return d.codes.slice().sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; })
          .map(function (c) {
            var state = c.revokedAt ? 'revoked' : (c.usedAt ? 'used' : (c.expiresAt < now ? 'expired' : 'unused'));
            return {
              id: c.id, code: c.code, createdAt: c.createdAt, expiresAt: c.expiresAt,
              usedAt: c.usedAt, usedByName: c.usedByName, revokedAt: c.revokedAt, state: state
            };
          });
      });
    },

    revokeCode: function (id) {
      return wait(100).then(function () {
        var d = db();
        var c = d.codes.filter(function (x) { return x.id === id; })[0];
        if (!c) fail('not_found', 'الكود مش موجود.');
        if (c.usedAt) fail('used', 'الكود ده مستخدم بالفعل — مش ممكن يتلغى.');
        c.revokedAt = new Date().toISOString();
        writeDb(d);
        return true;
      });
    },

    listReps: function () {
      return wait(80).then(function () {
        var d = db();
        return d.users.filter(function (u) { return !u.isDemo; }).map(function (u) {
          var code = d.codes.filter(function (c) { return c.usedBy === u.id; })[0];
          return {
            id: u.id, name: u.name, username: u.username, phone: u.phone,
            areas: u.areas || [], createdAt: u.createdAt,
            code: code ? code.code : null,
            merchants: d.merchants.filter(function (m) { return m.repId === u.id; }).length
          };
        }).sort(function (a, b) { return a.createdAt < b.createdAt ? 1 : -1; });
      });
    },

    /* --- التجار --- */

    listMerchants: function (opts) {
      opts = opts || {};
      return wait(90).then(function () {
        var d = db();
        var me = requireUser(d);
        var list = ownMerchants(d, me.id).slice();
        if (opts.area) list = list.filter(function (m) { return m.area === opts.area; });
        if (opts.search) {
          var q = String(opts.search).trim();
          list = list.filter(function (m) {
            return (m.name + ' ' + (m.ownerName || '') + ' ' + m.phone).indexOf(q) > -1;
          });
        }
        var out = list.map(function (m) { return merchantOut(d, m); });
        out.sort(function (a, b) { return b.balance - a.balance; });
        return out;
      });
    },

    getMerchant: function (id) {
      return wait(70).then(function () {
        var d = db();
        var me = requireUser(d);
        var m = ownMerchants(d, me.id).filter(function (x) { return x.id === id; })[0];
        if (!m) fail('not_found', 'التاجر مش موجود في قائمتك.');
        var out = merchantOut(d, m);
        var running = 0;
        out.movements = movementsOf(d, m.id)
          .sort(function (a, b) { return (a.date + a.createdAt) > (b.date + b.createdAt) ? 1 : -1; })
          .map(function (x) {
            running = round2(running + (x.type === 'send' ? x.amount : -x.amount));
            return {
              id: x.id, type: x.type, amount: x.amount, method: x.method,
              date: x.date, createdAt: x.createdAt, note: x.note, receipt: x.receipt,
              runningBalance: running
            };
          });
        return out;
      });
    },

    saveMerchant: function (payload) {
      return wait(260).then(function () {
        var d = db();
        var me = requireUser(d);
        var name = String(payload.name || '').trim();
        var phone = digits(payload.phone);
        if (name.length < 2) fail('invalid', 'اكتب اسم المحل.');
        if (phone && phone.length !== 11) fail('invalid', 'رقم الموبايل لازم 11 رقم.');
        var opening = round2(num(payload.openingBalance));
        if (opening < 0) fail('invalid', 'الرصيد الافتتاحي مش ممكن يكون بالسالب.');

        var m;
        if (payload.id) {
          m = ownMerchants(d, me.id).filter(function (x) { return x.id === payload.id; })[0];
          if (!m) fail('not_found', 'التاجر مش موجود.');
        } else {
          m = { id: uid('m'), repId: me.id, createdAt: localDate() };
          d.merchants.push(m);
        }
        m.name = name;
        m.ownerName = String(payload.ownerName || '').trim();
        m.phone = phone;
        m.area = String(payload.area || (me.areas && me.areas[0]) || '').trim();
        m.notes = String(payload.notes || '').trim();

        if (m.area && me.areas.indexOf(m.area) === -1) {
          var u = d.users.filter(function (x) { return x.id === me.id; })[0];
          u.areas = (u.areas || []).concat([m.area]);
        }

        // رصيد افتتاحي للتاجر الجديد = حركة «إرسال»
        if (!payload.id && opening > 0) {
          d.movements.push({
            id: uid('mv'), clientId: uuid(), repId: me.id, merchantId: m.id,
            type: 'send', amount: opening, method: 'cash', date: localDate(),
            note: 'رصيد افتتاحي', receipt: null, createdAt: new Date().toISOString()
          });
        }

        markPending(m);
        writeDb(d);
        return merchantOut(d, m);
      });
    },

    /* --- الحركات (إرسال / تحصيل) --- */

    createMovement: function (payload) {
      return wait(420).then(function () {
        var d = db();
        var me = requireUser(d);
        var m = ownMerchants(d, me.id).filter(function (x) { return x.id === payload.merchantId; })[0];
        if (!m) fail('not_found', 'التاجر مش موجود في قائمتك.');

        var type = payload.type;
        if (['send', 'collect', 'ret'].indexOf(type) === -1) fail('invalid', 'نوع الحركة غلط.');
        var method = type === 'ret' ? 'goods' : payload.method;
        var allowed = type === 'send' ? SEND_METHODS : (type === 'collect' ? COLLECT_METHODS : RET_METHODS);
        if (allowed.indexOf(method) === -1) fail('invalid', 'اختار طريقة صحيحة.');

        var amount = round2(num(payload.amount));
        if (!(amount > 0)) fail('invalid', type === 'send' ? 'اكتب المبلغ اللي بعتّه.' : 'اكتب المبلغ اللي حصّلته.');

        // حارس التحصيل الزايد: ممنوع إلا بتأكيد صريح
        if (type === 'collect') {
          var bal = merchantStats(d, m).balance;
          if (bal >= 0 && amount > bal && !payload.confirmOverage) {
            var err = new Error('المبلغ أكبر من رصيد التاجر بـ ' + round2(amount - bal) +
              ' ج.م. راجع الرقم، ولو التحصيل الزايد صح أكّده.');
            err.code = 'overage';
            err.detail = { balance: bal, overage: round2(amount - bal) };
            throw err;
          }
        }

        var today = localDate();
        var date = payload.date || today;
        if (date > today) fail('invalid', 'التاريخ في المستقبل.');
        if (date < today) fail('locked', 'الأيام اللي فاتت مقفولة — سجّل الحركة بتاريخ النهاردة.');
        if (isDayClosed(d, me.id, date)) fail('locked', 'قفلت يوم النهاردة — افتحه الأول لو محتاج تسجل حركة جديدة.');

        var clientId = payload.clientId || uuid();
        var existing = d.movements.filter(function (x) { return x.clientId === clientId; })[0];
        if (existing) return { duplicate: true, movement: clone(existing), merchant: merchantStats(d, m) };

        var mv = {
          id: uid('mv'), clientId: clientId, repId: me.id, merchantId: m.id,
          type: type, amount: amount, method: method, date: date,
          note: String(payload.note || '').trim(),
          receipt: type === 'collect' ? (payload.receipt || null) : null,
          createdAt: new Date().toISOString()
        };
        d.movements.push(mv);
        markPending(mv);
        writeDb(d);
        return { duplicate: false, movement: clone(mv), merchant: merchantStats(d, m), offline: !isOnline() };
      });
    },

    listMovements: function (opts) {
      opts = opts || {};
      return wait(90).then(function () {
        var d = db();
        var me = requireUser(d);
        var list = d.movements.filter(function (x) { return x.repId === me.id; });
        if (opts.merchantId) list = list.filter(function (x) { return x.merchantId === opts.merchantId; });
        if (opts.type) list = list.filter(function (x) { return x.type === opts.type; });
        if (opts.from) list = list.filter(function (x) { return x.date >= opts.from; });
        if (opts.to) list = list.filter(function (x) { return x.date <= opts.to; });
        list.sort(function (a, b) { return (b.date + b.createdAt) > (a.date + a.createdAt) ? 1 : -1; });
        return list.map(function (x) {
          var m = d.merchants.filter(function (y) { return y.id === x.merchantId; })[0];
          return {
            id: x.id, type: x.type, amount: x.amount, method: x.method, date: x.date,
            note: x.note, receipt: !!x.receipt,
            merchantId: x.merchantId, merchantName: m ? m.name : '—'
          };
        });
      });
    },

    /* --- كشف اليوم --- */

    daySheet: function (date) {
      return wait(120).then(function () {
        var d = db();
        var me = requireUser(d);
        ensureAutoClose(d);
        date = date || localDate();
        var t = dayTotals(d, me.id, date);
        var totals = returnsTotals(d, me.id);
        var opening = openingFor(d, me.id, date);
        var handed = handoversOn(d, me.id, date);
        var rec = dayRecord(d, me.id, date);
        var today = localDate();
        var isClosed = (rec && rec.closedAt) ? true : date < today;

        return {
          date: date,
          rep: { id: me.id, name: me.name, areas: me.areas, phone: me.phone },
          byArea: areaBreakdown(d, me.id, date),
          opening: opening,
          hasOpening: !!(rec && rec.openedAt),
          sent: t.sent,
          collected: t.collected,
          cash: t.cash,
          fawry: t.fawry,
          wallet: t.wallet,
          returns: t.returns,
          count: t.collectsCount,
          sendsCount: t.sendsCount,
          movementsCount: t.movements.length,
          merchantsCount: t.merchantsCount,
          cashInHand: round2(opening + t.cash - handed),
          handedAll: handed,
          balanceTotal: totals.returns,
          overage: totals.overage,
          netBalance: totals.net,
          merchantsWithBalance: totals.merchantsWithBalance,
          closed: isClosed,
          closedAt: rec ? rec.closedAt : null,
          closedAuto: rec ? !!rec.auto : false,
          canClose: !isClosed && date === today,
          canReopen: !!(rec && rec.closedAt) && !rec.auto && date === today,
          snapshot: rec ? rec.snapshot : null,
          movements: t.movements
            .sort(function (a, b) { return b.createdAt > a.createdAt ? 1 : -1; })
            .map(function (x) {
              var m = d.merchants.filter(function (y) { return y.id === x.merchantId; })[0];
              return {
                id: x.id, type: x.type, amount: x.amount, method: x.method,
                note: x.note, createdAt: x.createdAt, receipt: !!x.receipt,
                merchantName: m ? m.name : '—'
              };
            }),
          handovers: d.handovers.filter(function (h) { return h.repId === me.id; })
            .sort(function (a, b) { return b.createdAt > a.createdAt ? 1 : -1; })
            .map(function (h) {
              return { id: h.id, amount: h.amount, date: h.date, note: h.note, createdAt: h.createdAt };
            })
        };
      });
    },

    /* --- كشف نهاية اليوم --- */

    report: function (date) {
      return wait(140).then(function () {
        var d = db();
        var me = requireUser(d);
        ensureAutoClose(d);
        date = date || localDate();
        var rec = dayRecord(d, me.id, date);
        var mv = d.movements.filter(function (x) { return x.repId === me.id && x.date === date; });
        var merchants = ownMerchants(d, me.id);

        var byMerchant = {};
        mv.forEach(function (x) {
          var row = byMerchant[x.merchantId];
          if (!row) row = byMerchant[x.merchantId] = { sent: 0, collected: 0, ret: 0, methods: [], notes: [] };
          if (x.type === 'send') row.sent = round2(row.sent + x.amount);
          else if (x.type === 'collect') row.collected = round2(row.collected + x.amount);
          else row.ret = round2((row.ret || 0) + x.amount);
          if (row.methods.indexOf(x.method) === -1) row.methods.push(x.method);
          if (x.note) row.notes.push(x.note);
        });

        var rows = merchants.map(function (m) {
          var act = byMerchant[m.id];
          if (!act) return null;
          var st = merchantStats(d, m);
          return {
            merchantId: m.id, merchantName: m.name, ownerName: m.ownerName || '',
            area: m.area || '', phone: m.phone || '',
            sentToday: act.sent, collectedToday: act.collected, retToday: act.ret || 0,
            returnsToday: round2(act.sent - act.collected - (act.ret || 0)),
            sent: st.sent, collected: st.collected, balance: st.balance,
            methods: act.methods, note: act.notes.join(' — ')
          };
        }).filter(Boolean).sort(function (a, b) {
          if (b.collectedToday !== a.collectedToday) return b.collectedToday - a.collectedToday;
          return b.sentToday - a.sentToday;
        });

        var t = dayTotals(d, me.id, date);
        var totals = returnsTotals(d, me.id);
        var opening = openingFor(d, me.id, date);
        var handed = handoversOn(d, me.id, date);

        var areasCovered = [];
        rows.forEach(function (r) {
          if (r.area && areasCovered.indexOf(r.area) === -1) areasCovered.push(r.area);
        });
        var visited = {};
        mv.forEach(function (x) { visited[x.merchantId] = true; });
        var notVisited = merchants.filter(function (m) {
          return !visited[m.id] && merchantStats(d, m).balance > 0;
        });

        return {
          date: date,
          rep: { name: me.name, phone: me.phone, areas: me.areas },
          areasCovered: areasCovered,
          opening: opening,
          hasOpening: !!(rec && rec.openedAt),
          sent: t.sent,
          collected: t.collected,
          cash: t.cash, wallet: t.wallet, fawry: t.fawry,
          returnsToday: t.returns,
          retToday: t.ret,
          merchantsCount: t.merchantsCount,
          transactionsCount: t.movements.length,
          collectsCount: t.collectsCount,
          sendsCount: t.sendsCount,
          handed: handed,
          expectedInHand: round2(opening + t.cash - handed),
          balanceTotal: totals.returns,
          overage: totals.overage,
          netBalance: totals.net,
          rows: rows,
          sentTotal: round2(rows.reduce(function (s, r) { return s + r.sentToday; }, 0)),
          collectedTotal: round2(rows.reduce(function (s, r) { return s + r.collectedToday; }, 0)),
          returnsTotal: round2(rows.reduce(function (s, r) { return s + Math.max(0, r.returnsToday); }, 0)),
          overageTotal: round2(rows.reduce(function (s, r) { return s + Math.max(0, -r.returnsToday); }, 0)),
          notVisitedCount: notVisited.length,
          notVisited: notVisited.map(function (m) { return m.name; }),
          note: rec && rec.note ? rec.note : '',
          closed: isDayClosed(d, me.id, date),
          closedAt: rec ? rec.closedAt : null,
          closedAuto: rec ? !!rec.auto : false
        };
      });
    },

    setDayNote: function (date, note) {
      return wait(180).then(function () {
        var d = db();
        var me = requireUser(d);
        date = date || localDate();
        if (date !== localDate()) fail('locked', 'ملاحظات اليوم بتتكتب في يومها بس.');
        if (isDayClosed(d, me.id, date)) fail('locked', 'اليوم مقفول — افتحه الأول لو محتاج تعدّل الملاحظات.');
        var rec = ensureDayRecord(d, me.id, date);
        rec.note = String(note || '').trim();
        writeDb(d);
        return clone(rec);
      });
    },

    listDays: function () {
      return wait(90).then(function () {
        var d = db();
        var me = requireUser(d);
        return d.days.filter(function (x) { return x.repId === me.id; })
          .sort(function (a, b) { return a.date < b.date ? 1 : -1; })
          .map(function (x) {
            var t = dayTotals(d, me.id, x.date);
            return {
              date: x.date, opening: x.opening, note: x.note || '',
              closedAt: x.closedAt, auto: !!x.auto,
              collected: x.snapshot ? x.snapshot.collected : t.collected,
              sent: x.snapshot ? x.snapshot.sent : t.sent,
              closingCash: x.snapshot ? x.snapshot.closingCash : null
            };
          });
      });
    },

    /* --- تسليم النقدية --- */

    createHandover: function (payload) {
      return wait(300).then(function () {
        var d = db();
        var me = requireUser(d);
        var amount = round2(num(payload.amount));
        if (!(amount > 0)) fail('invalid', 'اكتب المبلغ اللي سلّمته.');

        var today = localDate();
        var inHand = cashInHandOn(d, me.id, today);
        if (amount > inHand) fail('invalid', 'المبلغ أكبر من النقدية اللي في يدك (' + inHand + ' ج.م).');

        var clientId = payload.clientId || uuid();
        var existing = d.handovers.filter(function (h) { return h.clientId === clientId; })[0];
        if (existing) return { duplicate: true, handover: clone(existing) };

        if (isDayClosed(d, me.id, today)) fail('locked', 'قفلت يوم النهاردة — افتحه الأول لو محتاج تسجل تسليم جديد.');

        var h = {
          id: uid('h'), clientId: clientId, repId: me.id, amount: amount,
          date: today, note: String(payload.note || '').trim(),
          createdAt: new Date().toISOString()
        };
        d.handovers.push(h);
        markPending(h);
        writeDb(d);
        return { duplicate: false, handover: clone(h), cashInHand: cashInHandOn(d, me.id, today) };
      });
    },

    /* --- قفل وفتح اليوم --- */

    closeDay: function (payload) {
      payload = payload || {};
      return wait(340).then(function () {
        var d = db();
        var me = requireUser(d);
        var today = localDate();
        var date = payload.date || today;
        if (date > today) fail('invalid', 'مش ممكن تقفل يوم لسه ما جاش.');
        if (date < today) fail('locked', 'اليوم ده مقفول خلاص.');
        var rec0 = dayRecord(d, me.id, date);
        if (rec0 && rec0.closedAt) fail('locked', 'اليوم ده مقفول بالفعل.');

        var available = cashInHandOn(d, me.id, date);
        var amount = payload.handoverAmount === '' || payload.handoverAmount == null
          ? available : round2(num(payload.handoverAmount));
        if (amount < 0) fail('invalid', 'المبلغ غلط.');
        if (amount > available) fail('invalid', 'مش ممكن تسلّم أكتر من اللي في يدك (' + available + ' ج.م).');

        var rep = d.users.filter(function (u) { return u.id === me.id; })[0];
        var rec = closeDayInternal(d, rep, date, amount, false, payload.note);
        writeDb(d);
        return rec;
      });
    },

    reopenDay: function (date) {
      return wait(200).then(function () {
        var d = db();
        var me = requireUser(d);
        var today = localDate();
        date = date || today;
        if (date !== today) fail('locked', 'الأيام اللي فاتت مقفولة نهائيًا — مش ممكن تفتحها.');
        var rec = dayRecord(d, me.id, date);
        if (!rec || !rec.closedAt) fail('not_found', 'اليوم مفتوح أصلًا.');
        if (rec.auto) fail('locked', 'اليوم ده اتقفل تلقائيًا ومش ممكن يتفتح.');
        rec.closedAt = null;
        rec.snapshot = null;
        rec.auto = false;
        writeDb(d);
        return true;
      });
    },

    setOpening: function (payload) {
      payload = payload || {};
      return wait(260).then(function () {
        var d = db();
        var me = requireUser(d);
        var today = localDate();
        var date = payload.date || today;
        if (date !== today) fail('locked', 'افتتاحية اليوم بتتكتب في يومها بس.');
        if (isDayClosed(d, me.id, date)) fail('locked', 'اليوم مقفول — افتحه الأول لو محتاج تعدّل الافتتاحية.');
        var opening = round2(num(payload.opening));
        if (opening < 0) fail('invalid', 'الافتتاحية مش ممكن تكون بالسالب.');
        var rec = ensureDayRecord(d, me.id, date);
        rec.opening = opening;
        rec.openedAt = new Date().toISOString();
        writeDb(d);
        return clone(rec);
      });
    },

    /* --- استيراد تجار من ملف قديم --- */

    importMerchants: function (payload) {
      return wait(420).then(function () {
        var d = db();
        var me = requireUser(d);
        var items = payload.items || [];
        var result = { created: 0, updated: 0, skipped: 0, errors: [] };
        var defaultArea = (me.areas && me.areas[0]) || '';

        items.forEach(function (it, i) {
          var name = String(it.name || '').trim();
          if (name.length < 2) {
            result.errors.push('صف ' + (i + 1) + ': اسم المحل ناقص');
            result.skipped++;
            return;
          }
          var phone = digits(it.phone);
          if (phone && phone.length !== 11) phone = '';

          var existing = ownMerchants(d, me.id).filter(function (m) {
            if (phone && digits(m.phone) === phone) return true;
            return !phone && m.name.trim() === name;
          })[0];

          if (existing) {
            if (it.mode === 'update') {
              existing.name = name;
              existing.ownerName = String(it.ownerName || existing.ownerName || '').trim();
              if (phone) existing.phone = phone;
              existing.area = String(it.area || existing.area || defaultArea).trim();
              result.updated++;
            } else {
              result.skipped++;
            }
            return;
          }

          var m = {
            id: uid('m'), repId: me.id, createdAt: localDate(),
            name: name,
            ownerName: String(it.ownerName || '').trim(),
            phone: phone,
            area: String(it.area || defaultArea).trim(),
            notes: String(it.notes || '').trim()
          };
          d.merchants.push(m);
          markPending(m);

          var opening = round2(num(it.balance));
          if (opening > 0) {
            d.movements.push({
              id: uid('mv'), clientId: uuid(), repId: me.id, merchantId: m.id,
              type: 'send', amount: opening, method: 'cash', date: localDate(),
              note: 'رصيد افتتاحي (استيراد)', receipt: null, createdAt: new Date().toISOString()
            });
          }

          if (m.area && me.areas.indexOf(m.area) === -1) {
            var u = d.users.filter(function (x) { return x.id === me.id; })[0];
            u.areas = (u.areas || []).concat([m.area]);
            me.areas = u.areas;
          }
          result.created++;
        });

        writeDb(d);
        return result;
      });
    },

    /* --- السجل: بحث وفلترة على كل الحركات --- */

    history: function (opts) {
      opts = opts || {};
      return wait(110).then(function () {
        var d = db();
        var me = requireUser(d);
        var merchants = ownMerchants(d, me.id);
        var byId = {};
        merchants.forEach(function (m) { byId[m.id] = m; });

        var list = d.movements.filter(function (x) { return x.repId === me.id; });
        if (opts.from) list = list.filter(function (x) { return x.date >= opts.from; });
        if (opts.to) list = list.filter(function (x) { return x.date <= opts.to; });
        if (opts.type) list = list.filter(function (x) { return x.type === opts.type; });
        if (opts.merchantId) list = list.filter(function (x) { return x.merchantId === opts.merchantId; });
        if (opts.area) list = list.filter(function (x) { var m = byId[x.merchantId]; return m && m.area === opts.area; });
        if (opts.search) {
          var q = String(opts.search).trim();
          list = list.filter(function (x) {
            var m = byId[x.merchantId];
            if (!m) return false;
            return (m.name + ' ' + (m.ownerName || '') + ' ' + m.phone + ' ' + (x.note || '')).indexOf(q) > -1;
          });
        }
        list.sort(function (a, b) { return (b.date + b.createdAt) > (a.date + a.createdAt) ? 1 : -1; });

        var rows = list.map(function (x) {
          var m = byId[x.merchantId] || { name: '—', area: '' };
          return {
            id: x.id, type: x.type, amount: x.amount, method: x.method, date: x.date,
            createdAt: x.createdAt, note: x.note, receipt: !!x.receipt,
            merchantId: x.merchantId, merchantName: m.name, area: m.area || ''
          };
        });

        return {
          rows: rows,
          count: rows.length,
          sent: sum(rows.filter(function (r) { return r.type === 'send'; })),
          collected: sum(rows.filter(function (r) { return r.type === 'collect'; })),
          cash: sum(rows.filter(function (r) { return r.type === 'collect' && r.method === 'cash'; })),
          merchants: merchants.map(function (m) { return { id: m.id, name: m.name, area: m.area }; })
        };
      });
    },

    /* --- طابور المزامنة --- */

    outbox: function () {
      return wait(30).then(function () { return outboxState(db()); });
    },

    // لما النت يرجع: بنثبّت اللي اتسجل وقت الانقطاع. لما الباك اند يتوصل،
    // هنا بالظبط بيتم رفع الحركات للسيرفر قبل ما العلامة تتشال.
    sync: function () {
      return wait(180).then(function () {
        var d = db();
        var n = 0;
        d.movements.forEach(function (x) { if (x.pendingSync) { delete x.pendingSync; n++; } });
        d.merchants.forEach(function (x) { if (x.pendingSync) { delete x.pendingSync; n++; } });
        d.handovers.forEach(function (x) { if (x.pendingSync) { delete x.pendingSync; n++; } });
        if (n) writeDb(d);
        return { synced: n, online: isOnline() };
      });
    },

    isOnline: function () { return isOnline(); },

    /* --- نسخة احتياطية --- */

    exportJson: function () {
      return wait(120).then(function () {
        var d = db();
        var me = requireUser(d);
        return {
          app: 'tahseel', version: VERSION, exportedAt: new Date().toISOString(),
          rep: me,
          merchants: ownMerchants(d, me.id),
          movements: d.movements.filter(function (x) { return x.repId === me.id; }),
          handovers: d.handovers.filter(function (h) { return h.repId === me.id; }),
          days: d.days.filter(function (x) { return x.repId === me.id; })
        };
      });
    },

    resetAll: function () {
      return wait(150).then(function () {
        try { localStorage.removeItem(DB_KEY); localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
        return true;
      });
    },

    today: function () { return localDate(); },
    addDays: function (d, n) { return addDays(d, n); },
    COLLECT_METHODS: COLLECT_METHODS,
    SEND_METHODS: SEND_METHODS
  };

  global.API = API;
})(window);

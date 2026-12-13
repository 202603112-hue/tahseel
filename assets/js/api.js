/* ==========================================================================
   تحصيل — طبقة البيانات (Data API) — نسخة Supabase
   --------------------------------------------------------------------------
   الشاشات بتكلم الـ API ده بس، والـ API بيكلم الباك إند (Supabase) من خلال
   sb.js. نفس أسماء الدوال ونفس الأشكال اللي الشاشات متعودة عليها، فمفيش
   شاشة اتغيرت بسبب الباك إند.

   - القراءة: من الباك إند، وبتتخزن نسخة على الجهاز عشان تشتغل أوفلاين.
   - الكتابة: بتتكتب على الجهاز فورًا وبتتحط في طابور، وبتترفع بـ upsert
     بمعرّف بيتولد على الجهاز (UUID) فمفيش تكرار لو الإرسال اتعاد.
   - الأرصدة: من view client_balances لما يكون فيه نت، ومن الحركات المحفوظة
     لما يكون مفيش. قاعدة المستخدم: المرتجع = بعت − حصلت − المرتجع الصريح.
   ========================================================================== */
(function (global) {
  'use strict';

  var SB = global.SB;
  var DB_KEY = 'tahseel.mirror.v7';
  var DAY_KEY = 'tahseel.sessionday.v1';
  var VERSION = 7;
  var TZ = 'Africa/Cairo';

  var COLLECT_METHODS = ['cash', 'fawry', 'wallet'];
  var SEND_METHODS = ['cash', 'transfer', 'goods'];
  var RET_METHODS = ['goods'];

  var METHOD_LABEL = { cash: 'كاش', fawry: 'فوري', wallet: 'محفظة', transfer: 'تحويل', goods: 'بضاعة' };

  var TYPE_TO_DB = { send: 'sent', collect: 'collected', ret: 'returned' };
  var TYPE_FROM_DB = { sent: 'send', collected: 'collect', returned: 'ret' };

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

  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms || 40); }); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  function fail(code, message, detail) {
    var e = new Error(message);
    e.code = code;
    if (detail) e.detail = detail;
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

  function isOnline() { return SB ? SB.isOnline() : true; }

  /* ------------------------------------------------------ المرآة المحلية */

  function emptyMirror() {
    return {
      v: VERSION, rep: null, access: null, areas: [], clients: [], balances: null,
      movements: [], days: [], handovers: [], outbox: [], receipts: {},
      owner: { reps: [], codes: [] }, lastSync: null
    };
  }

  function readMirror() {
    try {
      var raw = localStorage.getItem(DB_KEY);
      if (!raw) return null;
      var d = JSON.parse(raw);
      return d && d.v === VERSION ? d : null;
    } catch (e) { return null; }
  }

  function writeMirror(d) {
    try {
      localStorage.setItem(DB_KEY, JSON.stringify(d));
    } catch (e) {
      fail('storage_full',
        'مساحة التخزين في المتصفح امتلت. صدّر نسخة كاملة وامسح صور الإيصالات القديمة، وبعدين جرّب تاني.');
    }
  }

  var M = null;
  function mirror() {
    if (!M) M = readMirror() || emptyMirror();
    return M;
  }
  function save() { writeMirror(mirror()); }

  /* --------------------------------------------------------- الجلسة */

  function sessionDay() {
    try { return localStorage.getItem(DAY_KEY); } catch (e) { return null; }
  }
  function stampSessionDay() {
    try { localStorage.setItem(DAY_KEY, localDate()); } catch (e) { /* ignore */ }
  }
  function clearSessionDay() {
    try { localStorage.removeItem(DAY_KEY); } catch (e) { /* ignore */ }
  }

  // الجلسة بتخلص مع بداية يوم جديد بتوقيت القاهرة — نفس حدود كشف اليوم
  function sessionExpiredByDay() {
    var d = sessionDay();
    return !!(d && d !== localDate());
  }

  function signedIn() { return !!(SB && SB.signedIn()); }

  function requireSession() {
    if (!signedIn()) fail('unauthorized', 'لازم تسجل الدخول الأول.');
    if (sessionExpiredByDay()) {
      SB.signOut();
      clearSessionDay();
      fail('session_expired', 'اليوم اتغير — سجّل الدخول تاني.');
    }
  }

  function canWrite() {
    var m = mirror();
    if (m.access && m.access.can_write === false) {
      fail('read_only',
        'الاشتراك خلص — الحساب دلوقتي قراءة بس. تقدر تشوف كشفك وتصدّره، وبس تدخل كود تجديد من صاحب الحساب تقدر تسجل حركات تاني.',
        { accessUntil: m.access.access_until || null, daysLeft: m.access.days_left });
    }
  }

  function seedAreas() {
    var seed = global.MO_AMIN_SEED || [];
    return Array.isArray(seed) ? seed : (seed.areas || []);
  }

  function requireOwner() {
    var m = mirror();
    if (!m.access || !m.access.is_owner) fail('unauthorized', 'الشاشة دي لصاحب الحساب بس.');
  }

  /* ---------------------------------------------------- الهيدرايت (قراءة) */

  var HYDRATE_TTL = 12000;

  function pick(rows) { return rows || []; }

  function hydrate(force) {
    return wait(0).then(function () {
      requireSession();
      var m = mirror();
      if (!force && m.lastSync && (Date.now() - m.lastSync) < HYDRATE_TTL) return m;
      if (!isOnline()) return m;

      return Promise.all([
        SB.rest('reps').select('id,username,display_name,phone,is_owner,is_active,access_until').eq('id', SB.user().id).single(),
        SB.rest('my_access').select('*').eq('id', SB.user().id).single(),
        SB.rest('areas').select('id,name,created_by'),
        SB.rest('rep_areas').select('area_id'),
        SB.rest('clients').select('id,shop_name,owner_name,phone,area_id,note,is_active,created_at,updated_at'),
        SB.rest('movements').select('id,client_id,rep_id,type,amount,method,note,receipt_path,occurred_at,created_at,day').order('occurred_at', true).limit(5000),
        SB.rest('days').select('rep_id,day,opening_balance,closed_at,note'),
        SB.rest('handovers').select('id,rep_id,amount,note,handed_at,day'),
        SB.rest('client_balances').select('client_id,sent_total,collected_total,returned_total').then(pick).catch(function () { return null; })
      ]).then(function (r) {
        var repRow = r[0], access = r[1], areas = pick(r[2]), repAreas = pick(r[3]);
        var clients = pick(r[4]), movements = pick(r[5]), days = pick(r[6]), handovers = pick(r[7]);
        var balances = r[8];

        if (!repRow) {
          fail('not_linked', 'الحساب ده مش مربوط بمندوب في الباك إند. صاحب الحساب لازم يعمله صف في جدول المناديب.');
        }

        var myAreaIds = repAreas.map(function (x) { return x.area_id; });
        var areaNames = {};
        areas.forEach(function (a) { areaNames[a.id] = a.name; });

        m.rep = {
          id: repRow.id, username: repRow.username, name: repRow.display_name,
          phone: repRow.phone || '', isOwner: !!repRow.is_owner,
          areas: myAreaIds.map(function (id) { return areaNames[id]; }).filter(Boolean)
        };
        m.access = access ? {
          access_until: access.access_until, days_left: access.days_left,
          can_write: !!access.can_write, is_owner: !!access.is_owner
        } : { access_until: null, days_left: null, can_write: false, is_owner: !!repRow.is_owner };

        m.areas = areas.map(function (a) { return { id: a.id, name: a.name }; });

        // الحركات اللي لسه في الطابور (لسه مرفوعتش) بتفضل على الجهاز
        var pending = m.movements.filter(function (x) { return x.pendingSync; });
        var byId = {};
        movements.forEach(function (x) { byId[x.id] = x; });
        pending.forEach(function (x) { byId[x.id] = x; });
        m.movements = Object.keys(byId).map(function (k) { return byId[k]; });

        var pendingClients = m.clients.filter(function (x) { return x.pendingSync; });
        var cById = {};
        clients.forEach(function (c) { cById[c.id] = c; });
        pendingClients.forEach(function (c) { cById[c.id] = c; });
        m.clients = Object.keys(cById).map(function (k) { return cById[k]; });

        var pendingHandovers = m.handovers.filter(function (x) { return x.pendingSync; });
        var hById = {};
        handovers.forEach(function (h) { hById[h.id] = h; });
        pendingHandovers.forEach(function (h) { hById[h.id] = h; });
        m.handovers = Object.keys(hById).map(function (k) { return hById[k]; });

        var pendingDays = m.days.filter(function (x) { return x.pendingSync; });
        var dByDay = {};
        days.forEach(function (d) { dByDay[d.day] = d; });
        pendingDays.forEach(function (d) { dByDay[d.day] = d; });
        m.days = Object.keys(dByDay).map(function (k) { return dByDay[k]; });

        m.balances = balances ? (function () {
          var map = {};
          balances.forEach(function (b) { map[b.client_id] = b; });
          return map;
        })() : null;

        m.lastSync = Date.now();
        save();
        return m;
      }).catch(function (e) {
        if (e && e.code === 'offline') return m;  // نكمل بالنسخة المحلية
        throw e;
      });
    });
  }

  function touchSync() {
    var m = mirror();
    m.lastSync = 0;
  }

  /* ------------------------------------------- طابور المزامنة (الكتابة) */

  var OP_ORDER = { area: 1, client: 2, movement: 3, handover: 4, day: 5, receipt: 6 };

  function enqueue(op) {
    var m = mirror();
    op.id = op.id || uuid();
    op.createdAt = op.createdAt || new Date().toISOString();
    op.tries = op.tries || 0;
    m.outbox.push(op);
    save();
    return op;
  }

  function dropOp(id) {
    var m = mirror();
    m.outbox = m.outbox.filter(function (o) { return o.id !== id; });
    save();
  }

  function outboxState() {
    var m = mirror();
    var pending = m.outbox.filter(function (o) { return !o.error; }).length;
    var failed = m.outbox.filter(function (o) { return !!o.error; }).length;
    var offlineWrites = m.movements.filter(function (x) { return x.pendingSync; }).length +
      m.clients.filter(function (x) { return x.pendingSync; }).length +
      m.handovers.filter(function (x) { return x.pendingSync; }).length +
      m.days.filter(function (x) { return x.pendingSync; }).length;
    return {
      online: isOnline(), pending: Math.max(pending, offlineWrites), failed: failed,
      errors: m.outbox.filter(function (o) { return o.error; })
        .map(function (o) { return { kind: o.kind, message: o.error }; })
    };
  }

  function clearPending(kind, key) {
    var m = mirror();
    if (kind === 'movement') {
      m.movements.forEach(function (x) { if (x.id === key) delete x.pendingSync; });
    } else if (kind === 'client') {
      m.clients.forEach(function (x) { if (x.id === key) delete x.pendingSync; });
    } else if (kind === 'handover') {
      m.handovers.forEach(function (x) { if (x.id === key) delete x.pendingSync; });
    } else if (kind === 'day') {
      m.days.forEach(function (x) { if (x.day === key) delete x.pendingSync; });
    }
  }

  function movementRow(x) {
    return {
      id: x.id, client_id: x.client_id, rep_id: x.rep_id,
      type: x.type, amount: x.amount, method: x.method,
      note: x.note || null, receipt_path: x.receipt_path || null,
      occurred_at: x.occurred_at, created_at: x.created_at
    };
  }

  function runOp(op) {
    var m = mirror();
    if (op.kind === 'area') {
      return SB.rest('areas').insert([{ id: op.payload.id, name: op.payload.name, created_by: m.rep.id }], {});
    }
    if (op.kind === 'client') {
      return SB.rest('clients').insert([{
        id: op.payload.id, shop_name: op.payload.shop_name, owner_name: op.payload.owner_name || null,
        phone: op.payload.phone || null, area_id: op.payload.area_id, note: op.payload.note || null,
        created_by: m.rep.id
      }], {});
    }
    if (op.kind === 'clientUpdate') {
      return SB.rest('clients').eq('id', op.payload.id).update({
        shop_name: op.payload.shop_name, owner_name: op.payload.owner_name || null,
        phone: op.payload.phone || null, area_id: op.payload.area_id, note: op.payload.note || null
      });
    }
    if (op.kind === 'movement') {
      return SB.rest('movements').insert([op.payload], { onConflict: 'id', ignoreDuplicates: true });
    }
    if (op.kind === 'handover') {
      return SB.rest('handovers').insert([op.payload], { onConflict: 'id', ignoreDuplicates: true });
    }
    if (op.kind === 'day') {
      return SB.rest('days').upsert([op.payload], { onConflict: 'rep_id,day' });
    }
    if (op.kind === 'receipt') {
      return uploadReceiptOp(op.payload);
    }
    return Promise.resolve(true);
  }

  function uploadReceiptOp(payload) {
    var m = mirror();
    var dataUrl = m.receipts[payload.localKey];
    if (!dataUrl) return Promise.resolve(true);
    return dataUrlToBlob(dataUrl).then(function (blob) {
      return SB.upload('receipts', payload.path, blob, blob.type || 'image/jpeg');
    }).then(function () {
      return SB.rest('movements').eq('id', payload.movementId).update({ receipt_path: payload.path });
    }).then(function () {
      m.movements.forEach(function (x) { if (x.id === payload.movementId) x.receipt_path = payload.path; });
      delete m.receipts[payload.localKey];
      save();
      return true;
    });
  }

  function dataUrlToBlob(dataUrl) {
    return fetch(dataUrl).then(function (r) { return r.blob(); });
  }

  var flushing = false;

  function flush() {
    if (flushing) return Promise.resolve(outboxState());
    if (!isOnline() || !signedIn()) return Promise.resolve(outboxState());
    flushing = true;
    var m = mirror();
    var queue = m.outbox.slice().sort(function (a, b) {
      return (OP_ORDER[a.kind] || 9) - (OP_ORDER[b.kind] || 9);
    });

    function step(i) {
      if (i >= queue.length) return Promise.resolve(true);
      var op = queue[i];
      if (op.error) return step(i + 1);
      return runOp(op).then(function () {
        if (op.kind === 'movement' || op.kind === 'client' || op.kind === 'handover' || op.kind === 'day') {
          clearPending(op.kind, op.key);
        }
        dropOp(op.id);
        return step(i + 1);
      }).catch(function (e) {
        if (e && (e.code === 'offline' || e.code === 'timeout')) return false; // نكمل بعدين
        if (e && e.code === '23505') { dropOp(op.id); return step(i + 1); }   // مكرر = وصل قبل كده
        // خطأ من السيرفر (صلاحية/قفل يوم): بنسجله ونكمّل، من غير ما نضيع الحركة
        var mm = mirror();
        mm.outbox.forEach(function (o) {
          if (o.id === op.id) { o.error = (e && e.message) || 'مرفوض من السيرفر'; o.tries = (o.tries || 0) + 1; }
        });
        save();
        return step(i + 1);
      });
    }

    return step(0).then(function (ok) {
      flushing = false;
      save();
      return outboxState();
    }).catch(function () {
      flushing = false;
      return outboxState();
    });
  }

  /* ---------------------------------------------------- كشف الحساب/الوصول */

  function accessOut() {
    var m = mirror();
    var a = m.access || {};
    return {
      canWrite: a.can_write !== false,
      isOwner: !!a.is_owner,
      accessUntil: a.access_until || null,
      daysLeft: a.days_left == null ? null : a.days_left
    };
  }


  /* ------------------------------------------------- حسابات محلية مساعدة */

  function areaName(id) {
    var a = mirror().areas.filter(function (x) { return x.id === id; })[0];
    return a ? a.name : '';
  }

  function areaIdByName(name) {
    var a = mirror().areas.filter(function (x) { return x.name === name; })[0];
    return a ? a.id : null;
  }

  // المنطقة بتتعمل مرة واحدة على الجهاز، وبتترفع في الطابور
  function ensureArea(name) {
    var id = areaIdByName(name);
    if (id) return Promise.resolve(id);
    var m = mirror();
    var row = { id: uuid(), name: name };
    m.areas.push(row);
    enqueue({ kind: 'area', payload: { id: row.id, name: row.name } });
    if (m.rep && m.rep.areas.indexOf(name) === -1) m.rep.areas.push(name);
    save();
    return Promise.resolve(row.id);
  }

  function movementsOf(clientId) {
    return mirror().movements.filter(function (x) { return x.client_id === clientId; });
  }

  function statsFor(clientId) {
    var m = mirror();
    var b = m.balances && m.balances[clientId];
    if (b) {
      // الـ view بيطرح المرتجع بنفسه: الرصيد = بعت − حصلت − مرتجع
      return {
        sent: round2(num(b.sent_total)),
        collected: round2(num(b.collected_total)),
        ret: round2(num(b.returned_total)),
        balance: round2(num(b.balance)),
        movementsCount: movementsOf(clientId).length
      };
    }
    var mv = movementsOf(clientId);
    var sent = sum(mv.filter(function (x) { return x.type === 'sent'; }));
    var collected = sum(mv.filter(function (x) { return x.type === 'collected'; }));
    var ret = sum(mv.filter(function (x) { return x.type === 'returned'; }));
    return {
      sent: sent, collected: collected, ret: ret,
      balance: round2(sent - collected - ret),
      movementsCount: mv.length
    };
  }

  function clientOut(c) {
    var st = statsFor(c.id);
    return {
      id: c.id, name: c.shop_name, ownerName: c.owner_name || '', phone: c.phone || '',
      area: areaName(c.area_id), notes: c.note || '', createdAt: c.created_at,
      sent: st.sent, collected: st.collected, ret: st.ret, balance: st.balance,
      movementsCount: st.movementsCount, pendingSync: !!c.pendingSync
    };
  }

  function returnsTotals() {
    var positive = 0, negative = 0, withBalance = 0;
    mirror().clients.forEach(function (c) {
      var b = statsFor(c.id).balance;
      if (b > 0) { positive += b; withBalance++; }
      else if (b < 0) negative += -b;
    });
    return {
      returns: round2(positive), overage: round2(negative),
      net: round2(positive - negative), merchantsWithBalance: withBalance
    };
  }

  function dayRow(date) {
    return mirror().days.filter(function (x) { return x.day === date; })[0] || null;
  }

  function openingFor(date) {
    var r = dayRow(date);
    return r && r.opening_balance != null ? round2(Number(r.opening_balance)) : 0;
  }

  function handoversOn(date) {
    return sum(mirror().handovers.filter(function (h) { return h.day === date; }));
  }

  function isDayClosed(date) {
    var r = dayRow(date);
    return !!(r && r.closed_at) || date < localDate();
  }

  function ensureDayRecord(date) {
    var r = dayRow(date);
    if (r) return r;
    var m = mirror();
    r = { rep_id: m.rep.id, day: date, opening_balance: 0, closed_at: null, note: '', pendingSync: true };
    m.days.push(r);
    return r;
  }

  function saveDay(date) {
    var r = dayRow(date);
    if (!r) return;
    enqueue({
      kind: 'day',
      key: date,
      payload: {
        rep_id: mirror().rep.id, day: r.day,
        opening_balance: round2(Number(r.opening_balance || 0)),
        closed_at: r.closed_at || null, note: r.note || null
      }
    });
  }

  function dayMovements(date) {
    return mirror().movements.filter(function (x) { return x.day === date; });
  }

  function dayTotals(date) {
    var mv = dayMovements(date);
    var sends = mv.filter(function (x) { return x.type === 'sent'; });
    var cols = mv.filter(function (x) { return x.type === 'collected'; });
    var rets = mv.filter(function (x) { return x.type === 'returned'; });
    var byMerchant = {};
    mv.forEach(function (x) { byMerchant[x.client_id] = true; });
    return {
      movements: mv,
      sent: sum(sends), collected: sum(cols), ret: sum(rets),
      cash: sum(cols.filter(function (x) { return x.method === 'cash'; })),
      fawry: sum(cols.filter(function (x) { return x.method === 'fawry'; })),
      wallet: sum(cols.filter(function (x) { return x.method === 'wallet'; })),
      sendsCount: sends.length, collectsCount: cols.length,
      merchantsCount: Object.keys(byMerchant).length,
      returns: round2(sum(sends) - sum(cols) - sum(rets))
    };
  }

  function areaBreakdown(date) {
    var m = mirror();
    var mv = dayMovements(date);
    var myAreas = (m.rep.areas || []).slice();

    function rowFor(name, list) {
      var ids = list.map(function (c) { return c.id; });
      var mine = mv.filter(function (x) { return ids.indexOf(x.client_id) > -1; });
      return {
        area: name, merchants: list.length, count: mine.length,
        sent: sum(mine.filter(function (x) { return x.type === 'sent'; })),
        collected: sum(mine.filter(function (x) { return x.type === 'collected'; })),
        balance: round2(list.reduce(function (s, c) { return s + Math.max(0, statsFor(c.id).balance); }, 0))
      };
    }

    var out = myAreas.map(function (a) {
      return rowFor(a, m.clients.filter(function (c) { return areaName(c.area_id) === a; }));
    });
    var extra = m.clients.filter(function (c) { return myAreas.indexOf(areaName(c.area_id)) === -1; });
    if (extra.length) out.push(rowFor('مناطق تانية', extra));
    return out;
  }

  // الحركة: بتتكتب محليًا، وبتتحط في الطابور، وبترجع صف بالشكل اللي في قاعدة البيانات
  function pushMovement(o) {
    var m = mirror();
    var dbType = TYPE_TO_DB[o.type] || o.type;
    var method = o.method;               // cash / fawry / wallet / transfer / goods
    var note = o.note || '';
    var now = new Date().toISOString();
    var row = {
      id: o.id || uuid(), client_id: o.merchantId || o.clientId, rep_id: m.rep.id, type: dbType,
      amount: round2(Number(o.amount)), method: method, note: note || null,
      receipt_path: null, occurred_at: now, created_at: now, day: o.date || localDate(),
      pendingSync: true
    };
    m.movements.push(row);
    m.balances = null;
    if (o.receipt) {
      var localKey = 'r_' + row.id;
      m.receipts[localKey] = o.receipt;
      row.localReceiptKey = localKey;
      enqueue({
        kind: 'receipt',
        payload: { localKey: localKey, movementId: row.id, path: m.rep.id + '/' + row.id + '.jpg' }
      });
    }
    enqueue({ kind: 'movement', payload: movementRow(row), key: row.id });
    return row;
  }

  function cashInHand(date) {
    return round2(openingFor(date) + dayTotals(date).cash - handoversOn(date));
  }

  // إقفال تلقائي: أي يوم قديم عليه حركة واتنسي قفله، بيتقفل أول ما التطبيق يفتح
  function autoClose() {
    var m = mirror();
    if (!m.rep) return false;
    var today = localDate();
    var dates = m.movements.map(function (x) { return x.day; })
      .concat(m.handovers.map(function (h) { return h.day; }))
      .filter(function (d) { return d < today; });
    var closed = m.days.filter(function (x) { return x.closed_at; }).map(function (x) { return x.day; });
    var pending = dates.filter(function (d, i, arr) {
      return closed.indexOf(d) === -1 && arr.indexOf(d) === i;
    }).sort();
    if (!pending.length) return false;
    pending.forEach(function (d) {
      var r = ensureDayRecord(d);
      r.closed_at = new Date().toISOString();
      r.auto = true;
      saveDay(d);
    });
    save();
    return true;
  }

  /* ------------------------------------------------------------- الـ API */

  var API = {

    /* --- الحساب والجلسة --- */

    login: function (payload) {
      payload = payload || {};
      var username = String(payload.username || '').trim();
      var password = String(payload.password || '');
      if (!username) return Promise.reject(Object.assign(new Error('اكتب اسم المستخدم.'), { code: 'invalid' }));
      if (!password) return Promise.reject(Object.assign(new Error('اكتب كلمة السر.'), { code: 'invalid' }));
      return SB.signIn(username, password).then(function () {
        stampSessionDay();
        M = null;
        try { localStorage.removeItem(DB_KEY); } catch (e) { /* ignore */ }
        return hydrate(true);
      }).then(function (m) {
        return API.currentUser();
      });
    },

    signup: function () {
      return Promise.reject(Object.assign(new Error(
        'الحسابات بتتعمل من عند صاحب الحساب بس. لو عندك كود تفعيل، سجّل دخول بالحساب اللي اتعملك وبعدين دخّل الكود.'
      ), { code: 'backend_pending' }));
    },

    recover: function () {
      return Promise.reject(Object.assign(new Error(
        'استرجاع كلمة السر بقى من عند صاحب الحساب: هو اللي يعمل reset من لوحة الباك إند. مفيش رسايل SMS في التطبيق.'
      ), { code: 'unsupported' }));
    },

    changePassword: function (payload) {
      payload = payload || {};
      return wait(0).then(function () {
        requireSession();
        if (String(payload.password || '').length < 6) fail('invalid', 'كلمة السر الجديدة 6 حروف على الأقل.');
        var me = mirror().rep;
        return SB.signIn(me.username, payload.current).then(function () {
          return SB.ensureToken();
        }).then(function (token) {
          return fetch(SB.config.url + '/auth/v1/user', {
            method: 'PUT',
            headers: {
              apikey: SB.config.key,
              Authorization: 'Bearer ' + token,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ password: String(payload.password) })
          });
        }).then(function (res) {
          if (!res.ok) return res.text().then(function (t) {
            var msg = 'مش عارف يغيّر كلمة السر.';
            try { msg = JSON.parse(t).msg || JSON.parse(t).message || msg; } catch (e) { /* keep */ }
            throw Object.assign(new Error(msg), { code: 'server' });
          });
          return true;
        });
      }).catch(function (e) {
        if (e && e.code === 'bad_credentials') throw Object.assign(new Error('كلمة السر الحالية غلط.'), { code: 'bad_password' });
        throw e;
      });
    },

    logout: function () {
      return SB.signOut().then(function () {
        clearSessionDay();
        M = null;
        try { localStorage.removeItem(DB_KEY); } catch (e) { /* ignore */ }
        return true;
      });
    },

    signOut: function () { return API.logout(); },

    currentUser: function () {
      return wait(0).then(function () {
        if (!signedIn()) return null;
        if (sessionExpiredByDay()) {
          SB.signOut(); clearSessionDay(); M = null;
          return null;
        }
        return hydrate(false).then(function (m) {
          if (!m.rep) return null;
          return {
            id: m.rep.id, name: m.rep.name, username: m.rep.username,
            phone: m.rep.phone, areas: m.rep.areas.slice(), isOwner: m.rep.isOwner,
            access: accessOut()
          };
        });
      });
    },

    access: function () { return wait(0).then(accessOut); },

    redeemCode: function (code) {
      return wait(0).then(function () {
        requireSession();
        var c = String(code || '').trim().toUpperCase();
        if (!c) fail('invalid', 'اكتب كود التجديد اللي جالك من صاحب الحساب.');
        return SB.rpc('redeem_access_code', { p_code: c }).then(function (res) {
          M = null;
          try { localStorage.removeItem(DB_KEY); } catch (e) { /* ignore */ }
          return hydrate(true).then(function () {
            return { accessUntil: res && res.access_until, periodDays: res && res.period_days, access: accessOut() };
          });
        }).catch(function (e) {
          var msg = (e && e.message) || '';
          if (/مش موجود/.test(msg)) throw Object.assign(new Error('الكود مش موجود — راجع الحروف.'), { code: 'code_invalid' });
          if (/استُخدم/.test(msg)) throw Object.assign(new Error('الكود ده استُخدم قبل كده.'), { code: 'code_used' });
          if (/انتهت/.test(msg)) throw Object.assign(new Error('صلاحية الكود خلصت — اطلب كود جديد.'), { code: 'code_expired' });
          if (/مش بتاع الحساب/.test(msg)) throw Object.assign(new Error('الكود ده مش بتاع الحساب ده.'), { code: 'code_wrong_rep' });
          throw e;
        });
      });
    },

    receiptUrl: function (path) {
      if (!path) return Promise.reject(Object.assign(new Error('مفيش صورة.'), { code: 'not_found' }));
      return SB.signedUrl('receipts', path, 3600);
    },

    updateProfile: function (payload) {
      return wait(0).then(function () {
        requireSession();
        canWrite();
        var m = mirror();
        var patch = {};
        if (payload && payload.name) patch.display_name = String(payload.name).trim();
        if (payload && payload.phone) patch.phone = digits(payload.phone);
        return SB.rest('reps').eq('id', m.rep.id).update(patch).then(function () {
          if (payload.name) m.rep.name = String(payload.name).trim();
          if (payload.phone) m.rep.phone = digits(payload.phone);
          save();
          return API.currentUser();
        });
      });
    },

    /* --- صاحب الحساب --- */

    ownerExists: function () { return Promise.resolve(true); },

    ownerCurrent: function () {
      return wait(0).then(function () {
        if (!signedIn()) return null;
        return hydrate(false).then(function (m) {
          if (!m.rep || !m.rep.isOwner) return null;
          return { id: m.rep.id, name: m.rep.name, username: m.rep.username };
        }).catch(function () { return null; });
      });
    },

    createOwner: function () {
      return Promise.reject(Object.assign(new Error(
        'حساب صاحب الشركة بيتعمل من لوحة الباك إند مرة واحدة، مش من التطبيق.'
      ), { code: 'backend_pending' }));
    },

    ownerLogin: function (username, password) {
      return SB.signIn(username, password).then(function () {
        stampSessionDay();
        M = null;
        try { localStorage.removeItem(DB_KEY); } catch (e) { /* ignore */ }
        return hydrate(true);
      }).then(function (m) {
        if (!m.rep || !m.rep.isOwner) {
          return SB.signOut().then(function () {
            M = null;
            fail('not_owner', 'الحساب ده مش حساب صاحب الشركة.');
          });
        }
        return { id: m.rep.id, name: m.rep.name, username: m.rep.username };
      });
    }
,

    /* --- شاشة صاحب الحساب: المناديب والأكواد --- */

    listReps: function () {
      return wait(0).then(function () {
        requireSession();
        requireOwner();
        return Promise.all([
          SB.rest('reps').select('id,username,display_name,phone,is_owner,is_active,access_until,created_at').order('created_at', false),
          SB.rest('clients').select('created_by')
        ]).then(function (r) {
          var counts = {};
          (r[1] || []).forEach(function (c) { counts[c.created_by] = (counts[c.created_by] || 0) + 1; });
          var list = (r[0] || []).map(function (x) {
            return {
              id: x.id, name: x.display_name, username: x.username, phone: x.phone || '',
              isOwner: !!x.is_owner, isActive: !!x.is_active,
              accessUntil: x.access_until, createdAt: x.created_at,
              merchants: counts[x.id] || 0
            };
          });
          var m = mirror();
          m.owner.reps = list;
          save();
          return list;
        });
      });
    },

    listCodes: function () {
      return wait(0).then(function () {
        requireSession();
        requireOwner();
        return SB.rest('access_codes')
          .select('code,kind,rep_id,period_days,issued_at,expires_at,used_at,used_by,note')
          .order('issued_at', false).limit(200)
          .then(function (rows) {
            var nowIso = new Date().toISOString();
            return (rows || []).map(function (c) {
              var state = c.used_at ? 'used' : (c.expires_at && c.expires_at < nowIso ? 'expired' : 'unused');
              return {
                id: c.code, code: c.code, kind: c.kind, repId: c.rep_id,
                periodDays: c.period_days, issuedAt: c.issued_at, expiresAt: c.expires_at,
                usedAt: c.used_at, note: c.note, state: state
              };
            });
          });
      });
    },

    generateCode: function (payload) {
      payload = payload || {};
      return wait(0).then(function () {
        requireSession();
        requireOwner();
        var kind = payload.kind === 'activation' ? 'activation' : 'renewal';
        if (kind === 'renewal' && !payload.repId) fail('invalid', 'كود التجديد لازم يكون لمندوب معيّن.');
        return SB.rpc('issue_access_code', {
          p_rep: payload.repId || null,
          p_kind: kind,
          p_period_days: Number(payload.days || 30),
          p_valid_days: payload.validDays == null ? 30 : Number(payload.validDays),
          p_note: payload.note || null
        }).then(function (res) {
          return { code: res.code, kind: res.kind, periodDays: res.period_days, expiresAt: res.expires_at, repId: res.rep_id };
        });
      });
    },

    revokeCode: function (code) {
      return wait(0).then(function () {
        requireSession();
        requireOwner();
        return SB.rest('access_codes').eq('code', String(code))
          .update({ expires_at: new Date().toISOString() }).then(function () { return true; });
      });
    },

    /* --- إنشاء وحذف حساب مندوب (دوال على السيرفر) --- */

    createRep: function (payload) {
      payload = payload || {};
      return wait(0).then(function () {
        requireSession();
        requireOwner();
        var username = String(payload.username || '').trim().toLowerCase();
        if (!/^[a-z0-9._-]{3,20}$/.test(username)) fail('invalid', 'اسم المستخدم 3–20 حرف إنجليزي أو أرقام (ونقطة أو شرطة).');
        if (String(payload.password || '').length < 6) fail('invalid', 'كلمة السر 6 حروف على الأقل.');
        if (String(payload.name || '').trim().length < 3) fail('invalid', 'اكتب اسم المندوب.');
        return SB.invoke('create-rep', {
          username: username,
          password: String(payload.password),
          display_name: String(payload.name).trim(),
          phone: digits(payload.phone) || null,
          access_days: payload.accessDays ? Number(payload.accessDays) : null
        }).then(function (res) {
          return res || {};
        }).catch(function (e) {
          var msg = String((e && e.message) || '');
          if (/already been registered|already registered|duplicate|مستخدم/i.test(msg)) {
            fail('duplicate', 'الاسم ده مستخدم بالفعل — اختار اسم تاني.');
          }
          if (/not owner|owner only|forbidden|401|403/i.test(msg)) {
            fail('forbidden', 'العملية دي لصاحب الحساب بس.');
          }
          throw e;
        });
      });
    },

    deleteRep: function (payload) {
      payload = payload || {};
      return wait(0).then(function () {
        requireSession();
        requireOwner();
        var body = payload.repId ? { rep_id: payload.repId } : { username: payload.username };
        return SB.invoke('delete-rep', body).then(function (res) { return res || {}; })
          .catch(function (e) {
            var msg = String((e && e.message) || '');
            if (/owner/i.test(msg)) fail('forbidden', 'مش ممكن تحذف حساب صاحب الشركة.');
            throw e;
          });
      });
    },

    /* --- دفتر محمد أمين: بيتحمّل من السيرفر مرة واحدة على حسابه --- */

    moAminPreview: function () {
      return wait(0).then(function () {
        var seed = seedAreas();
        var total = 0;
        seed.forEach(function (a) { total += (a.merchants || []).length; });
        return { areasTotal: seed.length, merchantsTotal: total };
      });
    },

    loadMoAminSeed: function (payload) {
      payload = payload || {};
      return wait(0).then(function () {
        requireSession();
        requireOwner();
        var repId = payload.repId;
        if (!repId) fail('invalid', 'اختار المندوب اللي هيتحمّل على حسابه.');
        var seed = seedAreas();
        var book = {
          areas: seed.map(function (a) {
            return {
              name: String(a.name || '').trim(),
              clients: (a.merchants || []).map(function (n) { return { shop_name: String(n || '').trim() }; })
            };
          })
        };
        return SB.rpc('load_client_book', { p_rep: repId, p_book: book }).then(function (res) {
          var out = {
            ok: !!(res && res.ok), repId: (res && res.rep_id) || repId,
            areas: (res && res.areas) || 0, clients: (res && res.clients) || 0
          };
          // جلسة صاحب الحساب لازم تفضل شغالة بعد التحميل
          return hydrate(true).then(function () { return out; }, function () { return out; });
        }).catch(function (e) {
          var msg = String((e && e.message) || '');
          if (/بالفعل|مرتين|already/i.test(msg)) {
            fail('already_loaded', 'دفتر المندوب ده فيه بيانات بالفعل — مينفعش يتحمّل مرتين.');
          }
          throw e;
        });
      });
    },

    /* --- العملاء (اللي في التطبيق اسمهم تجار) --- */

    listMerchants: function (opts) {
      opts = opts || {};
      return wait(0).then(function () { return hydrate(false); }).then(function (m) {
        var list = m.clients.filter(function (c) { return c.is_active !== false; });
        if (opts.area) list = list.filter(function (c) { return areaName(c.area_id) === opts.area; });
        if (opts.search) {
          var q = String(opts.search).trim();
          list = list.filter(function (c) {
            return ((c.shop_name || '') + ' ' + (c.owner_name || '') + ' ' + (c.phone || '')).indexOf(q) > -1;
          });
        }
        var out = list.map(function (c) { return clientOut(c); });
        out.sort(function (a, b) { return b.balance - a.balance; });
        return out;
      });
    },

    getMerchant: function (id) {
      return wait(0).then(function () { return hydrate(false); }).then(function (m) {
        var c = m.clients.filter(function (x) { return x.id === id; })[0];
        if (!c) fail('not_found', 'العميل مش موجود في قائمتك.');
        var out = clientOut(c);
        var running = 0;
        out.movements = movementsOf(id)
          .sort(function (a, b) { return (a.occurred_at > b.occurred_at) ? 1 : -1; })
          .map(function (x) {
            var t = TYPE_FROM_DB[x.type] || x.type;
            running = round2(running + (t === 'send' ? x.amount : -x.amount));
            return {
              id: x.id, type: t, amount: x.amount, method: x.method, date: x.day,
              createdAt: x.created_at, note: x.note || '', receipt: x.receipt_path || null,
              pendingSync: !!x.pendingSync, runningBalance: running
            };
          });
        return out;
      });
    },

    saveMerchant: function (payload) {
      payload = payload || {};
      return wait(0).then(function () {
        requireSession();
        canWrite();
        var m = mirror();
        var name = String(payload.name || '').trim();
        var phone = digits(payload.phone);
        if (name.length < 2) fail('invalid', 'اكتب اسم المحل.');
        if (phone && phone.length !== 11) fail('invalid', 'رقم الموبايل لازم 11 رقم.');
        var opening = round2(num(payload.openingBalance));
        if (opening < 0) fail('invalid', 'الرصيد الافتتاحي مش ممكن يكون بالسالب.');
        var wantedArea = String(payload.area || (m.rep.areas && m.rep.areas[0]) || '').trim();
        if (!wantedArea) fail('invalid', 'اكتب المنطقة الأول.');

        return ensureArea(wantedArea).then(function (areaId) {
          if (payload.id) {
            var c = m.clients.filter(function (x) { return x.id === payload.id; })[0];
            if (!c) fail('not_found', 'العميل مش موجود.');
            c.shop_name = name;
            c.owner_name = String(payload.ownerName || '').trim();
            c.phone = phone;
            c.area_id = areaId;
            c.note = String(payload.notes || '').trim();
            c.pendingSync = true;
            enqueue({
              kind: 'clientUpdate', key: c.id,
              payload: { id: c.id, shop_name: c.shop_name, owner_name: c.owner_name, phone: c.phone, area_id: c.area_id, note: c.note }
            });
            save(); touchSync();
            return flush().then(function () { return clientOut(c); });
          }

          var row = {
            id: uuid(), shop_name: name, owner_name: String(payload.ownerName || '').trim(),
            phone: phone, area_id: areaId, note: String(payload.notes || '').trim(),
            is_active: true, created_at: new Date().toISOString(), pendingSync: true
          };
          m.clients.push(row);
          m.balances = null;
          enqueue({
            kind: 'client', key: row.id,
            payload: { id: row.id, shop_name: row.shop_name, owner_name: row.owner_name, phone: row.phone, area_id: row.area_id, note: row.note }
          });
          if (opening > 0) {
            pushMovement({ merchantId: row.id, type: 'send', amount: opening, method: 'cash', note: 'رصيد افتتاحي', date: localDate() });
          }
          save(); touchSync();
          return flush().then(function () { return clientOut(row); });
        });
      });
    },

    /* --- الحركات (بعت / حصلت / مرتجع) --- */

    createMovement: function (payload) {
      payload = payload || {};
      return wait(0).then(function () {
        requireSession();
        canWrite();
        var m = mirror();
        var c = m.clients.filter(function (x) { return x.id === payload.merchantId; })[0];
        if (!c) fail('not_found', 'العميل مش موجود في قائمتك.');

        var type = payload.type;
        if (['send', 'collect', 'ret'].indexOf(type) === -1) fail('invalid', 'نوع الحركة غلط.');
        var method = type === 'ret' ? 'goods' : payload.method;
        var allowed = type === 'send' ? SEND_METHODS : (type === 'collect' ? COLLECT_METHODS : RET_METHODS);
        if (allowed.indexOf(method) === -1) fail('invalid', 'اختار طريقة صحيحة.');

        var amount = round2(num(payload.amount));
        if (!(amount > 0)) fail('invalid', type === 'send' ? 'اكتب المبلغ اللي بعتّه.' : 'اكتب المبلغ اللي حصّلته.');

        if (type === 'collect') {
          var bal = statsFor(c.id).balance;
          if (bal >= 0 && amount > bal && !payload.confirmOverage) {
            fail('overage',
              'المبلغ أكبر من رصيد العميل بـ ' + round2(amount - bal) + ' ج.م. راجع الرقم، ولو التحصيل الزايد صح أكّده.',
              { balance: bal, overage: round2(amount - bal) });
          }
        }

        var today = localDate();
        var date = payload.date || today;
        if (date > today) fail('invalid', 'التاريخ في المستقبل.');
        if (date < today) fail('locked', 'الأيام اللي فاتت مقفولة — سجّل الحركة بتاريخ النهاردة.');
        if (isDayClosed(date)) fail('locked', 'قفلت يوم النهاردة — افتحه الأول لو محتاج تسجل حركة جديدة.');

        var movementId = payload.clientId || uuid();
        var existing = m.movements.filter(function (x) { return x.id === movementId; })[0];
        if (existing) {
          return { duplicate: true, movement: clone(existing), merchant: statsFor(c.id) };
        }

        var mv = pushMovement({
          id: movementId, merchantId: c.id, type: type, amount: amount, method: method,
          note: String(payload.note || '').trim(), date: date,
          receipt: type === 'collect' ? payload.receipt : null
        });
        save();
        touchSync();
        var p = flush();
        return p.then(function () {
          return {
            duplicate: false, movement: clone(mv), merchant: statsFor(c.id),
            offline: !isOnline() || !!mv.pendingSync,
            queued: !!mv.pendingSync
          };
        });
      });
    },

    listMovements: function (opts) {
      opts = opts || {};
      return wait(0).then(function () { return hydrate(false); }).then(function (m) {
        var list = m.movements.slice();
        if (opts.merchantId) list = list.filter(function (x) { return x.client_id === opts.merchantId; });
        if (opts.type) list = list.filter(function (x) { return TYPE_FROM_DB[x.type] === opts.type; });
        if (opts.from) list = list.filter(function (x) { return x.day >= opts.from; });
        if (opts.to) list = list.filter(function (x) { return x.day <= opts.to; });
        list.sort(function (a, b) { return (b.day + b.created_at) > (a.day + a.created_at) ? 1 : -1; });
        return list.map(function (x) {
          var c = m.clients.filter(function (y) { return y.id === x.client_id; })[0];
          return {
            id: x.id, type: TYPE_FROM_DB[x.type] || x.type, amount: x.amount, method: x.method,
            date: x.day, note: x.note || '', receipt: !!x.receipt_path, pendingSync: !!x.pendingSync,
            merchantId: x.client_id, merchantName: c ? c.shop_name : '—'
          };
        });
      });
    }
,

    /* --- كشف اليوم --- */

    daySheet: function (date) {
      return wait(0).then(function () { return hydrate(false); }).then(function (m) {
        autoClose();
        date = date || localDate();
        var t = dayTotals(date);
        var totals = returnsTotals();
        var opening = openingFor(date);
        var handed = handoversOn(date);
        var rec = dayRow(date);
        var today = localDate();
        var closed = (rec && rec.closed_at) ? true : date < today;
        var me = m.rep;

        return {
          date: date,
          rep: { id: me.id, name: me.name, areas: me.areas.slice(), phone: me.phone },
          byArea: areaBreakdown(date),
          opening: opening,
          hasOpening: !!(rec && (rec.opened_at || Number(rec.opening_balance) > 0)),
          sent: t.sent, collected: t.collected, cash: t.cash, fawry: t.fawry, wallet: t.wallet,
          returns: t.returns, count: t.collectsCount, sendsCount: t.sendsCount,
          movementsCount: t.movements.length, merchantsCount: t.merchantsCount,
          cashInHand: round2(opening + t.cash - handed),
          handedAll: handed,
          balanceTotal: totals.returns, overage: totals.overage, netBalance: totals.net,
          merchantsWithBalance: totals.merchantsWithBalance,
          closed: closed,
          closedAt: rec ? rec.closed_at : null,
          closedAuto: rec ? !!rec.auto : false,
          canClose: !closed && date === today,
          canReopen: !!(rec && rec.closed_at) && !rec.auto && date === today,
          snapshot: rec ? rec.snapshot || null : null,
          canWrite: accessOut().canWrite,
          movements: t.movements.slice()
            .sort(function (a, b) { return b.created_at > a.created_at ? 1 : -1; })
            .map(function (x) {
              var c = m.clients.filter(function (y) { return y.id === x.client_id; })[0];
              return {
                id: x.id, type: TYPE_FROM_DB[x.type] || x.type, amount: x.amount, method: x.method,
                note: x.note || '', createdAt: x.created_at, receipt: !!x.receipt_path,
                pendingSync: !!x.pendingSync,
                merchantName: c ? c.shop_name : '—'
              };
            }),
          handovers: m.handovers.slice()
            .sort(function (a, b) { return (b.handed_at || '') > (a.handed_at || '') ? 1 : -1; })
            .map(function (h) {
              return { id: h.id, amount: h.amount, date: h.day, note: h.note || '', createdAt: h.handed_at };
            })
        };
      });
    },

    /* --- كشف نهاية اليوم --- */

    report: function (date) {
      return wait(0).then(function () { return hydrate(false); }).then(function (m) {
        autoClose();
        date = date || localDate();
        var rec = dayRow(date);
        var mv = dayMovements(date);

        var byMerchant = {};
        mv.forEach(function (x) {
          var row = byMerchant[x.client_id];
          if (!row) row = byMerchant[x.client_id] = { sent: 0, collected: 0, ret: 0, methods: [], notes: [] };
          if (x.type === 'sent') row.sent = round2(row.sent + x.amount);
          else if (x.type === 'collected') row.collected = round2(row.collected + x.amount);
          else row.ret = round2(row.ret + x.amount);
          if (row.methods.indexOf(x.method) === -1) row.methods.push(x.method);
          if (x.note) row.notes.push(x.note);
        });

        var rows = m.clients.map(function (c) {
          var act = byMerchant[c.id];
          if (!act) return null;
          var st = statsFor(c.id);
          return {
            merchantId: c.id, merchantName: c.shop_name, ownerName: c.owner_name || '',
            area: areaName(c.area_id), phone: c.phone || '',
            sentToday: act.sent, collectedToday: act.collected, retToday: act.ret,
            returnsToday: round2(act.sent - act.collected - act.ret),
            sent: st.sent, collected: st.collected, balance: st.balance,
            methods: act.methods, note: act.notes.join(' — ')
          };
        }).filter(Boolean).sort(function (a, b) {
          if (b.collectedToday !== a.collectedToday) return b.collectedToday - a.collectedToday;
          return b.sentToday - a.sentToday;
        });

        var t = dayTotals(date);
        var totals = returnsTotals();
        var opening = openingFor(date);
        var handed = handoversOn(date);

        var areasCovered = [];
        rows.forEach(function (r) { if (r.area && areasCovered.indexOf(r.area) === -1) areasCovered.push(r.area); });
        var visited = {};
        mv.forEach(function (x) { visited[x.client_id] = true; });
        var notVisited = m.clients.filter(function (c) {
          return !visited[c.id] && statsFor(c.id).balance > 0;
        });

        return {
          date: date,
          rep: { name: m.rep.name, phone: m.rep.phone, areas: m.rep.areas.slice() },
          areasCovered: areasCovered,
          opening: opening,
          hasOpening: !!(rec && (rec.opened_at || Number(rec.opening_balance) > 0)),
          sent: t.sent, collected: t.collected, cash: t.cash, wallet: t.wallet, fawry: t.fawry,
          returnsToday: t.returns, retToday: t.ret,
          merchantsCount: t.merchantsCount, transactionsCount: t.movements.length,
          collectsCount: t.collectsCount, sendsCount: t.sendsCount,
          handed: handed,
          expectedInHand: round2(opening + t.cash - handed),
          balanceTotal: totals.returns, overage: totals.overage, netBalance: totals.net,
          rows: rows,
          sentTotal: round2(rows.reduce(function (s, r) { return s + r.sentToday; }, 0)),
          collectedTotal: round2(rows.reduce(function (s, r) { return s + r.collectedToday; }, 0)),
          returnsTotal: round2(rows.reduce(function (s, r) { return s + Math.max(0, r.returnsToday); }, 0)),
          overageTotal: round2(rows.reduce(function (s, r) { return s + Math.max(0, -r.returnsToday); }, 0)),
          notVisitedCount: notVisited.length,
          notVisited: notVisited.map(function (c) { return c.shop_name; }),
          note: rec && rec.note ? rec.note : '',
          closed: isDayClosed(date),
          closedAt: rec ? rec.closed_at : null,
          closedAuto: rec ? !!rec.auto : false
        };
      });
    },

    setDayNote: function (date, note) {
      return wait(0).then(function () {
        requireSession();
        canWrite();
        date = date || localDate();
        if (date !== localDate()) fail('locked', 'ملاحظات اليوم بتتكتب في يومها بس.');
        if (isDayClosed(date)) fail('locked', 'اليوم مقفول — افتحه الأول لو محتاج تعدّل الملاحظات.');
        var rec = ensureDayRecord(date);
        rec.note = String(note || '').trim();
        rec.pendingSync = true;
        saveDay(date);
        save();
        flush();
        return clone(rec);
      });
    },

    listDays: function () {
      return wait(0).then(function () { return hydrate(false); }).then(function (m) {
        return m.days.slice()
          .sort(function (a, b) { return a.day < b.day ? 1 : -1; })
          .map(function (x) {
            var t = dayTotals(x.day);
            return {
              date: x.day, opening: x.opening_balance, note: x.note || '',
              closedAt: x.closed_at, auto: !!x.auto,
              collected: t.collected, sent: t.sent,
              closingCash: x.snapshot ? x.snapshot.closingCash : round2(openingFor(x.day) + t.cash - handoversOn(x.day))
            };
          });
      });
    },

    /* --- تسليم النقدية --- */

    createHandover: function (payload) {
      payload = payload || {};
      return wait(0).then(function () {
        requireSession();
        canWrite();
        var m = mirror();
        var amount = round2(num(payload.amount));
        if (!(amount > 0)) fail('invalid', 'اكتب المبلغ اللي سلّمته.');
        var today = localDate();
        var inHand = cashInHand(today);
        if (amount > inHand) fail('invalid', 'المبلغ أكبر من النقدية اللي في يدك (' + inHand + ' ج.م).');
        if (isDayClosed(today)) fail('locked', 'قفلت يوم النهاردة — افتحه الأول لو محتاج تسجل تسليم جديد.');

        var clientId = payload.clientId || uuid();
        var existing = m.handovers.filter(function (h) { return h.id === clientId; })[0];
        if (existing) return { duplicate: true, handover: clone(existing) };

        var now = new Date().toISOString();
        var h = {
          id: clientId, rep_id: m.rep.id, amount: amount, note: String(payload.note || '').trim(),
          handed_at: now, created_at: now, day: today, pendingSync: true
        };
        m.handovers.push(h);
        enqueue({
          kind: 'handover', key: h.id,
          payload: { id: h.id, rep_id: h.rep_id, amount: h.amount, note: h.note || null, handed_at: h.handed_at, created_at: h.created_at }
        });
        save();
        flush();
        return { duplicate: false, handover: clone(h), cashInHand: cashInHand(today) };
      });
    },

    /* --- قفل وفتح اليوم --- */

    closeDay: function (payload) {
      payload = payload || {};
      return wait(0).then(function () {
        requireSession();
        canWrite();
        var today = localDate();
        var date = payload.date || today;
        if (date > today) fail('invalid', 'مش ممكن تقفل يوم لسه ما جاش.');
        if (date < today) fail('locked', 'اليوم ده مقفول خلاص.');
        var rec0 = dayRow(date);
        if (rec0 && rec0.closed_at) fail('locked', 'اليوم ده مقفول بالفعل.');

        var available = cashInHand(date);
        var amount = (payload.handoverAmount === '' || payload.handoverAmount == null)
          ? available : round2(num(payload.handoverAmount));
        if (amount < 0) fail('invalid', 'المبلغ غلط.');
        if (amount > available) fail('invalid', 'مش ممكن تسلّم أكتر من اللي في يدك (' + available + ' ج.م).');

        if (amount > 0) {
          var h = {
            id: uuid(), rep_id: mirror().rep.id, amount: amount,
            note: payload.note || 'تسليم عند قفل اليوم',
            handed_at: new Date().toISOString(), day: date, pendingSync: true
          };
          mirror().handovers.push(h);
          enqueue({
            kind: 'handover', key: h.id,
            payload: { id: h.id, rep_id: h.rep_id, amount: h.amount, note: h.note, handed_at: h.handed_at, created_at: h.handed_at }
          });
        }

        var rec = ensureDayRecord(date);
        rec.closed_at = new Date().toISOString();
        rec.auto = false;
        rec.pendingSync = true;
        saveDay(date);
        save();
        flush();
        return clone(rec);
      });
    },

    reopenDay: function (date) {
      return wait(0).then(function () {
        requireSession();
        canWrite();
        var today = localDate();
        date = date || today;
        if (date !== today) fail('locked', 'الأيام اللي فاتت مقفولة نهائيًا — مش ممكن تفتحها.');
        var rec = dayRow(date);
        if (!rec || !rec.closed_at) fail('not_found', 'اليوم مفتوح أصلًا.');
        if (rec.auto) fail('locked', 'اليوم ده اتقفل تلقائيًا ومش ممكن يتفتح.');
        rec.closed_at = null;
        rec.snapshot = null;
        rec.auto = false;
        rec.pendingSync = true;
        saveDay(date);
        save();
        flush();
        return true;
      });
    },

    setOpening: function (payload) {
      payload = payload || {};
      return wait(0).then(function () {
        requireSession();
        canWrite();
        var today = localDate();
        var date = payload.date || today;
        if (date !== today) fail('locked', 'افتتاحية اليوم بتتكتب في يومها بس.');
        if (isDayClosed(date)) fail('locked', 'اليوم مقفول — افتحه الأول لو محتاج تعدّل الافتتاحية.');
        var opening = round2(num(payload.opening));
        if (opening < 0) fail('invalid', 'الافتتاحية مش ممكن تكون بالسالب.');
        var rec = ensureDayRecord(date);
        rec.opening_balance = opening;
        rec.opened_at = new Date().toISOString();
        rec.pendingSync = true;
        saveDay(date);
        save();
        flush();
        return clone(rec);
      });
    }
,

    /* --- استيراد عملاء من ملف قديم --- */

    importMerchants: function (payload) {
      payload = payload || {};
      return wait(0).then(function () {
        requireSession();
        canWrite();
        var m = mirror();
        var items = payload.items || [];
        var result = { created: 0, updated: 0, skipped: 0, errors: [] };
        var defaultArea = (m.rep.areas && m.rep.areas[0]) || '';

        return items.reduce(function (chain, it, i) {
          return chain.then(function () {
            var name = String(it.name || '').trim();
            if (name.length < 2) {
              result.errors.push('صف ' + (i + 1) + ': اسم المحل ناقص');
              result.skipped++;
              return null;
            }
            var phone = digits(it.phone);
            if (phone && phone.length !== 11) phone = '';

            var existing = m.clients.filter(function (c) {
              if (phone && digits(c.phone) === phone) return true;
              return !phone && String(c.shop_name || '').trim() === name;
            })[0];

            if (existing) {
              if (it.mode === 'update') {
                existing.shop_name = name;
                existing.owner_name = String(it.ownerName || existing.owner_name || '').trim();
                if (phone) existing.phone = phone;
                existing.pendingSync = true;
                enqueue({
                  kind: 'clientUpdate', key: existing.id,
                  payload: {
                    id: existing.id, shop_name: existing.shop_name, owner_name: existing.owner_name,
                    phone: existing.phone, area_id: existing.area_id, note: existing.note
                  }
                });
                result.updated++;
              } else {
                result.skipped++;
              }
              return null;
            }

            return ensureArea(String(it.area || defaultArea).trim()).then(function (areaId) {
              var row = {
                id: uuid(), shop_name: name, owner_name: String(it.ownerName || '').trim(),
                phone: phone, area_id: areaId, note: String(it.notes || '').trim(),
                is_active: true, created_at: new Date().toISOString(), pendingSync: true
              };
              m.clients.push(row);
              enqueue({
                kind: 'client', key: row.id,
                payload: { id: row.id, shop_name: row.shop_name, owner_name: row.owner_name, phone: row.phone, area_id: row.area_id, note: row.note }
              });
              var opening = round2(num(it.balance));
              if (opening > 0) {
                pushMovement({ merchantId: row.id, type: 'send', amount: opening, method: 'cash', note: 'رصيد افتتاحي (استيراد)', date: localDate() });
              }
              result.created++;
              return null;
            });
          });
        }, Promise.resolve()).then(function () {
          save();
          touchSync();
          return flush().then(function () { return result; });
        });
      });
    },

    /* --- السجل: بحث وفلترة على كل الحركات --- */

    history: function (opts) {
      opts = opts || {};
      return wait(0).then(function () { return hydrate(false); }).then(function (m) {
        var byId = {};
        m.clients.forEach(function (c) { byId[c.id] = c; });

        var list = m.movements.slice();
        if (opts.from) list = list.filter(function (x) { return x.day >= opts.from; });
        if (opts.to) list = list.filter(function (x) { return x.day <= opts.to; });
        if (opts.type) list = list.filter(function (x) { return TYPE_FROM_DB[x.type] === opts.type; });
        if (opts.merchantId) list = list.filter(function (x) { return x.client_id === opts.merchantId; });
        if (opts.area) list = list.filter(function (x) { var c = byId[x.client_id]; return c && areaName(c.area_id) === opts.area; });
        if (opts.search) {
          var q = String(opts.search).trim();
          list = list.filter(function (x) {
            var c = byId[x.client_id];
            if (!c) return false;
            return ((c.shop_name || '') + ' ' + (c.owner_name || '') + ' ' + (c.phone || '') + ' ' + (x.note || '')).indexOf(q) > -1;
          });
        }
        list.sort(function (a, b) { return (b.day + b.created_at) > (a.day + a.created_at) ? 1 : -1; });

        var rows = list.map(function (x) {
          var c = byId[x.client_id] || { shop_name: '—', area_id: null };
          return {
            id: x.id, type: TYPE_FROM_DB[x.type] || x.type, amount: x.amount, method: x.method,
            date: x.day, createdAt: x.created_at, note: x.note || '', receipt: !!x.receipt_path,
            pendingSync: !!x.pendingSync,
            merchantId: x.client_id, merchantName: c.shop_name, area: areaName(c.area_id)
          };
        });

        return {
          rows: rows, count: rows.length,
          sent: sum(rows.filter(function (r) { return r.type === 'send'; })),
          collected: sum(rows.filter(function (r) { return r.type === 'collect'; })),
          cash: sum(rows.filter(function (r) { return r.type === 'collect' && r.method === 'cash'; })),
          merchants: m.clients.map(function (c) { return { id: c.id, name: c.shop_name, area: areaName(c.area_id) }; })
        };
      });
    },

    /* --- طابور المزامنة --- */

    outbox: function () { return wait(0).then(outboxState); },

    sync: function () {
      if (!isOnline()) return Promise.resolve({ online: false, synced: 0, pending: outboxState().pending });
      var before = mirror().outbox.length;
      return flush().then(function (st) {
        var after = mirror().outbox.length;
        touchSync();
        return { online: true, synced: Math.max(0, before - after), pending: st.pending, failed: st.failed };
      });
    },

    isOnline: isOnline,

    exportJson: function () {
      return wait(0).then(function () {
        var m = mirror();
        return {
          exportedAt: new Date().toISOString(),
          app: 'تحصيل',
          backend: 'supabase',
          rep: m.rep,
          access: m.access,
          areas: m.areas,
          clients: m.clients.map(function (c) { return clientOut(c); }),
          movements: m.movements.map(function (x) {
            return {
              id: x.id, clientId: x.client_id, merchantName: (m.clients.filter(function (c) { return c.id === x.client_id; })[0] || {}).shop_name || '—',
              type: TYPE_FROM_DB[x.type] || x.type, amount: x.amount, method: x.method,
              date: x.day, note: x.note || '', receipt: x.receipt_path || null, createdAt: x.created_at
            };
          }),
          days: m.days, handovers: m.handovers,
          pendingQueue: m.outbox.length
        };
      });
    },

    resetAll: function () {
      return SB.signOut().then(function () {
        clearSessionDay();
        M = null;
        try {
          localStorage.removeItem(DB_KEY);
          localStorage.removeItem('tahseel.db.v6');
          localStorage.removeItem('tahseel.session.v6');
        } catch (e) { /* ignore */ }
        return true;
      });
    },

    today: function () { return localDate(); },
    addDays: addDays
  };

  global.API = API;
  global.API.COLLECT_METHODS = COLLECT_METHODS;
  global.API.SEND_METHODS = SEND_METHODS;
  global.API.RET_METHODS = RET_METHODS;
})(window);

/* ==========================================================================
   تحصيل — عميل Supabase صغير (بدون أي مكتبة خارجية)
   --------------------------------------------------------------------------
   بيكلم نفس اللي بيتكلمه supabase-js بس بـ fetch مباشرة، عشان التطبيق
   يفضل بدون build وبدون CDN ويشتغل أوفلاين.

   - المصادقة: /auth/v1/token (باسورد + تجديد)
   - البيانات: /rest/v1/<table> (PostgREST)
   - الدوال:   /rest/v1/rpc/<name>
   - الصور:    /storage/v1/object/...
   ========================================================================== */
(function (global) {
  'use strict';

  var CFG = {
    url: (global.TAHSEEL_BACKEND_URL || 'https://jetzftgnbozruwaqmfwq.supabase.co'),
    key: 'sb_publishable_Jdal9Vwzvrvh0_gOrzfyBw_fVvLKssp',
    /* النطاق الداخلي لأسماء المستخدمين: اسم المستخدم ← <username>@<domain>
       الباك إند بيعمل الحسابات بإيميل داخلي، والتطبيق بيحوّل اسم المستخدم ليه.
       لو النطاق الحقيقي مختلف، ده المكان الوحيد اللي بيتغير. */
    domain: (global.TAHSEEL_AUTH_DOMAIN || 'tahseel.app')
  };

  var SKEY = 'tahseel.sb.session.v1';
  var TIMEOUT = 20000;

  /* ------------------------------------------------------------ الجلسة */

  function loadSession() {
    try { return JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch (e) { return null; }
  }

  function saveSession(s) {
    try {
      if (s) localStorage.setItem(SKEY, JSON.stringify(s));
      else localStorage.removeItem(SKEY);
    } catch (e) { /* ignore */ }
  }

  var session = loadSession();

  function err(code, message, extra) {
    var e = new Error(message);
    e.code = code;
    if (extra) e.detail = extra;
    return e;
  }

  function fetchJson(path, opts) {
    opts = opts || {};
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, opts.timeout || TIMEOUT) : null;
    var headers = opts.headers || {};
    headers['apikey'] = CFG.key;
    if (opts.token) headers['Authorization'] = 'Bearer ' + opts.token;
    else if (!opts.noAuth && session && session.access_token) headers['Authorization'] = 'Bearer ' + session.access_token;

    return fetch(CFG.url + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body,
      cache: 'no-store',
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      var text = res.text();
      return text.then(function (t) {
        var data = null;
        if (t) { try { data = JSON.parse(t); } catch (e) { data = t; } }
        if (!res.ok) {
          var code = (data && (data.error_code || data.code)) || ('http_' + res.status);
          var msg = (data && (data.msg || data.message || data.error_description || data.error)) || ('خطأ من السيرفر (' + res.status + ')');
          var e = err(String(code), String(msg));
          e.status = res.status;
          e.body = data;
          throw e;
        }
        return data;
      });
    }).catch(function (e) {
      if (timer) clearTimeout(timer);
      if (e && e.status) throw e;
      if (e && e.name === 'AbortError') throw err('timeout', 'السيرفر اتأخر في الرد — جرّب تاني.');
      throw err('offline', 'مفيش اتصال بالسيرفر.');
    });
  }

  /* -------------------------------------------------------- المصادقة */

  function emailFor(username) {
    var u = String(username || '').trim().toLowerCase();
    if (u.indexOf('@') > -1) return u;
    return u + '@' + CFG.domain;
  }

  function storeTokens(data) {
    if (!data || !data.access_token) return null;
    session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || (session && session.refresh_token) || null,
      expires_at: Date.now() + ((data.expires_in || 3600) * 1000),
      user: data.user || (session && session.user) || null,
      day: session && session.day
    };
    saveSession(session);
    return session;
  }

  function signIn(username, password) {
    return fetchJson('/auth/v1/token?grant_type=password', {
      method: 'POST',
      noAuth: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailFor(username), password: String(password || '') })
    }).then(function (data) {
      session = null;
      storeTokens(data);
      return session;
    }).catch(function (e) {
      if (e.code === 'invalid_credentials' || e.code === 'invalid_grant') {
        throw err('bad_credentials', 'اسم المستخدم أو كلمة السر غلط.');
      }
      if (e.code === 'email_not_confirmed') {
        throw err('unconfirmed', 'الحساب ده لسه مش متفعّل عند الباك إند — كلّم صاحب الحساب.');
      }
      throw e;
    });
  }

  function refresh() {
    if (!session || !session.refresh_token) return Promise.reject(err('no_session', 'لازم تسجل الدخول.'));
    return fetchJson('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      noAuth: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: session.refresh_token })
    }).then(function (data) { return storeTokens(data); })
      .catch(function (e) {
        if (e.code === 'offline') throw e;
        session = null; saveSession(null);
        throw err('session_expired', 'الجلسة خلصت — سجّل الدخول تاني.');
      });
  }

  function ensureToken() {
    if (!session || !session.access_token) return Promise.reject(err('no_session', 'لازم تسجل الدخول.'));
    if (session.expires_at && session.expires_at - Date.now() > 60000) return Promise.resolve(session.access_token);
    return refresh().then(function (s) { return s.access_token; });
  }

  function signOut() {
    var tok = session && session.access_token;
    session = null;
    saveSession(null);
    if (!tok) return Promise.resolve(true);
    return fetchJson('/auth/v1/logout', { method: 'POST', token: tok, noAuth: true })
      .catch(function () { return true; });
  }

  /* ------------------------------------------------------- البيانات */

  function qs(params) {
    var parts = [];
    Object.keys(params || {}).forEach(function (k) {
      var v = params[k];
      if (v == null) return;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    });
    return parts.length ? '?' + parts.join('&') : '';
  }

  function rest(table) {
    var st = { table: table, method: 'GET', params: {}, body: null, prefer: null };

    function run() {
      return ensureToken().then(function (token) {
        var headers = { 'Content-Type': 'application/json' };
        if (st.prefer) headers['Prefer'] = st.prefer;
        return fetchJson('/rest/v1/' + st.table + qs(st.params), {
          method: st.method, headers: headers, token: token,
          body: st.body == null ? undefined : JSON.stringify(st.body)
        });
      });
    }

    var api = {
      select: function (cols) { st.params.select = cols || '*'; return api; },
      eq: function (k, v) { st.params[k] = 'eq.' + v; return api; },
      in: function (k, list) { st.params[k] = 'in.(' + list.join(',') + ')'; return api; },
      gte: function (k, v) { st.params[k] = 'gte.' + v; return api; },
      lte: function (k, v) { st.params[k] = 'lte.' + v; return api; },
      order: function (col, desc) { st.params.order = col + (desc ? '.desc' : '.asc'); return api; },
      limit: function (n) { st.params.limit = n; return api; },
      single: function () { st.params.limit = 1; return api.then(function (rows) { return (rows && rows[0]) || null; }); },
      insert: function (rows, opts) {
        st.method = 'POST';
        st.body = rows;
        opts = opts || {};
        var pref = ['return=representation'];
        if (opts.onConflict) pref.push('resolution=' + (opts.ignoreDuplicates ? 'ignore-duplicates' : 'merge-duplicates'));
        st.prefer = pref.join(',');
        if (opts.onConflict) st.params.on_conflict = opts.onConflict;
        return run();
      },
      upsert: function (rows, opts) {
        opts = opts || {};
        opts.onConflict = opts.onConflict || 'id';
        return api.insert(rows, opts);
      },
      update: function (patch) {
        st.method = 'PATCH';
        st.body = patch;
        st.prefer = 'return=representation';
        return run();
      },
      delete: function () {
        st.method = 'DELETE';
        st.prefer = 'return=representation';
        return run();
      },
      then: function (res, rej) { return run().then(res, rej); },
      catch: function (rej) { return run().catch(rej); }
    };
    return api;
  }

  function rpc(name, args) {
    return ensureToken().then(function (token) {
      return fetchJson('/rest/v1/rpc/' + name, {
        method: 'POST', token: token,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args || {})
      });
    });
  }

  /* ----------------------------------------------------------- الصور */

  function upload(bucket, path, blob, contentType) {
    return ensureToken().then(function (token) {
      return fetch(CFG.url + '/storage/v1/object/' + bucket + '/' + path, {
        method: 'POST',
        headers: {
          apikey: CFG.key,
          Authorization: 'Bearer ' + token,
          'Content-Type': contentType || 'image/jpeg',
          'x-upsert': 'true'
        },
        body: blob
      }).then(function (res) {
        if (!res.ok) {
          return res.text().then(function (t) {
            var msg = 'مش عارف يرفع الصورة (' + res.status + ')';
            try { msg = JSON.parse(t).message || msg; } catch (e) { /* keep */ }
            throw err('upload_failed', msg);
          });
        }
        return { path: path };
      }).catch(function (e) {
        if (e && e.code) throw e;
        throw err('offline', 'مفيش اتصال — الصورة محفوظة على الجهاز وهتترفع لما النت يرجع.');
      });
    });
  }

  function signedUrl(bucket, path, seconds) {
    return ensureToken().then(function (token) {
      return fetchJson('/storage/v1/object/sign/' + bucket + '/' + path, {
        method: 'POST', token: token,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: seconds || 3600 })
      });
    }).then(function (data) {
      if (!data || !data.signedURL) throw err('sign_failed', 'مش عارف يجيب رابط الصورة.');
      return CFG.url + '/storage/v1' + data.signedURL;
    });
  }

  /* -------------------------------------------------- دوال السيرفر (Edge) */

  function invoke(name, body) {
    return ensureToken().then(function (token) {
      return fetchJson('/functions/v1/' + name, {
        method: 'POST', token: token,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {})
      });
    }).catch(function (e) {
      if (e && e.status && e.body && (e.body.error || e.body.message)) {
        var msg = e.body.error_description || e.body.error || e.body.message;
        var err2 = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
        err2.code = String(e.body.error || e.body.code || e.status);
        err2.status = e.status;
        throw err2;
      }
      throw e;
    });
  }

  global.SB = {
    config: CFG,
    emailFor: emailFor,
    session: function () { return session; },
    signedIn: function () { return !!(session && session.access_token); },
    user: function () { return session && session.user; },
    signIn: signIn,
    signOut: signOut,
    refresh: refresh,
    ensureToken: ensureToken,
    rest: rest,
    rpc: rpc,
    invoke: invoke,
    upload: upload,
    signedUrl: signedUrl,
    isOnline: function () { try { return navigator.onLine !== false; } catch (e) { return true; } }
  };
})(window);

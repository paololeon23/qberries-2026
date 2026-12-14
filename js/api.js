/* GET/POST a Google Apps Script. Reintentos ante fallos de red/DNS temporales. */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});

  function apiUrl() {
    return String((QBE.config && QBE.config.apiUrl) || "").trim();
  }
  function online() {
    try { if (navigator && navigator.onLine === false) return false; } catch (err) {}
    return true;
  }
  function netMessage(err) {
    var msg = String((err && (err.message || err.name)) || err || "");
    var low = msg.toLowerCase();
    if (low.indexOf("failed to fetch") >= 0 || low.indexOf("networkerror") >= 0 || low.indexOf("err_name_not_resolved") >= 0) {
      return "No hay conexión con Google Apps Script (red/DNS). Revise internet o VPN e intente de nuevo.";
    }
    if (low.indexOf("abort") >= 0) return "La petición tardó demasiado. Intente de nuevo.";
    return msg || "No se pudo completar.";
  }
  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }
  function parseBody(res) {
    return res.text().then(function (t) {
      var data = null;
      try { data = t ? JSON.parse(t) : null; } catch (err) {}
      return { res: res, data: data, raw: t };
    });
  }
  function withRetry(fn, retries, waitMs) {
    retries = retries == null ? ((QBE.config && QBE.config.retries) || 2) : retries;
    waitMs = waitMs || 700;
    var attempt = 0;
    function run() {
      return fn().catch(function (err) {
        attempt += 1;
        if (attempt > retries) throw err;
        return sleep(waitMs * attempt).then(run);
      });
    }
    return run();
  }
  function fetchJson(url, timeout) {
    return withRetry(function () {
      var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, timeout || 25000);
      return fetch(url, {
        method: "GET",
        cache: "no-store",
        redirect: "follow",
        mode: "cors",
        credentials: "omit",
        signal: ctrl ? ctrl.signal : undefined,
      }).then(parseBody).then(function (out) {
        if (!out.res.ok) throw { status: out.res.status, message: "No se pudo leer la planilla." };
        return out.data;
      }).catch(function (err) {
        throw { message: netMessage(err), cause: err };
      }).finally(function () { clearTimeout(timer); });
    });
  }
  function post(action, payload, opts) {
    var url = apiUrl();
    if (!url) return Promise.reject({ message: "Falta configurar la conexión de la planilla." });
    opts = opts || {};
    var timeout = opts.timeoutMs || (QBE.config && QBE.config.timeoutMs) || 40000;
    return withRetry(function () {
      var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, timeout);
      return fetch(url, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action: action, payload: payload || {} }),
        cache: "no-store",
        redirect: "follow",
        mode: "cors",
        credentials: "omit",
        signal: ctrl ? ctrl.signal : undefined,
      }).then(parseBody).then(function (out) {
        if (!out.res.ok || (out.data && out.data.ok === false)) {
          throw { message: (out.data && out.data.message) || "No se pudo completar." };
        }
        return out.data;
      }).catch(function (err) {
        if (err && err.message && !err.cause) throw err;
        throw { message: netMessage(err), cause: err };
      }).finally(function () { clearTimeout(timer); });
    }, opts.retries, opts.waitMs);
  }
  function login(payload) {
    return post("login", payload);
  }
  function loadHe(opts) {
    opts = opts || {};
    var url = apiUrl();
    if (!url || !online()) return Promise.resolve(null);
    var sep = url.indexOf("?") >= 0 ? "&" : "?";
    /* Paralelo + caché servidor: año completo en segundos, no minutos. */
    var timeoutMs = Math.max((QBE.config && QBE.config.timeoutMs) || 60000, 120000);
    var wantSize = Number(opts.pageSize) || 6000;
    var concurrency = Math.max(2, Math.min(5, Number(opts.concurrency) || 4));
    function ok(data) {
      if (!data || data.ok === false) throw { message: (data && data.message) || "El servidor no devolvió horas extras." };
      return data;
    }
    function fetchPageOnce(page, pageSize) {
      /* Sin fresh=1: usa caché gzip del servidor (rápido). */
      var q = "action=he&page=" + page +
        "&pageSize=" + (pageSize || wantSize) +
        "&_=" + Date.now();
      return fetchJson(url + sep + q, timeoutMs).then(ok);
    }
    function fetchPage(page, pageSize) {
      return fetchPageOnce(page, pageSize).catch(function () {
        return sleep(500).then(function () { return fetchPageOnce(page, pageSize); });
      }).catch(function () {
        return sleep(1000).then(function () { return fetchPageOnce(page, pageSize); });
      });
    }
    function mapPool(items, limit, worker) {
      var idx = 0;
      var out = new Array(items.length);
      function next() {
        if (idx >= items.length) return Promise.resolve();
        var i = idx;
        idx += 1;
        return Promise.resolve(worker(items[i], i)).then(function (val) {
          out[i] = val;
          return next();
        });
      }
      var starters = [];
      var c;
      for (c = 0; c < Math.min(limit, items.length); c += 1) starters.push(next());
      return Promise.all(starters).then(function () { return out; });
    }
    return fetchPage(0, wantSize).then(function (first) {
      var pages = Number(first && first.pages) || 1;
      var total = Number(first && first.total) || ((first.records || []).length);
      if (first && !first.total) first.total = total;
      if (typeof opts.onPage === "function") {
        try { opts.onPage(first, { page: 0, pages: pages, total: total, done: pages <= 1 }); } catch (errPg) {}
      }
      if (pages <= 1) return first;
      var pageSize = Number(first.pageSize) || wantSize;
      var pageNums = [];
      var p;
      for (p = 1; p < pages; p += 1) pageNums.push(p);
      var slots = new Array(pages);
      slots[0] = (first.records || []).slice();
      var got = (first.records || []).length;
      return mapPool(pageNums, concurrency, function (pageNum) {
        return fetchPage(pageNum, pageSize).then(function (part) {
          var rows = (part && part.records) || [];
          slots[pageNum] = rows;
          got += rows.length;
          var merged = [];
          var i;
          for (i = 0; i < slots.length; i += 1) {
            if (slots[i] && slots[i].length) merged = merged.concat(slots[i]);
          }
          first.records = merged;
          first.total = total || got;
          if (typeof opts.onPage === "function") {
            try {
              opts.onPage(first, {
                page: pageNum,
                pages: pages,
                total: total || got,
                done: got >= total || merged.length >= total,
              });
            } catch (errPg2) {}
          }
          return rows;
        });
      }).then(function () {
        var all = [];
        var j;
        for (j = 0; j < slots.length; j += 1) {
          if (slots[j] && slots[j].length) all = all.concat(slots[j]);
        }
        first.records = all;
        first.total = total || all.length;
        if (typeof opts.onPage === "function") {
          try {
            opts.onPage(first, { page: pages - 1, pages: pages, total: first.total, done: true });
          } catch (errDone) {}
        }
        return first;
      });
    }).catch(function () {
      return post("he", {}).then(ok);
    });
  }

  function pushHe(pack) {
    var n = ((pack && pack.records) || []).length;
    /* Más filas → más tiempo de red/servidor; no cortar la subida a medias. */
    var timeoutMs = Math.max(
      (QBE.config && QBE.config.timeoutMs) || 40000,
      90000,
      Math.min(300000, 60000 + Math.ceil(n / 500) * 15000)
    );
    var replace = !(pack && (pack.replace === false || pack.replace === "false" || pack.replace === 0));
    return post("push", {
      records: (pack && pack.records) || [],
      areas: (pack && pack.areas) || [],
      sheets: (pack && pack.sheets) || [],
      generatedAt: (pack && pack.generatedAt) || "",
      fileName: (pack && pack.fileName) || "",
      /* true = snapshot completo ya mergeado; false = combinar en HE_OFICIAL. */
      replace: replace,
    }, { timeoutMs: timeoutMs, retries: 2 });
  }

  function pushRemun(trabajadores) {
    var list = trabajadores || [];
    var n = list.length;
    var timeoutMs = Math.max(
      (QBE.config && QBE.config.timeoutMs) || 40000,
      60000,
      Math.min(240000, 45000 + Math.ceil(n / 200) * 12000)
    );
    return post("remun_push", {
      trabajadores: list,
      generatedAt: new Date().toISOString(),
      replace: true,
    }, { timeoutMs: timeoutMs, retries: 2 });
  }

  function upsertRemun(trabajador) {
    return post("remun_upsert", {
      trabajador: trabajador || {},
    }, { timeoutMs: 45000, retries: 2 });
  }

  function deleteRemun(dni) {
    return post("remun_delete", {
      dni: String(dni || "").replace(/\D/g, ""),
    }, { timeoutMs: 45000, retries: 2 });
  }

  function loadHeMeta() {
    var url = apiUrl();
    if (!url || !online()) return Promise.resolve(null);
    var sep = url.indexOf("?") >= 0 ? "&" : "?";
    var timeoutMs = Math.min(Math.max((QBE.config && QBE.config.timeoutMs) || 60000, 20000), 45000);
    function ok(data) {
      if (!data || data.ok === false) throw { message: (data && data.message) || "Meta no disponible." };
      return data;
    }
    return fetchJson(url + sep + "action=meta&_=" + Date.now(), timeoutMs)
      .then(ok)
      .catch(function () {
        return post("meta", {}).then(ok);
      });
  }

  function loadRemun() {
    var url = apiUrl();
    if (!url || !online()) return Promise.resolve(null);
    var sep = url.indexOf("?") >= 0 ? "&" : "?";
    function ok(data) {
      if (!data || data.ok === false) {
        throw { message: (data && data.message) || "El servidor no devolvió remuneración." };
      }
      /* Debe ser catálogo remun, no el pack de HE. */
      if (!Array.isArray(data.trabajadores) && Array.isArray(data.records)) {
        throw { message: "El GET no devolvió remuneración (respuesta de HE)." };
      }
      if (data.source && data.source !== "remun" && !Array.isArray(data.trabajadores)) {
        throw { message: "Respuesta de remuneración inválida." };
      }
      if (!Array.isArray(data.trabajadores)) data.trabajadores = [];
      if (data.total == null) data.total = data.trabajadores.length;
      return data;
    }
    var timeout = Math.max((QBE.config && QBE.config.timeoutMs) || 60000, 90000);
    return fetchJson(url + sep + "action=remun&fresh=1&_=" + Date.now(), timeout)
      .then(ok)
      .catch(function (err1) {
        return post("remun_get", {}, { timeoutMs: timeout }).then(ok).catch(function (err2) {
          throw err2 || err1;
        });
      });
  }

  QBE.api = {
    url: apiUrl,
    loadHe: loadHe,
    loadHeMeta: loadHeMeta,
    loadRemun: loadRemun,
    login: login,
    pushHe: pushHe,
    pushRemun: pushRemun,
    upsertRemun: upsertRemun,
    deleteRemun: deleteRemun,
    online: online,
    post: post,
  };
})(typeof window !== "undefined" ? window : globalThis);

/* Debounce, rAF, caché y medición. Evita trabajo repetido al filtrar. */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var timers = {};
  function raf(fn) {
    if (root.requestAnimationFrame) return root.requestAnimationFrame(fn);
    return setTimeout(fn, 16);
  }
  function caf(id) {
    if (root.cancelAnimationFrame) return root.cancelAnimationFrame(id);
    clearTimeout(id);
  }

  function debounce(fn, ms, id) {
    id = id || fn;
    return function () {
      var args = arguments;
      var ctx = this;
      var key = typeof id === "string" ? id : "d";
      if (timers[key]) clearTimeout(timers[key]);
      timers[key] = setTimeout(function () {
        timers[key] = 0;
        fn.apply(ctx, args);
      }, ms);
    };
  }

  function throttleRaf(fn) {
    var scheduled = 0;
    var lastArgs;
    return function () {
      lastArgs = arguments;
      if (scheduled) return;
      scheduled = raf(function () {
        scheduled = 0;
        fn.apply(null, lastArgs);
      });
    };
  }

  var mem = {};
  function cacheGet(key, maxAge) {
    var hit = mem[key];
    if (!hit) return null;
    if (maxAge && Date.now() - hit.at > maxAge) return null;
    return hit.val;
  }
  function cacheSet(key, val) {
    mem[key] = { at: Date.now(), val: val };
    return val;
  }
  function cacheClear() {
    mem = {};
  }

  function lsGet(key) {
    try {
      var raw = root.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }
  function lsSet(key, val) {
    try {
      var raw = JSON.stringify(val);
      /* ~4.5 MB: caché chica en localStorage. Packs grandes van a IndexedDB. */
      if (raw.length > 4500000) return false;
      root.localStorage.setItem(key, raw);
      return true;
    } catch (err) {
      return false;
    }
  }

  var IDB_NAME = "qbe.he";
  var IDB_STORE = "packs";
  var idbPromise = null;
  function idbOpen() {
    if (!root.indexedDB) return Promise.reject(new Error("no-idb"));
    if (idbPromise) return idbPromise;
    idbPromise = new Promise(function (resolve, reject) {
      var req = root.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("idb-open")); };
    });
    return idbPromise;
  }
  function idbGet(key) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, "readonly");
        var req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    }).catch(function () { return null; });
  }
  function idbSet(key, val) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(val, key);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
        tx.onabort = function () { resolve(false); };
      });
    }).catch(function () { return false; });
  }
  function idbDel(key) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).delete(key);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
      });
    }).catch(function () { return false; });
  }
  /** Guarda pack: packs grandes → IndexedDB directo (evita Tracking Prevention / cuota). */
  function packSet(key, val) {
    var n = ((val && val.records) || []).length;
    if (n > 2500) return idbSet(key, val);
    if (lsSet(key, val)) {
      idbDel(key);
      return Promise.resolve(true);
    }
    return idbSet(key, val);
  }
  function packGet(key) {
    return idbGet(key).then(function (fromIdb) {
      if (fromIdb) return fromIdb;
      return lsGet(key);
    });
  }
  function packDel(key) {
    try { root.localStorage.removeItem(key); } catch (err) {}
    return idbDel(key);
  }

  function nowMs() {
    return (root.performance && performance.now) ? performance.now() : Date.now();
  }

  /* Cede el hilo al navegador para que el loader no se congele. */
  function yieldToUi() {
    return new Promise(function (resolve) {
      raf(function () { raf(resolve); });
    });
  }

  QBE.perf = {
    debounce: debounce,
    throttleRaf: throttleRaf,
    raf: raf,
    caf: caf,
    cacheGet: cacheGet,
    cacheSet: cacheSet,
    cacheClear: cacheClear,
    lsGet: lsGet,
    lsSet: lsSet,
    packGet: packGet,
    packSet: packSet,
    packDel: packDel,
    nowMs: nowMs,
    yieldToUi: yieldToUi,
  };
})(typeof window !== "undefined" ? window : globalThis);

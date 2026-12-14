/* Orquesta filtros, KPI, gráficos, planilla Validar/Subir y sueldos. */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var pack = { records: [], areas: [], source: "empty", sheets: [], generatedAt: "", fingerprint: "" };
  var filtered = [];
  var agg = null;
  var busy = false;
  var lastFilterKey = "";
  var pendingFiles = [];
  var localLots = [];
  var awaitingCloud = false;
  var processingLots = false;
  var previewMode = false;
  var chartActividad = "";
  var LOTS_KEY = (QBE.config && QBE.config.lotsKey) || "qbe.he.planilla.lots";
  var CACHE_META_KEY = "qbe.he.pack.meta";

  function $(id) { return document.getElementById(id); }

  function setDateInputs(desde, hasta) {
    var a = $("f-desde");
    var b = $("f-hasta");
    if (a) a.value = desde || "";
    if (b) b.value = hasta || "";
    if (QBE.datepicker && QBE.datepicker.refresh) {
      QBE.datepicker.refresh("f-desde");
      QBE.datepicker.refresh("f-hasta");
    }
  }

  function paintChartCrossChip() {
    var chip = $("chart-cross-chip");
    if (!chip) return;
    if (!chartActividad) {
      chip.hidden = true;
      chip.innerHTML = "";
      return;
    }
    chip.hidden = false;
    chip.innerHTML =
      '<span>Actividad: <b>' + String(chartActividad).replace(/</g, "&lt;") + "</b></span>" +
      '<button type="button" id="chart-cross-clear" aria-label="Quitar filtro de actividad">×</button>';
  }

  function clearChartActividad() {
    if (!chartActividad) return;
    chartActividad = "";
    paintChartCrossChip();
  }

  function applyChartPick(pick) {
    if (!pick || !pick.dim) return;
    var dim = pick.dim;
    var val = pick.value;
    var cur = QBE.filters.current();

    if (dim === "fundo") {
      var fVal = QBE.data && QBE.data.fundoKey ? QBE.data.fundoKey(val) : String(val);
      var fNow = (cur.fundo && cur.fundo[0]) || "";
      clearChartActividad();
      setSelectValue("f-fundo", String(fNow) === String(fVal) ? "*" : String(fVal));
      onFilter();
      return;
    }
    if (dim === "area") {
      var aVal = QBE.data && QBE.data.areaKey ? QBE.data.areaKey(val) : String(val);
      var aNow = (cur.area && cur.area[0]) || "";
      /* Al filtrar por área, limpia actividad previa para no dejar recortes raros. */
      clearChartActividad();
      setSelectValue("f-area", String(aNow) === String(aVal) ? "*" : String(aVal));
      onFilter();
      return;
    }
    if (dim === "mes") {
      var mNow = (cur.mes && cur.mes[0]) || "";
      var mVal = Number(val);
      if (!(mVal >= 1 && mVal <= 12)) return;
      clearChartActividad();
      if (Number(mNow) === mVal) {
        setSelectValue("f-mes", "*");
      } else {
        setSelectValue("f-mes", String(mVal));
      }
      onFilter();
      return;
    }
    if (dim === "fecha") {
      var ymd = String(val || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return;
      clearChartActividad();
      if (cur.desde === ymd && cur.hasta === ymd) {
        setDateInputs("", "");
        onFilter();
        return;
      }
      var month = Number(ymd.slice(5, 7));
      /* Evita que onFilter limpie las fechas al cambiar de mes. */
      onFilter._mesKey = String(month);
      setSelectValue("f-mes", String(month));
      setSelectValue("f-semana", "*");
      setDateInputs(ymd, ymd);
      onFilter();
      return;
    }
    if (dim === "actividad") {
      var next = String(val || "").trim().toUpperCase();
      if (!next) return;
      var turningOff = chartActividad === next;
      chartActividad = turningOff ? "" : next;
      paintChartCrossChip();
      QBE.table.resetPage();
      if (!turningOff) {
        /* Enfoca la actividad: limpia área/fundo para que los 4 gráficos = esas horas. */
        onFilter._skipActClear = true;
        setSelectValue("f-area", "*");
        setSelectValue("f-fundo", "*");
        onFilter();
        onFilter._skipActClear = false;
      } else {
        refresh();
      }
      if (QBE.audit) {
        QBE.audit.add("Filtro gráfico", chartActividad ? ("Actividad: " + chartActividad) : "Actividad: todas");
      }
    }
  }

  /** Diferir trabajo pesado sin bloquear el hilo (evita Violation setTimeout). */
  function scheduleIdle(fn, delay) {
    delay = Number(delay) || 0;
    var run = function () {
      try { fn(); } catch (err) {}
    };
    var start = function () {
      if (root.requestIdleCallback) {
        root.requestIdleCallback(function () { run(); }, { timeout: Math.max(120, delay + 120) });
        return;
      }
      if (QBE.perf && QBE.perf.yieldToUi) {
        QBE.perf.yieldToUi().then(run);
        return;
      }
      setTimeout(run, Math.max(16, delay));
    };
    if (delay > 0) setTimeout(start, delay);
    else start();
  }

  function wipeLocalExamples() {
    var flag = "qbe.he.clean.v4";
    try {
      if (root.localStorage && root.localStorage.getItem(flag) === "1") return;
      /* No borrar cacheKey: mantiene la última planilla para no asustar con panel vacío. */
      root.localStorage.removeItem(QBE.config.lotsKey || "qbe.he.planilla.lots");
      root.localStorage.removeItem("qbe.he.rates");
      root.localStorage.removeItem("qbe.he.audit");
      root.localStorage.setItem(flag, "1");
    } catch (err) {}
    if (QBE.remuneracion && QBE.remuneracion.boot) QBE.remuneracion.boot();
  }

  function packFingerprint(data, records) {
    if (data && data.fingerprint) return String(data.fingerprint);
    var list = records || (data && data.records) || [];
    var n = list.length;
    if (!n) return "0";
    var first = String((list[0] && list[0].fecha) || "");
    var last = String((list[n - 1] && list[n - 1].fecha) || "");
    var mid = list[Math.floor(n / 2)];
    var midF = String((mid && mid.fecha) || "");
    var sampleHrs = Number((list[0] && list[0].hrs) || 0) +
      Number((list[n - 1] && list[n - 1].hrs) || 0) +
      Number((mid && mid.hrs) || 0);
    var total = Number((data && data.total) != null ? data.total : n) || n;
    return total + "|" + first + "|" + midF + "|" + last + "|" + Math.round(sampleHrs * 100);
  }

  function normalizeCachedPack(data) {
    if (!data || !Array.isArray(data.records) || !data.records.length) return null;
    if (data.source && data.source !== "api" && data.source !== "cache") return null;
    data.fingerprint = data.fingerprint || packFingerprint(data, data.records);
    return data;
  }
  function readCachedPack() {
    return normalizeCachedPack(QBE.perf.lsGet(QBE.config.cacheKey));
  }
  function readCachedPackAsync() {
    if (!QBE.perf.packGet) return Promise.resolve(readCachedPack());
    return QBE.perf.packGet(QBE.config.cacheKey).then(normalizeCachedPack);
  }

  function writeCacheMeta(fp, total, generatedAt) {
    try {
      QBE.perf.lsSet(CACHE_META_KEY, {
        fingerprint: String(fp || "0"),
        total: Number(total) || 0,
        generatedAt: String(generatedAt || ""),
        at: Date.now(),
      });
    } catch (err) {}
  }

  function setPlanillaLocked(on) {
    awaitingCloud = !!on;
    var card = document.querySelector(".planilla-card");
    if (card) card.classList.toggle("is-locked", !!on);
    var drop = $("excel-drop");
    if (drop) drop.setAttribute("aria-disabled", on ? "true" : "false");
    setPendingButtons(!on && pendingFiles.length > 0, !on && localLots.length > 0);
    if (on) {
      var v = $("btn-validar");
      var s = $("btn-subir");
      if (v) v.disabled = true;
      if (s) s.disabled = true;
    }
  }

  function showCloudDock(show) {
    var dock = $("cloud-dock");
    if (!dock) return;
    dock.hidden = !show;
  }

  function hideCloudFlow() {
    showCloudDock(false);
    setPlanillaLocked(false);
  }
  function setStatus(text, kind) {
    var el = $("src-status");
    if (!el) return;
    el.textContent = text;
    el.className = "src-status" + (kind ? " " + kind : "");
  }
  function setPlanillaStatus(text, kind) {
    var el = $("planilla-status");
    if (!el) return;
    el.textContent = text;
    el.className = "src-status" + (kind ? " " + kind : "");
  }
  function setLoading(on, text) {
    var el = $("loading");
    if (!el) return;
    clearTimeout(setLoading._hideT);
    if (on) {
      el.hidden = false;
      el.classList.add("is-on");
      el.setAttribute("aria-busy", "true");
    } else {
      /* Cierra suave: evita el pestañeo al revelar la vista ya lista. */
      el.setAttribute("aria-busy", "false");
      el.classList.remove("is-on");
      setLoading._hideT = setTimeout(function () {
        if (!el.classList.contains("is-on")) el.hidden = true;
      }, 100);
    }
    var t = $("loading-text");
    if (t && text) t.textContent = text;
    var title = el.querySelector(".loading-title");
    if (title && on && text) {
      if (/procesando|leyendo excel|calculando|\/\d+\s*·|trabajando…|finalizando lote/i.test(text)) title.textContent = "Procesando archivos";
      else if (/gráficos|dashboard|preview|preparando panel/i.test(text)) title.textContent = "Cargando dashboard";
      else if (/subiendo|preparando|combinando|actualizando panel|finalizando/i.test(text)) title.textContent = "Subiendo al sistema";
      else if (/nube/i.test(text)) title.textContent = "Transferencia a la nube";
      else if (/Validando/i.test(text)) title.textContent = "Validación de datos";
      else if (/consultando|servidor/i.test(text)) title.textContent = "Transferencia de datos";
      else title.textContent = "Transferencia de datos";
    } else if (title && !on) {
      title.textContent = "Transferencia de datos";
    }
  }
  function filterLabel() {
    var f = QBE.filters.current();
    var bits = [];
    function one(id, label) {
      var el = $(id);
      if (!el || !el.value || el.value === "*") return;
      bits.push(label + " " + el.options[el.selectedIndex].text);
    }
    one("f-mes", "Mes");
    one("f-semana", "Semana");
    one("f-fundo", "Fundo");
    one("f-area", "Área");
    if (f.desde) bits.push("Desde " + f.desde);
    if (f.hasta) bits.push("Hasta " + f.hasta);
    if (f.q) bits.push('Búsqueda "' + f.q + '"');
    return bits.length ? bits.join(" · ") : "Todos los registros";
  }

  function applyMoney(records) {
    if (QBE.rates && QBE.rates.apply) return QBE.rates.apply(records || []);
    return records || [];
  }

  function completeRecordsRange(records, from, to) {
    var P = QBE.parser;
    var jornada = (P && P.JORNADA_BASE) || 9.6;
    if (!P || !records) return;
    var i;
    for (i = from; i < to; i += 1) {
      var r = records[i];
      if (!r) continue;
      if (r.fecha && /^\d{4}-\d{2}-\d{2}/.test(String(r.fecha))) {
        r.anio = Number(String(r.fecha).slice(0, 4)) || 0;
        r.mes = Number(String(r.fecha).slice(5, 7)) || 0;
        r.semana = P.isoWeek(r.fecha) || 0;
      } else {
        if (!Number(r.semana) && r.fecha) r.semana = P.isoWeek(r.fecha);
        if (!Number(r.anio) && r.fecha) r.anio = Number(String(r.fecha).slice(0, 4)) || 0;
        if (!Number(r.mes) && r.fecha) r.mes = Number(String(r.fecha).slice(5, 7)) || 0;
      }
      if (r.mes && !r.mesNombre) r.mesNombre = P.mesNombre(r.mes);
      if (r.fecha && !r.fechaLarga) r.fechaLarga = P.fechaLarga(r.fecha);
      if (r.fecha && !r.fechaCorta && P.fechaCorta) r.fechaCorta = P.fechaCorta(r.fecha);
      if (!r.fundo && r.etapa) r.fundo = r.etapa;
      if (!r.etapa && r.fundo) r.etapa = r.fundo;
      if (!r.actividad && r.cargo) r.actividad = r.cargo;
      if (!r.cargo && r.actividad) r.cargo = r.actividad;
      if (QBE.data && QBE.data.areaFromRecord) r.area = QBE.data.areaFromRecord(r);
      else if (QBE.data && QBE.data.areaKey) r.area = QBE.data.areaKey(r.area);
      if (r.cargo) r.cargo = String(r.cargo).replace(/\bCOSEHA\b/gi, "COSECHA");
      if (r.actividad) r.actividad = String(r.actividad).replace(/\bCOSEHA\b/gi, "COSECHA");
      /* Relojes HH:mm (corrige 1899-12-30 de Excel/GAS). */
      if (P.formatClockList) {
        if (r.hInicio) r.hInicio = P.formatClockList(r.hInicio);
        if (r.hFin) r.hFin = P.formatClockList(r.hFin);
      }
      if (P.hoursFromClockFields && (r.hInicio || r.hFin)) {
        var fromClocks = P.hoursFromClockFields(r.hInicio, r.hFin);
        if (fromClocks > 0) {
          r.totalHrs = fromClocks;
          r.hrs = Math.max(0, Math.round((fromClocks - jornada) * 100) / 100);
          r.hrsHe = r.hrs;
        }
      }
      /* HE = Total − 9.6. Si hay totalHrs, siempre recalcular (corrige hrsHe=9.6 mal guardado). */
      (function () {
        var tot = Number(r.totalHrs) || 0;
        var he = Number(r.hrsHe);
        var h = Number(r.hrs);
        if (tot > jornada) {
          var extras = Math.max(0, Math.round((tot - jornada) * 100) / 100);
          r.hrsHe = extras;
          r.hrs = extras;
          return;
        }
        if (he > 0 && Math.abs(he - jornada) < 0.05) he = 0;
        if (h > 0 && Math.abs(h - jornada) < 0.05) h = 0;
        if (h > jornada) {
          r.totalHrs = h;
          r.hrs = Math.max(0, Math.round((h - jornada) * 100) / 100);
          r.hrsHe = r.hrs;
          return;
        }
        if (he > 0) {
          r.hrsHe = he;
          r.hrs = he;
        } else if (h > 0) {
          r.hrs = h;
          r.hrsHe = h;
        } else {
          r.hrs = 0;
          r.hrsHe = 0;
        }
      })();
      if (!(Number(r.totalHrs) > 0) && Number(r.hrs) > 0) {
        r.totalHrs = Math.round((Number(r.hrs) + jornada) * 100) / 100;
      }
      if (!(Number(r.jornada) > 0)) r.jornada = jornada;
    }
  }

  function completeRecords(records) {
    records = records || [];
    if (!QBE.parser) return applyMoney(records);
    completeRecordsRange(records, 0, records.length);
    return applyMoney(records);
  }

  /* Por chunks: no congela la UI con decenas de miles de HE. */
  function completeRecordsAsync(records) {
    records = records || [];
    if (!records.length) return Promise.resolve(records);
    if (!QBE.parser) return Promise.resolve(applyMoney(records));
    var i = 0;
    var CHUNK = 2500;
    return new Promise(function (resolve) {
      function tick() {
        var end = Math.min(i + CHUNK, records.length);
        completeRecordsRange(records, i, end);
        i = end;
        if (i >= records.length) {
          applyMoney(records);
          resolve(records);
          return;
        }
        yieldUi().then(tick);
      }
      tick();
    });
  }

  function mergeAreaList() {
    var seen = {};
    var out = [];
    function add(list) {
      (list || []).forEach(function (a) {
        var k = QBE.data.areaKey ? QBE.data.areaKey(a) : String(a || "").toUpperCase();
        if (!k || seen[k]) return;
        seen[k] = 1;
        out.push(k);
      });
    }
    for (var i = 0; i < arguments.length; i += 1) add(arguments[i]);
    out.sort(QBE.data.compareArea || undefined);
    return out;
  }

  function catalogAreas() {
    var fromPack = pack.areas || [];
    var fromRecs = (QBE.data.optionsFrom(pack.records).areas || []);
    var always = (QBE.data && QBE.data.AREAS_SIEMPRE) || ["ASEG. CALIDAD"];
    return mergeAreaList(fromPack, fromRecs, always);
  }

  function usePack(next, source) {
    if (QBE.select && QBE.select.closeAll) QBE.select.closeAll();
    var raw = (next && next.records) || [];
    /* Packs grandes: no congelar con completeRecords síncrono (48k+ filas). */
    var heavy = !(next && next.skipComplete) && raw.length > 4000;
    var skipComplete = !!(next && next.skipComplete) || heavy;
    var records = skipComplete ? raw : completeRecords(raw);
    source = source || (next && next.source) || "api";
    var areas = source === "empty"
      ? []
      : mergeAreaList(
        next && next.areas,
        pack.areas,
        skipComplete ? [] : ((QBE.data.optionsFrom(records).areas) || [])
      );
    pack = {
      records: records,
      areas: areas,
      source: source,
      sheets: (next && next.sheets) || [],
      generatedAt: (next && next.generatedAt) || "",
      fileName: (next && next.fileName) || pack.fileName || "",
      fingerprint: (next && next.fingerprint) || packFingerprint(next, records),
      total: (next && next.total != null) ? Number(next.total) : records.length,
    };
    QBE.perf.cacheClear();
    var opts = skipComplete
      ? { areas: catalogAreas(), fundos: [], meses: [], semanas: [] }
      : QBE.data.optionsFrom(pack.records);
    opts.areas = catalogAreas();
    if (skipComplete && QBE.data && QBE.data.optionsFrom) {
      /* Filtros en idle: no bloquear el hilo (evita Violation setTimeout). */
      scheduleIdle(function () {
        try {
          var full = QBE.data.optionsFrom(pack.records);
          full.areas = catalogAreas();
          if (!(QBE.filters.current().mes || []).length) full.semanas = [];
          QBE.filters.render(full);
          lockCascadeFilters(QBE.filters.current());
        } catch (errOpts) {}
      });
    }
    var curF = QBE.filters.current();
    if (!(curF.mes && curF.mes.length)) opts.semanas = [];
    QBE.filters.render(opts);
    lockCascadeFilters(curF);
    QBE.table.resetPage();
    if (next && next.skipRefresh) {
      persist();
    } else if (skipComplete) {
      persist();
      scheduleIdle(function () {
        try { refresh(); } catch (errRef) {}
      });
      scheduleIdle(function () {
        try { if (QBE.charts && QBE.charts.resize) QBE.charts.resize(); } catch (errRz) {}
      }, 80);
      if (heavy && completeRecordsAsync) {
        completeRecordsAsync(pack.records).then(function (done) {
          if (pack.records !== done && pack.records !== records) return;
          pack.records = done || pack.records;
          scheduleIdle(function () {
            try { refresh(); } catch (errRef2) {}
            persist();
          });
        });
      }
    } else {
      refresh();
      persist();
    }
    var n = pack.records.length;
    var extra = pack.sheets.length ? " · " + pack.sheets.length + " hoja" + (pack.sheets.length === 1 ? "" : "s") : "";
    if (source === "excel") {
      setStatus("Sistema local · " + n.toLocaleString("es-PE") + " horas extras" + extra, "ok");
      setPlanillaStatus("En el sistema" + (pack.fileName ? " · " + pack.fileName : "") + " · " + n.toLocaleString("es-PE") + " registros HE.", "ok");
    } else if (source === "api" || source === "cache") {
      if (n) {
        setStatus(
          (source === "cache" ? "Copia local · " : "Planilla en línea · ") +
            n.toLocaleString("es-PE") + " registros" + extra,
          "ok"
        );
      } else setStatus("La planilla en línea no tiene filas de horas extras todavía.", "warn");
      setPlanillaStatus("Sin carga pendiente. El panel puede leer la planilla en línea.", "");
    } else {
      setStatus("Sin datos. Valide un Reporte_Horas y súbalo al sistema.", "");
      setPlanillaStatus("Sin carga pendiente.", "");
    }
  }

  function persist() {
    if (pack.source === "empty") {
      if (QBE.perf.packDel) QBE.perf.packDel(QBE.config.cacheKey);
      else try { root.localStorage.removeItem(QBE.config.cacheKey); } catch (err) {}
      writeCacheMeta("0", 0, "");
      return;
    }
    /* Cachea API/cache/excel (IndexedDB si el año no cabe en localStorage). */
    if (pack.source === "api" || pack.source === "cache" || pack.source === "excel") {
      var payload = {
        records: pack.records,
        areas: pack.areas || [],
        source: pack.source === "excel" ? "excel" : "api",
        sheets: pack.sheets,
        generatedAt: pack.generatedAt,
        fileName: pack.fileName || "",
        fingerprint: pack.fingerprint || packFingerprint(pack, pack.records),
        total: pack.total != null ? pack.total : (pack.records || []).length,
      };
      writeCacheMeta(payload.fingerprint, payload.total, pack.generatedAt);
      var saver = QBE.perf.packSet
        ? QBE.perf.packSet(QBE.config.cacheKey, payload)
        : Promise.resolve(QBE.perf.lsSet(QBE.config.cacheKey, payload));
      saver.then(function (ok) {
        if (!ok) writeCacheMeta(payload.fingerprint, payload.total, pack.generatedAt);
      });
    }
  }

  function chartFilterRangeText(f, rows) {
    var P = QBE.parser;
    if (!P || !P.fechaCorta) return "";
    f = f || {};
    var a = String(f.desde || "").slice(0, 10);
    var b = String(f.hasta || "").slice(0, 10);
    if (a && b) {
      return a === b ? P.fechaCorta(a) : (P.fechaCorta(a) + " – " + P.fechaCorta(b));
    }
    if (a) return "Desde " + P.fechaCorta(a);
    if (b) return "Hasta " + P.fechaCorta(b);
    var hasCut = !!(
      (f.mes && f.mes.length) ||
      (f.semana && f.semana.length) ||
      (f.fundo && f.fundo.length) ||
      (f.area && f.area.length) ||
      (f.actividad && f.actividad.length) ||
      f.q
    );
    if (!hasCut) return "";
    var min = "";
    var max = "";
    (rows || []).forEach(function (r) {
      var d = String((r && r.fecha) || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      if (!min || d < min) min = d;
      if (!max || d > max) max = d;
    });
    if (!min) return "";
    if (min === max) return P.fechaCorta(min);
    return P.fechaCorta(min) + " – " + P.fechaCorta(max);
  }

  function paintChartRanges(f, rows) {
    var rangeFilters = Object.assign({}, f || {});
    if (chartActividad) rangeFilters.actividad = [chartActividad];
    var text = chartFilterRangeText(rangeFilters, rows);
    document.querySelectorAll("[data-chart-range]").forEach(function (el) {
      if (!text) {
        el.textContent = "";
        el.setAttribute("hidden", "");
        el.removeAttribute("title");
        el.removeAttribute("data-tip");
        return;
      }
      el.textContent = text;
      el.setAttribute("data-tip", "Periodo filtrado: " + text);
      el.removeAttribute("title");
      el.removeAttribute("hidden");
    });
  }

  function kpiDeltaPct(curr, prev) {
    curr = Number(curr) || 0;
    prev = Number(prev) || 0;
    if (!(prev > 0)) return null;
    return Math.round(((curr - prev) / prev) * 1000) / 10;
  }

  function latestMonthIn(rows) {
    var best = 0;
    var i;
    for (i = 0; i < (rows || []).length; i += 1) {
      var p = QBE.data.partsFromRecord
        ? QBE.data.partsFromRecord(rows[i])
        : null;
      var m = p ? Number(p.mes) : Number(rows[i] && rows[i].mes) || 0;
      if (m > best) best = m;
    }
    return best >= 1 && best <= 12 ? best : 0;
  }

  function monthSliceKpis(f, mes) {
    if (!(mes >= 1 && mes <= 12)) return null;
    var slice = {
      mes: [mes],
      semana: [],
      fundo: f.fundo || [],
      area: f.area || [],
      desde: "",
      hasta: "",
      q: f.q || "",
    };
    var rows = QBE.data.filterRecords(pack.records, slice);
    return QBE.data.aggregate(rows, { allAreas: catalogAreas() }).kpis;
  }

  function previousMonthKpis(f, rowsForLatest) {
    f = f || {};
    var mes = (f.mes && f.mes[0]) ? Number(f.mes[0]) : 0;
    if (!(mes >= 1 && mes <= 12)) mes = latestMonthIn(rowsForLatest);
    if (!(mes >= 1 && mes <= 12)) return null;
    var prevMes = mes === 1 ? 12 : mes - 1;
    var curr = monthSliceKpis(f, mes);
    var prev = monthSliceKpis(f, prevMes);
    if (!curr || !prev) return null;
    return { curr: curr, prev: prev, mes: mes };
  }

  function refresh() {
    /* Si ya corre un refresh, marca sucio y reaplica al terminar (no perder filtros). */
    if (busy) {
      refresh._dirty = true;
      return;
    }
    busy = true;
    refresh._dirty = false;
    var t0 = QBE.perf.nowMs();
    try {
      var f = QBE.filters.current();
      var filterSpec = Object.assign({}, f);
      if (chartActividad) filterSpec.actividad = [chartActividad];
      filtered = QBE.data.filterRecords(pack.records, filterSpec);
      agg = QBE.data.aggregate(filtered, {
        allAreas: catalogAreas(),
      });
      var kpisOut = Object.assign({}, agg.kpis);
      /* Cantidad de personas = DNI únicos del recorte filtrado. */
      kpisOut.colaboradores = Number(agg.kpis.colaboradores) || 0;
      try { QBE.kpis.render(kpisOut); } catch (e1) {}
      try {
        /* Copia estable de filtros + rango de semana para evolución diaria. */
        var chartFilters = {
          mes: (f.mes || []).slice(),
          semana: (f.semana || []).map(Number).filter(Boolean),
          fundo: (f.fundo || []).slice(),
          area: (f.area || []).slice(),
          actividad: chartActividad ? [chartActividad] : [],
          desde: f.desde || "",
          hasta: f.hasta || "",
          q: f.q || "",
          _sel: {
            fundo: (f.fundo && f.fundo[0]) || "",
            area: (f.area && f.area[0]) || "",
            actividad: chartActividad || "",
            mes: (f.mes && f.mes[0]) || "",
            fecha: (f.desde && f.hasta && f.desde === f.hasta) ? f.desde : "",
          },
        };
        if (chartFilters.semana.length && (!chartFilters.desde || !chartFilters.hasta)) {
          var wb = dateBoundsForFilters(pack.records, chartFilters);
          if (wb.min) chartFilters.desde = chartFilters.desde || wb.min;
          if (wb.max) chartFilters.hasta = chartFilters.hasta || wb.max;
        }
        QBE.charts.update(agg, chartFilters);
      } catch (e2) {}
      try { QBE.table.render(filtered); } catch (e3) {}
      try {
        if (QBE.table.renderResumen) QBE.table.renderResumen(agg, filterSpec);
      } catch (e3b) {}
      try { paintChartRanges(filterSpec, filtered); } catch (e4) {}
      var label = filterLabel();
      var chip = $("detalle-chip");
      if (chip) chip.textContent = "Filtros: " + label + ". " + filtered.length.toLocaleString("es-PE") + " registros. Exporte a Excel o PDF.";
    } finally {
      busy = false;
    }
    var ms = Math.round(QBE.perf.nowMs() - t0);
    var stamp = $("perf-stamp");
    if (stamp) stamp.textContent = ms + " ms";
    if (refresh._dirty) {
      refresh._dirty = false;
      refresh();
    }
  }

  function refreshTable() {
    if (!agg) return refresh();
    QBE.table.render(filtered);
  }

  function dateBoundsForFilters(records, f) {
    f = f || {};
    var mesSel = (f.mes || []).map(Number).filter(Boolean);
    var semanaSel = (f.semana || []).map(Number).filter(Boolean);
    if (!mesSel.length && !semanaSel.length) {
      return { min: "", max: "", focus: "" };
    }
    var min = "";
    var max = "";
    (records || []).forEach(function (r) {
      var p = QBE.data && QBE.data.partsFromRecord
        ? QBE.data.partsFromRecord(r)
        : null;
      var fecha = p ? p.fecha : String((r && r.fecha) || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return;
      var mes = p ? Number(p.mes) || 0 : (Number(fecha.slice(5, 7)) || Number(r && r.mes) || 0);
      var semana = p ? Number(p.semana) || 0 : (
        (QBE.parser && QBE.parser.isoWeek)
          ? (QBE.parser.isoWeek(fecha) || 0)
          : (Number(r && r.semana) || 0)
      );
      if (mesSel.length && mesSel.indexOf(mes) < 0) return;
      if (semanaSel.length && semanaSel.indexOf(semana) < 0) return;
      if (!min || fecha < min) min = fecha;
      if (!max || fecha > max) max = fecha;
    });
    /*
      Semana ISO: completar lun–dom, pero si hay Mes elegido
      recortar al mes (ej. Semana 27 en Julio → 01/07–05/07),
      para que el calendario abra en Julio y esos días se puedan clicar.
    */
    if (semanaSel.length === 1 && min && QBE.parser && QBE.parser.isoWeekDates && QBE.parser.isoWeekYear) {
      var yIso = QBE.parser.isoWeekYear(min);
      var full = QBE.parser.isoWeekDates(semanaSel[0], yIso) || [];
      if (full.length) {
        var days = full;
        if (mesSel.length) {
          var clipped = full.filter(function (d) {
            return mesSel.indexOf(Number(d.slice(5, 7))) >= 0;
          });
          if (clipped.length) days = clipped;
        }
        min = days[0];
        max = days[days.length - 1];
      }
    }
    return { min: min, max: max, focus: min || max || "" };
  }

  function syncFilterDateBounds(f) {
    if (!QBE.datepicker || !QBE.datepicker.setBounds) return;
    var bounds = dateBoundsForFilters(pack.records, f || QBE.filters.current());
    ["f-desde", "f-hasta"].forEach(function (id) {
      QBE.datepicker.setBounds(id, bounds);
    });
  }

  function clearCascadeDependents() {
    var semEl = $("f-semana");
    if (semEl && semEl.value !== "*") {
      semEl.value = "*";
      if (QBE.select && QBE.select.refresh) QBE.select.refresh(semEl);
    }
    ["f-desde", "f-hasta"].forEach(function (id) {
      var d = $(id);
      if (!d) return;
      if (d.value) d.value = "";
      if (QBE.datepicker && QBE.datepicker.clearBounds) QBE.datepicker.clearBounds(id);
      else if (QBE.datepicker && QBE.datepicker.refresh) QBE.datepicker.refresh(id);
    });
  }

  function setSelectValue(id, value) {
    var el = $(id);
    if (!el) return;
    el.value = value;
    if (QBE.select && QBE.select.refresh) QBE.select.refresh(el);
  }

  function normalizeDateOrder() {
    var a = $("f-desde");
    var b = $("f-hasta");
    if (!a || !b) return;
    var desde = String(a.value || "").slice(0, 10);
    var hasta = String(b.value || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta)) return;
    if (desde <= hasta) return;
    a.value = hasta;
    b.value = desde;
    if (QBE.datepicker && QBE.datepicker.refresh) {
      QBE.datepicker.refresh("f-desde");
      QBE.datepicker.refresh("f-hasta");
    }
  }

  function lockCascadeFilters(f) {
    var hasMes = !!(f && f.mes && f.mes.length);
    var tip = "Seleccione un mes primero";
    /* Sin mes: Semana y Desde/Hasta bloqueados y vacíos. */
    if (!hasMes) clearCascadeDependents();
    if (QBE.select && QBE.select.setLocked) {
      QBE.select.setLocked("f-semana", !hasMes, tip);
    } else {
      var s = $("f-semana");
      if (s) s.disabled = !hasMes;
    }
    if (QBE.datepicker && QBE.datepicker.setLocked) {
      QBE.datepicker.setLocked("f-desde", !hasMes, tip);
      QBE.datepicker.setLocked("f-hasta", !hasMes, tip);
    } else {
      ["f-desde", "f-hasta"].forEach(function (id) {
        var d = $(id);
        if (d) d.disabled = !hasMes;
      });
    }
  }

  function onFilter() {
    var f = QBE.filters.current();
    var mesNow = (f.mes || []).map(Number).filter(Boolean);
    var mesKey = mesNow.join(",");
    var mesChanged = mesKey !== String(onFilter._mesKey || "");
    onFilter._mesKey = mesKey;
    /* Si cambian filtros de la barra, no dejar actividad cruzada colgada. */
    var areaKeyNow = ((f.area || [])[0] || "");
    var fundoKeyNow = ((f.fundo || [])[0] || "");
    var barKey = mesKey + "|" + (f.semana || []).join(",") + "|" + fundoKeyNow + "|" + areaKeyNow + "|" + (f.desde || "") + "|" + (f.hasta || "");
    if (barKey !== String(onFilter._barKey || "")) {
      onFilter._barKey = barKey;
      if (chartActividad && !onFilter._skipActClear) clearChartActividad();
    }

    /* Cascada siempre: sin mes o al cambiar mes → limpia semana y fechas. */
    if (!mesNow.length) {
      clearCascadeDependents();
      f = QBE.filters.current();
    } else if (mesChanged) {
      clearCascadeDependents();
      f = QBE.filters.current();
    } else {
      normalizeDateOrder();
      f = QBE.filters.current();
    }

    /* Mes → semanas/fundos de ese mes. Semana → solo esos días y fundos. */
    var opts = QBE.data.optionsFrom(pack.records, {
      mes: f.mes,
      semana: f.semana,
      desde: f.desde,
      hasta: f.hasta,
    });
    opts.areas = catalogAreas();
    if (!mesNow.length) opts.semanas = [];
    QBE.filters.render(opts);

    /* Si semana/fundo ya no aplica al recorte, volver a Todas/Todos. */
    f = QBE.filters.current();
    if (!mesNow.length) {
      setSelectValue("f-semana", "*");
    } else if (f.semana && f.semana.length) {
      var allowedW = (opts.semanas || []).map(Number);
      var stillW = f.semana.every(function (w) { return allowedW.indexOf(Number(w)) >= 0; });
      if (!stillW) setSelectValue("f-semana", "*");
    }
    f = QBE.filters.current();
    if (f.fundo && f.fundo.length) {
      var allowedF = opts.fundos || [];
      var stillF = f.fundo.every(function (name) { return allowedF.indexOf(name) >= 0; });
      if (!stillF) setSelectValue("f-fundo", "*");
    }

    f = QBE.filters.current();
    lockCascadeFilters(f);
    /* Desde/Hasta: solo días del mes o semana; si salen del rango se limpian. */
    if (f.mes && f.mes.length) {
      var beforeDesde = f.desde;
      var beforeHasta = f.hasta;
      syncFilterDateBounds(f);
      f = QBE.filters.current();
      if (f.desde !== beforeDesde || f.hasta !== beforeHasta) {
        opts = QBE.data.optionsFrom(pack.records, {
          mes: f.mes,
          semana: f.semana,
          desde: f.desde,
          hasta: f.hasta,
        });
        opts.areas = catalogAreas();
        QBE.filters.render(opts);
        f = QBE.filters.current();
        if (f.fundo && f.fundo.length) {
          var allowedF2 = opts.fundos || [];
          var stillF2 = f.fundo.every(function (name) { return allowedF2.indexOf(name) >= 0; });
          if (!stillF2) setSelectValue("f-fundo", "*");
        }
        f = QBE.filters.current();
      }
    }

    QBE.table.resetPage();
    refresh();
    var key = filterLabel();
    if (key !== lastFilterKey) {
      lastFilterKey = key;
      if (QBE.audit) QBE.audit.add("Filtro", key);
    }
  }

  function yieldUi() {
    return (QBE.perf && QBE.perf.yieldToUi) ? QBE.perf.yieldToUi() : new Promise(function (r) { setTimeout(r, 0); });
  }

  function readFileBuffer(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function (e) { resolve(e.target.result); };
      reader.onerror = function () { reject(new Error("No se pudo leer el archivo.")); };
      reader.readAsArrayBuffer(file);
    });
  }

  function parseExcelOnMain(buffer, fileName) {
    if (typeof XLSX === "undefined") throw new Error("No se cargó el lector de Excel.");
    var wb = XLSX.read(buffer, {
      type: "array",
      cellDates: true,
      cellStyles: false,
      cellHTML: false,
      sheetStubs: false,
    });
    var parsed = QBE.parser.parseWorkbook(wb);
    parsed.fileName = fileName || "";
    return parsed;
  }

  /* Worker: XLSX fuera del hilo UI → la nube no se “pausa”. */
  function sheetsFromWorker(buffer) {
    return new Promise(function (resolve, reject) {
      if (typeof Worker === "undefined") {
        reject(new Error("Worker no disponible"));
      return;
    }
      var worker;
      try {
        worker = new Worker("js/excel-worker.js");
      } catch (err) {
        reject(err);
      return;
    }
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        try { worker.terminate(); } catch (errT) {}
        reject(new Error("El archivo tardó demasiado en leerse."));
      }, 120000);
      worker.onmessage = function (ev) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { worker.terminate(); } catch (errT) {}
        var data = ev.data || {};
        if (!data.ok) reject(new Error(data.message || "No se pudo leer el Excel"));
        else resolve(data.sheets || []);
      };
      worker.onerror = function (err) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { worker.terminate(); } catch (errT) {}
        reject(err || new Error("Error en el lector de Excel"));
      };
      try {
        worker.postMessage({ type: "parse", buffer: buffer }, [buffer]);
      } catch (errPost) {
        try {
          worker.postMessage({ type: "parse", buffer: buffer });
        } catch (errPost2) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          try { worker.terminate(); } catch (errT) {}
          reject(errPost2);
        }
      }
    });
  }

  function readExcel(file) {
    var name = (file && file.name) || "";
    return readFileBuffer(file).then(function (buffer) {
      return sheetsFromWorker(buffer).then(function (sheets) {
        if (!QBE.parser || !QBE.parser.mergeSheets) throw new Error("Parser no disponible");
        var parsed = QBE.parser.mergeSheets(sheets);
        parsed.fileName = name;
        return parsed;
      }).catch(function () {
        /* Si el Worker falla (CDN/offline), relee y parsea en el hilo principal. */
        return readFileBuffer(file).then(function (buf2) {
          return parseExcelOnMain(buf2, name);
        });
      });
    });
  }

  function setPendingButtons(hasPending, hasLots) {
    var v = $("btn-validar");
    var s = $("btn-subir");
    if (v) v.disabled = !hasPending;
    if (s) s.disabled = !hasLots;
  }

  var lotsMergedCache = null;
  function bumpLotsCache() { lotsMergedCache = null; }

  function lotsHeCount() {
    var n = 0;
    var i;
    for (i = 0; i < localLots.length; i += 1) {
      n += ((localLots[i] && localLots[i].records) || []).length;
    }
    return n;
  }

  function lotsTotalRecords() {
    if (lotsMergedCache) return lotsMergedCache;
    var all = [];
    var i;
    var j;
    var recs;
    for (i = 0; i < localLots.length; i += 1) {
      recs = (localLots[i] && localLots[i].records) || [];
      for (j = 0; j < recs.length; j += 1) all.push(recs[j]);
    }
    /* Sin sort aquí: el preview/gráficos no lo necesitan; al subir sí se ordena. */
    lotsMergedCache = mergeRecords([], all, { unsorted: true });
    return lotsMergedCache;
  }

  function lotsAllAreas() {
    var lists = localLots.map(function (lot) { return lot.areas || []; });
    return mergeAreaList.apply(null, lists);
  }

  function persistLots() {
    try {
      var he = lotsHeCount();
      /* >6k HE: no meter todo en localStorage (congela / satura cuota). Solo meta; data vive en memoria. */
      var lite = he > 6000;
      var payload = {
        memoryOnly: lite,
        heCount: he,
        lots: localLots.map(function (lot) {
          var row = {
            id: lot.id,
            fileName: lot.fileName,
            at: lot.at,
            areas: lot.areas || [],
            sheets: lot.sheets || [],
            dates: lot.dates || [],
            heCount: ((lot.records || []).length),
          };
          if (!lite) row.records = lot.records;
          return row;
        }),
      };
      var ok = QBE.perf.lsSet(LOTS_KEY, payload);
      if (!ok && !lite) {
        payload.memoryOnly = true;
        payload.lots.forEach(function (row) { delete row.records; });
        QBE.perf.lsSet(LOTS_KEY, payload);
      }
          } catch (err) {}
  }

  function loadLots() {
    try {
      var data = QBE.perf.lsGet(LOTS_KEY);
      if (data && data.memoryOnly) {
        /* Lote grande solo en memoria de la sesión anterior: no se puede rehidratar. */
        localLots = [];
        try { root.localStorage.removeItem(LOTS_KEY); } catch (errRm) {}
        return;
      }
      localLots = ((data && data.lots) || []).map(function (lot) {
    return {
          id: lot.id || ("lot-" + Date.now()),
          fileName: lot.fileName || "Archivo",
          at: lot.at || "",
          records: completeRecords(lot.records || []),
          areas: lot.areas || [],
          sheets: lot.sheets || [],
          dates: lot.dates || uniqueDates(lot.records || []),
        };
      }).filter(function (lot) { return (lot.records || []).length > 0; });
      bumpLotsCache();
    } catch (err) {
      localLots = [];
      bumpLotsCache();
    }
  }

  function syncPackFromLots(opts) {
    opts = opts || {};
    var merged = lotsTotalRecords();
    var areas = lotsAllAreas();
    var sheets = [];
    localLots.forEach(function (lot) {
      (lot.sheets || []).forEach(function (sh) { sheets.push(sh); });
    });
    usePack({
      records: merged,
      areas: areas,
      sheets: sheets,
      generatedAt: new Date().toISOString(),
      fileName: localLots.length === 1 ? localLots[0].fileName : (localLots.length + " archivo(s)"),
      skipComplete: true,
      /* deferRefresh: el caller pinta gráficos cuando el overlay aún está visible. */
      skipRefresh: !!opts.deferRefresh,
    }, merged.length ? "excel" : "empty");
  }

  function dayLabel(ymd) {
    var P = QBE.parser;
    if (P && P.fechaLarga) {
      var full = P.fechaLarga(ymd) || "";
      var bit = full.split(",")[0];
      return bit || "";
    }
    return "";
  }

  function datesBoardRows() {
    var byDate = {};
    localLots.forEach(function (lot) {
      var fileName = lot.fileName || "Archivo";
      (lot.records || []).forEach(function (r) {
        if (!r || !r.fecha) return;
        var f = String(r.fecha).slice(0, 10);
        if (!byDate[f]) {
          byDate[f] = { fecha: f, n: 0, hrs: 0, personas: {}, files: {} };
        }
        byDate[f].n += 1;
        byDate[f].hrs += Number(r.hrs || 0);
        if (r.dni) byDate[f].personas[r.dni] = 1;
        byDate[f].files[fileName] = 1;
      });
    });
    return Object.keys(byDate).sort().map(function (f) {
      var row = byDate[f];
      var P = QBE.parser;
      return {
        fecha: f,
        fechaCorta: (P && P.fechaCorta) ? P.fechaCorta(f) : f,
        dia: dayLabel(f),
        n: row.n,
        hrs: Math.round(row.hrs * 100) / 100,
        personas: Object.keys(row.personas).length,
        archivo: Object.keys(row.files).join(", "),
      };
    });
  }

  function datesCalendarHtml(rows) {
    var MES = [
      "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
      "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
    ];
    var DOW = ["Do", "Lu", "Ma", "Mi", "Ju", "Vi", "Sa"];
    var byFecha = {};
    var years = {};
    (rows || []).forEach(function (r) {
      if (!r || !r.fecha) return;
      byFecha[r.fecha] = r;
      years[r.fecha.slice(0, 4)] = 1;
    });
    var yearList = Object.keys(years).sort();
    /* Sin datos: año actual vacío, desde Enero (HTML cacheado). */
    if (!yearList.length) {
      var yEmpty = String(new Date().getFullYear());
      if (!datesCalendarHtml._empty) datesCalendarHtml._empty = {};
      if (datesCalendarHtml._empty[yEmpty]) return datesCalendarHtml._empty[yEmpty];
      yearList = [yEmpty];
      /* Se completa abajo y se guarda en caché. */
      datesCalendarHtml._buildingEmpty = yEmpty;
    }
    function monthHtml(y, m) {
      var firstDow = new Date(y, m, 1).getDay();
      var daysIn = new Date(y, m + 1, 0).getDate();
      var cells = "";
      var i;
      for (i = 0; i < firstDow; i += 1) {
        cells += '<div class="planilla-cal-day is-empty" aria-hidden="true"></div>';
      }
      for (i = 1; i <= daysIn; i += 1) {
        var ymd = y + "-" + (m + 1 < 10 ? "0" : "") + (m + 1) + "-" + (i < 10 ? "0" : "") + i;
        var hit = byFecha[ymd];
        if (hit) {
          cells +=
            '<div class="planilla-cal-day is-on" title="' + esc(hit.fechaCorta) +
              " · " + hit.personas + " persona(s) · " + hit.n + ' HE">' +
              '<span class="planilla-cal-num">' + i + "</span>" +
              '<span class="planilla-cal-people"><b>' + hit.personas + "</b></span>" +
            "</div>";
        } else {
          cells +=
            '<div class="planilla-cal-day is-mute">' +
              '<span class="planilla-cal-num">' + i + "</span>" +
            "</div>";
        }
      }
    return (
        '<article class="planilla-cal-month">' +
          '<header class="planilla-cal-title">' + MES[m] + "</header>" +
          '<div class="planilla-cal-weekdays">' +
            DOW.map(function (d) { return "<span>" + d + "</span>"; }).join("") +
          "</div>" +
          '<div class="planilla-cal-grid">' + cells + "</div>" +
        "</article>"
      );
    }
    var html = yearList.map(function (ys) {
      var y = Number(ys);
      var months = "";
      var m;
      for (m = 0; m < 12; m += 1) months += monthHtml(y, m);
    return (
        '<section class="planilla-cal-year" aria-label="Calendario ' + y + '">' +
          '<header class="planilla-cal-year-title">' + y + "</header>" +
          '<div class="planilla-cal-wrap">' + months + "</div>" +
      "</section>"
    );
    }).join("");
    if (datesCalendarHtml._buildingEmpty) {
      if (!datesCalendarHtml._empty) datesCalendarHtml._empty = {};
      datesCalendarHtml._empty[datesCalendarHtml._buildingEmpty] = html;
      datesCalendarHtml._buildingEmpty = "";
    }
    return html;
  }

  function setToolbarMode(mode) {
    var map = {
      preview: "btn-preview",
      tabla: "btn-ver-tabla",
      actualizar: "btn-reload",
    };
    ["btn-preview", "btn-ver-tabla", "btn-reload"].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.classList.toggle("is-selected", map[mode] === id);
      el.setAttribute("aria-pressed", map[mode] === id ? "true" : "false");
    });
  }

  function applyDashboardPreview() {
    var heCount = lotsHeCount();
    if (!heCount) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("No hay cola local. Procese un Excel en Cargar planilla.", true);
      setLoading(false);
      return Promise.resolve();
    }
    /* Overlay hasta que filtros + gráficos estén pintados (no mostrar dashboard vacío). */
    setLoading(true, "Preparando gráficos…");
    previewMode = true;
    setToolbarMode("preview");
    location.hash = "#/dashboard";
    return yieldUi().then(function () {
      setLoading(true, "Cargando dashboard…");
      return yieldUi();
    }).then(function () {
      resetFiltersAll();
      syncPackFromLots({ deferRefresh: true });
      var n = (pack.records || []).length;
      setStatus(
        "Preview local · " + n.toLocaleString("es-PE") + " HE · " +
          localLots.length + " archivo(s) · pulse Ver tabla o Actualizar para volver al servidor",
        "ok"
      );
      if (QBE.audit) QBE.audit.add("Preview local", n + " HE");
      setLoading(true, "Armando gráficos…");
      return yieldUi();
    }).then(function () {
      try {
        if (QBE.data && QBE.data.optionsFrom) {
          var full = QBE.data.optionsFrom(pack.records);
          full.areas = catalogAreas();
          full.semanas = [];
          QBE.filters.render(full);
        }
      } catch (errOpts) {}
      lockCascadeFilters(QBE.filters.current());
      try { refresh(); } catch (errRef) {}
      return yieldUi();
    }).then(function () {
      try {
        if (QBE.charts && QBE.charts.resize) QBE.charts.resize();
      } catch (err) {}
      return yieldUi();
    }).then(function () {
      /* Un frame más para que el layout asiente antes de quitar el overlay. */
      return yieldUi();
    }).then(function () {
      setLoading(false);
      if (QBE.shell && QBE.shell.toast) {
        QBE.shell.toast("Preview listo · " + (pack.records || []).length.toLocaleString("es-PE") + " HE");
      }
    }).catch(function () {
      setLoading(false);
    });
  }

  function offerPreviewModal() {
    /* Sin modal: al terminar la cola va directo al preview. */
    if (!lotsHeCount()) return Promise.resolve(false);
    return applyDashboardPreview().then(function () { return true; });
  }

  function syncPlanillaInput() {
    var drop = $("excel-drop");
    var host = $("planilla-lots");
    var btnLimpiar = $("btn-chancar");
    var btnValidar = $("btn-validar");
    var hasLots = localLots.length > 0;
    if (drop) {
      drop.hidden = hasLots;
      drop.setAttribute("aria-hidden", hasLots ? "true" : "false");
      drop.tabIndex = hasLots ? -1 : 0;
    }
    /* Calendario siempre visible al inicio (vacío o con fechas). */
    if (host) host.hidden = false;
    if (btnLimpiar) btnLimpiar.hidden = !hasLots;
    if (btnValidar) btnValidar.hidden = hasLots && !pendingFiles.length;
  }

  function paintLots() {
    var host = $("planilla-lots");
    var nameEl = $("planilla-file-name");
    var chipsHost = $("planilla-file-chips");
    if (chipsHost) {
      chipsHost.innerHTML = "";
      chipsHost.hidden = true;
    }
    if (nameEl) {
      if (pendingFiles.length) {
        nameEl.textContent = pendingFiles.length === 1
          ? (pendingFiles[0].name || "1 archivo pendiente")
          : (pendingFiles.length + " archivos pendientes de procesar");
      } else if (localLots.length) {
        nameEl.textContent = localLots.length === 1
          ? ("1 archivo · " + (localLots[0].fileName || ""))
          : (localLots.length + " archivos en cola");
      } else {
        nameEl.textContent = "Sin archivos en cola";
      }
    }
    setPendingButtons(pendingFiles.length > 0 && !awaitingCloud, localLots.length > 0 && !awaitingCloud);
    syncPlanillaInput();
    if (!host) return;
    var rows = localLots.length ? datesBoardRows() : [];
    var totalHe = lotsHeCount();
    var totalPers = {};
    var li;
    var rj;
    var recs;
    for (li = 0; li < localLots.length; li += 1) {
      recs = (localLots[li] && localLots[li].records) || [];
      for (rj = 0; rj < recs.length; rj += 1) {
        if (recs[rj] && recs[rj].dni) totalPers[recs[rj].dni] = 1;
      }
    }
    var summary = localLots.length
      ? (rows.length.toLocaleString("es-PE") + " día(s) · " +
        Object.keys(totalPers).length.toLocaleString("es-PE") + " personas · " +
        totalHe.toLocaleString("es-PE") + " HE")
      : "Vacío · cargue un Excel para marcar las fechas";
    var calSig = !rows.length
      ? ("empty:" + new Date().getFullYear())
      : rows.map(function (r) {
        return r.fecha + ":" + r.personas + ":" + r.n;
      }).join("|");
    /* Evita rearmar 12 meses si el calendario no cambió (solo actualiza resumen). */
    if (host.getAttribute("data-cal-sig") === calSig && host.querySelector(".planilla-dates-card")) {
      var sumEl = host.querySelector(".planilla-dates-summary");
      if (sumEl) sumEl.textContent = summary;
      return;
    }
    host.setAttribute("data-cal-sig", calSig);
    host.innerHTML =
      '<section class="planilla-dates-card">' +
        '<div class="planilla-dates-head">' +
          "<div>" +
            "<h2>Calendario del período</h2>" +
            '<p class="planilla-dates-summary">' + summary + "</p>" +
          "</div>" +
        "</div>" +
        '<div class="planilla-dates-scroll planilla-cal-scroll">' +
          datesCalendarHtml(rows) +
        "</div>" +
      "</section>";
    var sc = host.querySelector(".planilla-cal-scroll");
    if (sc) sc.scrollTop = 0;
  }

  function showLotsFilesModal() {
    if (!localLots.length) return;
    var totalHe = lotsHeCount();
    var bodyRows = localLots.map(function (lot, i) {
      var n = (lot.records || []).length;
      return "<tr>" +
        '<td class="num">' + (i + 1) + "</td>" +
        "<td>" + esc(lot.fileName || "Archivo") + "</td>" +
        '<td class="num">' + n.toLocaleString("es-PE") + "</td>" +
        "</tr>";
    }).join("");
    var html =
      '<div class="planilla-lots-modal" data-modal-pager data-page-size="8">' +
        '<div class="qbe-modal-table-wrap">' +
          '<table class="he planilla-lots-table">' +
            "<thead><tr><th>#</th><th>Archivo</th><th class=\"num\">HE</th></tr></thead>" +
            "<tbody>" + bodyRows + "</tbody>" +
            "<tfoot><tr><td></td><td>Total</td><td class=\"num\">" +
              totalHe.toLocaleString("es-PE") +
            "</td></tr></tfoot>" +
          "</table>" +
        "</div>" +
        '<div class="qbe-modal-pager" hidden></div>' +
      "</div>";
    if (QBE.modal && QBE.modal.detail) {
      QBE.modal.detail({
        title: "Archivos en cola local",
        message: localLots.length.toLocaleString("es-PE") + " archivo(s) · " +
          totalHe.toLocaleString("es-PE") + " HE en total.",
        html: html,
        closeLabel: "Cerrar",
      });
      return;
    }
    ask({
      title: "Archivos en cola local",
      message: localLots.length + " archivo(s).",
      html: html,
      confirmLabel: "Cerrar",
      wide: true,
    });
  }

  function pickFiles(list) {
    if (awaitingCloud) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Confirme o rechace la nube antes de cargar otro Excel", true);
      return;
    }
    if (localLots.length) {
      if (QBE.shell && QBE.shell.toast) {
        QBE.shell.toast("Ya hay fechas cargadas. Pulse Limpiar para cargar otro Excel.", true);
      }
      return;
    }
    var arr = [];
    var i;
    var len = (list && list.length) || 0;
    for (i = 0; i < len; i += 1) {
      var f = list[i];
      if (!f) continue;
      if (!/\.xlsx?$/i.test(f.name || "")) continue;
      arr.push(f);
    }
    if (!arr.length) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Seleccione archivos .xlsx", true);
      return;
    }
    pendingFiles = arr;
    paintLots();
    setPlanillaStatus(
      arr.length === 1
        ? "1 archivo listo. Pulse Procesar archivo(s) o espere el procesamiento automático."
        : (arr.length + " archivos listos. Pulse Procesar archivo(s) o espere el procesamiento automático."),
      ""
    );
    /* Velocidad: procesar en automático al seleccionar / soltar. */
    processPendingFiles(true);
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function fmt(n) {
    return Number(n || 0).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function ask(opts) {
    if (QBE.modal && QBE.modal.confirm) return QBE.modal.confirm(opts);
    return Promise.resolve(window.confirm((opts && opts.message) || "¿Continuar?"));
  }

  /* Mismo orden que Detalle: fecha → nombres → DNI. Así el mes se registra ordenado. */
  function sortLikeDetalle(list) {
    var rows = (list || []).slice();
    rows.sort(function (a, b) {
      var fa = String((a && a.fecha) || "");
      var fb = String((b && b.fecha) || "");
      if (fa !== fb) return fa < fb ? -1 : 1;
      var na = String((a && a.nombres) || "").localeCompare(String((b && b.nombres) || ""), "es", { sensitivity: "base" });
      if (na) return na;
      return String((a && a.dni) || "").localeCompare(String((b && b.dni) || ""), "es", { numeric: true });
    });
    return rows;
  }

  function mergeRecords(base, incoming, opts) {
    var byKey = {};
    function dayKey(rec) {
      return String((rec && rec.dni) || "") + "|" + String((rec && rec.fecha) || "");
    }
    function richer(a, b) {
      var ca = String((a && a.hInicio) || "").length + String((a && a.hFin) || "").length;
      var cb = String((b && b.hInicio) || "").length + String((b && b.hFin) || "").length;
      if (cb !== ca) return cb > ca ? b : a;
      return Number((b && b.hrs) || 0) >= Number((a && a.hrs) || 0) ? b : a;
    }
    function push(rec) {
      if (!rec) return;
      var k = dayKey(rec);
      if (!k || k === "|") return;
      byKey[k] = byKey[k] ? richer(byKey[k], rec) : rec;
    }
    (base || []).forEach(push);
    (incoming || []).forEach(push);
    var list = Object.keys(byKey).map(function (k) { return byKey[k]; });
    if (opts && opts.unsorted) return list;
    return sortLikeDetalle(list);
  }

  /* Quita del servidor todas las HE de esas fechas y deja solo el Excel nuevo. */
  function replaceByDates(base, incoming, dates) {
    var drop = {};
    (dates || []).forEach(function (d) {
      if (d) drop[String(d)] = 1;
    });
    var kept = (base || []).filter(function (r) {
      return !r || !r.fecha || !drop[String(r.fecha)];
    });
    return mergeRecords(kept, incoming || []);
  }

  function resetFiltersAll() {
    ["f-mes", "f-semana", "f-fundo", "f-area"].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.value = "*";
      if (QBE.select && QBE.select.refresh) QBE.select.refresh(el);
    });
    if (QBE.filters && QBE.filters.clearDates) QBE.filters.clearDates();
    ["q-table", "q-detalle", "q"].forEach(function (id) {
      var el = $(id);
      if (el) el.value = "";
    });
    onFilter._mesKey = "";
    lastFilterKey = "";
  }

  function clearPendingFiles() {
    pendingFiles = [];
    paintLots();
  }

  function processPendingFiles(silentAsk) {
    if (awaitingCloud) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Confirme o cancele la subida primero", true);
      return Promise.resolve();
    }
    if (processingLots) return Promise.resolve();
    if (!pendingFiles.length) return Promise.resolve();
    var files = pendingFiles.slice();
    var run = function () {
      processingLots = true;
      var added = 0;
      var empty = 0;
      var failed = 0;
      var idx = 0;
      setLoading(true, "1/" + files.length + " · Leyendo Excel…");
      function finishOk() {
        setLoading(true, "Finalizando lote…");
        pendingFiles = [];
        return yieldUi().then(function () {
          persistLots();
          return yieldUi();
        }).then(function () {
          paintLots();
          return yieldUi();
        }).then(function () {
          var total = lotsHeCount();
          var days = datesBoardRows().length;
          var msg = added
            ? ("Cargado · " + localLots.length + " archivo(s) · " + days + " día(s) · " +
              total.toLocaleString("es-PE") + " HE.")
            : "No se agregaron HE a la cola.";
          if (empty) msg += " · " + empty + " sin HE";
          if (failed) msg += " · " + failed + " con error";
          setPlanillaStatus(msg, added ? "ok" : "warn");
          if (QBE.audit && added) QBE.audit.add("Procesar planilla", added + " archivo(s) · " + total + " HE");
          if (QBE.shell && QBE.shell.toast) {
            QBE.shell.toast(added ? ("Fechas cargadas · " + days + " día(s) · " + total + " HE") : "Sin horas extras", !added);
          }
          if (added) {
            /* Mantener overlay: no saltar a planilla y luego al dashboard (pestañeo). */
            setLoading(true, "Preparando gráficos…");
            return yieldUi().then(function () {
              return offerPreviewModal();
            });
          }
          location.hash = "#/planilla";
          setLoading(false);
        }).catch(function () {
          setLoading(false);
        });
      }
      /* Uno por uno; Worker + chunks; si uno falla, sigue (el lote no se detiene). */
      function step() {
        if (idx >= files.length) return finishOk();
        var file = files[idx];
        var n = idx + 1;
        idx += 1;
        var label = n + "/" + files.length;
        setLoading(true, label + " · Leyendo Excel…");
        var beat = setInterval(function () {
          setLoading(true, label + " · Trabajando…");
        }, 2500);
        return yieldUi().then(function () {
          return readExcel(file);
        }).then(function (parsed) {
          setLoading(true, label + " · Calculando HE…");
          return yieldUi().then(function () {
            return completeRecordsAsync(((parsed && parsed.records) || []).slice()).then(function (records) {
              if (!records.length) {
                empty += 1;
                return;
              }
              localLots.push({
                id: "lot-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
                fileName: (file && file.name) || (parsed && parsed.fileName) || "Archivo",
                at: new Date().toISOString(),
                records: records,
                areas: (parsed && parsed.areas) || [],
                sheets: (parsed && parsed.sheets) || [],
                dates: uniqueDates(records),
              });
              bumpLotsCache();
              added += 1;
            });
          });
        }).catch(function () {
          failed += 1;
        }).then(function () {
          clearInterval(beat);
          return step();
        }, function () {
          clearInterval(beat);
          return step();
        });
      }
      return step().finally(function () {
        processingLots = false;
      });
    };
    if (silentAsk) return run();
    return ask({
      title: "Procesar archivo(s)",
      message: "Se calcularán las HE (&gt; 9.6 h) de " + files.length +
        " archivo(s) y se listarán las fechas cargadas. Aún no se sube al servidor.",
      confirmLabel: "Procesar",
    }).then(function (ok) {
      if (!ok) return null;
      return run();
    });
  }

  function uniqueDates(records) {
    var map = {};
    (records || []).forEach(function (r) {
      if (r && r.fecha) map[r.fecha] = 1;
    });
    return Object.keys(map).sort();
  }

  function formatDatesLabel(ymds) {
    var P = QBE.parser;
    return (ymds || []).map(function (d) {
      return (P && P.fechaCorta) ? P.fechaCorta(d) : d;
    }).join(", ");
  }

  function overlapOnServer(serverRecords, localRecords) {
    var dates = uniqueDates(localRecords);
    var dateSet = {};
    dates.forEach(function (d) { dateSet[d] = 1; });
    var people = {};
    var byDate = {};
    (serverRecords || []).forEach(function (r) {
      if (!r || !r.fecha || !dateSet[r.fecha]) return;
      var key = r.fecha + "|" + (r.dni || r.nombres || "");
      people[key] = 1;
      byDate[r.fecha] = (byDate[r.fecha] || 0) + 1;
    });
    return {
      dates: dates,
      datesLabel: formatDatesLabel(dates),
      people: Object.keys(people).length,
      byDate: byDate,
    };
  }

  function setCloudDockMsg(text) {
    var msg = $("cloud-dock-msg");
    if (msg) msg.textContent = text || "";
  }

  function validar() {
    processPendingFiles(false);
  }

  function subir() {
    if (awaitingCloud) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Ya hay una subida en curso", true);
      return;
    }
    var localIncoming = lotsTotalRecords();
    if (!localIncoming.length) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Procese al menos un Excel con HE antes de subir", true);
      return;
    }
    if (!QBE.api.url()) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("No hay API configurada", true);
      return;
    }
    syncPackFromLots();
    var dates = uniqueDates(localIncoming);
    var n = localIncoming.length;
    ask({
      title: "Subir al sistema",
      message: "Se van a subir " + dates.length + " fecha(s) · " +
        n.toLocaleString("es-PE") + " HE. Confirme que todo está correcto.",
      confirmLabel: "Subir",
      }).then(function (ok) {
      if (ok) runUploadToServer();
    });
  }

  function pushOfficial(mergedRecords, sheetsMeta, opts) {
    opts = opts || {};
    /* replace=false: el servidor combina con HE_OFICIAL (protege el resto del año). */
    var replace = opts.replace !== false;
    setLoading(true, "Preparando lote…");
    return yieldUi().then(function () {
      var ordered = sortLikeDetalle(mergedRecords || []);
      var areas = mergeAreaList(catalogAreas(), lotsAllAreas());
      setLoading(true, "Subiendo " + ordered.length.toLocaleString("es-PE") + " HE…");
      return QBE.api.pushHe({
        records: ordered,
        areas: areas,
        sheets: sheetsMeta || pack.sheets,
        generatedAt: new Date().toISOString(),
        fileName: pack.fileName || (localLots.length + " archivo(s)"),
        replace: replace,
      }).then(function (res) {
        setLoading(true, "Actualizando panel…");
        return yieldUi().then(function () {
          previewMode = false;
          setToolbarMode("actualizar");
          localLots = [];
          bumpLotsCache();
          pendingFiles = [];
          persistLots();
          paintLots();
          hideCloudFlow();
          var total = (res && res.total) || ordered.length;
          function finishOk(recs, meta) {
            usePack({
              records: recs || ordered,
              areas: (meta && meta.areas) || areas,
              sheets: (meta && meta.sheets) || sheetsMeta || pack.sheets,
              generatedAt: (res && res.generatedAt) || new Date().toISOString(),
              fileName: pack.fileName,
            }, "api");
            setPlanillaStatus("Todo correcto · " + total.toLocaleString("es-PE") + " HE en el servidor.", "ok");
            setStatus("Servidor · " + total.toLocaleString("es-PE") + " horas extras", "ok");
            if (QBE.audit) QBE.audit.add("Subir al sistema", total + " registros");
            if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Todo correcto · " + total + " HE guardadas");
            location.hash = "#/dashboard";
            setTimeout(function () {
              try { refresh(); } catch (err) {}
              if (QBE.charts && QBE.charts.resize) QBE.charts.resize();
            }, 120);
          }
          /* Tras merge en servidor, releer HE_OFICIAL para traer todo el año. */
          if (!replace && QBE.api && QBE.api.loadHe) {
            return QBE.api.loadHe().then(function (server) {
              finishOk((server && server.records) || ordered, server);
            }).catch(function () {
              finishOk(ordered, null);
            });
          }
          finishOk(ordered, null);
        });
      });
    }).catch(function (err) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast((err && err.message) || "No se pudo subir al servidor", true);
      setPlanillaStatus((err && err.message) || "Error al subir al servidor.", "err");
      throw err;
    }).finally(function () {
      setLoading(false);
    });
  }

  function runUploadToServer() {
    var localIncoming = lotsTotalRecords();
    if (!localIncoming.length) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("No hay registros para subir", true);
      return Promise.resolve();
    }
    setLoading(true, "Consultando el servidor…");
    return QBE.api.loadHe()
      .then(function (server) {
        return { consulted: true, records: (server && server.records) || [] };
      })
      .catch(function (err) {
        return { consulted: false, records: [], error: err };
      })
      .then(function (info) {
        setLoading(false);
        var serverRecs = info.records || [];
        var hit = overlapOnServer(serverRecs, localIncoming);
        var go = Promise.resolve({ ok: true, replaceDates: false });
        if (info.consulted && hit.people > 0) {
          var nHit = Object.keys(hit.byDate || {}).length;
          var rowsHit = 0;
          Object.keys(hit.byDate || {}).forEach(function (d) {
            rowsHit += Number(hit.byDate[d] || 0) || 0;
          });
          go = ask({
            title: "Fechas ya registradas",
            message:
              "El servidor ya tiene " + rowsHit.toLocaleString("es-PE") +
              " HE en " + nHit + " fecha(s): " + (hit.datesLabel || "—") +
              ". Si continúa, se reemplazarán TODOS los registros de esas fechas por este Excel. El resto de fechas del servidor se mantiene.",
            confirmLabel: "Sí, reemplazar fechas",
        danger: true,
      }).then(function (ok) {
            return { ok: !!ok, replaceDates: true };
          });
        } else if (!info.consulted) {
          go = ask({
            title: "Sin respuesta del servidor",
            message: "No se pudo consultar. ¿Subir de todos modos?",
            confirmLabel: "Subir igual",
        danger: true,
      }).then(function (ok) {
            return { ok: !!ok, replaceDates: false };
          });
        }
        return go.then(function (choice) {
          if (!choice || !choice.ok) return null;
          setLoading(true, "Combinando registros…");
          return yieldUi().then(function () {
            var sheets = [];
            localLots.forEach(function (lot) {
              (lot.sheets || []).forEach(function (sh) { sheets.push(sh); });
            });
            /* Sin lectura del servidor: no reemplazar snapshot (protege todo el año). */
            if (!info.consulted) {
              return pushOfficial(localIncoming, sheets.length ? sheets : pack.sheets, {
                replace: false,
              });
            }
            var merged = choice.replaceDates
              ? replaceByDates(serverRecs, localIncoming, hit.dates)
              : mergeRecords(serverRecs, localIncoming);
            return pushOfficial(merged, sheets.length ? sheets : pack.sheets, {
              replace: true,
            });
          });
        });
      });
  }

  function confirmCloudYes() {
    if (!awaitingCloud) return;
    hideCloudFlow();
    runUploadToServer();
  }

  function confirmCloudNo() {
    if (!awaitingCloud) return;
    hideCloudFlow();
    setPendingButtons(pendingFiles.length > 0, localLots.length > 0);
    setPlanillaStatus("Subida cancelada.", "warn");
    if (QBE.audit) QBE.audit.add("Subida cancelada", "Sin enviar");
    if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Cancelado");
  }

  function removeLot(id) {
    localLots = localLots.filter(function (lot) { return lot.id !== id; });
    bumpLotsCache();
    persistLots();
    paintLots();
    if (previewMode) {
      resetFiltersAll();
      if (localLots.length) syncPackFromLots();
      else {
        previewMode = false;
        loadRemote(true);
      }
    }
    var total = lotsTotalRecords().length;
    var days = datesBoardRows().length;
    setPlanillaStatus(
      localLots.length
        ? ("Cargado · " + localLots.length + " archivo(s) · " + days + " día(s) · " +
          total.toLocaleString("es-PE") + " HE.")
        : "Sin fechas cargadas.",
      localLots.length ? "ok" : ""
    );
  }

  function chancar() {
    if (awaitingCloud) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Confirme o rechace la nube primero", true);
      return;
    }
    ask({
      title: "Limpiar planilla",
      message: "Se borrarán las fechas cargadas y el preview local. Volverá a aparecer el área para seleccionar Excel.",
      confirmLabel: "Limpiar",
        danger: true,
      }).then(function (ok) {
        if (!ok) return;
      pendingFiles = [];
      localLots = [];
      bumpLotsCache();
      persistLots();
      paintLots();
      previewMode = false;
      if (QBE.api.url()) loadRemote(true);
      else usePack({ records: [], areas: [], sheets: [], fileName: "" }, "empty");
      setPlanillaStatus("Listo para cargar un nuevo Excel.", "");
      if (QBE.audit) QBE.audit.add("Limpiar planilla", "Cola vacía");
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Planilla limpia · puede cargar otro Excel");
    });
  }

  var remunState = { page: 1, size: 50, rows: [] };

  function remunFilters() {
    return {
      q: ($("remun-q") && $("remun-q").value) || "",
      area: ($("remun-area") && $("remun-area").value) || "",
      afam: ($("remun-afam") && $("remun-afam").value) || "",
      desde: ($("remun-desde") && $("remun-desde").value) || "",
      hasta: ($("remun-hasta") && $("remun-hasta").value) || "",
    };
  }

  function paintRemunAreas() {
    var sel = $("remun-area");
    if (!sel || !QBE.remuneracion || !QBE.remuneracion.areas) return;
    var cur = sel.value;
    var areas = QBE.remuneracion.areas();
    sel.innerHTML = '<option value="">Todas las áreas</option>' + areas.map(function (a) {
      return '<option value="' + esc(a) + '">' + esc(a) + "</option>";
    }).join("");
    if (cur) sel.value = cur;
    if (QBE.select && QBE.select.refresh) QBE.select.refresh(sel);
  }

  function paintRemuneracion() {
    var body = $("remun-body");
    var meta = $("remun-meta");
    var count = $("remun-count");
    var pager = $("remun-pager");
    if (!body) return;
    if (!QBE.remuneracion) {
      body.innerHTML = '<tr class="empty"><td colspan="8"><div class="empty-block">' +
        '<span class="empty-title">Sin remuneración local</span></div></td></tr>';
      if (meta) meta.textContent = "Sin catálogo";
      if (count) count.textContent = "";
      if (pager) pager.innerHTML = "";
      return;
    }
    var packR = QBE.remuneracion.pack ? QBE.remuneracion.pack() : null;
    var f = remunFilters();
    var rows = QBE.remuneracion.filter
      ? QBE.remuneracion.filter(f)
      : (QBE.remuneracion.search ? QBE.remuneracion.search(f.q) : QBE.remuneracion.list());
    remunState.rows = rows;
    var totalCat = packR && packR.total != null ? packR.total : rows.length;
    if (meta) meta.textContent = totalCat + " trabajadores";
    var pages = Math.max(1, Math.ceil(rows.length / remunState.size) || 1);
    if (remunState.page > pages) remunState.page = pages;
    if (remunState.page < 1) remunState.page = 1;
    var from = (remunState.page - 1) * remunState.size;
    var slice = rows.slice(from, from + remunState.size);
    if (count) {
      count.textContent = rows.length
        ? ("Mostrando " + (from + 1) + "–" + (from + slice.length) + " de " + rows.length)
        : "0 resultados";
    }
    if (!rows.length) {
      body.innerHTML = '<tr class="empty"><td colspan="8"><div class="empty-block">' +
        '<span class="empty-title">Sin coincidencias</span>' +
        '<span class="empty-sub">Ajuste filtros o registre un trabajador.</span></div></td></tr>';
    } else {
      body.innerHTML = slice.map(function (t) {
        var dni = esc(t.dni);
        return "<tr data-remun-dni=\"" + dni + "\">" +
          "<td>" + dni + "</td>" +
          "<td>" + esc(t.nombres || "—") + "</td>" +
          "<td>" + esc(t.areaMayor || t.area || "—") + "</td>" +
          '<td class="num">' + fmt(t.jornalDiario) + "</td>" +
          "<td>" + esc(t.fechaIngreso || "—") + "</td>" +
          "<td>" + esc(t.fechaRegistro || t.fechaIngreso || "—") + "</td>" +
          "<td>" + (t.afam ? "Sí" : "No") + "</td>" +
          '<td class="remun-td-actions">' +
            '<div class="remun-actions">' +
              '<button type="button" class="ghost-btn remun-act remun-act-view" data-remun-view="' + dni +
                '" data-tip="Ver jornal vigente e historial">Visualizar</button>' +
              '<button type="button" class="ghost-btn remun-act remun-act-del is-danger-btn" data-remun-del="' + dni +
                '" data-tip="Eliminar">Eliminar</button>' +
          "</div>" +
          "</td>" +
          "</tr>";
      }).join("");
    }
    if (pager) {
      if (!rows.length) {
        pager.innerHTML = "";
      } else {
        pager.innerHTML =
          '<button type="button" data-remun-pg="-1" ' + (remunState.page <= 1 ? "disabled" : "") + ">‹</button>" +
          "<span>Página " + remunState.page + " de " + pages + "</span>" +
          '<button type="button" data-remun-pg="1" ' + (remunState.page >= pages ? "disabled" : "") + ">›</button>";
      }
    }
  }

  function paintSueldos() {
    paintRemunAreas();
    paintRemuneracion();
  }

  function exportRemunXls() {
    var rows = remunState.rows || [];
    if (!rows.length) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("No hay filas para exportar", true);
      return;
    }
    if (typeof XLSX === "undefined") {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Excel no disponible", true);
      return;
    }
    var aoa = [[
      "Código", "Apellidos y nombres", "DNI", "Gerencia", "Área mayor", "Área",
      "Fecha ingreso planilla", "AFAM", "Fecha registro", "Jornal diario ordinario", "Guardado",
    ]];
    rows.forEach(function (t) {
      aoa.push([
        t.codigo || "",
        t.nombres || "",
        t.dni || "",
        "GERENCIA AGRICOLA",
        t.areaMayor || t.area || "",
        t.area || t.areaMayor || "",
        t.fechaIngreso || "",
        t.afam ? "Sí" : "No",
        t.fechaRegistro || t.fechaIngreso || "",
        t.jornalDiario,
        t.guardado || "",
      ]);
    });
    var wb = XLSX.utils.book_new();
    var ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, "Remuneracion");
    XLSX.writeFile(wb, "remuneracion-local-qberries.xlsx");
    if (QBE.audit) QBE.audit.add("Exportar remuneración", rows.length + " registros");
  }

  function remunKnownAreas() {
    var seen = {};
    var out = [];
    function add(a) {
      a = String(a || "").trim().toUpperCase();
      if (!a || a === "__OTRA__" || seen[a]) return;
      seen[a] = 1;
      out.push(a);
    }
    if (QBE.remuneracion && QBE.remuneracion.areas) {
      QBE.remuneracion.areas().forEach(add);
    }
    catalogAreas().forEach(add);
    out.sort(function (a, b) { return a.localeCompare(b, "es"); });
    return out;
  }

  function fillRemunRegAreas(prefer) {
    var sel = $("remun-reg-area");
    if (!sel) return;
    var areas = remunKnownAreas();
    var want = String(prefer || sel.getAttribute("data-remun-area") || "").trim().toUpperCase();
    var isOtra = !!(want && want !== "__OTRA__" && areas.indexOf(want) < 0);
    var cur = isOtra ? "__OTRA__" : (want && areas.indexOf(want) >= 0 ? want : (areas[0] || "__OTRA__"));
    var html = areas.map(function (a) {
      return '<option value="' + esc(a) + '"' + (a === cur ? " selected" : "") + ">" + esc(a) + "</option>";
    }).join("");
    html += '<option value="__OTRA__"' + (cur === "__OTRA__" ? " selected" : "") + ">OTRA</option>";
    sel.innerHTML = html;
    sel.value = cur;
    sel.setAttribute("data-remun-area", isOtra ? want : cur);
    if (QBE.select && QBE.select.refresh) QBE.select.refresh(sel);
    syncRemunAreaOtra(isOtra ? want : "");
  }

  function syncRemunAreaOtra(prefill) {
    var sel = $("remun-reg-area");
    var wrap = $("remun-reg-area-otra-wrap");
    var inp = $("remun-reg-area-otra");
    var isOtra = !!(sel && sel.value === "__OTRA__");
    if (wrap) wrap.hidden = !isOtra;
    if (inp) {
      if (isOtra) {
        if (prefill != null && prefill !== "") inp.value = String(prefill).toUpperCase();
        inp.focus();
      } else if (prefill == null) {
        inp.value = "";
      }
    }
  }

  function remunJoinNombre(apellidos, nombres) {
    return [apellidos, nombres]
      .map(function (s) { return String(s || "").replace(/\s+/g, " ").trim().toUpperCase(); })
      .filter(Boolean)
      .join(" ");
  }

  function remunRegHtml(draft) {
    draft = draft || {};
    var dni = esc(String(draft.dni || "").replace(/\D/g, ""));
    var apellidos = esc(String(draft.apellidos || "").toUpperCase());
    var nombres = esc(String(draft.nombresPart || draft.nombre || "").toUpperCase());
    var jornal = esc(String(draft.jornal != null ? draft.jornal : "41"));
    var ingreso = esc(String(draft.ingreso || draft.fechaIngreso || ""));
    var registro = esc(String(draft.registro || draft.fechaRegistro || (QBE.remuneracion && QBE.remuneracion.todayYmd ? QBE.remuneracion.todayYmd() : "") || ""));
    var afam = (draft.afam === true || draft.afam === "si" || draft.afam === "sí") ? "si" : "no";
    var area = String(draft.area || draft.areaMayor || "").trim().toUpperCase();
    var areaOtra = esc(String(draft.areaOtra || (draft._otra ? area : "") || "").toUpperCase());
    var showOtra = !!(draft._otra || draft.areaOtra);
    return (
      '<div class="remun-modal-form qbe-form" data-remun-mode="new">' +
        '<label class="field remun-f-dni"><span>DNI</span>' +
          '<input id="remun-reg-dni" type="text" inputmode="numeric" maxlength="12" value="' + dni +
            '" autocomplete="off" /></label>' +
        '<label class="field remun-f-nombres"><span>Nombres</span>' +
          '<input id="remun-reg-nombres" type="text" value="' + nombres + '" autocomplete="off" /></label>' +
        '<label class="field remun-f-apellidos"><span>Apellidos</span>' +
          '<input id="remun-reg-apellidos" type="text" value="' + apellidos + '" autocomplete="off" /></label>' +
        '<label class="field remun-f-area"><span>Área</span>' +
          '<select id="remun-reg-area" data-remun-area="' + esc(area) + '"></select></label>' +
        '<label class="field remun-f-jornal"><span>Jornal diario S/</span>' +
          '<input id="remun-reg-jornal" type="number" min="0.01" max="500" step="0.01" value="' + jornal + '" /></label>' +
        '<label class="field remun-f-area-otra" id="remun-reg-area-otra-wrap"' + (showOtra ? "" : " hidden") + ">" +
          "<span>Escriba el área</span>" +
          '<input id="remun-reg-area-otra" type="text" maxlength="60" value="' + areaOtra +
            '" placeholder="NUEVA ÁREA" autocomplete="off" /></label>' +
        '<label class="field field-date remun-f-ingreso"><span>Fecha ingreso</span>' +
          '<input id="remun-reg-ingreso" type="date" value="' + ingreso + '" aria-label="Fecha ingreso" /></label>' +
        '<label class="field field-date remun-f-registro"><span>Fecha registro</span>' +
          '<input id="remun-reg-registro" type="date" value="' + registro +
            '" aria-label="Fecha registro" data-tip="Desde esta fecha vale este jornal. Ej.: hoy 41; mañana registras 52 → el cálculo usa 52 desde mañana (el 41 queda en historial)." /></label>' +
        '<label class="field remun-f-afam"><span>AFAM</span>' +
          '<select id="remun-reg-afam">' +
            '<option value="no"' + (afam === "no" ? " selected" : "") + ">No</option>" +
            '<option value="si"' + (afam === "si" ? " selected" : "") + ">Sí</option>" +
          "</select></label>" +
        "</div>"
    );
  }

  function readRemunDraft() {
    var selVal = String(($("remun-reg-area") && $("remun-reg-area").value) || "").trim().toUpperCase();
    var otra = String(($("remun-reg-area-otra") && $("remun-reg-area-otra").value) || "").trim().toUpperCase();
    var isOtra = selVal === "__OTRA__";
    var apellidos = String(($("remun-reg-apellidos") && $("remun-reg-apellidos").value) || "").trim().toUpperCase();
    var nombresPart = String(($("remun-reg-nombres") && $("remun-reg-nombres").value) || "").trim().toUpperCase();
    return {
      dni: String(($("remun-reg-dni") && $("remun-reg-dni").value) || "").replace(/\D/g, ""),
      apellidos: apellidos,
      nombresPart: nombresPart,
      nombres: remunJoinNombre(apellidos, nombresPart),
      area: isOtra ? otra : selVal,
      areaOtra: isOtra ? otra : "",
      _otra: isOtra,
      jornal: Number(($("remun-reg-jornal") && $("remun-reg-jornal").value) || 0),
      ingreso: String(($("remun-reg-ingreso") && $("remun-reg-ingreso").value) || ""),
      registro: String(($("remun-reg-registro") && $("remun-reg-registro").value) || ""),
      afam: String(($("remun-reg-afam") && $("remun-reg-afam").value) || "no"),
    };
  }

  function prepareRemunModal() {
    var sel = $("remun-reg-area");
    var prefer = (sel && sel.getAttribute("data-remun-area")) || "";
    fillRemunRegAreas(prefer);
    var body = $("qbe-modal-body");
    if (QBE.select && QBE.select.enhance) QBE.select.enhance(body || document);
    if (QBE.datepicker && QBE.datepicker.refresh) {
      QBE.datepicker.refresh("remun-reg-ingreso");
      QBE.datepicker.refresh("remun-reg-registro");
    }
    if (sel && !sel.getAttribute("data-otra-bound")) {
      sel.setAttribute("data-otra-bound", "1");
      sel.addEventListener("change", function () {
        syncRemunAreaOtra("");
      });
    }
    var dni = $("remun-reg-dni");
    var ape = $("remun-reg-apellidos");
    var nom = $("remun-reg-nombres");
    var otra = $("remun-reg-area-otra");
    if (dni && !dni.getAttribute("data-bound")) {
      dni.setAttribute("data-bound", "1");
      dni.addEventListener("input", function () {
        dni.value = String(dni.value || "").replace(/\D/g, "").slice(0, 12);
      });
    }
    function bindUpper(el) {
      if (!el || el.getAttribute("data-bound")) return;
      el.setAttribute("data-bound", "1");
      el.addEventListener("input", function () {
        var start = el.selectionStart;
        var end = el.selectionEnd;
        el.value = String(el.value || "").toUpperCase();
        try { el.setSelectionRange(start, end); } catch (err) {}
      });
    }
    bindUpper(ape);
    bindUpper(nom);
    bindUpper(otra);
    if (dni) dni.focus();
  }

  function showRemunRegister(draft) {
    draft = draft || {};
    ask({
      title: "Registrar trabajador",
      message: "Complete los datos de remuneración.",
      html: remunRegHtml(draft),
      confirmLabel: "Guardar",
      cancelLabel: "Cancelar",
      wide: true,
    }).then(function (ok) {
      if (!ok) return;
      saveRemunRegister({});
    });
    setTimeout(prepareRemunModal, 40);
  }

  function remunFmtDay(ymd) {
    var s = String(ymd || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || "—";
    if (QBE.parser && QBE.parser.fechaCorta) return QBE.parser.fechaCorta(s);
    return s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4);
  }

  function remunTimeline(t) {
    var items = [];
    if (!t) return items;
    items.push({
      jornalDiario: Number(t.jornalDiario) || 0,
      fechaRegistro: String(t.fechaRegistro || t.fechaIngreso || "").slice(0, 10),
      area: t.area || t.areaMayor || "",
      actual: true,
    });
    (t.historial || []).forEach(function (h) {
      if (!h || !(Number(h.jornalDiario) > 0)) return;
      items.push({
        jornalDiario: Number(h.jornalDiario) || 0,
        fechaRegistro: String(h.fechaRegistro || h.fechaIngreso || "").slice(0, 10),
        area: h.area || t.area || "",
        actual: false,
      });
    });
    items.sort(function (a, b) {
      return String(b.fechaRegistro || "").localeCompare(String(a.fechaRegistro || ""));
    });
    return items;
  }

  function openRemunView(dni) {
    var t = QBE.remuneracion && QBE.remuneracion.byDni ? QBE.remuneracion.byDni(dni) : null;
    if (!t) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("No se encontró el trabajador", true);
      return;
    }
    var timeline = remunTimeline(t);
    var rowsHtml = timeline.map(function (h, i) {
      var next = timeline[i - 1];
      var hasta = next && next.fechaRegistro
        ? ("hasta el día anterior a " + remunFmtDay(next.fechaRegistro))
        : "vigente hacia adelante";
      return "<tr class=\"" + (h.actual ? "is-remun-actual" : "") + "\">" +
        "<td>" + (h.actual ? "<b>Actual</b>" : "Historial") + "</td>" +
        '<td class="num">S/ ' + fmt(h.jornalDiario) + "</td>" +
        "<td>" + esc(remunFmtDay(h.fechaRegistro)) + "</td>" +
        "<td>" + esc(hasta) + "</td>" +
        "<td>" + esc(h.area || "—") + "</td>" +
        "</tr>";
    }).join("");
    var html =
      '<div class="remun-view">' +
        '<div class="remun-view-grid">' +
          "<div><span>DNI</span><strong>" + esc(t.dni) + "</strong></div>" +
          "<div><span>Apellidos y nombres</span><strong>" + esc(t.nombres || "—") + "</strong></div>" +
          "<div><span>Área</span><strong>" + esc(t.areaMayor || t.area || "—") + "</strong></div>" +
          "<div><span>AFAM</span><strong>" + (t.afam ? "Sí" : "No") + "</strong></div>" +
          "<div><span>Jornal actual</span><strong>S/ " + fmt(t.jornalDiario) + "</strong></div>" +
          "<div><span>Fecha registro actual</span><strong>" + esc(remunFmtDay(t.fechaRegistro || t.fechaIngreso)) + "</strong></div>" +
        "</div>" +
        '<div class="remun-view-table-wrap" data-modal-pager data-page-size="8">' +
          "<table class=\"remun-view-table\">" +
            "<thead><tr>" +
              "<th>Estado</th><th class=\"num\">Jornal</th><th>Fecha registro</th><th>Aplica</th><th>Área</th>" +
            "</tr></thead>" +
            "<tbody>" + (rowsHtml || '<tr class="empty"><td colspan="5">Sin historial</td></tr>') + "</tbody>" +
          "</table>" +
          '<div class="qbe-modal-pager"></div>' +
        "</div>" +
      "</div>";
    if (QBE.modal && QBE.modal.detail) {
      QBE.modal.detail({
        title: "Remuneración · " + (t.dni || ""),
        message: "Jornal vigente e historial por Fecha registro.",
        html: html,
        closeLabel: "Cerrar",
        wide: true,
      });
    } else {
      ask({
        title: "Remuneración · " + (t.dni || ""),
        message: "Jornal vigente e historial por Fecha registro.",
        html: html,
        confirmLabel: "Cerrar",
        cancelLabel: " ",
        wide: true,
      });
    }
  }

  function confirmRemunDelete(dni) {
    var t = QBE.remuneracion && QBE.remuneracion.byDni ? QBE.remuneracion.byDni(dni) : null;
    var label = t
      ? (t.dni + " · " + (t.nombres || ""))
      : String(dni || "");
    ask({
      title: "Eliminar trabajador",
      message: "Se eliminará de la tabla y de la hoja REMUNERACION. " + label,
      confirmLabel: "Eliminar",
      cancelLabel: "Cancelar",
      danger: true,
    }).then(function (ok) {
      if (!ok) return;
      deleteRemunWorker(dni);
    });
  }

  function deleteRemunWorker(dni) {
    try {
      if (!QBE.remuneracion || !QBE.remuneracion.remove) throw new Error("Catálogo no disponible");
      var removed = QBE.remuneracion.remove(dni);
      paintSueldos();
      if (QBE.rates && QBE.rates.clear) QBE.rates.clear();
      if (QBE.rates && QBE.rates.apply) {
        pack.records = completeRecords(pack.records || []);
        persist();
        refresh();
      }
      if (QBE.audit) QBE.audit.add("Eliminar remuneración", String(dni));
      if (QBE.shell && QBE.shell.toast) {
        QBE.shell.toast("Eliminado · " + ((removed && removed.nombres) || dni));
      }
      if (QBE.api && QBE.api.url && QBE.api.url() && QBE.api.deleteRemun) {
        setLoading(true, "Eliminando en REMUNERACION…");
        QBE.api.deleteRemun(dni).then(function () {
          return loadRemunFromServer({ quiet: true });
        }).then(function () {
          setLoading(false);
          if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Eliminado de la hoja");
        }).catch(function (err) {
          setLoading(false);
          if (QBE.shell && QBE.shell.toast) {
            QBE.shell.toast((err && err.message) || "No se eliminó en la hoja", true);
          }
        });
      }
    } catch (err) {
      if (QBE.shell && QBE.shell.toast) {
        QBE.shell.toast((err && err.message) || "No se eliminó", true);
      }
    }
  }

  function syncRemunCatalogToSheet(opts) {
    opts = opts || {};
    if (!QBE.api || !QBE.api.url || !QBE.api.url()) {
      if (opts.force && QBE.shell && QBE.shell.toast) {
        QBE.shell.toast("Configure la API para subir remuneración", true);
      }
      return Promise.resolve(null);
    }
    if (!QBE.api.online || !QBE.api.online()) {
      if (opts.force && QBE.shell && QBE.shell.toast) {
        QBE.shell.toast("Sin conexión para subir remuneración", true);
      }
      return Promise.resolve(null);
    }
    var list = (QBE.remuneracion && QBE.remuneracion.list)
      ? QBE.remuneracion.list()
      : [];
    if (!list.length) {
      if (opts.force && QBE.shell && QBE.shell.toast) {
        QBE.shell.toast("No hay trabajadores para subir", true);
      }
      return Promise.resolve(null);
    }
    if (opts.showLoading !== false) {
      setLoading(true, "Subiendo remuneración · " + list.length.toLocaleString("es-PE") + "…");
    }
    return QBE.api.pushRemun(list).then(function (res) {
      if (opts.showLoading !== false) setLoading(false);
      var n = (res && res.total != null) ? res.total : list.length;
      if (QBE.audit) QBE.audit.add("Subir remuneración", n + " en REMUNERACION");
      if (QBE.shell && QBE.shell.toast) {
        QBE.shell.toast("REMUNERACION · " + n.toLocaleString("es-PE") + " trabajadores");
      }
      return res;
    }).catch(function (err) {
      if (opts.showLoading !== false) setLoading(false);
      if (QBE.shell && QBE.shell.toast) {
        QBE.shell.toast((err && err.message) || "No se subió remuneración", true);
      }
      return null;
    });
  }

  function saveRemunRegister(opts) {
    opts = opts || {};
    var draft = readRemunDraft();
    if (!draft.dni || draft.dni.length < 8) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Ingrese un DNI válido", true);
      showRemunRegister(draft);
      return;
    }
    if (!draft.apellidos) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Ingrese los apellidos", true);
      showRemunRegister(draft);
      return;
    }
    if (!draft.nombresPart) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Ingrese los nombres", true);
      showRemunRegister(draft);
      return;
    }
    if (!draft.nombres) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Ingrese apellidos y nombres", true);
      showRemunRegister(draft);
      return;
    }
    if (!draft.area) {
      if (QBE.shell && QBE.shell.toast) {
        QBE.shell.toast(draft._otra ? "Escriba el área" : "Seleccione el área", true);
      }
      showRemunRegister(draft);
      return;
    }
    if (!(draft.jornal > 0)) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Ingrese el jornal diario", true);
      showRemunRegister(draft);
      return;
    }
    try {
      if (!QBE.remuneracion || !QBE.remuneracion.upsert) throw new Error("Catálogo no disponible");
      var areaSaved = String(draft.area || "").trim().toUpperCase();
      var existed = !!(QBE.remuneracion.byDni && QBE.remuneracion.byDni(draft.dni));
      var fechaReg = draft.registro || draft.ingreso || (QBE.remuneracion.todayYmd && QBE.remuneracion.todayYmd());
      var saved = QBE.remuneracion.upsert({
        dni: draft.dni,
        nombres: draft.nombres,
        gerencia: "GERENCIA AGRICOLA",
        areaMayor: areaSaved,
        area: areaSaved,
        jornalDiario: draft.jornal,
        fechaIngreso: draft.ingreso,
        fechaRegistro: fechaReg,
        afam: draft.afam === "si" || draft.afam === "sí",
      });
      var just = (saved && saved.trabajadores && saved.trabajadores[0]) || null;
      remunState.page = 1;
      paintSueldos();
      if (QBE.rates && QBE.rates.apply) {
        pack.records = completeRecords(pack.records || []);
        persist();
        refresh();
      }
      if (QBE.audit) {
        QBE.audit.add(
          existed ? "Actualizar jornal" : "Registrar remuneración",
          draft.dni + " · S/ " + draft.jornal + " desde " + fechaReg
        );
      }
      if (QBE.shell && QBE.shell.toast) {
        QBE.shell.toast(
          existed
            ? ("Jornal S/ " + draft.jornal + " · desde " + fechaReg)
            : ("Registrado · " + areaSaved)
        );
      }
      if (QBE.api && QBE.api.url && QBE.api.url() && QBE.api.upsertRemun && just) {
        setLoading(true, "Guardando en REMUNERACION…");
        QBE.api.upsertRemun(just).then(function () {
          return loadRemunFromServer({ quiet: true });
        }).then(function () {
          setLoading(false);
          if (QBE.shell && QBE.shell.toast) {
            QBE.shell.toast("En hoja · " + areaSaved);
          }
        }).catch(function (err) {
          setLoading(false);
          if (QBE.shell && QBE.shell.toast) {
            QBE.shell.toast((err && err.message) || "No se subió a la hoja", true);
          }
        });
      }
    } catch (err) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast((err && err.message) || "No se registró", true);
      showRemunRegister(draft);
    }
  }

  function loadRemunFromServer(opts) {
    opts = opts || {};
    if (!QBE.api || !QBE.api.url || !QBE.api.url()) return Promise.resolve(null);
    if (!QBE.api.online || !QBE.api.online()) return Promise.resolve(null);
    if (!QBE.api.loadRemun) return Promise.resolve(null);
    if (!opts.quiet) setLoading(true, "Cargando remuneración…");
    return QBE.api.loadRemun().then(function (data) {
      if (data && QBE.remuneracion && QBE.remuneracion.applyRemote) {
        QBE.remuneracion.applyRemote(data);
      }
      remunState.page = 1;
      if (QBE.rates && QBE.rates.clear) QBE.rates.clear();
      paintSueldos();
      if (!opts.quiet) setLoading(false);
      var n = (data && data.total != null)
        ? data.total
        : ((data && data.trabajadores) || []).length;
      if (!opts.quiet && QBE.shell && QBE.shell.toast) {
        QBE.shell.toast("Remuneración · " + Number(n).toLocaleString("es-PE") + " desde hoja");
      }
      return data;
    }).catch(function (err) {
      if (!opts.quiet) setLoading(false);
      if (!opts.quiet && QBE.shell && QBE.shell.toast) {
        QBE.shell.toast((err && err.message) || "No se pudo leer remuneración", true);
      }
      return null;
    });
  }

  function downloadRemunPlantilla() {
    if (typeof XLSX === "undefined") {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Excel no disponible", true);
      return;
    }
    var aoa = QBE.remuneracion && QBE.remuneracion.templateAoA
      ? QBE.remuneracion.templateAoA()
      : [[
        "Código", "Apellidos", "Nombres", "DNI", "Gerencia", "Area Mayor", "Area",
        "Fecha Ingreso Planilla", "AFAM", "Fecha registro", "Jornal diario ordinario",
      ]];
    var heads = aoa[0] || [];
    var sample = aoa[1] || [];
    var wb = XLSX.utils.book_new();
    var ws = XLSX.utils.aoa_to_sheet([heads, sample]);
    var headStyle = {
      font: { bold: true, color: { rgb: "FFFFFF" }, sz: 11, name: "Calibri" },
      fill: { patternType: "solid", fgColor: { rgb: "145A34" } },
      alignment: { horizontal: "center", vertical: "center", wrapText: true },
      border: {
        top: { style: "thin", color: { rgb: "0F4628" } },
        bottom: { style: "thin", color: { rgb: "0F4628" } },
        left: { style: "thin", color: { rgb: "0F4628" } },
        right: { style: "thin", color: { rgb: "0F4628" } },
      },
    };
    var dataStyle = {
      font: { sz: 11, name: "Calibri", color: { rgb: "111827" } },
      alignment: { vertical: "center" },
      border: {
        top: { style: "thin", color: { rgb: "C5D4CA" } },
        bottom: { style: "thin", color: { rgb: "C5D4CA" } },
        left: { style: "thin", color: { rgb: "C5D4CA" } },
        right: { style: "thin", color: { rgb: "C5D4CA" } },
      },
    };
    var widths = [];
    var c;
    for (c = 0; c < heads.length; c += 1) {
      var letter = XLSX.utils.encode_col(c);
      var hCell = ws[letter + "1"];
      var dCell = ws[letter + "2"];
      if (hCell) hCell.s = headStyle;
      if (dCell) {
        dCell.s = Object.assign({}, dataStyle, {
          alignment: {
            vertical: "center",
            horizontal: typeof sample[c] === "number" ? "right" : "left",
          },
        });
      }
      widths.push({ wch: Math.max(14, String(heads[c] || "").length + 2) });
    }
    ws["!cols"] = widths;
    ws["!rows"] = [{ hpt: 24 }, { hpt: 20 }];
    XLSX.utils.book_append_sheet(wb, ws, "Plantilla");
    XLSX.writeFile(wb, "plantilla-remuneracion-qberries.xlsx", { bookType: "xlsx", cellStyles: true });
    if (QBE.audit) QBE.audit.add("Descargar plantilla remuneración", "1 archivo");
    if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Plantilla .xlsx descargada");
  }

  function fmtRemunMoney(n) {
    return Number(n || 0).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function applyRemunMasivoRows(rows) {
    if (!QBE.remuneracion || !QBE.remuneracion.upsertMany) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Catálogo no disponible", true);
      return;
    }
    var stats = QBE.remuneracion.upsertMany(rows);
    remunState.page = 1;
    paintSueldos();
    if (QBE.rates && QBE.rates.apply) {
      pack.records = completeRecords(pack.records || []);
      persist();
      refresh();
    }
    if (QBE.audit) {
      QBE.audit.add(
        "Guardar masivo remuneración",
        (stats.added || 0) + " altas · " + (stats.updated || 0) + " cambios"
      );
    }
    var pushList = (QBE.remuneracion.list && QBE.remuneracion.list()) || [];
    if (QBE.api && QBE.api.url && QBE.api.url() && QBE.api.pushRemun && pushList.length) {
      setLoading(true, "Subiendo remuneración · " + pushList.length.toLocaleString("es-PE") + "…");
      QBE.api.pushRemun(pushList).then(function () {
        return loadRemunFromServer({ quiet: true });
      }).then(function () {
        setLoading(false);
        if (QBE.shell && QBE.shell.toast) {
          QBE.shell.toast(
            "Masivo listo · +" + (stats.added || 0) + " · ~" + (stats.updated || 0) + " en hoja"
          );
        }
      }).catch(function (err) {
        setLoading(false);
        if (QBE.shell && QBE.shell.toast) {
          QBE.shell.toast((err && err.message) || "Quedó local; no se subió a la hoja", true);
        }
      });
    } else if (QBE.shell && QBE.shell.toast) {
      QBE.shell.toast("Masivo · +" + (stats.added || 0) + " · ~" + (stats.updated || 0));
    }
  }

  function confirmRemunMasivo(parsed) {
    var diff = QBE.remuneracion.diffBatch(parsed.trabajadores || []);
    /* same → cambios → altas: upsert hace unshift, así las altas quedan primero. */
    var all = []
      .concat(diff.same || [])
      .concat((diff.changed || []).map(function (c) { return c.next; }))
      .concat(diff.added || []);
    if (!all.length) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("No hay filas válidas en la planilla", true);
      return;
    }
    function escHtml(s) {
      return String(s == null ? "" : s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }
    var previewRows = (diff.added || []).slice(0, 40).map(function (t) {
      return "<tr>" +
        "<td>" + escHtml(t.dni) + "</td>" +
        "<td>" + escHtml(t.nombres) + "</td>" +
        "<td>" + escHtml(t.area) + "</td>" +
        '<td class="num">' + fmtRemunMoney(t.jornalDiario) + "</td>" +
        "<td>" + escHtml(t.fechaRegistro || "—") + "</td>" +
        "<td>Nuevo</td>" +
        "</tr>";
    }).join("");
    var changeRows = (diff.changed || []).map(function (c) {
      return "<tr>" +
        "<td>" + escHtml(c.dni) + "</td>" +
        "<td>" + escHtml(c.nombres) + "</td>" +
        '<td class="num">' + fmtRemunMoney(c.jornalAntes) + "</td>" +
        '<td class="num"><b>' + fmtRemunMoney(c.jornalNuevo) + "</b></td>" +
        "<td>" + escHtml(c.fechaRegistro || "—") + "</td>" +
        "</tr>";
    }).join("");
    var html =
      '<div class="remun-masivo-preview" data-modal-pager data-page-size="10">' +
        "<p><b>" + all.length.toLocaleString("es-PE") + "</b> válidos · " +
          "<b>" + (diff.added || []).length + "</b> nuevos · " +
          "<b>" + (diff.changed || []).length + "</b> con cambio de jornal · " +
          (diff.same || []).length + " sin cambio de jornal" +
          ((parsed.errors || []).length ? (" · " + parsed.errors.length + " filas omitidas") : "") +
        ".</p>" +
        ((diff.changed || []).length
          ? (
            "<h3 style=\"margin:12px 0 6px;font-size:14px\">¿Seguro que se van a cambiar estos jornales?</h3>" +
            "<p style=\"margin:0 0 8px;font-size:12px;opacity:.85\">" +
              "El jornal nuevo aplica desde <b>Fecha registro</b> hacia adelante. " +
              "Los días anteriores siguen con el jornal anterior." +
            "</p>" +
            '<div class="table-scroll" style="max-height:220px">' +
              "<table class=\"he\"><thead><tr>" +
                "<th>DNI</th><th>Nombres</th><th class=\"num\">Jornal antes</th>" +
                "<th class=\"num\">Jornal nuevo</th><th>Fecha registro</th>" +
              "</tr></thead><tbody>" + (changeRows || "") + "</tbody></table>" +
            "</div>" +
            '<div class="qbe-modal-pager"></div>'
          )
          : "") +
        ((diff.added || []).length
          ? (
            "<h3 style=\"margin:14px 0 6px;font-size:14px\">Altas nuevas</h3>" +
            '<div class="table-scroll" style="max-height:180px">' +
              "<table class=\"he\"><thead><tr>" +
                "<th>DNI</th><th>Nombres</th><th>Área</th>" +
                "<th class=\"num\">Jornal</th><th>Fecha registro</th><th></th>" +
              "</tr></thead><tbody>" + (previewRows || "") + "</tbody></table>" +
            "</div>"
          )
          : "") +
      "</div>";
    ask({
      title: "Guardar masivo · remuneración",
      message: (diff.changed || []).length
        ? "Revise los cambios de jornal antes de confirmar."
        : "Se cargarán los trabajadores de la planilla.",
      html: html,
      confirmLabel: (diff.changed || []).length ? "Sí, guardar cambios" : "Guardar",
      cancelLabel: "Cancelar",
      wide: true,
    }).then(function (ok) {
      if (!ok) return;
      applyRemunMasivoRows(all);
    });
  }

  function handleRemunMasivoFile(file) {
    if (!file) return;
    if (typeof XLSX === "undefined") {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Excel no disponible", true);
      return;
    }
    if (!QBE.remuneracion || !QBE.remuneracion.parseAoA) {
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Parser no disponible", true);
      return;
    }
    setLoading(true, "Leyendo planilla de remuneración…");
    var reader = new FileReader();
    reader.onload = function (ev) {
      try {
        var data = new Uint8Array(ev.target.result);
        var wb = XLSX.read(data, { type: "array", cellDates: true });
        var name = (wb.SheetNames || [])[0];
        var sheet = name ? wb.Sheets[name] : null;
        var aoa = sheet ? XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: true }) : [];
        var parsed = QBE.remuneracion.parseAoA(aoa);
        setLoading(false);
        if (!(parsed.trabajadores || []).length) {
          if (QBE.shell && QBE.shell.toast) {
            QBE.shell.toast("No se leyeron trabajadores. Revise columnas DNI / Área / Jornal.", true);
          }
          return;
        }
        confirmRemunMasivo(parsed);
      } catch (err) {
        setLoading(false);
        if (QBE.shell && QBE.shell.toast) {
          QBE.shell.toast((err && err.message) || "No se pudo leer el Excel", true);
        }
      }
    };
    reader.onerror = function () {
      setLoading(false);
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("No se pudo leer el archivo", true);
    };
    reader.readAsArrayBuffer(file);
  }

  function bindSueldos() {
    if (QBE.remuneracion && QBE.remuneracion.boot) QBE.remuneracion.boot();
    if (QBE.rates && QBE.rates.clear) QBE.rates.clear();
    var remunBar = document.querySelector(".remun-filters-bar") || document;
    if (QBE.select && QBE.select.enhance) QBE.select.enhance(remunBar);
    if (QBE.datepicker && QBE.datepicker.refresh) {
      QBE.datepicker.refresh("remun-desde");
      QBE.datepicker.refresh("remun-hasta");
    }
    paintSueldos();
    /* Siempre GET de la hoja REMUNERACION cuando hay API. */
    setTimeout(function () {
      loadRemunFromServer({ quiet: false });
    }, 200);
    function onFilterChange() {
      remunState.page = 1;
      paintRemuneracion();
    }
    var remunQ = $("remun-q");
    if (remunQ) {
      remunQ.addEventListener("input", QBE.perf && QBE.perf.debounce
        ? QBE.perf.debounce(onFilterChange, 120, "remun-q")
        : onFilterChange);
    }
    ["remun-area", "remun-afam", "remun-desde", "remun-hasta"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("change", onFilterChange);
    });
    var pager = $("remun-pager");
    if (pager) {
      pager.addEventListener("click", function (e) {
        var btn = e.target && e.target.closest ? e.target.closest("[data-remun-pg]") : null;
        if (!btn) return;
        remunState.page += Number(btn.getAttribute("data-remun-pg") || 0);
        paintRemuneracion();
      });
    }
    var xls = $("remun-xls");
    if (xls) {
      xls.addEventListener("click", function () {
      ask({
          title: "Exportar Excel",
          message: "Se descargará la remuneración filtrada en Excel.",
          confirmLabel: "Exportar",
          }).then(function (ok) {
          if (ok) exportRemunXls();
        });
      });
    }
    var add = $("remun-add");
    if (add) add.addEventListener("click", function () { showRemunRegister(); });
    var plantillaBtn = $("remun-plantilla");
    if (plantillaBtn && !plantillaBtn._qbeBound) {
      plantillaBtn._qbeBound = true;
      plantillaBtn.addEventListener("click", downloadRemunPlantilla);
    }
    var masivoBtn = $("remun-masivo");
    var masivoFile = $("remun-masivo-file");
    if (masivoBtn && masivoFile && !masivoBtn._qbeBound) {
      masivoBtn._qbeBound = true;
      masivoBtn.addEventListener("click", function () { masivoFile.click(); });
      masivoFile.addEventListener("change", function () {
        var file = masivoFile.files && masivoFile.files[0];
        masivoFile.value = "";
        if (file) handleRemunMasivoFile(file);
      });
    }
    var remunBody = $("remun-body");
    if (remunBody && !remunBody.getAttribute("data-act-bound")) {
      remunBody.setAttribute("data-act-bound", "1");
      remunBody.addEventListener("click", function (e) {
        var viewBtn = e.target && e.target.closest ? e.target.closest("[data-remun-view]") : null;
        if (viewBtn) {
          e.preventDefault();
          openRemunView(viewBtn.getAttribute("data-remun-view"));
          return;
        }
        var delBtn = e.target && e.target.closest ? e.target.closest("[data-remun-del]") : null;
        if (delBtn) {
          e.preventDefault();
          confirmRemunDelete(delBtn.getAttribute("data-remun-del"));
        }
      });
    }
  }

  function boot() {
    wipeLocalExamples();
    try { document.documentElement.classList.remove("proyector"); } catch (errPx) {}
    if (QBE.charts && QBE.charts.setPickHandler) {
      QBE.charts.setPickHandler(applyChartPick);
    }
    var crossHost = $("chart-cross-chip");
    if (crossHost && crossHost.getAttribute("data-bound") !== "1") {
      crossHost.setAttribute("data-bound", "1");
      crossHost.addEventListener("click", function (e) {
        var btn = e.target && e.target.closest ? e.target.closest("#chart-cross-clear") : null;
        if (!btn) return;
        chartActividad = "";
        paintChartCrossChip();
        QBE.table.resetPage();
        refresh();
      });
    }
    paintChartCrossChip();
    var resumenBody = $("dash-resumen-body");
    if (resumenBody && resumenBody.getAttribute("data-resumen-bound") !== "1") {
      resumenBody.setAttribute("data-resumen-bound", "1");
      resumenBody.addEventListener("click", function (e) {
        var tr = e.target && e.target.closest ? e.target.closest("tr[data-resumen-area]") : null;
        if (!tr) return;
        var area = tr.getAttribute("data-resumen-area") || "";
        if (!area) return;
        applyChartPick({ dim: "area", value: area, label: area });
      });
      resumenBody.addEventListener("keydown", function (e) {
        if (e.key !== "Enter" && e.key !== " ") return;
        var tr = e.target && e.target.closest ? e.target.closest("tr[data-resumen-area]") : null;
        if (!tr) return;
        e.preventDefault();
        var area = tr.getAttribute("data-resumen-area") || "";
        if (!area) return;
        applyChartPick({ dim: "area", value: area, label: area });
      });
    }
    QBE.filters.bind(onFilter);
    lockCascadeFilters(QBE.filters.current());
    QBE.table.bind();
    if (QBE.audit) QBE.audit.bind();
    window.addEventListener("resize", QBE.perf.debounce(function () { QBE.charts.resize(); }, 120, "resize"));

    var file = $("excel-file");
    var drop = $("excel-drop");
    var chipsHost = $("planilla-file-chips");
    if (chipsHost && !chipsHost.getAttribute("data-bound")) {
      chipsHost.setAttribute("data-bound", "1");
      chipsHost.addEventListener("click", function (e) {
        var btn = e.target && e.target.closest ? e.target.closest("#planilla-files-summary, .planilla-files-summary") : null;
        if (!btn) return;
        e.preventDefault();
        showLotsFilesModal();
      });
    }
    if (file) {
      file.addEventListener("change", function () {
        pickFiles(file.files);
        if (file) file.value = "";
      });
    }
    if (drop && file) {
      drop.addEventListener("click", function () {
        if (awaitingCloud) return;
        file.click();
      });
      drop.addEventListener("keydown", function (e) {
        if (awaitingCloud) return;
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); file.click(); }
      });
      drop.addEventListener("dragover", function (e) {
        if (awaitingCloud) return;
        e.preventDefault();
        drop.classList.add("on");
    });
      drop.addEventListener("dragleave", function () { drop.classList.remove("on"); });
      drop.addEventListener("drop", function (e) {
        e.preventDefault();
        drop.classList.remove("on");
        if (awaitingCloud) return;
        pickFiles(e.dataTransfer && e.dataTransfer.files);
      });
    }
    if ($("btn-validar")) $("btn-validar").addEventListener("click", validar);
    if ($("btn-subir")) $("btn-subir").addEventListener("click", subir);
    if ($("btn-chancar")) $("btn-chancar").addEventListener("click", chancar);
    if ($("cloud-dock-yes")) $("cloud-dock-yes").addEventListener("click", confirmCloudYes);
    if ($("cloud-dock-no")) $("cloud-dock-no").addEventListener("click", confirmCloudNo);
    var lotsHost = $("planilla-lots");
    if (lotsHost) {
      lotsHost.addEventListener("click", function (e) {
        var btn = e.target && e.target.closest ? e.target.closest("[data-lot-del]") : null;
        if (!btn) return;
        var id = btn.getAttribute("data-lot-del");
        ask({
          title: "Quitar archivo",
          message: "Se quitará este archivo de la cola local y sus fechas de la tabla.",
          confirmLabel: "Quitar",
          danger: true,
        }).then(function (ok) {
          if (ok) removeLot(id);
        });
      });
    }
    bindSueldos();

    if ($("btn-preview")) {
      $("btn-preview").addEventListener("click", function () {
        applyDashboardPreview();
      });
    }
    function askReload(title, confirmLabel, mode) {
      ask({
        title: title || "Actualizar",
        message: previewMode
          ? "Se quitará el Preview local y se cargará de nuevo la data del servidor."
          : "Se actualizará el panel con la data del servidor.",
        confirmLabel: confirmLabel || "Actualizar",
          }).then(function (ok) {
        if (!ok) return;
        setToolbarMode(mode || "actualizar");
        QBE.app.reload();
      });
    }
    if ($("btn-ver-tabla")) {
      $("btn-ver-tabla").addEventListener("click", function () {
        askReload("Ver tabla", "Ver tabla", "tabla");
      });
    }
    var reload = $("btn-reload");
    if (reload) reload.addEventListener("click", function () {
      askReload("Actualizar", "Actualizar", "actualizar");
    });
    setToolbarMode(previewMode ? "preview" : "actualizar");

    try {
      loadLots();
      paintLots();
      if (localLots.length) {
        setPlanillaStatus(
          "Cargado · " + localLots.length + " archivo(s) · " +
          datesBoardRows().length + " día(s) · " +
          lotsTotalRecords().length.toLocaleString("es-PE") + " HE.",
          "ok"
        );
      }
      setStatus("Cargando copia local…", "");
      /* Caché IndexedDB/local primero; luego sync GET. */
      readCachedPackAsync().then(function (cached) {
        if (cached && cached.records && cached.records.length) {
          usePack({
            records: cached.records,
            areas: cached.areas || [],
            sheets: cached.sheets || [],
            generatedAt: cached.generatedAt || "",
            fileName: cached.fileName || "",
            fingerprint: cached.fingerprint || "",
            total: cached.total,
            skipComplete: true,
          }, "cache");
          setStatus(
            "Copia local · " + cached.records.length.toLocaleString("es-PE") +
              " HE · comprobando servidor…",
            "ok"
          );
        } else {
          if (!(pack.records || []).length) usePack({ records: [], sheets: [] }, "empty");
          setStatus("Consultando el servidor…", "");
        }
        setLoading(false);
        loadRemote(false);
      }).catch(function () {
        if (!(pack.records || []).length) usePack({ records: [], sheets: [] }, "empty");
        setLoading(false);
        loadRemote(false);
      });
        return;
    } catch (err) {
      setStatus((err && err.message) || "No se pudo iniciar el dashboard.", "err");
      paintLots();
    }
    setLoading(false);
    loadRemote(false);
  }

  function spinRefresh(on) {
    var btn = $("refresh-btn");
    if (btn) {
      btn.classList.toggle("is-spin", !!on);
      btn.disabled = !!on;
    }
  }

  function loadRemote(force) {
    if (!QBE.api.url()) {
      spinRefresh(false);
      if (force) {
        setStatus("No hay conexión configurada con el servidor.", "warn");
        if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Sin conexión al servidor", true);
      }
      return Promise.resolve();
    }
    if (!force && pack.source === "excel" && previewMode) {
      spinRefresh(false);
      return Promise.resolve();
    }
    var hasLocal = (pack.records || []).length > 0 &&
      (pack.source === "api" || pack.source === "cache");
    var localFp = String(pack.fingerprint || packFingerprint(pack, pack.records) || "");
    /* Con data local: sync suave (sin modal a pantalla completa). */
    if (hasLocal) {
      spinRefresh(true);
      setStatus("Consultando el servidor…", "");
    } else {
      setLoading(true, "Consultando el servidor…");
    }

    function applyServerPack(data, opts) {
      opts = opts || {};
      var records = (data && data.records) || [];
      var fp = packFingerprint(data, records);
      var stamp = String((data && (data.readAt || data.generatedAt)) || "").trim();
      /* Sin cambios: no resetear filtros ni pestañear. */
      if (!opts.forcePaint && hasLocal && fp && fp === localFp && records.length === (pack.records || []).length) {
        pack.fingerprint = fp;
        writeCacheMeta(fp, records.length, stamp);
        setStatus(
          "Servidor · " + records.length.toLocaleString("es-PE") + " horas extras · al día" +
            (stamp ? " · " + stamp : ""),
          "ok"
        );
        return false;
      }
      previewMode = false;
      if (opts.resetFilters !== false) resetFiltersAll();
      usePack({
        records: records,
        areas: (data && data.areas) || [],
        sheets: (data && data.sheets) || [],
        generatedAt: (data && data.generatedAt) || "",
        fileName: (data && data.fileName) || "",
        fingerprint: fp,
        total: (data && data.total != null) ? data.total : records.length,
      }, "api");
      if (!$("btn-ver-tabla") || !$("btn-ver-tabla").classList.contains("is-selected")) {
        setToolbarMode("actualizar");
      }
      setStatus(
        records.length
          ? ("Servidor · " + records.length.toLocaleString("es-PE") + " horas extras" +
            (stamp ? " · " + stamp : ""))
          : "Servidor vacío · 0 horas extras" + (stamp ? " · " + stamp : ""),
        records.length ? "ok" : "warn"
      );
      if (records.length) {
        if (QBE.audit) QBE.audit.add("Actualizar servidor", records.length + " registros" + (stamp ? " · " + stamp : ""));
        if (QBE.shell && QBE.shell.toast && (force || opts.toast)) {
          QBE.shell.toast("Actualizado" + (stamp ? " · " + stamp : "") + " · " + records.length + " HE");
        }
      } else if (force) {
        if (QBE.audit) QBE.audit.add("Actualizar servidor", "0 registros · servidor vacío");
        if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Servidor vacío · 0 HE");
      }
      return true;
    }

    /* 1) Meta rápida: si fingerprint igual, no baja todo el año otra vez. */
    var metaPromise = (!force && hasLocal && QBE.api.loadHeMeta)
      ? QBE.api.loadHeMeta().catch(function () { return null; })
      : Promise.resolve(null);

    var paintedPartial = false;
    var lastPartialPaint = 0;
    function paintProgress(partial, info) {
      var n = ((partial && partial.records) || []).length;
      var tot = Number(info && info.total) || n;
      setStatus(
        "Servidor · cargando " + n.toLocaleString("es-PE") +
          " / " + tot.toLocaleString("es-PE") + " HE…",
        "ok"
      );
      if (!partial || !n) return;
      /* Primera página: monta el panel. Siguientes: actualiza pack sin resetear filtros. */
      if (!hasLocal && !paintedPartial) {
        paintedPartial = true;
        if (QBE.select && QBE.select.closeAll) QBE.select.closeAll();
        applyServerPack(partial, {
          forcePaint: true,
          toast: false,
          resetFilters: true,
        });
        setLoading(false);
        lastPartialPaint = n;
        return;
      }
      /* Ya hay panel visible: no mantener el modal encima. */
      setLoading(false);
      if (!paintedPartial && !hasLocal) return;
      /* Refresco suave cada ~4k filas nuevas (gráficos van creciendo). */
      if (n - lastPartialPaint < 3500 && !(info && info.done)) return;
      lastPartialPaint = n;
      if (QBE.select && QBE.select.closeAll) QBE.select.closeAll();
      pack.records = partial.records || pack.records;
      pack.areas = mergeAreaList(partial.areas, pack.areas);
      pack.source = "api";
      pack.total = tot;
      pack.fingerprint = packFingerprint(partial, pack.records);
      pack.generatedAt = (partial && partial.generatedAt) || pack.generatedAt;
      try { refresh(); } catch (errRef) {}
    }
    return metaPromise.then(function (meta) {
      if (meta && meta.fingerprint && meta.fingerprint === localFp && hasLocal) {
        writeCacheMeta(meta.fingerprint, meta.total, meta.generatedAt);
        setStatus(
          "Servidor · " + (Number(meta.total) || (pack.records || []).length).toLocaleString("es-PE") +
            " horas extras · al día",
          "ok"
        );
        return null;
      }
      return QBE.api.loadHe({
        pageSize: 6000,
        concurrency: 4,
        onPage: function (partial, info) {
          paintProgress(partial, info);
        },
      });
    }).then(function (data) {
      if (data == null) return;
      if (!data) {
        if (force && !hasLocal && !paintedPartial) {
          previewMode = false;
          usePack({ records: [], areas: [], sheets: [], generatedAt: "", fileName: "" }, "empty");
          setStatus("El servidor no devolvió horas extras.", "warn");
          if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Servidor sin data", true);
        }
        return;
      }
      if (QBE.select && QBE.select.closeAll) QBE.select.closeAll();
      applyServerPack(data, {
        forcePaint: true,
        toast: !!force,
        resetFilters: (!!force || !hasLocal) && !paintedPartial,
      });
    }).catch(function (err) {
      var msg = (err && err.message) || "No se pudo leer la planilla en línea.";
      /* Con caché: no vaciar ni asustar; avisar suave. */
      if (hasLocal) {
        setStatus(
          "Copia local · " + (pack.records || []).length.toLocaleString("es-PE") +
            " HE · sin actualización (" + msg + ")",
          "warn"
        );
        if (force && QBE.shell && QBE.shell.toast) {
          QBE.shell.toast("Sin conexión · se mantiene la copia local", true);
        }
        return;
      }
      setStatus(msg + " Use Cargar planilla si tiene el Excel.", "warn");
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast(msg, true);
    }).finally(function () {
      setLoading(false);
      spinRefresh(false);
    });
  }

  function reload() {
    /* Sale del Preview local y vuelve al GET de base de datos. */
    previewMode = false;
    if (!QBE.api.url()) {
      refresh();
      if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Vista actualizada (sin API)");
      if (QBE.audit) QBE.audit.add("Actualizar", "Vista local");
      return;
    }
    spinRefresh(true);
    if (QBE.audit) QBE.audit.add("Actualizar", "Data del servidor");
    loadRemote(true);
  }

  QBE.app = {
    boot: boot,
    refresh: refresh,
    refreshTable: refreshTable,
    onFilter: onFilter,
    reload: reload,
    paintSueldos: paintSueldos,
    pickExcel: function () {
      var file = $("excel-file");
      if (file) file.click();
    },
    pack: function () { return pack; },
  };
})(typeof window !== "undefined" ? window : globalThis);

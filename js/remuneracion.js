/**
 * Catálogo local de remuneración (Remuneración.xlsx → JSON).
 * Valor hora normal = jornalDiario ÷ 8 (normativa de pago).
 * HE 25% = valor × 1.25 | HE 35% = valor × 1.35 (ver js/rates.js).
 * jornadaBase 9.6 solo define cuántas HE hay (Total − 9.6), no el tarifa.
 *
 * Fecha registro = vigencia del jornal (desde esa fecha hacia adelante).
 * Historial conserva jornales anteriores para no perder valorizados pasados.
 */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var KEY = "qbe.he.remuneracion";
  var VER_KEY = "qbe.he.remuneracion.ver.v3";
  var cache = null;
  var byDniMap = null;

  function money4(n) {
    var x = Number(n);
    if (!isFinite(x)) return 0;
    return Math.round(x * 10000) / 10000;
  }
  function money2(n) {
    var x = Number(n);
    if (!isFinite(x)) return 0;
    return Math.round(x * 100) / 100;
  }
  function dniOf(v) {
    var d = String(v == null ? "" : v).replace(/\D/g, "");
    if (!d) return "";
    if (d.length < 8) {
      while (d.length < 8) d = "0" + d;
    }
    return d.slice(0, 12);
  }
  function ymdOf(v) {
    if (v == null || v === "") return "";
    if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v.getTime())) {
      var y = v.getFullYear();
      var m = v.getMonth() + 1;
      var d = v.getDate();
      return y + "-" + (m < 10 ? "0" : "") + m + "-" + (d < 10 ? "0" : "") + d;
    }
    var s = String(v).trim();
    var iso = s.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return iso[1] + "-" + iso[2] + "-" + iso[3];
    var dmy = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (dmy) {
      var dd = Number(dmy[1]) < 10 ? "0" + Number(dmy[1]) : String(dmy[1]);
      var mm = Number(dmy[2]) < 10 ? "0" + Number(dmy[2]) : String(dmy[2]);
      return dmy[3] + "-" + mm + "-" + dd;
    }
    if (typeof v === "number" && isFinite(v) && v > 20000 && v < 80000) {
      /* Excel serial day → approx (UTC). */
      var epoch = new Date(Date.UTC(1899, 11, 30));
      epoch.setUTCDate(epoch.getUTCDate() + Math.floor(v));
      return ymdOf(epoch);
    }
    return "";
  }
  function todayYmd() {
    var d = new Date();
    function pad(n) { return n < 10 ? "0" + n : String(n); }
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  var DIVISOR_HORA_PAGO = 8;
  var FACTOR_25 = 1.25;

  function emptyPack() {
    return {
      version: "",
      jornadaBase: 9.6,
      divisorHoraPago: DIVISOR_HORA_PAGO,
      montoFormula: "jornalDiario / 8 · HE 25%/35%",
      moneda: "PEN",
      total: 0,
      trabajadores: [],
    };
  }
  function stampNow() {
    var d = new Date();
    function pad(n) { return n < 10 ? "0" + n : String(n); }
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
      " " + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
  }
  function snapHist(t) {
    return {
      jornalDiario: money2(t && t.jornalDiario),
      fechaRegistro: String((t && t.fechaRegistro) || "").slice(0, 10),
      fechaIngreso: String((t && t.fechaIngreso) || "").slice(0, 10),
      area: String((t && t.area) || "").trim().toUpperCase(),
      guardado: String((t && t.guardado) || "").trim(),
    };
  }
  function normalizeHist(list) {
    return (list || []).map(function (h) {
      return {
        jornalDiario: money2(h && h.jornalDiario),
        fechaRegistro: ymdOf((h && h.fechaRegistro) || "") || String((h && h.fechaRegistro) || "").slice(0, 10),
        fechaIngreso: ymdOf((h && h.fechaIngreso) || "") || String((h && h.fechaIngreso) || "").slice(0, 10),
        area: String((h && h.area) || "").trim().toUpperCase(),
        guardado: String((h && h.guardado) || "").trim(),
      };
    }).filter(function (h) { return h.jornalDiario > 0; });
  }
  function normalizeTrab(t) {
    var jornal = money2(t && t.jornalDiario);
    var vNormal = jornal > 0 ? money4(jornal / DIVISOR_HORA_PAGO) : 0;
    var monto = vNormal > 0 ? money4(vNormal * FACTOR_25) : 0;
    var areaSel = String((t && (t.area || t.areaMayor)) || "").trim().toUpperCase();
    var fechaIngreso = ymdOf((t && t.fechaIngreso) || "") || String((t && t.fechaIngreso) || "").slice(0, 10);
    var fechaRegistro = ymdOf((t && t.fechaRegistro) || "") || String((t && t.fechaRegistro) || "").slice(0, 10);
    if (!fechaRegistro) fechaRegistro = fechaIngreso || todayYmd();
    return {
      codigo: String((t && t.codigo) || "").trim(),
      dni: dniOf(t && t.dni),
      nombres: String((t && t.nombres) || "").trim().toUpperCase(),
      gerencia: "GERENCIA AGRICOLA",
      areaMayor: String((t && (t.areaMayor || t.area)) || areaSel).trim().toUpperCase() || areaSel,
      area: areaSel,
      fechaIngreso: fechaIngreso,
      fechaRegistro: fechaRegistro,
      afam: !!(t && t.afam),
      jornalDiario: jornal,
      valorHoraNormal: vNormal,
      montoHoraHe: monto,
      guardado: String((t && (t.guardado || t.actualizado)) || "").trim(),
      historial: normalizeHist(t && t.historial),
    };
  }
  function index(pack) {
    byDniMap = {};
    (pack.trabajadores || []).forEach(function (t) {
      if (t && t.dni) byDniMap[t.dni] = t;
    });
  }
  function normalizePack(raw) {
    var src = raw || emptyPack();
    var jornada = Number(src.jornadaBase) || 9.6;
    var list = (src.trabajadores || []).map(function (t) {
      return normalizeTrab(t);
    }).filter(function (t) { return !!t.dni && t.jornalDiario > 0 && t.jornalDiario <= 500; });
    return {
      app: src.app || "QBerries Horas Extras",
      sourceFile: src.sourceFile || "",
      sheet: src.sheet || "",
      generatedAt: src.generatedAt || "",
      version: String(src.version || src.generatedAt || ""),
      jornadaBase: jornada,
      divisorHoraPago: DIVISOR_HORA_PAGO,
      montoFormula: "jornalDiario / 8 · HE 25%/35%",
      moneda: src.moneda || "PEN",
      total: list.length,
      trabajadores: list,
    };
  }
  function persist(pack) {
    cache = pack;
    index(pack);
    try {
      root.localStorage.setItem(KEY, JSON.stringify(pack));
      root.localStorage.setItem(VER_KEY, pack.version || "");
    } catch (err) {}
    return pack;
  }
  function readLocal() {
    try {
      var raw = root.localStorage && root.localStorage.getItem(KEY);
      if (!raw) return null;
      return normalizePack(JSON.parse(raw));
    } catch (err) {
      return null;
    }
  }
  function fromEmbedded() {
    if (!root.QBE_REMUN_PACK) return null;
    return normalizePack(root.QBE_REMUN_PACK);
  }
  function boot() {
    var embedded = fromEmbedded();
    var local = readLocal();
    if (embedded) {
      if (!local || String(local.version || "") !== String(embedded.version || "")) {
        return persist(embedded);
      }
      cache = local;
      index(local);
      return local;
    }
    if (local) {
      cache = local;
      index(local);
      return local;
    }
    cache = emptyPack();
    index(cache);
    return cache;
  }
  function pack() {
    if (!cache) boot();
    return cache || emptyPack();
  }
  function list() {
    return (pack().trabajadores || []).slice();
  }
  function byDni(dni) {
    if (!byDniMap) boot();
    return byDniMap[dniOf(dni)] || null;
  }
  /** Jornal vigente en una fecha de trabajo (usa Fecha registro + historial). */
  function byDniAt(dni, ymd) {
    var t = byDni(dni);
    if (!t) return null;
    var day = String(ymd || "").slice(0, 10);
    if (!day) return t;
    var candidates = [];
    candidates.push({
      jornalDiario: t.jornalDiario,
      fechaRegistro: t.fechaRegistro || t.fechaIngreso || "2000-01-01",
      area: t.area,
      current: true,
    });
    (t.historial || []).forEach(function (h) {
      candidates.push({
        jornalDiario: h.jornalDiario,
        fechaRegistro: h.fechaRegistro || h.fechaIngreso || "2000-01-01",
        area: h.area || t.area,
        current: false,
      });
    });
    var best = null;
    candidates.forEach(function (c) {
      if (!(c.jornalDiario > 0)) return;
      var fr = String(c.fechaRegistro || "").slice(0, 10) || "2000-01-01";
      if (fr > day) return;
      if (!best || fr > best.fechaRegistro) best = { jornalDiario: c.jornalDiario, fechaRegistro: fr, area: c.area };
    });
    if (!best) return null;
    var vNormal = money4(best.jornalDiario / DIVISOR_HORA_PAGO);
    return {
      codigo: t.codigo,
      dni: t.dni,
      nombres: t.nombres,
      gerencia: t.gerencia,
      areaMayor: t.areaMayor,
      area: best.area || t.area,
      fechaIngreso: t.fechaIngreso,
      fechaRegistro: best.fechaRegistro,
      afam: t.afam,
      jornalDiario: best.jornalDiario,
      valorHoraNormal: vNormal,
      montoHoraHe: money4(vNormal * FACTOR_25),
      guardado: t.guardado,
      historial: t.historial,
    };
  }
  function montoHora(dni) {
    var t = byDni(dni);
    if (!t) return 0;
    return money2(t.montoHoraHe);
  }
  function search(q) {
    var needle = String(q || "").trim().toUpperCase();
    var all = list();
    if (!needle) return all;
    var digits = needle.replace(/\D/g, "");
    return all.filter(function (t) {
      return (
        (digits && t.dni && t.dni.indexOf(digits) >= 0) ||
        (t.nombres && t.nombres.indexOf(needle) >= 0) ||
        (t.codigo && t.codigo.indexOf(needle) >= 0) ||
        (t.area && t.area.indexOf(needle) >= 0) ||
        (t.areaMayor && t.areaMayor.indexOf(needle) >= 0)
      );
    });
  }
  function filter(opts) {
    opts = opts || {};
    var rows = search(opts.q || "");
    var area = String(opts.area || "").trim().toUpperCase();
    var afam = String(opts.afam || "").trim().toLowerCase();
    var desde = String(opts.desde || "").slice(0, 10);
    var hasta = String(opts.hasta || "").slice(0, 10);
    if (area) {
      rows = rows.filter(function (t) {
        return String(t.areaMayor || t.area || "").toUpperCase() === area;
      });
    }
    if (afam === "si" || afam === "sí" || afam === "1") {
      rows = rows.filter(function (t) { return !!t.afam; });
    } else if (afam === "no" || afam === "0") {
      rows = rows.filter(function (t) { return !t.afam; });
    }
    if (desde || hasta) {
      rows = rows.filter(function (t) {
        var fi = String(t.fechaRegistro || t.fechaIngreso || "").slice(0, 10);
        if (!fi) return false;
        if (desde && fi < desde) return false;
        if (hasta && fi > hasta) return false;
        return true;
      });
    }
    return rows;
  }
  function areas() {
    var seen = {};
    var out = [];
    list().forEach(function (t) {
      var a = String((t && (t.areaMayor || t.area)) || "").trim().toUpperCase();
      if (!a || seen[a]) return;
      seen[a] = 1;
      out.push(a);
    });
    out.sort(function (a, b) { return a.localeCompare(b, "es"); });
    return out;
  }
  function upsert(row, opts) {
    opts = opts || {};
    var next = normalizeTrab(row);
    if (!next.dni) throw new Error("Indique el DNI.");
    if (!next.nombres) throw new Error("Indique apellidos y nombres.");
    if (!next.area) throw new Error("Indique el área.");
    if (!(next.jornalDiario > 0) || next.jornalDiario > 500) {
      throw new Error("Indique un jornal diario válido.");
    }
    next.gerencia = "GERENCIA AGRICOLA";
    next.valorHoraNormal = money4(next.jornalDiario / DIVISOR_HORA_PAGO);
    next.montoHoraHe = money4(next.valorHoraNormal * FACTOR_25);
    if (!next.areaMayor) next.areaMayor = next.area;
    if (!next.codigo) next.codigo = "1" + next.dni;
    if (!next.fechaRegistro) next.fechaRegistro = next.fechaIngreso || todayYmd();
    next.guardado = stampNow();
    var cur = pack();
    var listT = (cur.trabajadores || []).slice();
    var hit = -1;
    var i;
    for (i = 0; i < listT.length; i += 1) {
      if (listT[i].dni === next.dni) { hit = i; break; }
    }
    if (hit >= 0) {
      var prev = listT[hit];
      var hist = normalizeHist(prev.historial);
      var jornalChanged = Math.abs(Number(prev.jornalDiario) - Number(next.jornalDiario)) >= 0.005;
      var fechaChanged = String(prev.fechaRegistro || "") !== String(next.fechaRegistro || "");
      if ((jornalChanged || fechaChanged) && Number(prev.jornalDiario) > 0) {
        hist.unshift(snapHist(prev));
      } else {
        hist = normalizeHist(prev.historial);
      }
      /* Evita duplicar el mismo tramo. */
      next.historial = hist.filter(function (h, idx, arr) {
        if (!(h.jornalDiario > 0)) return false;
        if (idx === 0) return true;
        var p = arr[idx - 1];
        return !(p && p.fechaRegistro === h.fechaRegistro && Math.abs(p.jornalDiario - h.jornalDiario) < 0.005);
      }).slice(0, 40);
      if (!next.fechaIngreso && prev.fechaIngreso) next.fechaIngreso = prev.fechaIngreso;
      listT.splice(hit, 1);
    }
    listT.unshift(next);
    cur.trabajadores = listT;
    cur.total = listT.length;
    cur.source = cur.source || "local";
    cur.version = String(cur.version || "") || ("local-" + cur.total);
    return persist(cur);
  }

  /** Diff de un lote vs catálogo actual (altas / cambios de jornal). */
  function diffBatch(rows) {
    var added = [];
    var changed = [];
    var same = [];
    var invalid = [];
    (rows || []).forEach(function (raw) {
      var t;
      try { t = normalizeTrab(raw); } catch (err) { t = null; }
      if (!t || !t.dni || t.dni.length < 8 || !t.nombres || !t.area || !(t.jornalDiario > 0)) {
        invalid.push(raw);
        return;
      }
      var prev = byDni(t.dni);
      if (!prev) {
        added.push(t);
        return;
      }
      var jornalDiff = Math.abs(Number(prev.jornalDiario) - Number(t.jornalDiario)) >= 0.005;
      if (jornalDiff) {
        changed.push({
          dni: t.dni,
          nombres: t.nombres || prev.nombres,
          area: t.area || prev.area,
          jornalAntes: prev.jornalDiario,
          jornalNuevo: t.jornalDiario,
          fechaRegistro: t.fechaRegistro || todayYmd(),
          fechaIngreso: t.fechaIngreso || prev.fechaIngreso || "",
          afam: t.afam,
          codigo: t.codigo || prev.codigo,
          prev: prev,
          next: t,
        });
      } else {
        same.push(t);
      }
    });
    return { added: added, changed: changed, same: same, invalid: invalid };
  }

  function upsertMany(rows) {
    var out = { ok: true, added: 0, updated: 0, skipped: 0 };
    var updates = [];
    var altas = [];
    (rows || []).forEach(function (row) {
      var prev = byDni(row && row.dni);
      if (prev) updates.push(row);
      else altas.push(row);
    });
    /* Primero actualizaciones, luego altas: unshift deja lo nuevo arriba. */
    updates.concat(altas).forEach(function (row) {
      try {
        var prev = byDni(row && row.dni);
        upsert(row);
        if (prev) out.updated += 1;
        else out.added += 1;
      } catch (err) {
        out.skipped += 1;
      }
    });
    return out;
  }

  function remove(dni) {
    var id = dniOf(dni);
    if (!id) throw new Error("Indique el DNI.");
    var cur = pack();
    var listT = (cur.trabajadores || []).slice();
    var next = [];
    var removed = null;
    var i;
    for (i = 0; i < listT.length; i += 1) {
      if (listT[i].dni === id) removed = listT[i];
      else next.push(listT[i]);
    }
    if (!removed) throw new Error("No se encontró el trabajador.");
    cur.trabajadores = next;
    cur.total = next.length;
    persist(cur);
    return removed;
  }

  function applyRemote(raw) {
    var next = normalizePack(raw || {});
    next.source = "remun";
    next.sheet = next.sheet || "REMUNERACION";
    return persist(next);
  }

  function foldHead(s) {
    return String(s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  function colOf(heads, names) {
    var i;
    var j;
    for (i = 0; i < names.length; i += 1) {
      var want = foldHead(names[i]);
      for (j = 0; j < heads.length; j += 1) {
        if (heads[j] === want) return j;
      }
    }
    return -1;
  }
  /** Parsea la planilla tipo "Reporte de Remuneraciones Históricas". */
  function parseAoA(aoa) {
    var rows = aoa || [];
    if (!rows.length) return { trabajadores: [], errors: ["Archivo vacío"] };
    var headRow = 0;
    var h;
    for (h = 0; h < Math.min(8, rows.length); h += 1) {
      var line = (rows[h] || []).map(foldHead).join("|");
      if (line.indexOf("dni") >= 0 && (line.indexOf("jornal") >= 0 || line.indexOf("apellidos") >= 0)) {
        headRow = h;
        break;
      }
    }
    var heads = (rows[headRow] || []).map(foldHead);
    var iCodigo = colOf(heads, ["codigo", "código"]);
    var iApellidos = colOf(heads, ["apellidos"]);
    var iSoloNombres = colOf(heads, ["nombres"]);
    var iNombres = colOf(heads, ["apellidos y nombres", "nombres y apellidos"]);
    var iDni = colOf(heads, ["dni"]);
    var iAreaMayor = colOf(heads, ["area mayor", "área mayor"]);
    var iArea = colOf(heads, ["area", "área"]);
    var iIngreso = colOf(heads, ["fecha ingreso planilla", "fecha ingreso", "ingreso"]);
    var iRegistro = colOf(heads, ["fecha registro", "fecha de registro", "vigencia", "fecha vigencia"]);
    var iAfam = colOf(heads, ["afam"]);
    var iJornal = colOf(heads, [
      "ingresos: asignaciones y bonificaciones jornal diario ordinario",
      "jornal diario ordinario",
      "jornal diario",
      "jornal",
    ]);
    if (iDni < 0) iDni = 2;
    if (iNombres < 0 && iApellidos < 0 && iSoloNombres < 0) iNombres = 1;
    if (iArea < 0) iArea = iAreaMayor >= 0 ? iAreaMayor : 5;
    if (iJornal < 0) {
      /* Busca columna numérica típica de jornal. */
      var c;
      for (c = 0; c < heads.length; c += 1) {
        if (heads[c].indexOf("jornal") >= 0) { iJornal = c; break; }
      }
    }
    var out = [];
    var errors = [];
    var r;
    for (r = headRow + 1; r < rows.length; r += 1) {
      var row = rows[r] || [];
      var dni = dniOf(row[iDni]);
      if (!dni) continue;
      var ape = iApellidos >= 0
        ? String(row[iApellidos] != null ? row[iApellidos] : "").replace(/\s+/g, " ").trim().toUpperCase()
        : "";
      var nom = iSoloNombres >= 0
        ? String(row[iSoloNombres] != null ? row[iSoloNombres] : "").replace(/\s+/g, " ").trim().toUpperCase()
        : "";
      var nombres = "";
      if (ape || nom) nombres = [ape, nom].filter(Boolean).join(" ");
      else if (iNombres >= 0) {
        nombres = String(row[iNombres] != null ? row[iNombres] : "").replace(/\s+/g, " ").trim().toUpperCase();
      }
      var areaMayor = String(row[iAreaMayor] != null ? row[iAreaMayor] : "").replace(/\s+/g, " ").trim().toUpperCase();
      var area = String(row[iArea] != null ? row[iArea] : "").replace(/\s+/g, " ").trim().toUpperCase() || areaMayor;
      var jornal = money2(String(row[iJornal] != null ? row[iJornal] : "").toString().replace(",", "."));
      var afamRaw = String(row[iAfam] != null ? row[iAfam] : "").trim().toLowerCase();
      var afam = afamRaw === "si" || afamRaw === "sí" || afamRaw === "1" || afamRaw === "true";
      var fechaIngreso = ymdOf(row[iIngreso]);
      var fechaRegistro = iRegistro >= 0 ? ymdOf(row[iRegistro]) : "";
      if (!fechaRegistro) fechaRegistro = todayYmd();
      if (!nombres || !area || !(jornal > 0)) {
        errors.push("Fila " + (r + 1) + " · DNI " + dni + " incompleta");
        continue;
      }
      out.push(normalizeTrab({
        codigo: iCodigo >= 0 ? row[iCodigo] : ("1" + dni),
        dni: dni,
        nombres: nombres,
        areaMayor: areaMayor || area,
        area: area,
        fechaIngreso: fechaIngreso,
        fechaRegistro: fechaRegistro,
        afam: afam,
        jornalDiario: jornal,
      }));
    }
    return { trabajadores: out, errors: errors };
  }

  function templateAoA() {
    return [
      [
        "Código",
        "Apellidos",
        "Nombres",
        "DNI",
        "Gerencia",
        "Area Mayor",
        "Area",
        "Fecha Ingreso Planilla",
        "AFAM",
        "Fecha registro",
        "Jornal diario ordinario",
      ],
      [
        "175023887",
        "EJEMPLO APELLIDOS",
        "EJEMPLO NOMBRES",
        "75023887",
        "GERENCIA AGRICOLA",
        "PRODUCCION",
        "PRODUCCION",
        "01/01/2026",
        "No",
        todayYmd().slice(8, 10) + "/" + todayYmd().slice(5, 7) + "/" + todayYmd().slice(0, 4),
        41.0,
      ],
    ];
  }

  QBE.remuneracion = {
    KEY: KEY,
    boot: boot,
    pack: pack,
    list: list,
    byDni: byDni,
    byDniAt: byDniAt,
    montoHora: montoHora,
    search: search,
    filter: filter,
    areas: areas,
    upsert: upsert,
    upsertMany: upsertMany,
    diffBatch: diffBatch,
    remove: remove,
    applyRemote: applyRemote,
    parseAoA: parseAoA,
    templateAoA: templateAoA,
    todayYmd: todayYmd,
    money2: money2,
    money4: money4,
  };
})(typeof window !== "undefined" ? window : globalThis);

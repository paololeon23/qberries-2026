/**
 * Parser QBerries Horas Extras.
 *
 * Formato principal: "Reporte_Horas"
 *   Documento, Trabajador, Tipo de Planilla, Macro Partida, Ceco, Fecha, Total Horas…
 *   Se suman las horas del día por persona. Si Total > 9.6 → extras = Total − 9.6.
 *   El importe S/ se calcula luego con Áreas y sueldos (no viene en el Excel).
 *
 * Formato legado: "Reporte Planilla General Detallado" (HORAS EXTRAS / 100%).
 */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});

  var MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Setiembre", "Octubre", "Noviembre", "Diciembre"];
  var MESES_ALT = { septiembre: 8, setiembre: 8 };
  var DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

  function fold(s) {
    return String(s == null ? "" : s)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9%]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  function pad(n) {
    n = Number(n) || 0;
    return n < 10 ? "0" + n : String(n);
  }
  function isBlank(v) {
    return v == null || String(v).trim() === "";
  }
  function asText(v) {
    if (v == null) return "";
    if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v.getTime())) {
      return v.getFullYear() + "-" + pad(v.getMonth() + 1) + "-" + pad(v.getDate());
    }
    return String(v).replace(/\s+/g, " ").trim();
  }
  function asNumber(v) {
    if (v == null || v === "") return 0;
    if (typeof v === "number") {
      if (!isFinite(v)) return 0;
      // Serial Excel de solo hora (fracción de día)
      if (v > 0 && v < 1.5) return v * 24;
      return v;
    }
    if (typeof v === "boolean") return v ? 1 : 0;
    if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v.getTime())) {
      var y = v.getFullYear();
      if (y < 1970) {
        return v.getUTCHours() + v.getUTCMinutes() / 60 + v.getUTCSeconds() / 3600;
      }
      return v.getHours() + v.getMinutes() / 60 + v.getSeconds() / 3600;
    }
    var s = String(v).trim();
    if (!s) return 0;
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) {
      var p = s.split(":");
      return Number(p[0]) + Number(p[1]) / 60 + Number(p[2] || 0) / 3600;
    }
    s = s.replace(/s\/\.?/gi, "").replace(/\s/g, "");
    if (s.indexOf(",") >= 0 && s.indexOf(".") >= 0) {
      if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
      else s = s.replace(/,/g, "");
    } else if (s.indexOf(",") >= 0 && /^\d{1,3}(,\d{3})+$/.test(s)) {
      s = s.replace(/,/g, "");
    } else if (s.indexOf(",") >= 0) {
      s = s.replace(",", ".");
    }
    var n = parseFloat(s);
    return isFinite(n) ? n : 0;
  }
  function money(n) {
    var x = Number(n);
    if (!isFinite(x)) return 0;
    return Math.round(x * 100) / 100;
  }
  function hours(n) {
    var x = Number(n);
    if (!isFinite(x)) return 0;
    return Math.round(x * 100) / 100;
  }
  function digits(s, n) {
    var d = String(s || "").replace(/\D/g, "");
    return n ? d.slice(0, n) : d;
  }
  function excelSerialToYmd(n) {
    var x = Number(n);
    if (!isFinite(x) || x < 20000 || x > 80000) return "";
    var utc = Date.UTC(1899, 11, 30) + Math.round(x) * 86400000;
    var d = new Date(utc);
    if (isNaN(d.getTime())) return "";
    return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
  }
  function parseDay(v) {
    if (v == null || v === "") return "";
    if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v.getTime())) {
      // SheetJS cellDates: fecha Excel en UTC
      return v.getUTCFullYear() + "-" + pad(v.getUTCMonth() + 1) + "-" + pad(v.getUTCDate());
    }
    if (typeof v === "number") return excelSerialToYmd(v);
    var s = String(v).trim();
    if (!s) return "";
    var iso = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    if (iso) {
      var di = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
      if (!isNaN(di.getTime())) return di.getFullYear() + "-" + pad(di.getMonth() + 1) + "-" + pad(di.getDate());
    }
    var pe = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
    if (pe) {
      var y = Number(pe[3]);
      if (y < 100) y += 2000;
      var dp = new Date(y, Number(pe[2]) - 1, Number(pe[1]));
      if (!isNaN(dp.getTime()) && Number(pe[1]) <= 31 && Number(pe[2]) <= 12) {
        return dp.getFullYear() + "-" + pad(dp.getMonth() + 1) + "-" + pad(dp.getDate());
      }
    }
    var longEs = s.match(/(\d{1,2})\s+de\s+([a-záéíóú]+)\s+de\s+(\d{4})/i);
    if (longEs) {
      var mi = monthIndex(longEs[2]);
      if (mi >= 0) {
        var dl = new Date(Number(longEs[3]), mi, Number(longEs[1]));
        if (!isNaN(dl.getTime())) return dl.getFullYear() + "-" + pad(dl.getMonth() + 1) + "-" + pad(dl.getDate());
      }
    }
    return "";
  }
  function monthIndex(name) {
    var f = fold(name);
    if (MESES_ALT[f] != null) return MESES_ALT[f];
    for (var i = 0; i < MESES.length; i += 1) if (fold(MESES[i]) === f) return i;
    return -1;
  }
  function isoWeek(ymd) {
    ymd = String(ymd || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return 0;
    var p = ymd.split("-");
    var date = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
    var day = date.getUTCDay() || 7;
    date.setUTCDate(date.getUTCDate() + 4 - day);
    var yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    return Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
  }
  function isoWeekYear(ymd) {
    ymd = String(ymd || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return 0;
    var p = ymd.split("-");
    var date = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
    var day = date.getUTCDay() || 7;
    date.setUTCDate(date.getUTCDate() + 4 - day);
    return date.getUTCFullYear();
  }
  /* Lunes→domingo de una semana ISO (para evolución diaria). */
  function isoWeekDates(week, year) {
    week = Number(week) || 0;
    year = Number(year) || 0;
    if (!(week >= 1 && week <= 53) || !(year >= 2000 && year <= 2100)) return [];
    var jan4 = new Date(Date.UTC(year, 0, 4));
    var day = jan4.getUTCDay() || 7;
    var monday = new Date(jan4);
    monday.setUTCDate(jan4.getUTCDate() - day + 1 + (week - 1) * 7);
    var out = [];
    var i;
    for (i = 0; i < 7; i += 1) {
      var d = new Date(monday);
      d.setUTCDate(monday.getUTCDate() + i);
      out.push(
        d.getUTCFullYear() + "-" +
        pad(d.getUTCMonth() + 1) + "-" +
        pad(d.getUTCDate())
      );
    }
    return out;
  }
  function mesNombre(m) {
    return MESES[(Number(m) || 1) - 1] || "";
  }
  function fechaLarga(ymd) {
    if (!ymd) return "";
    var p = ymd.split("-");
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    if (isNaN(d.getTime())) return ymd;
    return DIAS[d.getDay()] + ", " + pad(d.getDate()) + " de " + mesNombre(d.getMonth() + 1).toLowerCase() + " de " + d.getFullYear();
  }
  function fechaCorta(ymd) {
    if (!ymd) return "";
    var p = String(ymd).split("-");
    if (p.length < 3) return String(ymd);
    return pad(Number(p[2])) + "/" + pad(Number(p[1])) + "/" + p[0];
  }
  function formatClock(v) {
    if (v == null || v === "") return "";
    /* SheetJS cellDates: reloj Excel. Texto "dd/mm/aaaa HH:MM" por regex. */
    if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v.getTime())) {
      var hh = v.getHours();
      var mm = v.getMinutes();
      var uh = v.getUTCHours();
      var um = v.getUTCMinutes();
      if (hh === 0 && mm === 0 && (uh !== 0 || um !== 0)) {
        hh = uh;
        mm = um;
      }
      return pad(hh) + ":" + pad(mm);
    }
    if (typeof v === "number" && isFinite(v)) {
      var frac = v % 1;
      if (frac < 0) frac += 1;
      if (v >= 0 && v < 1.5) {
        var minsA = Math.round(frac * 24 * 60);
        return pad(Math.floor(minsA / 60) % 24) + ":" + pad(minsA % 60);
      }
      if (v > 48) {
        var minsB = Math.round(frac * 24 * 60);
        return pad(Math.floor(minsB / 60) % 24) + ":" + pad(minsB % 60);
      }
    }
    var s = String(v).trim();
    if (!s) return "";
    var epoch = s.match(/1899-12-3[01][ T](\d{1,2}):(\d{2})/);
    if (epoch) return pad(Number(epoch[1])) + ":" + pad(Number(epoch[2]));
    var withDate = s.match(/\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\s+(\d{1,2}):(\d{2})/);
    if (withDate) return pad(Number(withDate[1])) + ":" + pad(Number(withDate[2]));
    var iso = s.match(/\d{4}-\d{2}-\d{2}[ T](\d{1,2}):(\d{2})/);
    if (iso) return pad(Number(iso[1])) + ":" + pad(Number(iso[2]));
    var only = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (only) return pad(Number(only[1])) + ":" + pad(Number(only[2]));
    var any = s.match(/(\d{1,2}):(\d{2})/);
    if (any) return pad(Number(any[1])) + ":" + pad(Number(any[2]));
    if (/^1899-12-3[01]/.test(s)) return "";
    return "";
  }
  /** Uno o varios turnos → "13:00" o "07:30 / 13:00". */
  function formatClockList(v) {
    if (v == null || v === "") return "";
    if (Object.prototype.toString.call(v) === "[object Date]" || typeof v === "number") {
      return formatClock(v);
    }
    var s = String(v).trim();
    if (!s) return "";
    if (s.indexOf("/") < 0 && s.indexOf("|") < 0 && s.indexOf("\n") < 0) {
      return formatClock(s);
    }
    var parts = s.split(/\s*\/\s*|\s*\|\s*|\n+/);
    var out = [];
    parts.forEach(function (p) {
      var c = formatClock(p);
      if (c) out.push(c);
    });
    return out.join(" / ");
  }
  function clockToMins(hhmm) {
    var m = String(hhmm || "").match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return 0;
    return Number(m[1]) * 60 + Number(m[2]);
  }
  /** Minutos entre dos relojes (cruza medianoche si fin < inicio). */
  function clockPairHours(hi, hf) {
    var a = clockToMins(hi);
    var b = clockToMins(hf);
    if (!hi || !hf) return 0;
    var d = b - a;
    if (d < 0) d += 24 * 60;
    return d / 60;
  }
  /** Suma real de turnos: 07:30–12:00 + 13:00–18:06 = 9.6 h. */
  function hoursFromTurnos(turnos) {
    var sum = 0;
    var n = 0;
    (turnos || []).forEach(function (t) {
      if (!t || !t.hi || !t.hf) return;
      sum += clockPairHours(t.hi, t.hf);
      n += 1;
    });
    return n ? hours(sum) : 0;
  }
  function hoursFromClockFields(hInicio, hFin) {
    var his = String(hInicio || "").split(/\s*\/\s*/);
    var hfs = String(hFin || "").split(/\s*\/\s*/);
    var turnos = [];
    var i;
    for (i = 0; i < Math.max(his.length, hfs.length); i += 1) {
      var hi = String(his[i] || "").trim();
      var hf = String(hfs[i] || "").trim();
      if (!hi && !hf) continue;
      turnos.push({ hi: hi, hf: hf });
    }
    return hoursFromTurnos(turnos);
  }
  /** Une horas de turnos en el orden del día (no reordenar fin por su cuenta). */
  function clocksFromTurnos(turnos, field) {
    var list = (turnos || []).slice().sort(function (a, b) {
      return (a.ord - b.ord) || String(a.hi).localeCompare(String(b.hi));
    });
    var out = [];
    var seen = {};
    list.forEach(function (t) {
      var s = String((t && t[field]) || "").trim();
      if (!s || seen[s]) return;
      seen[s] = 1;
      out.push(s);
    });
    return out.join(" / ");
  }
  function horasPagoCell(v) {
    if (v == null || v === "") return 0;
    if (typeof v === "number" && isFinite(v)) {
      if (v > 0 && v < 1.5) return hours(v * 24);
      return hours(v);
    }
    var s = String(v).trim().replace(/,/g, ".");
    if (!s) return 0;
    if (/[+]/.test(s)) {
      var sum = 0;
      s.split("+").forEach(function (part) {
        var n = parseFloat(String(part).replace(/[^0-9.\-]/g, ""));
        if (isFinite(n)) sum += n;
      });
      return hours(sum);
    }
    return hours(asNumber(v));
  }
  function fillRight(row) {
    var out = row.slice();
    var last = "";
    for (var i = 0; i < out.length; i += 1) {
      var t = asText(out[i]);
      if (t) last = t;
      else if (last) out[i] = last;
    }
    return out;
  }
  function parseSheetPeriod(name) {
    var raw = String(name || "");
    var f = fold(name);
    var out = { anio: 0, mes: 0, semana: 0, fecha: "" };
    var iso = raw.match(/(20\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
    var pe = raw.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
    if (iso) {
      out.anio = Number(iso[1]);
      out.mes = Number(iso[2]);
      out.fecha = iso[1] + "-" + pad(iso[2]) + "-" + pad(iso[3]);
    } else if (pe && Number(pe[1]) <= 31 && Number(pe[2]) <= 12) {
      var y = Number(pe[3]);
      if (y < 100) y += 2000;
      out.anio = y;
      out.mes = Number(pe[2]);
      out.fecha = y + "-" + pad(pe[2]) + "-" + pad(pe[1]);
    }
    var w = f.match(/semana\s*(\d{1,2})/);
    if (w) out.semana = Number(w[1]);
    if (!out.anio) {
      var y2 = f.match(/(20\d{2})/);
      if (y2) out.anio = Number(y2[1]);
    }
    if (!out.mes) {
      for (var i = 0; i < MESES.length; i += 1) {
        if (f.indexOf(fold(MESES[i])) >= 0) out.mes = i + 1;
      }
      if (MESES_ALT[f]) out.mes = MESES_ALT[f] + 1;
    }
    return out;
  }

  var JORNADA_BASE = 9.6;

  var IDENTITY = {
    nombres: ["apellidos y nombres", "trabajador", "nombres y apellidos", "nombre", "apellidos"],
    dni: ["dni", "documento", "nro documento", "numero documento", "codigo trabajador", "codigo trabajador"],
    fechaIngreso: ["fecha ingreso", "f ingreso", "f. ingreso"],
    fechaCese: ["fecha cese", "f cese", "f. cese"],
    cargo: ["cargo", "tipo de planilla"],
    area: ["area", "ceco", "macro partida"],
    etapa: ["etapa", "fundo"],
    jornal: ["jornal"],
  };
  var DATE_KEYS = ["f trabajo", "fecha trabajo", "fecha", "f-trabajo", "f trabajo"];
  var WEEK_KEYS = ["semana", "sem", "nro semana", "numero semana", "semana iso"];
  var MONTH_KEYS = ["mes"];
  var YEAR_KEYS = ["ano", "anio", "year"];

  function weekNum(v) {
    var n = asNumber(v);
    if (n >= 1 && n <= 53) return Math.round(n);
    var m = String(v == null ? "" : v).match(/(^|[^\d])(\d{1,2})([^\d]|$)/);
    if (m) {
      n = Number(m[2]);
      if (n >= 1 && n <= 53) return n;
    }
    return 0;
  }
  function findSemanaCol(row0, row1, row2, width) {
    var c;
    for (c = 0; c < width; c += 1) {
      var f = fold(row0[c]) + " " + fold(row1[c]) + " " + fold(row2[c]);
      if (f.indexOf("semana") >= 0 || (" " + f + " ").indexOf(" sem ") >= 0) return c;
    }
    if (width >= 26) return 25;
    return null;
  }
  function matchList(key, list) {
    for (var i = 0; i < list.length; i += 1) if (key === list[i] || key.indexOf(list[i]) === 0) return true;
    return false;
  }
  function incomeKind(group) {
    var g = fold(group);
    if (!g) return "";
    if (g.indexOf("25") >= 0 && (g.indexOf("hora") >= 0 || g.indexOf("he") >= 0 || g.indexOf("hrs") >= 0 || g === "25" || g.indexOf("%") >= 0)) return "he25";
    if (g.indexOf("35") >= 0 && (g.indexOf("hora") >= 0 || g.indexOf("he") >= 0 || g.indexOf("hrs") >= 0 || g === "35" || g.indexOf("%") >= 0)) return "he35";
    if (g.indexOf("100") >= 0 && (g.indexOf("hora") >= 0 || g.indexOf("he") >= 0 || g.indexOf("hrs") >= 0 || g === "100" || g.indexOf("%") >= 0)) return "he100";
    if (g === "horas extras" || g === "hora extras" || g === "h extras" || g === "hrs extras" || g === "he" || g === "total h e" || g === "total he") return "he";
    if (g === "hrs extras s" || g === "hrs extras s/" || g === "horas extras s" || g.indexOf("hrs extras s") === 0) return "impHeOnly";
    return "";
  }
  function qtyOrImp(label) {
    var g = fold(label);
    if (!g) return "";
    if (g.indexOf("imp") === 0 || g.indexOf("importe") >= 0 || g === "costo" || g.indexOf("s/") === 0 || g.indexOf("hrs extras s") === 0) return "imp";
    if (g === "cantidad" || g === "cant" || g === "horas" || g === "hrs" || g === "total h e" || g === "total he") return "qty";
    return "";
  }

  function buildColumnMap(rows) {
    var maxScan = Math.min(rows.length, 12);
    var best = { score: -1, headerRows: 1, start: 0, map: {}, kinds: {} };
    var r;
    for (r = 0; r < maxScan; r += 1) {
      var row0 = (rows[r] || []).map(asText);
      var folded = row0.map(fold);
      var hasDni = folded.some(function (x) { return x === "dni" || x === "documento"; });
      var hasName = folded.some(function (x) {
        return x.indexOf("apellido") >= 0 || x.indexOf("nombre") >= 0 || x === "trabajador";
      });
      if (!hasDni && !hasName) continue;
      var row1 = rows[r + 1] ? rows[r + 1].map(asText) : [];
      var row2 = rows[r + 2] ? rows[r + 2].map(asText) : [];
      var widthPad = Math.max(row0.length, row1.length, row2.length, 1);
      function padRow(row) {
        var copy = row.slice();
        while (copy.length < widthPad) copy.push("");
        return copy;
      }
      row0 = padRow(row0);
      row1 = padRow(row1);
      row2 = padRow(row2);
      var filled0 = fillRight(row0);
      var filled1 = fillRight(row1);
      var three = row1.some(function (x) { return fold(x) === "cantidad" || fold(x) === "importe"; }) ||
        row2.some(function (x) { return fold(x) === "cantidad" || fold(x) === "importe"; });
      var headerRows = 1;
      var labels = filled0.slice();
      if (three && row2.length) {
        headerRows = 3;
      } else if (three) {
        headerRows = 2;
      }
      var map = {};
      var kinds = {};
      var c;
      var width = Math.max(filled0.length, filled1.length, row2.length, 1);
      for (c = 0; c < width; c += 1) {
        var a = fold(filled0[c]);
        var b = fold(filled1[c]);
        var d = fold(row2[c]);
        var ident = "";
        var aRaw = fold(row0[c]);
        var bRaw = fold(row1[c]);
        var dRaw = fold(row2[c]);
        Object.keys(IDENTITY).forEach(function (k) {
          if (matchList(aRaw, IDENTITY[k]) || matchList(bRaw, IDENTITY[k]) || matchList(dRaw, IDENTITY[k]) || matchList(a, IDENTITY[k]) || matchList(b, IDENTITY[k])) ident = k;
        });
        if (ident) {
          map[ident] = c;
          continue;
        }
        if (matchList(aRaw, DATE_KEYS) || matchList(bRaw, DATE_KEYS) || matchList(a, DATE_KEYS) || matchList(b, DATE_KEYS)) { map.fecha = c; continue; }
        if (matchList(aRaw, WEEK_KEYS) || matchList(bRaw, WEEK_KEYS) || matchList(dRaw, WEEK_KEYS) || matchList(a, WEEK_KEYS) || matchList(b, WEEK_KEYS)) { map.semana = c; continue; }
        if (matchList(a, MONTH_KEYS) || matchList(b, MONTH_KEYS)) { map.mes = c; continue; }
        if (matchList(a, YEAR_KEYS) || matchList(b, YEAR_KEYS)) { map.anio = c; continue; }
        var group = headerRows === 3 ? (b || a) : (a.indexOf("ingreso") >= 0 ? b : a);
        var leaf = headerRows === 3 ? d : (headerRows === 2 ? b : "");
        var kind = incomeKind(group) || incomeKind(a) || incomeKind(b);
        var qi = qtyOrImp(leaf) || qtyOrImp(b) || qtyOrImp(a);
        if (kind === "impHeOnly") {
          map.impHe = c;
          kinds.he = true;
          continue;
        }
        if (!kind) continue;
        kinds[kind] = true;
        if (qi === "imp") map["imp" + cap(kind)] = c;
        else map["hrs" + cap(kind)] = c;
      }
      if (map.semana == null) {
        var z = findSemanaCol(row0, row1, row2, width);
        if (z != null) map.semana = z;
      }
      var score = Object.keys(map).length + (map.dni != null ? 5 : 0) + (map.nombres != null ? 3 : 0) + (kinds.he || kinds.he25 || kinds.he100 ? 8 : 0);
      if (score > best.score) best = { score: score, headerRows: headerRows, start: r, map: map, kinds: kinds };
    }
    return best;
  }
  function cap(kind) {
    if (kind === "he") return "He";
    if (kind === "he25") return "25";
    if (kind === "he35") return "35";
    if (kind === "he100") return "100";
    return kind;
  }
  function cell(row, idx) {
    if (idx == null || idx < 0) return "";
    return row[idx];
  }
  function emptyRecord() {
    return {
      dni: "",
      nombres: "",
      cargo: "",
      actividad: "",
      area: "",
      macro: "",
      etapa: "",
      fundo: "",
      supervisor: "",
      jornal: 0,
      fechaIngreso: "",
      fechaCese: "",
      fecha: "",
      anio: 0,
      mes: 0,
      mesNombre: "",
      semana: 0,
      totalHrs: 0,
      jornada: 0,
      hInicio: "",
      hFin: "",
      hrs25: 0,
      imp25: 0,
      hrs35: 0,
      imp35: 0,
      hrs100: 0,
      imp100: 0,
      hrsHe: 0,
      impHe: 0,
      hrs: 0,
      imp: 0,
      split: false,
      hoja: "",
      fila: 0,
    };
  }
  function finalize(rec, period, hasSplit) {
    rec.nombres = asText(rec.nombres).toUpperCase();
    rec.dni = digits(rec.dni, 12);
    rec.cargo = asText(rec.cargo).toUpperCase();
    rec.actividad = asText(rec.actividad || rec.cargo).toUpperCase();
    if (!rec.cargo && rec.actividad) rec.cargo = rec.actividad;
    rec.area = asText(rec.area).toUpperCase();
    /* Actividad CALIDAD manda sobre Código Grupo (ej. COSECHA + CALIDAD → ASEG. CALIDAD). */
    if (QBE.data && QBE.data.areaFromRecord) rec.area = QBE.data.areaFromRecord(rec);
    else if (QBE.data && QBE.data.areaKey) rec.area = QBE.data.areaKey(rec.area);
    rec.macro = asText(rec.macro).toUpperCase();
    rec.etapa = asText(rec.etapa).toUpperCase();
    rec.fundo = asText(rec.fundo || rec.etapa).toUpperCase();
    rec.supervisor = asText(rec.supervisor).toUpperCase();
    rec.jornal = money(rec.jornal);
    rec.totalHrs = hours(rec.totalHrs || 0);
    rec.jornada = hours(rec.jornada || 0);
    rec.hrs25 = hours(rec.hrs25);
    rec.hrs35 = hours(rec.hrs35);
    rec.hrs100 = hours(rec.hrs100);
    rec.hrsHe = hours(rec.hrsHe);
    rec.imp25 = money(rec.imp25);
    rec.imp35 = money(rec.imp35);
    rec.imp100 = money(rec.imp100);
    rec.impHe = money(rec.impHe);
    rec.split = !!(hasSplit && (rec.hrs25 || rec.hrs35 || rec.imp25 || rec.imp35));
    if (rec.split) {
      rec.hrs = hours(rec.hrs25 + rec.hrs35 + rec.hrs100);
      rec.imp = money(rec.imp25 + rec.imp35 + rec.imp100);
    } else {
      rec.hrs = hours(rec.hrsHe + rec.hrs100 + rec.hrs25 + rec.hrs35);
      rec.imp = money(rec.impHe + rec.imp100 + rec.imp25 + rec.imp35);
    }
    if (!rec.fecha && period && period.fecha) rec.fecha = period.fecha;
    if (rec.fecha) {
      rec.anio = rec.anio || Number(String(rec.fecha).slice(0, 4)) || isoWeekYear(rec.fecha);
      rec.mes = rec.mes || Number(String(rec.fecha).slice(5, 7));
      rec.semana = rec.semana || isoWeek(rec.fecha);
    }
    if (!rec.anio && period) rec.anio = period.anio || 0;
    if (!rec.mes && period) rec.mes = period.mes || 0;
    if (!rec.semana && period) rec.semana = period.semana || 0;
    rec.mesNombre = rec.mes ? mesNombre(rec.mes) : "";
    rec.fechaLarga = rec.fecha ? fechaLarga(rec.fecha) : "";
    rec.fechaCorta = rec.fecha ? fechaCorta(rec.fecha) : "";
    rec.hInicio = asText(rec.hInicio);
    rec.hFin = asText(rec.hFin);
    return rec;
  }
  function isTotalLabel(s) {
    var f = fold(s);
    return f === "total" || f === "totales" || f.indexOf("total general") === 0;
  }
  function hasHe(rec) {
    return rec.hrs > 0.0001 || rec.imp > 0.0001;
  }
  function fingerprint(rec) {
    /* Un trabajador + un día = una fila HE (evita duplicar por área distinta). */
    if (rec && (rec.jornada || rec.totalHrs || rec.hInicio || rec.hFin)) {
      return [rec.dni, rec.fecha].join("|");
    }
    return [rec.dni, rec.fecha, rec.area, rec.cargo, rec.semana, rec.hrsHe, rec.impHe, rec.hrs25, rec.hrs35, rec.hrs100, rec.imp].join("|");
  }

  function headerMapFlat(row) {
    var map = {};
    (row || []).forEach(function (cell, idx) {
      var f = fold(cell);
      if (!f || map[f] != null) return;
      map[f] = idx;
    });
    return map;
  }
  function colOf(map, names) {
    var i;
    for (i = 0; i < names.length; i += 1) {
      if (map[names[i]] != null) return map[names[i]];
    }
    return null;
  }
  function isReporteHoras(rows) {
    var scan = Math.min((rows || []).length, 6);
    var r;
    for (r = 0; r < scan; r += 1) {
      var m = headerMapFlat(rows[r]);
      var hasDoc = colOf(m, ["documento", "dni", "codigo trabajador"]) != null;
      var hasName = colOf(m, ["trabajador", "apellidos y nombres", "nombres y apellidos"]) != null;
      var hasTotal = colOf(m, ["total horas", "horas", "hrs"]) != null;
      var hasFecha = colOf(m, ["fecha", "f trabajo", "f. trabajo"]) != null;
      var hasMacro = colOf(m, ["macro partida", "ceco", "actividad", "codigo grupo", "grupo"]) != null;
      if (hasDoc && hasName && hasTotal && hasFecha && hasMacro) return r;
      if (hasDoc && hasName && hasTotal && hasFecha && colOf(m, ["hora inicio", "hora fin", "horas pago"]) != null) return r;
    }
    return -1;
  }
  function parseReporteHoras(rows, sheetName) {
    var headerAt = isReporteHoras(rows);
    if (headerAt < 0) {
      return { ok: false, tipo: "desconocido", hoja: sheetName || "", records: [], columnas: [], omitidas: 0, filasLeidas: 0 };
    }
    var mapFlat = headerMapFlat(rows[headerAt]);
    var ix = {
      dni: colOf(mapFlat, ["documento", "dni"]),
      codigo: colOf(mapFlat, ["codigo trabajador"]),
      nombres: colOf(mapFlat, ["trabajador", "apellidos y nombres", "nombres y apellidos", "nombre"]),
      cargo: colOf(mapFlat, ["actividad", "partida presupuestaria", "tipo de planilla", "cargo"]),
      actividad: colOf(mapFlat, ["actividad"]),
      area: colOf(mapFlat, ["codigo grupo", "código grupo", "grupo", "area", "macro partida", "ceco"]),
      macro: colOf(mapFlat, ["macro partida", "ceco"]),
      fundo: colOf(mapFlat, ["fundo"]),
      etapa: colOf(mapFlat, ["fundo", "etapa", "modulo"]),
      supervisor: colOf(mapFlat, ["supervisor"]),
      fecha: colOf(mapFlat, ["fecha", "f trabajo", "f. trabajo"]),
      ingreso: colOf(mapFlat, ["f ingreso", "f. ingreso", "fecha ingreso"]),
      cese: colOf(mapFlat, ["f cese", "f. cese", "fecha cese"]),
      hInicio: colOf(mapFlat, ["h inicio", "hora inicio", "hora de inicio", "horainicio", "inicio"]),
      hFin: colOf(mapFlat, ["h fin", "hora fin", "hora de fin", "horafin", "fin"]),
      hPago: colOf(mapFlat, ["horas pago", "h pago", "hrs pago", "horas pagadas", "hora pago"]),
      total: colOf(mapFlat, ["total horas", "suma h", "suma horas", "horas", "hrs"]),
    };
    function topKey(mapObj) {
      var best = "";
      var bestHrs = -1;
      Object.keys(mapObj || {}).forEach(function (k) {
        if (mapObj[k] > bestHrs) {
          bestHrs = mapObj[k];
          best = k;
        }
      });
      return best;
    }
    var buckets = {};
    var areasSeen = {};
    function noteArea(name) {
      var k = QBE.data && QBE.data.areaKey ? QBE.data.areaKey(name) : String(name || "").trim().toUpperCase();
      if (k) areasSeen[k] = 1;
    }
    var skipped = 0;
    var i;
    var lastFecha = "";
    var lastDni = "";
    var lastNombres = "";
    var usePago = ix.hPago != null;
    for (i = headerAt + 1; i < rows.length; i += 1) {
      var row = rows[i] || [];
      var empty = true;
      var k;
      for (k = 0; k < row.length; k += 1) {
        if (!isBlank(row[k])) { empty = false; break; }
      }
      if (empty) continue;
      var nombres = asText(cell(row, ix.nombres)) || lastNombres;
      var dni = digits(asText(cell(row, ix.dni)) || asText(cell(row, ix.codigo)), 12) || lastDni;
      if (isTotalLabel(nombres) || isTotalLabel(dni)) { skipped += 1; continue; }
      if (!dni && !nombres) { skipped += 1; continue; }
      var fecha = parseDay(cell(row, ix.fecha));
      if (!fecha) fecha = parseDay(cell(row, ix.hInicio)) || parseDay(cell(row, ix.hFin));
      if (!fecha) fecha = lastFecha;
      if (!fecha) { skipped += 1; continue; }
      lastFecha = fecha;
      if (dni) lastDni = dni;
      if (nombres) lastNombres = nombres;
      var hi = formatClock(cell(row, ix.hInicio));
      var hf = formatClock(cell(row, ix.hFin));
      var hrsSeg = usePago ? horasPagoCell(cell(row, ix.hPago)) : 0;
      var hrsDia = !usePago ? hours(asNumber(cell(row, ix.total))) : hours(asNumber(cell(row, ix.total)));
      if (!(hrsSeg > 0) && !(hrsDia > 0) && !hi && !hf) { skipped += 1; continue; }
      var area = asText(cell(row, ix.area));
      var macro = asText(cell(row, ix.macro));
      var actividad = asText(cell(row, ix.actividad)) || asText(cell(row, ix.cargo));
      var cargo = actividad || asText(cell(row, ix.cargo));
      var fundo = asText(cell(row, ix.fundo)) || asText(cell(row, ix.etapa));
      var supervisor = asText(cell(row, ix.supervisor));
      var key = dni + "|" + fecha;
      var b = buckets[key];
      if (!b) {
        b = {
          dni: dni,
          nombres: nombres,
          cargo: cargo,
          actividad: actividad,
          area: area,
          macro: macro,
          fundo: fundo,
          supervisor: supervisor,
          etapa: fundo,
          fechaIngreso: parseDay(cell(row, ix.ingreso)),
          fechaCese: parseDay(cell(row, ix.cese)),
          fecha: fecha,
          pagoSum: 0,
          segSum: 0,
          dayMax: 0,
          usedPago: false,
          turnos: [],
          areaHrs: {},
          actividadHrs: {},
          fundoHrs: {},
          supervisorHrs: {},
          hoja: sheetName || "",
          fila: i + 1,
        };
        buckets[key] = b;
      }
      if (hrsSeg > 0) {
        b.pagoSum += hrsSeg;
        b.usedPago = true;
      }
      if (hrsDia > 0) {
        b.segSum += hrsDia;
        if (hrsDia > b.dayMax) b.dayMax = hrsDia;
      }
      if (hi || hf) {
        b.turnos.push({
          hi: hi || "",
          hf: hf || "",
          ord: clockToMins(hi || hf),
        });
      }
      var weight = hrsSeg > 0 ? hrsSeg : (hrsDia > 0 ? hrsDia : 0.01);
      if (nombres) b.nombres = nombres;
      if (cargo) b.cargo = cargo;
      if (actividad) {
        b.actividadHrs[actividad] = (b.actividadHrs[actividad] || 0) + weight;
        b.actividad = actividad;
        b.cargo = actividad;
      }
      if (area) {
        b.areaHrs[area] = (b.areaHrs[area] || 0) + weight;
        b.area = area;
        noteArea(area);
      }
      if (macro) b.macro = macro;
      if (fundo) {
        b.fundoHrs[fundo] = (b.fundoHrs[fundo] || 0) + weight;
        b.fundo = fundo;
      }
      if (supervisor) {
        b.supervisorHrs[supervisor] = (b.supervisorHrs[supervisor] || 0) + weight;
        b.supervisor = supervisor;
      }
    }
    var records = [];
    Object.keys(buckets).forEach(function (key) {
      var b = buckets[key];
      /* Relojes del día mandan (07:30–12:00 + 13:00–18:06 = 9.6). Si faltan, Excel. */
      var fromClocks = hoursFromTurnos(b.turnos);
      var fromSheet = hours(
        b.usedPago && b.pagoSum > 0
          ? b.pagoSum
          : (b.segSum > 0 ? b.segSum : b.dayMax)
      );
      var total = hours(fromClocks > 0 ? fromClocks : fromSheet);
      var topArea = topKey(b.areaHrs) || b.area || "";
      if (topArea) noteArea(topArea);
      if (!(total > JORNADA_BASE)) {
        skipped += 1;
        return;
      }
      var extras = hours(total - JORNADA_BASE);
      var topAct = topKey(b.actividadHrs) || b.actividad || b.cargo || "";
      var topFundo = topKey(b.fundoHrs) || b.fundo || "";
      var topSup = topKey(b.supervisorHrs) || b.supervisor || "";
      var rec = emptyRecord();
      rec.dni = b.dni;
      rec.nombres = b.nombres;
      rec.cargo = topAct;
      rec.actividad = topAct;
      rec.area = topArea;
      rec.macro = b.macro || "";
      rec.fundo = topFundo;
      rec.supervisor = topSup;
      rec.etapa = topFundo;
      rec.fechaIngreso = b.fechaIngreso;
      rec.fechaCese = b.fechaCese;
      rec.fecha = b.fecha;
      /* Turnos en orden: 07:30→12:00 y 13:00→18:06 (como validación). */
      rec.hInicio = clocksFromTurnos(b.turnos, "hi");
      rec.hFin = clocksFromTurnos(b.turnos, "hf");
      rec.hrsHe = extras;
      rec.hrs = extras;
      rec.totalHrs = total;
      rec.jornada = JORNADA_BASE;
      rec.hoja = b.hoja;
      rec.fila = b.fila;
      finalize(rec, parseSheetPeriod(sheetName || ""), false);
      records.push(rec);
    });
    var areasList = Object.keys(areasSeen).sort(function (a, b) {
      return String(a).localeCompare(String(b), "es", { numeric: true });
    });
    return {
      ok: true,
      tipo: "reporte_horas",
      hoja: sheetName || "",
      headerRows: 1,
      columnas: Object.keys(ix).filter(function (k) { return ix[k] != null; }),
      kinds: { he: true },
      records: records,
      areas: areasList,
      filasLeidas: Math.max(0, rows.length - headerAt - 1),
      omitidas: skipped,
      jornada: JORNADA_BASE,
    };
  }

  function parseAoA(rows, sheetName) {
    rows = rows || [];
    if (isReporteHoras(rows) >= 0) return parseReporteHoras(rows, sheetName);
    var period = parseSheetPeriod(sheetName || "");
    var found = buildColumnMap(rows);
    var map = found.map || {};
    var start = (found.start || 0) + (found.headerRows || 1);
    var hasSplitCols = !!(map.hrs25 != null || map.imp25 != null || map.hrs35 != null || map.imp35 != null);
    var records = [];
    var skipped = 0;
    var i;
    for (i = start; i < rows.length; i += 1) {
      var row = rows[i] || [];
      var empty = true;
      var k;
      for (k = 0; k < row.length; k += 1) {
        if (!isBlank(row[k])) { empty = false; break; }
      }
      if (empty) continue;
      var rec = emptyRecord();
      rec.nombres = asText(cell(row, map.nombres));
      rec.dni = asText(cell(row, map.dni));
      rec.cargo = asText(cell(row, map.cargo));
      rec.area = asText(cell(row, map.area));
      rec.etapa = asText(cell(row, map.etapa));
      rec.jornal = asNumber(cell(row, map.jornal));
      rec.fechaIngreso = parseDay(cell(row, map.fechaIngreso)) || asText(cell(row, map.fechaIngreso));
      rec.fechaCese = parseDay(cell(row, map.fechaCese)) || asText(cell(row, map.fechaCese));
      rec.fecha = parseDay(cell(row, map.fecha));
      rec.semana = weekNum(cell(row, map.semana));
      rec.anio = asNumber(cell(row, map.anio)) || 0;
      if (map.mes != null) {
        var mesVal = cell(row, map.mes);
        var mi = monthIndex(mesVal);
        rec.mes = mi >= 0 ? mi + 1 : asNumber(mesVal);
      }
      rec.hrsHe = asNumber(cell(row, map.hrsHe));
      rec.impHe = asNumber(cell(row, map.impHe));
      rec.hrs25 = asNumber(cell(row, map.hrs25));
      rec.imp25 = asNumber(cell(row, map.imp25));
      rec.hrs35 = asNumber(cell(row, map.hrs35));
      rec.imp35 = asNumber(cell(row, map.imp35));
      rec.hrs100 = asNumber(cell(row, map.hrs100));
      rec.imp100 = asNumber(cell(row, map.imp100));
      rec.hoja = sheetName || "";
      rec.fila = i + 1;
      if (isTotalLabel(rec.nombres) || isTotalLabel(rec.dni)) { skipped += 1; continue; }
      if (!rec.dni && !rec.nombres) { skipped += 1; continue; }
      finalize(rec, period, hasSplitCols);
      if (!hasHe(rec)) { skipped += 1; continue; }
      records.push(rec);
    }
    return {
      ok: true,
      tipo: found.score > 0 ? "planilla" : "desconocido",
      hoja: sheetName || "",
      headerRows: found.headerRows || 0,
      columnas: Object.keys(map),
      kinds: found.kinds || {},
      records: records,
      filasLeidas: Math.max(0, rows.length - start),
      omitidas: skipped,
    };
  }

  function workbookToAoA(wb) {
    if (!wb || !wb.SheetNames) return [];
    var sheets = [];
    wb.SheetNames.forEach(function (name) {
      var ws = wb.Sheets[name];
      if (!ws) return;
      var aoa = [];
      if (root.XLSX && XLSX.utils && XLSX.utils.sheet_to_json) {
        aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "", blankrows: false });
      }
      sheets.push({ name: name, rows: aoa });
    });
    return sheets;
  }

  function parseWorkbook(wb) {
    var sheets = workbookToAoA(wb);
    return mergeSheets(sheets);
  }

  function mergeSheets(sheets) {
    var all = [];
    var meta = [];
    var seen = {};
    var areasSeen = {};
    (sheets || []).forEach(function (sh) {
      var parsed = parseAoA(sh.rows || sh.values || [], sh.name);
      meta.push({
        name: parsed.hoja,
        tipo: parsed.tipo,
        filas: parsed.records.length,
        columnas: parsed.columnas,
        omitidas: parsed.omitidas,
      });
      (parsed.areas || []).forEach(function (a) {
        if (a) areasSeen[a] = 1;
      });
      parsed.records.forEach(function (rec) {
        if (rec && rec.area) areasSeen[rec.area] = 1;
        var fp = fingerprint(rec);
        if (seen[fp]) return;
        seen[fp] = 1;
        all.push(rec);
      });
    });
    var areas = Object.keys(areasSeen).sort(function (a, b) {
      return String(a).localeCompare(String(b), "es", { numeric: true });
    });
    return {
      ok: true,
      records: all,
      areas: areas,
      sheets: meta,
      duplicadosEvitados: Object.keys(seen).length !== all.length ? 0 : 0,
      generatedAt: new Date().toISOString(),
    };
  }

  QBE.parser = {
    fold: fold,
    asNumber: asNumber,
    money: money,
    hours: hours,
    parseDay: parseDay,
    isoWeek: isoWeek,
    isoWeekYear: isoWeekYear,
    isoWeekDates: isoWeekDates,
    mesNombre: mesNombre,
    fechaLarga: fechaLarga,
    fechaCorta: fechaCorta,
    hoursFromClockFields: hoursFromClockFields,
    hoursFromTurnos: hoursFromTurnos,
    formatClock: formatClock,
    formatClockList: formatClockList,
    parseAoA: parseAoA,
    parseWorkbook: parseWorkbook,
    mergeSheets: mergeSheets,
    fingerprint: fingerprint,
    hasHe: hasHe,
    JORNADA_BASE: JORNADA_BASE,
    isReporteHoras: isReporteHoras,
    parseReporteHoras: parseReporteHoras,
    MESES: MESES,
  };
})(typeof window !== "undefined" ? window : globalThis);

/**
 * Fuente única de datos y agregaciones.
 * Todos los KPI, gráficos y la tabla salen de filter + aggregate sobre el mismo arreglo.
 */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var P = function () { return QBE.parser; };

  /* Área = Código Grupo del Excel (columna X). Sin forzar Macro Partida. */
  var AREA_ORDER = [];

  function money(n) { return P().money(n); }
  function hours(n) { return P().hours(n); }

  /**
   * Enteros que suman exactamente `target` (evita 254+79+… ≠ total por redondeo).
   * Ajusta lo mínimo posible respecto a Math.round de cada valor.
   */
  function allocateIntHours(values, target) {
    var n = (values || []).length;
    var out = [];
    var i;
    if (!n) return out;
    target = Math.round(Number(target) || 0);
    if (target < 0) target = 0;
    for (i = 0; i < n; i += 1) {
      out.push(Math.round(Math.max(0, Number(values[i]) || 0)));
    }
    var sum = 0;
    for (i = 0; i < n; i += 1) sum += out[i];
    var diff = target - sum;
    if (!diff) return out;
    var order = [];
    for (i = 0; i < n; i += 1) {
      var x = Math.max(0, Number(values[i]) || 0);
      order.push({ i: i, err: x - out[i], x: x });
    }
    var guard = 0;
    if (diff > 0) {
      order.sort(function (a, b) { return b.err - a.err || b.x - a.x; });
      while (diff > 0 && guard < n * 8) {
        out[order[guard % n].i] += 1;
        diff -= 1;
        guard += 1;
      }
    } else {
      order.sort(function (a, b) { return a.err - b.err || b.x - a.x; });
      while (diff < 0 && guard < n * 8) {
        var ix = order[guard % n].i;
        if (out[ix] > 0) {
          out[ix] -= 1;
          diff += 1;
        }
        guard += 1;
      }
    }
    return out;
  }

  function snapRowsHrs(rows, target, key) {
    key = key || "hrs";
    var list = rows || [];
    if (!list.length) return list;
    var vals = list.map(function (r) { return Number(r && r[key]) || 0; });
    var ints = allocateIntHours(vals, target);
    return list.map(function (r, i) {
      var copy = Object.assign({}, r);
      copy[key] = ints[i];
      return copy;
    });
  }
  /**
   * Solo horas extras = Total del día − 9.6.
   * Si hay totalHrs > 9.6, SIEMPRE se recalcula (no confiar en hrsHe guardado mal).
   */
  function heHrs(r) {
    if (!r) return 0;
    var jor = (P() && P().JORNADA_BASE) || 9.6;
    var tot = Number(r.totalHrs);
    if (isFinite(tot) && tot > jor) {
      return Math.max(0, hours(tot - jor));
    }
    var he = Number(r.hrsHe);
    if (isFinite(he) && he > 0) {
      /* Sin total: hrsHe no debe ser la jornada pegada por error. */
      if (Math.abs(he - jor) < 0.05) return 0;
      return hours(he);
    }
    var h = Number(r.hrs);
    if (isFinite(h) && h > 0) {
      if (Math.abs(h - jor) < 0.05) return 0;
      if (h > jor) return Math.max(0, hours(h - jor));
      return hours(h);
    }
    return 0;
  }

  var AREA_ASEG_CALIDAD = "ASEG. CALIDAD";
  var AREAS_SIEMPRE = [AREA_ASEG_CALIDAD];

  function foldAreaText(s) {
    return String(s || "")
      .toUpperCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  function areaKey(s) {
    var raw = String(s || "").trim().toUpperCase();
    if (!raw) return "SIN ÁREA";
    /* Código Grupo corto: primera palabra → COSECHA II 12 / COSECHA 02 / SANIDAD II / RIEGO 2 → base. */
    var fold = foldAreaText(raw);
    /* Solo Código Grupo de calidad → ASEG. CALIDAD. No tocar COSECHA/RIEGO/etc. */
    if (
      fold === "ASEG" ||
      fold === "CALIDAD" ||
      fold === "ASEG. CALIDAD" ||
      fold === "ASEG CALIDAD" ||
      fold.indexOf("ASEG.") === 0 ||
      fold.indexOf("ASEG ") === 0 ||
      fold.indexOf("CALIDAD ") === 0
    ) {
      return AREA_ASEG_CALIDAD;
    }
    var m = fold.match(/^([A-ZÑ]+)/);
    var key = m ? m[1] : raw;
    if (key === "ASEG" || key === "CALIDAD") return AREA_ASEG_CALIDAD;
    if (key === "COSEHA") return "COSECHA"; /* typo viejo */
    return key;
  }
  /**
   * Actividades de Aseguramiento de Calidad.
   * Incluye: CALIDAD, EVALUADOR DE PESOS Y CALIBRES.
   * No tocar: ESTIBA KIA, SUPERVISOR DE COSECHA, AUXILIAR DE RIEGO, etc.
   */
  function isCalidadActividad(act) {
    var a = foldAreaText(act);
    if (!a) return false;
    if (
      a === "CALIDAD" ||
      a === "ASEG. CALIDAD" ||
      a === "ASEG CALIDAD" ||
      a === "ASEGURAMIENTO DE CALIDAD" ||
      a === "ASEGURAMIENTO CALIDAD"
    ) return true;
    /* Evaluadores de calidad (aunque Macro/CECO diga COSECHA/PRODUCC). */
    if (a.indexOf("EVALUADOR") >= 0 && (a.indexOf("PESO") >= 0 || a.indexOf("CALIBR") >= 0)) {
      return true;
    }
    if (a.indexOf("PESOS Y CALIBR") >= 0 || a.indexOf("PESO Y CALIBR") >= 0) return true;
    return false;
  }
  /**
   * Área del registro:
   * - Código Grupo ASEG/CALIDAD → ASEG. CALIDAD
   * - Actividad CALIDAD / EVALUADOR DE PESOS Y CALIBRES → ASEG. CALIDAD
   *   (aunque Macro diga COSTO DE COSECHA). Otras áreas se respetan.
   */
  function areaFromRecord(rec) {
    var base = areaKey(rec && rec.area);
    if (base === AREA_ASEG_CALIDAD) return AREA_ASEG_CALIDAD;
    if (isCalidadActividad((rec && (rec.actividad || rec.cargo)) || "")) {
      return AREA_ASEG_CALIDAD;
    }
    return base;
  }
  function fundoKey(s) {
    var raw = String(s || "").trim().toUpperCase();
    if (!raw) return "SIN FUNDO";
    return raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim() || "SIN FUNDO";
  }

  function compareArea(a, b) {
    return String(a || "").localeCompare(String(b || ""), "es", { numeric: true });
  }

  function uniqueSorted(list, cmp) {
    var seen = {};
    var out = [];
    (list || []).forEach(function (v) {
      if (v == null || v === "" || v === 0) return;
      var k = String(v);
      if (seen[k]) return;
      seen[k] = 1;
      out.push(v);
    });
    out.sort(cmp);
    return out;
  }

  /* Normaliza fecha a YYYY-MM-DD (Excel a veces deja Date u otros formatos). */
  function normalizeFecha(raw) {
    if (raw == null || raw === "") return "";
    try {
      if (P() && P().parseDay) {
        var parsed = P().parseDay(raw);
        if (parsed && /^\d{4}-\d{2}-\d{2}/.test(String(parsed))) return String(parsed).slice(0, 10);
      }
    } catch (errNorm) {}
    var s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    return "";
  }

  /* Mes / semana siempre desde fecha (YYYY-MM-DD) para precisión en filtros y gráficos. */
  function partsFromRecord(rec) {
    var fecha = normalizeFecha(rec && rec.fecha);
    var mes = 0;
    var semana = 0;
    var anio = 0;
    if (/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
      anio = Number(fecha.slice(0, 4)) || 0;
      mes = Number(fecha.slice(5, 7)) || 0;
      semana = P().isoWeek ? P().isoWeek(fecha) : 0;
    } else {
      mes = Number(rec && rec.mes) || 0;
      semana = Number(rec && rec.semana) || 0;
      anio = Number(rec && rec.anio) || 0;
      fecha = "";
    }
    return { fecha: fecha, mes: mes, semana: semana, anio: anio };
  }

  function optionsFrom(records, ctx) {
    ctx = ctx || {};
    var mesSel = (ctx.mes || []).map(Number).filter(Boolean);
    /* Cascada: sin mes no existen semana ni rango de fechas. */
    var semanaSel = mesSel.length
      ? (ctx.semana || []).map(Number).filter(Boolean)
      : [];
    var desde = mesSel.length ? String(ctx.desde || "").slice(0, 10) : "";
    var hasta = mesSel.length ? String(ctx.hasta || "").slice(0, 10) : "";
    if (desde && hasta && desde > hasta) {
      var swapOpt = desde;
      desde = hasta;
      hasta = swapOpt;
    }
    var meses = [];
    var semanas = [];
    var areas = [];
    var fundos = [];
    var semanaMeta = {};
    (records || []).forEach(function (r) {
      var p = partsFromRecord(r);
      if (p.mes) meses.push(p.mes);
      areas.push(areaFromRecord(r));
      /* Sin mes: no hay semanas ni Desde/Hasta; fundos = todos. */
      if (!mesSel.length) {
        fundos.push(fundoKey(r.fundo || r.etapa));
        return;
      }
      if (mesSel.indexOf(p.mes) < 0) return;
      /* Semanas del mes: no se recortan por Desde/Hasta (el combo debe listarlas siempre). */
      if (p.semana) {
        semanas.push(p.semana);
        if (p.fecha) {
          if (!semanaMeta[p.semana]) {
            semanaMeta[p.semana] = { desde: p.fecha, hasta: p.fecha, anio: p.anio || Number(p.fecha.slice(0, 4)) || 0 };
          } else {
            if (p.fecha < semanaMeta[p.semana].desde) semanaMeta[p.semana].desde = p.fecha;
            if (p.fecha > semanaMeta[p.semana].hasta) semanaMeta[p.semana].hasta = p.fecha;
            if (!semanaMeta[p.semana].anio && p.anio) semanaMeta[p.semana].anio = p.anio;
          }
        }
      }
      /* Fundo sí respeta semana + fechas. */
      if (desde && p.fecha && p.fecha < desde) return;
      if (hasta && p.fecha && p.fecha > hasta) return;
      if (semanaSel.length && semanaSel.indexOf(p.semana) < 0) return;
      fundos.push(fundoKey(r.fundo || r.etapa));
    });
    return {
      meses: uniqueSorted(meses, function (a, b) { return a - b; }),
      semanas: mesSel.length ? uniqueSorted(semanas, function (a, b) { return a - b; }) : [],
      semanaMeta: mesSel.length ? semanaMeta : {},
      fundos: uniqueSorted(fundos, compareArea),
      areas: uniqueSorted(areas, compareArea),
    };
  }

  function matchesFilter(rec, f) {
    var p = partsFromRecord(rec);
    if (f.mes && f.mes.length && f.mes.indexOf(p.mes) < 0) return false;
    if (f.semana && f.semana.length && f.semana.indexOf(p.semana) < 0) return false;
    if (f.fundo && f.fundo.length && f.fundo.indexOf(fundoKey(rec.fundo || rec.etapa)) < 0) return false;
    if (f.area && f.area.length && f.area.indexOf(areaFromRecord(rec)) < 0) return false;
    if (f.actividad && f.actividad.length) {
      var act = String((rec && (rec.actividad || rec.cargo)) || "").trim().toUpperCase() || "SIN DATO";
      if (f.actividad.indexOf(act) < 0) return false;
    }
    if (f.desde) {
      if (!p.fecha || p.fecha < f.desde) return false;
    }
    if (f.hasta) {
      if (!p.fecha || p.fecha > f.hasta) return false;
    }
    if (f.q) {
      var blob = (rec.dni + " " + rec.nombres).toLowerCase();
      if (blob.indexOf(f.q) < 0) return false;
    }
    return true;
  }

  function filterRecords(records, f) {
    f = f || {};
    var q = String(f.q || "").toLowerCase().trim();
    var mes = (f.mes || []).map(Number).filter(Boolean);
    var actividad = (f.actividad || []).map(function (a) {
      return String(a || "").trim().toUpperCase();
    }).filter(Boolean);
    /* Siempre validar cascada: sin mes → ignorar semana / desde / hasta. */
    var spec = {
      mes: mes,
      semana: mes.length ? (f.semana || []).map(Number).filter(Boolean) : [],
      fundo: (f.fundo || []).map(fundoKey).filter(Boolean),
      area: (f.area || []).map(areaKey).filter(Boolean),
      actividad: actividad,
      desde: mes.length ? String(f.desde || "").slice(0, 10) : "",
      hasta: mes.length ? String(f.hasta || "").slice(0, 10) : "",
      q: q,
    };
    if (spec.desde && spec.hasta && spec.desde > spec.hasta) {
      var swap = spec.desde;
      spec.desde = spec.hasta;
      spec.hasta = swap;
    }
    if (!spec.mes.length && !spec.semana.length && !spec.fundo.length && !spec.area.length && !spec.actividad.length && !spec.desde && !spec.hasta && !spec.q) {
      return records || [];
    }
    var out = [];
    var list = records || [];
    var i;
    for (i = 0; i < list.length; i += 1) {
      if (matchesFilter(list[i], spec)) out.push(list[i]);
    }
    return out;
  }

  function blankArea() {
    return {
      hrs25: 0, hrs35: 0, hrs100: 0, hrsHe: 0,
      imp25: 0, imp35: 0, imp100: 0, impHe: 0,
      hrs: 0, hrsOrd: 0, imp: 0,
      split: false, personas: {}, porPersona: {},
    };
  }
  function blankWeek() {
    return { hrs: 0, imp: 0, personas: {} };
  }

  function detectKind(records) {
    var list = records || [];
    var i;
    var hasJornada = false;
    var hasSplit = false;
    var has100 = false;
    for (i = 0; i < list.length; i += 1) {
      var r = list[i];
      if (!r) continue;
      if (r.jornada || r.totalHrs) hasJornada = true;
      if (r.split || r.hrs25 || r.hrs35) hasSplit = true;
      if (r.hrs100 || r.imp100) has100 = true;
    }
    if (hasJornada || (!hasSplit && !has100)) return "reporte_horas";
    return "planilla";
  }

  function aggregate(records, opts) {
    opts = opts || {};
    var byArea = {};
    var byMonth = {};
    var byWeek = {};
    var byDay = {};
    var byFundo = {};
    var bySupervisor = {};
    var byActividad = {};
    var dniSet = {};
    var totalHrs = 0;
    var totalImp = 0;
    var splitAny = false;
    var i;
    var list = records || [];
    var kind = detectKind(list);
    var P = QBE.parser;
    /* Catálogo de áreas (Código Grupo) para mostrar también las que van en 0. */
    (opts.allAreas || []).concat(AREAS_SIEMPRE).forEach(function (name) {
      var k = areaKey(name);
      if (!byArea[k]) byArea[k] = blankArea();
    });
    if (!byArea[AREA_ASEG_CALIDAD]) byArea[AREA_ASEG_CALIDAD] = blankArea();

    function bumpNamed(map, name, hrs, imp, dni) {
      var key = String(name || "").trim().toUpperCase() || "SIN DATO";
      if (!map[key]) map[key] = { hrs: 0, imp: 0, personas: {}, porPersona: {} };
      map[key].hrs += hrs || 0;
      map[key].imp += imp || 0;
      if (dni) {
        map[key].personas[dni] = 1;
        map[key].porPersona[dni] = (map[key].porPersona[dni] || 0) + (hrs || 0);
      }
    }
    function heGrupos(porPersona) {
      var buckets = {};
      Object.keys(porPersona || {}).forEach(function (dni) {
        var h = hours(porPersona[dni]);
        var k = h.toFixed(2);
        if (!buckets[k]) buckets[k] = { hrs: h, n: 0 };
        buckets[k].n += 1;
      });
      return Object.keys(buckets).map(function (k) {
        return buckets[k];
      }).sort(function (a, b) {
        if (b.n !== a.n) return b.n - a.n;
        return b.hrs - a.hrs;
      });
    }
    function heResumen(grupos) {
      return (grupos || []).map(function (g) {
        var who = g.n === 1 ? "1 trabajador" : g.n + " trabajadores";
        return who + " × " + Math.round(Number(g.hrs) || 0).toLocaleString("es-PE") + " h";
      }).join(" · ");
    }

    for (i = 0; i < list.length; i += 1) {
      var r = list[i];
      var he = heHrs(r);
      if (!(he > 0)) continue; /* Solo filas con horas extras (después de 9.6). */
      var area = areaFromRecord(r);
      if (!byArea[area]) byArea[area] = blankArea();
      var a = byArea[area];
      a.hrs25 += r.hrs25 || 0;
      a.hrs35 += r.hrs35 || 0;
      a.hrs100 += r.hrs100 || 0;
      a.hrsHe += he;
      a.imp25 += r.imp25 || 0;
      a.imp35 += r.imp35 || 0;
      a.imp100 += r.imp100 || 0;
      a.impHe += r.impHe || 0;
      a.hrs += he;
      a.imp += r.imp || 0;
      /* Horas ordinarias para % HE / H. Ord. */
      (function () {
        var tot = Number(r.totalHrs) || 0;
        var jor = (P && P.JORNADA_BASE) || 9.6;
        var ord = tot > he ? (tot - he) : jor;
        if (!(ord > 0)) ord = jor;
        a.hrsOrd += ord;
      })();
      if (r.dni) {
        a.personas[r.dni] = 1;
        a.porPersona[r.dni] = (a.porPersona[r.dni] || 0) + he;
      }
      if (r.split) {
        a.split = true;
        splitAny = true;
      }
      var p = partsFromRecord(r);
      var m = Number(p.mes) || 0;
      if (m >= 1 && m <= 12) {
        var mk = (Number(p.anio) || 0) + "-" + (m < 10 ? "0" : "") + m;
        if (!byMonth[mk]) byMonth[mk] = { hrs: 0, imp: 0, personas: {}, mes: m, anio: Number(p.anio) || 0 };
        byMonth[mk].hrs += he;
        byMonth[mk].imp += r.imp || 0;
        if (r.dni) byMonth[mk].personas[r.dni] = 1;
      }
      var w = p.semana;
      if (w) {
        if (!byWeek[w]) byWeek[w] = blankWeek();
        byWeek[w].hrs += he;
        byWeek[w].imp += r.imp || 0;
        if (r.dni) byWeek[w].personas[r.dni] = 1;
      }
      var dayKey = p.fecha;
      if (!dayKey || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
        var rawF = String((r && r.fecha) || "").slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(rawF)) dayKey = rawF;
      }
      if (dayKey && /^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
        if (!byDay[dayKey]) byDay[dayKey] = { hrs: 0, imp: 0, personas: {} };
        byDay[dayKey].hrs += he;
        byDay[dayKey].imp += r.imp || 0;
        if (r.dni) byDay[dayKey].personas[r.dni] = 1;
      }
      bumpNamed(byFundo, fundoKey(r.fundo || r.etapa), he, r.imp, r.dni);
      bumpNamed(bySupervisor, r.supervisor, he, r.imp, r.dni);
      bumpNamed(byActividad, r.actividad || r.cargo, he, r.imp, r.dni);
      if (r.dni) dniSet[r.dni] = 1;
      totalHrs += he;
      totalImp += r.imp || 0;
    }
    var areas = Object.keys(byArea).sort(compareArea);
    areas.forEach(function (k) {
      var x = byArea[k];
      x.hrs25 = hours(x.hrs25);
      x.hrs35 = hours(x.hrs35);
      x.hrs100 = hours(x.hrs100);
      x.hrsHe = hours(x.hrsHe);
      x.hrs = hours(x.hrs);
      x.hrsOrd = hours(x.hrsOrd);
      x.imp25 = money(x.imp25);
      x.imp35 = money(x.imp35);
      x.imp100 = money(x.imp100);
      x.impHe = money(x.impHe);
      x.imp = money(x.imp);
      if (kind === "reporte_horas" && !x.hrsHe && x.hrs) x.hrsHe = x.hrs;
      if (kind === "reporte_horas" && !x.impHe && x.imp) x.impHe = x.imp;
      x.colaboradores = Object.keys(x.personas || {}).length;
      x.grupos = heGrupos(x.porPersona);
      x.resumen = heResumen(x.grupos);
    });
    var monthRows = Object.keys(byMonth).sort().map(function (mk) {
      var x = byMonth[mk];
      var nombre = P && P.mesNombre ? P.mesNombre(x.mes) : ("Mes " + x.mes);
      var corto = nombre ? String(nombre).slice(0, 3) : String(x.mes);
      return {
        key: mk,
        mes: x.mes,
        anio: x.anio,
        label: corto,
        labelLargo: nombre + (x.anio ? " " + x.anio : ""),
        hrs: hours(x.hrs),
        imp: money(x.imp),
        colaboradores: Object.keys(x.personas).length,
      };
    });
    var weeks = Object.keys(byWeek).map(Number).sort(function (a, b) { return a - b; });
    var weekRows = weeks.map(function (w, idx) {
      var x = byWeek[w];
      return {
        semana: w,
        label: "S" + (idx + 1),
        labelLargo: "Semana " + w,
        hrs: hours(x.hrs),
        imp: money(x.imp),
        colaboradores: Object.keys(x.personas).length,
      };
    });
    var dayRows = Object.keys(byDay).sort().map(function (ymd) {
      var x = byDay[ymd];
      return {
        fecha: ymd,
        fechaLarga: P && P.fechaLarga ? P.fechaLarga(ymd) : ymd,
        label: ymd.slice(8, 10) + "/" + ymd.slice(5, 7),
        hrs: hours(x.hrs),
        imp: money(x.imp),
        colaboradores: Object.keys(x.personas).length,
      };
    });
    function namedRows(mapObj, nameKey) {
      return Object.keys(mapObj).map(function (name) {
        var x = mapObj[name];
        var grupos = heGrupos(x.porPersona);
        var row = {
          hrs: hours(x.hrs),
          imp: money(x.imp),
          colaboradores: Object.keys(x.personas).length,
          grupos: grupos,
          resumen: heResumen(grupos),
          promedio: Object.keys(x.personas).length
            ? hours(x.hrs / Object.keys(x.personas).length)
            : 0,
        };
        row[nameKey] = name;
        return row;
      }).sort(function (a, b) { return b.hrs - a.hrs; });
    }
    var totHeExact = hours(totalHrs) || 0;
    var totHeInt = Math.round(totHeExact);
    var fundoRows = snapRowsHrs(namedRows(byFundo, "fundo"), totHeInt);
    var actividadRows = snapRowsHrs(namedRows(byActividad, "actividad"), totHeInt);
    var monthSnap = snapRowsHrs(monthRows, totHeInt);
    var weekSnap = snapRowsHrs(weekRows, totHeInt);
    var daySnap = snapRowsHrs(dayRows, totHeInt);

    return {
      kpis: {
        totalHrs: totHeExact,
        totalImp: money(totalImp),
        colaboradores: Object.keys(dniSet).length,
        registros: list.length,
      },
      areas: areas,
      byArea: byArea,
      months: monthSnap,
      weeks: weekSnap,
      days: daySnap,
      fundos: fundoRows,
      supervisores: namedRows(bySupervisor, "supervisor"),
      actividades: actividadRows,
      personasArea: areas.map(function (a) {
        var x = byArea[a] || {};
        return {
          area: a,
          personas: x.colaboradores || Object.keys(x.personas || {}).length,
          hrs: x.hrs || 0,
          imp: x.imp || 0,
        };
      }).sort(function (a, b) { return b.personas - a.personas || b.hrs - a.hrs; }),
      resumenArea: (function () {
        var totHe = totHeExact;
        var totImp = money(totalImp) || 0;
        var totOrd = 0;
        areas.forEach(function (a) {
          totOrd += Number((byArea[a] || {}).hrsOrd) || 0;
        });
        var rows = areas.map(function (a) {
          var x = byArea[a] || {};
          var he = Number(x.hrsHe != null ? x.hrsHe : x.hrs) || 0;
          var imp = Number(x.impHe != null ? x.impHe : x.imp) || 0;
          var ord = Number(x.hrsOrd) || 0;
          return {
            area: a,
            hrs: he,
            imp: imp,
            hrsOrd: ord,
            pctHeOrd: ord > 0 ? Math.round((he / ord) * 1000) / 10 : 0,
          };
        }).filter(function (r) {
          /* Solo áreas con HE del recorte filtrado (igual que el gráfico de área). */
          if (r.area === AREA_ASEG_CALIDAD && (r.hrs > 0 || r.imp > 0)) return true;
          return r.hrs > 0 || r.imp > 0;
        }).sort(function (a, b) { return b.hrs - a.hrs || String(a.area).localeCompare(String(b.area), "es"); });
        /* Enteros que suman el mismo total que KPI / 4 gráficos. */
        rows = snapRowsHrs(rows, totHeInt);
        rows.forEach(function (r) {
          r.participacion = totHeInt > 0
            ? Math.round((Number(r.hrs) / totHeInt) * 1000) / 10
            : 0;
        });
        return {
          rows: rows,
          total: {
            hrs: totHeInt,
            imp: totImp,
            hrsOrd: hours(totOrd),
            participacion: rows.length ? 100 : 0,
            pctHeOrd: totOrd > 0 ? Math.round((totHe / totOrd) * 1000) / 10 : 0,
          },
        };
      })(),
      personasActividad: actividadRows.map(function (r) {
        return {
          actividad: r.actividad,
          personas: r.colaboradores || 0,
          hrs: r.hrs || 0,
          imp: r.imp || 0,
        };
      }).sort(function (a, b) { return b.hrs - a.hrs || b.personas - a.personas; }),
      split: splitAny,
      kind: kind,
    };
  }

  function sortRecords(list, key, dir) {
    var d = dir < 0 ? -1 : 1;
    var jornada = (QBE.parser && QBE.parser.JORNADA_BASE) || 9.6;
    var copy = list.slice();
    copy.sort(function (a, b) {
      var va = a[key];
      var vb = b[key];
      if (key === "totalHrs") {
        va = Number(a.totalHrs) > 0 ? Number(a.totalHrs) : Number(a.hrs || 0) + jornada;
        vb = Number(b.totalHrs) > 0 ? Number(b.totalHrs) : Number(b.hrs || 0) + jornada;
      }
      if (key === "jornal") {
        va = Number(a.jornal) || 0;
        vb = Number(b.jornal) || 0;
        if (QBE.remuneracion && QBE.remuneracion.byDni) {
          var ta = QBE.remuneracion.byDni(a.dni);
          var tb = QBE.remuneracion.byDni(b.dni);
          if (ta && Number(ta.jornalDiario) > 0) va = Number(ta.jornalDiario);
          if (tb && Number(tb.jornalDiario) > 0) vb = Number(tb.jornalDiario);
        }
      }
      if (va == null) va = "";
      if (vb == null) vb = "";
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * d;
      return String(va).localeCompare(String(vb), "es", { numeric: true }) * d;
    });
    return copy;
  }

  QBE.data = {
    AREA_ORDER: AREA_ORDER,
    areaKey: areaKey,
    fundoKey: fundoKey,
    compareArea: compareArea,
    partsFromRecord: partsFromRecord,
    optionsFrom: optionsFrom,
    filterRecords: filterRecords,
    heHrs: heHrs,
    areaFromRecord: areaFromRecord,
    AREA_ASEG_CALIDAD: AREA_ASEG_CALIDAD,
    AREAS_SIEMPRE: AREAS_SIEMPRE,
    aggregate: aggregate,
    sortRecords: sortRecords,
    allocateIntHours: allocateIntHours,
    snapRowsHrs: snapRowsHrs,
  };
})(typeof window !== "undefined" ? window : globalThis);

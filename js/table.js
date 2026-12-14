/* Tabla de detalle: orden, búsqueda, paginación y exportación. Sin fila Total. */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var state = { key: "fecha", dir: 1, page: 1, size: (QBE.config && QBE.config.pageSize) || 80 };
  var JORNADA = function () {
    return (QBE.parser && QBE.parser.JORNADA_BASE) || 9.6;
  };

  var COLS = [
    { key: "dni", label: "DNI", title: "Documento nacional de identidad del trabajador" },
    { key: "nombres", label: "APELLIDOS Y NOMBRES", title: "Apellidos y nombres del trabajador" },
    { key: "area", label: "ÁREA", title: "Área / Código Grupo. CALIDAD y EVALUADOR DE PESOS Y CALIBRES → ASEG. CALIDAD" },
    { key: "jornal", label: "Jornal S/", num: true, title: "Jornal diario (S/) desde remuneración por DNI. Base del valorizado: jornal ÷ 8" },
    { key: "cargo", label: "ACTIVIDAD", title: "Actividad o labor del día (ej. CALIDAD, ESTIBA KIA, EVALUADOR DE PESOS Y CALIBRES)" },
    { key: "fecha", label: "F-TRABAJO", title: "Fecha de trabajo del registro" },
    { key: "hInicio", label: "H. INICIO", title: "Hora de inicio del turno o turnos (HH:mm). Un solo corte = una hora" },
    { key: "hFin", label: "H. FIN", title: "Hora de fin del turno o turnos (HH:mm). Un solo corte = una hora" },
    { key: "totalHrs", label: "TOTAL H", num: true, title: "Total de horas trabajadas en el día (suma de turnos). Jornada ordinaria base: 9,6 h" },
    { key: "hrs", label: "H. E.", num: true, title: "Horas extras = Total H − 9,6. Se muestran con 2 decimales para exactitud" },
    { key: "imp", label: "S/", num: true, title: "Valorizado de HE: (jornal÷8) × tramos 1,25 (primeras 2 h) y 1,35 (desde la 3.ª)" },
  ];
  var COL_COUNT = COLS.length;

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  /** TOTAL H / resumen: enteros. */
  function fmtHrs(n) {
    return Math.round(Number(n) || 0).toLocaleString("es-PE");
  }
  /** H. E. en detalle: 2 decimales (exactitud / minutos). */
  function fmtHe(n) {
    return Number(n || 0).toLocaleString("es-PE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }
  function fmtMoney(n) {
    return "S/ " + Number(n || 0).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtJornal(n) {
    var x = Number(n) || 0;
    if (!(x > 0)) return "—";
    return Number(x).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function jornalOf(r) {
    if (QBE.remuneracion) {
      var t = QBE.remuneracion.byDniAt
        ? QBE.remuneracion.byDniAt(r && r.dni, r && r.fecha)
        : (QBE.remuneracion.byDni ? QBE.remuneracion.byDni(r && r.dni) : null);
      if (t && Number(t.jornalDiario) > 0) return Number(t.jornalDiario);
    }
    var j = Number(r && r.jornal) || 0;
    return j > 0 ? j : 0;
  }
  function totalOf(r) {
    var t = Number(r && r.totalHrs);
    if (t > 0) return t;
    return Number(r && r.hrs) + JORNADA();
  }
  function heOf(r) {
    var base = JORNADA();
    var tot = totalOf(r);
    var he = Number(r && (r.hrsHe != null ? r.hrsHe : r.hrs));
    if (isFinite(he) && he > 0) return Math.round(he * 100) / 100;
    return Math.max(0, Math.round((tot - base) * 100) / 100);
  }
  function fechaTrabajo(r) {
    var P = QBE.parser;
    return r.fechaCorta || (r.fecha && P && P.fechaCorta ? P.fechaCorta(r.fecha) : "") || r.fecha || "";
  }
  function clockText(val) {
    var P = QBE.parser;
    if (P && P.formatClockList) return P.formatClockList(val) || "";
    return String(val || "").trim();
  }
  /** H. Inicio / H. Fin: cada turno en su línea (un corte = una hora). */
  function cellClock(val) {
    var raw = clockText(val);
    var parts = String(raw || "")
      .split(/\s*\/\s*|\s*\|\s*|\n+/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
    if (!parts.length) return '<td class="cell-clock">—</td>';
    return '<td class="cell-clock">' + parts.map(function (t) {
      return "<span>" + esc(t) + "</span>";
    }).join("") + "</td>";
  }
  function isTotalRow(r) {
    var n = String((r && r.nombres) || "").toLowerCase().replace(/\s+/g, " ").trim();
    var d = String((r && r.dni) || "").toLowerCase();
    return n === "total" || n === "totales" || n.indexOf("total general") === 0 || d === "total";
  }
  function areaOf(r) {
    return (QBE.data.areaFromRecord && QBE.data.areaFromRecord(r)) || QBE.data.areaKey(r.area);
  }
  function rowValues(r) {
    return {
      dni: r.dni,
      nombres: r.nombres,
      area: areaOf(r),
      jornal: jornalOf(r),
      cargo: r.cargo || r.actividad || "",
      fecha: fechaTrabajo(r),
      hInicio: clockText(r.hInicio),
      hFin: clockText(r.hFin),
      totalHrs: totalOf(r),
      hrs: heOf(r),
      imp: Number(r.imp) || 0,
    };
  }

  function paintMount(headId, bodyId, pagerId, pageRows, sorted, pages) {
    var body = document.getElementById(bodyId);
    var head = document.getElementById(headId);
    var pager = document.getElementById(pagerId);
    if (!body || !head) return;
    var scroll = body.closest ? body.closest(".table-scroll") : body.parentElement;
    var foot = pager && pager.parentElement;
    var empty = !pageRows.length;
    if (scroll) scroll.classList.toggle("is-empty", empty);
    if (foot) foot.classList.toggle("is-empty", empty);
    head.innerHTML = COLS.map(function (c) {
      var mark = state.key === c.key ? (state.dir > 0 ? " ▴" : " ▾") : "";
      var tip = c.title ? ' data-tip="' + esc(c.title) + '"' : "";
      return '<th data-key="' + c.key + '" class="' + (c.num ? "num" : "") + '"' + tip + ">" + c.label + mark + "</th>";
    }).join("");
    if (empty) {
      body.innerHTML = '<tr class="empty"><td colspan="' + COL_COUNT + '">No hay registros</td></tr>';
    } else {
      var html = "";
      var i;
      var base = JORNADA();
      for (i = 0; i < pageRows.length; i += 1) {
        var r = pageRows[i];
        var v = rowValues(r);
        html += "<tr>" +
          "<td>" + esc(v.dni) + "</td>" +
          "<td>" + esc(v.nombres) + "</td>" +
          "<td>" + esc(v.area) + "</td>" +
          "<td class=\"num\">" + fmtJornal(v.jornal) + "</td>" +
          "<td>" + esc(v.cargo) + "</td>" +
          "<td>" + esc(v.fecha) + "</td>" +
          cellClock(v.hInicio) +
          cellClock(v.hFin) +
          "<td class=\"num\" data-tip=\"Total turnos · base " + base + " h\">" +
            Number(v.totalHrs || 0).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
          "</td>" +
          "<td class=\"num num-he\" data-tip=\"Extras = Total − " + base + "\">" + fmtHe(v.hrs) + "</td>" +
          "<td class=\"num\">" + fmtMoney(v.imp) + "</td>" +
          "</tr>";
      }
      body.innerHTML = html;
    }
    if (pager) {
      if (empty) {
        pager.innerHTML = "";
      } else {
        pager.innerHTML = '<button type="button" data-pg="-1" ' + (state.page <= 1 ? "disabled" : "") + ">‹</button>" +
          "<span>Página " + state.page + " de " + pages + "</span>" +
          '<button type="button" data-pg="1" ' + (state.page >= pages ? "disabled" : "") + ">›</button>";
      }
    }
  }

  function render(rows) {
    var clean = (rows || []).filter(function (r) { return !isTotalRow(r); });
    var sorted = QBE.data.sortRecords(clean, state.key, state.dir);
    var size = state.size;
    var pages = Math.max(1, Math.ceil(sorted.length / size));
    if (state.page > pages) state.page = pages;
    var from = (state.page - 1) * size;
    var pageRows = sorted.slice(from, from + size);
    paintMount("table-head", "table-body", "table-pager", pageRows, sorted, pages);
    state._rows = sorted;
  }

  function fmtPct(n) {
    return Number(n || 0).toLocaleString("es-PE", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }) + "%";
  }

  function renderResumen(agg, filters) {
    var body = document.getElementById("dash-resumen-body");
    var foot = document.getElementById("dash-resumen-foot");
    var title = document.getElementById("dash-resumen-title");
    if (!body) return;
    var pack = (agg && agg.resumenArea) || { rows: [], total: null };
    var rows = pack.rows || [];
    var total = pack.total;
    var selArea = "";
    if (filters && filters.area && filters.area.length) selArea = String(filters.area[0] || "");
    if (title) title.textContent = "Resumen por Área";
    if (!rows.length) {
      body.innerHTML = '<tr class="empty"><td colspan="5">Sin horas extras en el filtro actual</td></tr>';
      if (foot) foot.innerHTML = "";
      return;
    }
    body.innerHTML = rows.map(function (r) {
      var area = String(r.area || "");
      var on = selArea && selArea === area ? " is-resumen-on" : "";
      return '<tr class="resumen-row' + on + '" data-resumen-area="' + esc(area) + '" tabindex="0" data-tip="Clic para filtrar por esta área">' +
        "<td>" + esc(area) + "</td>" +
        '<td class="num">' + fmtHrs(r.hrs) + "</td>" +
        '<td class="num">' + fmtMoney(r.imp) + "</td>" +
        '<td class="num">' + fmtPct(r.participacion) + "</td>" +
        '<td class="num">' + fmtPct(r.pctHeOrd) + "</td>" +
        "</tr>";
    }).join("");
    if (foot && total) {
      foot.innerHTML = "<tr>" +
        "<td>TOTAL</td>" +
        '<td class="num">' + fmtHrs(total.hrs) + "</td>" +
        '<td class="num">' + fmtMoney(total.imp) + "</td>" +
        '<td class="num">' + fmtPct(total.participacion) + "</td>" +
        '<td class="num">' + fmtPct(total.pctHeOrd) + "</td>" +
        "</tr>";
    }
  }

  function csvEscape(v) {
    var s = String(v == null ? "" : v);
    if (/[",\n;]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function exportCsv() {
    var rows = state._rows || [];
    var lines = [COLS.map(function (c) { return c.label; }).join(";")];
    rows.forEach(function (r) {
      var v = rowValues(r);
      lines.push([
        v.dni, v.nombres, v.area, fmtJornal(v.jornal), v.cargo,
        v.fecha, v.hInicio, v.hFin,
        fmtHe(v.totalHrs), fmtHe(v.hrs), fmtMoney(v.imp),
      ].map(csvEscape).join(";"));
    });
    var blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "detalle-horas-extras-qberries.csv";
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
    if (QBE.audit) QBE.audit.add("Exportar CSV", rows.length + " registros");
  }
  function exportXls() {
    var rows = state._rows || [];
    if (typeof XLSX === "undefined") return exportCsv();
    var aoa = [COLS.map(function (c) { return c.label; })];
    rows.forEach(function (r) {
      var v = rowValues(r);
      aoa.push([
        v.dni, v.nombres, v.area, v.jornal || "", v.cargo,
        v.fecha, v.hInicio, v.hFin,
        v.totalHrs, v.hrs, v.imp,
      ]);
    });
    var wb = XLSX.utils.book_new();
    var ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, "Detalle HE");
    XLSX.writeFile(wb, "detalle-horas-extras-qberries.xlsx");
    if (QBE.audit) QBE.audit.add("Exportar Excel", rows.length + " registros");
  }
  function exportPdf() {
    var rows = state._rows || [];
    var w = root.open("", "_blank", "noopener,noreferrer");
    if (!w) return;
    var body = rows.map(function (r) {
      var v = rowValues(r);
      return "<tr><td>" + esc(v.dni) + "</td><td>" + esc(v.nombres) + "</td><td>" + esc(v.area) +
        "</td><td class=\"num\">" + fmtJornal(v.jornal) + "</td><td>" + esc(v.cargo) +
        "</td><td>" + esc(v.fecha) +
        "</td><td>" + esc(v.hInicio || "") + "</td><td>" + esc(v.hFin || "") +
        "</td><td class=\"num\">" + fmtHe(v.totalHrs) + "</td><td class=\"num\">" + fmtHe(v.hrs) +
        "</td><td class=\"num\">" + fmtMoney(v.imp) + "</td></tr>";
    }).join("");
    w.document.write(
      "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"/><title>Detalle de Horas Extras</title>" +
      "<style>body{font-family:Segoe UI,Calibri,sans-serif;color:#1b2a22;padding:18px}h1{font-size:18px;margin:0 0 12px;color:#145a34}" +
      "table{width:100%;border-collapse:collapse;font-size:11px;border:1px solid #d7e0d9}" +
      "th{background:#145a34;color:#fff;text-align:left;padding:8px 6px;font-weight:700}" +
      "th.num{text-align:center}td{border-bottom:1px solid #e6ece8;border-right:1px solid #eef2ef;padding:7px 6px;text-align:left}" +
      "tr:nth-child(even) td{background:#f5f9f6}.num{text-align:center;font-weight:700}</style></head><body>" +
      "<h1>QBerries · Detalle de Horas Extras</h1>" +
      "<table><thead><tr>" + COLS.map(function (c) { return '<th class="' + (c.num ? "num" : "") + '">' + c.label + "</th>"; }).join("") +
      "</tr></thead><tbody>" + (body || "<tr><td colspan='" + COL_COUNT + "'>Sin registros</td></tr>") +
      "</tbody></table></body></html>"
    );
    w.document.close();
    w.focus();
    setTimeout(function () { try { w.print(); } catch (err) {} }, 250);
    if (QBE.audit) QBE.audit.add("Exportar PDF", rows.length + " registros");
  }

  function bind() {
    function onHeadClick(e) {
      var th = e.target.closest("th");
      if (!th || !th.getAttribute("data-key")) return;
      var key = th.getAttribute("data-key");
      if (state.key === key) state.dir *= -1;
      else { state.key = key; state.dir = 1; }
      state.page = 1;
      if (QBE.app && QBE.app.refreshTable) QBE.app.refreshTable();
    }
    function onPager(e) {
      var btn = e.target.closest("[data-pg]");
      if (!btn || btn.disabled) return;
      state.page += Number(btn.getAttribute("data-pg")) || 0;
      if (QBE.app && QBE.app.refreshTable) QBE.app.refreshTable();
    }
    ["table-head"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && !el._qbeBound) {
        el._qbeBound = true;
        el.addEventListener("click", onHeadClick);
      }
    });
    var pager = document.getElementById("table-pager");
    if (pager && !pager._qbeBound) {
      pager._qbeBound = true;
      pager.addEventListener("click", onPager);
    }
    function askExport(title, message, fn) {
      if (QBE.modal && QBE.modal.confirm) {
        QBE.modal.confirm({ title: title, message: message }).then(function (ok) {
          if (ok) fn();
        });
      } else fn();
    }
    var csvBtn = document.getElementById("btn-csv");
    if (csvBtn && !csvBtn._qbeBound) {
      csvBtn._qbeBound = true;
      csvBtn.addEventListener("click", function () {
        askExport("Exportar CSV", "Se descargará el detalle de horas extras en formato CSV.", exportCsv);
      });
    }
    var xlsBtn = document.getElementById("btn-xls");
    if (xlsBtn && !xlsBtn._qbeBound) {
      xlsBtn._qbeBound = true;
      xlsBtn.addEventListener("click", function () {
        askExport("Exportar Excel", "Se descargará el detalle de horas extras en formato Excel.", exportXls);
      });
    }
    var pdfBtn = document.getElementById("btn-pdf");
    if (pdfBtn && !pdfBtn._qbeBound) {
      pdfBtn._qbeBound = true;
      pdfBtn.addEventListener("click", function () {
        askExport("Exportar PDF", "Se abrirá la vista de impresión del detalle de horas extras.", exportPdf);
      });
    }
  }

  function resetPage() {
    state.page = 1;
  }

  QBE.table = {
    render: render,
    renderResumen: renderResumen,
    bind: bind,
    resetPage: resetPage,
    state: state,
  };
})(typeof window !== "undefined" ? window : globalThis);

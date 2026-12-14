/* ECharts: HE por fundo, actividad, área y evolución — mismos totales, clic = filtro. */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var charts = {};
  var lastAgg = null;
  var pickHandler = null;
  var COLORS = {
    red: "#e30613",
    yellow: "#ffd100",
    orange: "#f39200",
    green: "#145a34",
    text: "#4b5563",
    axis: "#9aa3ad",
  };
  var PALETTE = [COLORS.red, COLORS.yellow, COLORS.orange, COLORS.green];

  function isProyector() {
    try {
      return !!(document.documentElement && document.documentElement.classList.contains("proyector"));
    } catch (e) {
      return false;
    }
  }
  function themeInk() {
    return isProyector() ? "#000000" : COLORS.text;
  }
  function themeAxis() {
    return isProyector() ? "#2a3530" : COLORS.axis;
  }

  function ready() {
    return typeof root.echarts !== "undefined";
  }
  function narrow() {
    return (root.innerWidth || 1200) < 900;
  }
  function get(id) {
    if (!ready()) return null;
    var el = document.getElementById(id);
    if (!el) return null;
    if (charts[id] && !charts[id].isDisposed()) return charts[id];
    charts[id] = echarts.init(el, null, {
      renderer: "canvas",
      useDirtyRect: true,
    });
    /*
      Sin ResizeObserver en cada chart: al hover el tooltip movía el layout,
      disparaba resize×4 y congelaba la UI. Solo resize vía window / update.
    */
    return charts[id];
  }
  function chartPerf() {
    return {
      animation: false,
      animationDuration: 0,
      animationDurationUpdate: 0,
      animationEasingUpdate: "linear",
      stateAnimation: { duration: 0 },
      hoverLayerThreshold: Infinity,
      progressive: 0,
    };
  }
  function barEmphasis() {
    return {
      disabled: true,
      focus: "none",
      scale: false,
    };
  }
  function money(n) {
    return QBE.kpis.fmtMoney(n);
  }
  function axisNum(v) {
    return Math.round(Number(v) || 0).toLocaleString("es-PE");
  }
  function fmtHrs(n) {
    return Math.round(Number(n) || 0).toLocaleString("es-PE");
  }
  function xName(text, gap) {
    var small = narrow();
    return {
      name: text,
      nameLocation: "middle",
      nameGap: gap || (small ? 32 : 38),
      nameTextStyle: {
        color: themeInk(),
        fontSize: small ? 11 : 12,
        fontWeight: 700,
        align: "center",
        padding: [10, 0, 0, 0],
      },
    };
  }
  function yName(text) {
    var small = narrow();
    return {
      name: text,
      nameLocation: "middle",
      nameRotate: 90,
      nameGap: small ? 42 : 50,
      nameTextStyle: {
        color: themeInk(),
        fontSize: small ? 11 : 12,
        fontWeight: 700,
        align: "center",
        verticalAlign: "middle",
      },
    };
  }
  function gridBox(extra) {
    var small = narrow();
    var g = {
      left: small ? 10 : 14,
      right: small ? 56 : 72,
      top: small ? 8 : 12,
      bottom: small ? 46 : 54,
      containLabel: true,
    };
    if (extra) Object.keys(extra).forEach(function (k) { g[k] = extra[k]; });
    return g;
  }
  function shortLabel(v, max) {
    var s = String(v || "").replace(/\s+/g, " ").trim();
    var lim = max || 28;
    if (s.length > lim) return s.slice(0, lim - 1) + "…";
    return s;
  }
  function colorAt(i) {
    return PALETTE[i % PALETTE.length];
  }
  function fitChartHeight(id, rows) {
    var el = document.getElementById(id);
    if (!el) return;
    var n = Math.max(1, (rows && rows.length) || 1);
    var narrowUi = narrow();
    var vis = Math.min(Math.max(n, 1), 8);
    var h = 56 + vis * 36;
    if (n > 8) h = Math.max(h, narrowUi ? 320 : 360);
    h = Math.max(narrowUi ? 240 : 260, Math.min(narrowUi ? 400 : 440, h));
    el.style.minHeight = h + "px";
    el.style.height = h + "px";
  }
  function yAxisCats(cats, small, fromBottom) {
    return {
      type: "category",
      data: cats,
      /* fromBottom: crece de abajo hacia arriba (sin inverse). */
      inverse: !fromBottom,
      axisTick: { show: false },
      axisLine: { show: false },
      axisLabel: {
        color: themeInk(),
        fontSize: small ? 11 : 12,
        fontWeight: 600,
        margin: small ? 14 : 18,
        width: small ? 132 : 176,
        overflow: "truncate",
        ellipsis: "…",
        hideOverlap: false,
        interval: 0,
        lineHeight: 18,
      },
    };
  }
  var TIP_DIST_MAX = 3;
  var tipPayload = null;

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function distParts(row) {
    if (row && row.grupos && row.grupos.length) {
      return row.grupos.map(function (g) {
        var who = Number(g.n) === 1 ? "1 trabajador" : Number(g.n) + " trabajadores";
        return who + " × " + Math.round(Number(g.hrs) || 0).toLocaleString("es-PE") + " h";
      });
    }
    if (!row || !row.resumen) return [];
    return String(row.resumen).split(" · ").map(function (s) { return s.trim(); }).filter(Boolean);
  }
  function countPeople(row) {
    if (!row) return 0;
    if (typeof row.personas === "number") return row.personas;
    if (row.personas && typeof row.personas === "object") return Object.keys(row.personas).length;
    return Number(row.colaboradores || 0) || 0;
  }
  function tipPick(items) {
    if (Array.isArray(items)) {
      for (var i = 0; i < items.length; i++) {
        if (items[i] && items[i].dataIndex != null) return items[i];
      }
      return items[0] || null;
    }
    return items || null;
  }
  function tipBase() {
    /*
      Tooltip dentro del chart (no appendToBody): evita reflow del documento
      y el freeze al pasar el mouse de un gráfico a otro.
    */
    return {
      show: true,
      trigger: "item",
      triggerOn: "mousemove",
      axisPointer: { type: "none" },
      appendToBody: false,
      confine: true,
      enterable: false,
      alwaysShowContent: false,
      showDelay: 0,
      hideDelay: 40,
      transitionDuration: 0,
      renderMode: "html",
      className: "qbe-chart-tip",
      extraCssText:
        "max-width:260px;padding:8px 10px;border-radius:10px;" +
        "border:1px solid #e5ebe3;background:#fff;color:#24302a;" +
        "box-shadow:none;font-size:12px;line-height:1.35;" +
        "pointer-events:none;white-space:normal;",
    };
  }
  /* Tooltip corto prearmado (sin recalcular distribución en cada mousemove). */
  function tipHtmlLite(meta) {
    var lines = [
      "<b>" + escHtml(meta.title) + "</b>",
      escHtml(meta.kind || ""),
      "Horas: <b>" + fmtHrs(meta.hrs) + " h</b>",
      "Personas: <b>" + Number(meta.personas || 0) + "</b>",
    ];
    if (meta.imp) lines.push("Costo: <b>" + money(meta.imp) + "</b>");
      lines.push('<span class="qbe-tip-hint">Clic para filtrar</span>');
    return lines.join("<br/>");
  }
  function buildTip(meta) {
    tipPayload = meta;
    return tipHtmlLite(meta);
  }
  function tipFromData(items) {
    var it = tipPick(items);
    if (!it) return "";
    if (it.data && it.data.tipHtml) return it.data.tipHtml;
    return "";
  }
  function openDistDetail(meta) {
    if (!meta || !QBE.modal || !QBE.modal.detail) return;
    var parts = meta.parts || [];
    var grupos = meta.grupos || [];
    var title = meta.title || "Detalle de distribución";
    var subtitle = [
      meta.kind ? String(meta.kind) : "",
      meta.hrs != null ? (fmtHrs(meta.hrs) + " h") : "",
      meta.personas != null ? (Number(meta.personas || 0).toLocaleString("es-PE") + " personas") : "",
    ].filter(Boolean).join(" · ");
    var html = "";
    html += '<div class="qbe-dist-summary">';
    html += '<div><span>Tipo</span><strong>' + escHtml(meta.kind || "—") + "</strong></div>";
    html += '<div><span>Total de horas</span><strong>' + fmtHrs(meta.hrs) + " h</strong></div>";
    html += '<div><span>Personas</span><strong>' + Number(meta.personas || 0).toLocaleString("es-PE") + "</strong></div>";
    if (meta.imp) {
      html += '<div><span>Costo</span><strong>' + money(meta.imp) + "</strong></div>";
    }
    html += "</div>";
    if (grupos.length) {
      html += '<p class="qbe-dist-label">Distribución de HE</p>';
      html += '<div class="qbe-dist-scroll" data-modal-pager data-page-size="10">';
      html += '<div class="qbe-modal-table-wrap">';
      html += '<table class="he qbe-dist-table">';
      html += "<thead><tr>" +
        "<th>#</th>" +
        '<th class="num">Trabajadores</th>' +
        '<th class="num">Horas HE</th>' +
        "</tr></thead><tbody>";
      grupos.forEach(function (g, i) {
        html += "<tr>" +
          '<td class="num">' + (i + 1) + "</td>" +
          '<td class="num">' + Number(g.n || 0).toLocaleString("es-PE") + "</td>" +
          '<td class="num">' + fmtHrs(g.hrs) + "</td>" +
          "</tr>";
      });
      html += "</tbody></table></div>";
      html += '<div class="qbe-modal-pager" hidden></div></div>';
    } else if (parts.length) {
      html += '<p class="qbe-dist-label">Distribución de HE</p>';
      html += '<div class="qbe-dist-scroll" data-modal-pager data-page-size="10">';
      html += '<div class="qbe-modal-table-wrap">';
      html += '<table class="he qbe-dist-table">';
      html += "<thead><tr><th>#</th><th>Detalle</th></tr></thead><tbody>";
      parts.forEach(function (part, i) {
        html += "<tr><td class=\"num\">" + (i + 1) + "</td><td>" + escHtml(part) + "</td></tr>";
      });
      html += "</tbody></table></div>";
      html += '<div class="qbe-modal-pager" hidden></div></div>';
    } else {
      html += '<p class="qbe-dist-empty">Sin desglose por horas.</p>';
    }
    QBE.modal.detail({
      title: title,
      message: subtitle,
      html: html,
      closeLabel: "Cerrar",
    });
  }
  function selOf(filters) {
    return (filters && filters._sel) || {};
  }
  function barItemStyle(i, selected, key) {
    var on = !selected || String(selected) === String(key);
    return {
      color: colorAt(i),
      borderRadius: [3, 3, 0, 0],
      opacity: on ? 1 : 0.28,
    };
  }
  function bindBarPick(ch, rows, makePick) {
    if (!ch || !makePick) return;
    try { ch.off("click"); } catch (errOff) {}
    ch.on("click", function (params) {
      if (!params || params.componentType !== "series") return;
      if (params.seriesType === "line") return;
      var row = rows[params.dataIndex];
      if (!row) return;
      var pick = makePick(row, params);
      if (!pick || !pick.dim || pick.value == null || pick.value === "") return;
      if (typeof pickHandler === "function") pickHandler(pick);
    });
  }
  function setPickHandler(fn) {
    pickHandler = typeof fn === "function" ? fn : null;
  }
  function yZoom(n, id) {
    /* Sin slider visible (solo rueda del mouse para recorrer si hay muchas categorías). */
    var limit = 8;
    if (n <= limit) return [];
    return [{
      type: "inside",
      yAxisIndex: 0,
      start: 0,
      end: Math.max(22, Math.min(100, Math.round((limit * 100) / n))),
      zoomOnMouseWheel: false,
      moveOnMouseWheel: true,
      moveOnMouseMove: false,
      preventDefaultMouseMove: false,
    }];
  }
  function xZoom(n) {
    /* Pocas categorías a la vez → barras más anchas y se leen mejor las alturas. */
    var limit = 8;
    if (n <= limit) return [];
    return [{
      type: "inside",
      xAxisIndex: 0,
      start: 0,
      end: Math.max(22, Math.min(100, Math.round((limit * 100) / n))),
      zoomOnMouseWheel: false,
      moveOnMouseWheel: true,
      moveOnMouseMove: false,
      preventDefaultMouseMove: false,
    }];
  }
  function fitVerticalChart(id) {
    var el = document.getElementById(id);
    if (!el) return;
    var h = narrow() ? 340 : 420;
    el.style.minHeight = h + "px";
    el.style.height = h + "px";
  }
  function yMaxHeadroom(maxVal) {
    return Math.max(1, Math.ceil(Math.max(Number(maxVal) || 0, 1) * 1.28));
  }
  function verticalGrid(small, withLegend) {
    return {
      left: small ? 48 : 56,
      right: small ? 18 : 24,
      top: withLegend ? (small ? 48 : 52) : (small ? 36 : 40),
      bottom: small ? 68 : 78,
      containLabel: false,
    };
  }
  function xCatAxisLabel(small, n) {
    return {
      color: themeInk(),
      fontSize: small ? 7.5 : 8.5,
      fontWeight: 650,
      interval: 0,
      /* false: no ocultar nombres (ej. LAVADO DE JARRAS) por solape */
      hideOverlap: false,
      rotate: n > 6 ? 35 : (n > 4 ? 28 : 0),
    };
  }
  function barLabelTop(small, fmt) {
    return {
      show: true,
      position: "top",
      distance: 6,
      color: themeInk(),
      fontWeight: 700,
      fontSize: small ? 8 : 9,
      formatter: fmt || function (p) {
        var v = Number(p.value) || 0;
        if (!v) return "";
        if (Math.abs(v - Math.round(v)) < 0.009) {
          return Math.round(v).toLocaleString("es-PE");
        }
        return fmtHrs(v);
      },
    };
  }
  function evolGrain(f) {
    f = f || {};
    /* Solo este gráfico: Semana → días. Sin semana → meses. */
    if (f.semana && f.semana.length) return "day";
    return "month";
  }
  function blankDayRow(ymd) {
    var P = QBE.parser;
    var fecha = String(ymd || "").slice(0, 10);
    var label = fecha.length >= 10
      ? fecha.slice(8, 10) + "/" + fecha.slice(5, 7)
      : fecha;
    return {
      fecha: fecha,
      fechaLarga: P && P.fechaLarga ? P.fechaLarga(fecha) : fecha,
      label: label,
      hrs: 0,
      imp: 0,
      colaboradores: 0,
    };
  }
  function evolYearGuess(rows, agg, filters) {
    var i;
    for (i = 0; i < (rows || []).length; i += 1) {
      var f = String((rows[i] && rows[i].fecha) || "");
      if (/^\d{4}-\d{2}-\d{2}$/.test(f)) {
        if (QBE.parser && QBE.parser.isoWeekYear) return QBE.parser.isoWeekYear(f) || Number(f.slice(0, 4));
        return Number(f.slice(0, 4)) || 0;
      }
    }
    var months = (agg && agg.months) || [];
    for (i = months.length - 1; i >= 0; i -= 1) {
      if (Number(months[i].anio) > 0) return Number(months[i].anio);
    }
    var desde = String((filters && filters.desde) || "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(desde)) return Number(desde.slice(0, 4)) || 0;
    return 0;
  }
  /* Semana elegida → siempre 7 días (lun–dom), con datos de agg.days. */
  function evolDayRows(agg, filters) {
    var rows = [];
    try {
      rows = (agg && Array.isArray(agg.days) ? agg.days : []).slice();
    } catch (errRows) {
      rows = [];
    }
    var week = filters && filters.semana && filters.semana[0] != null
      ? Number(filters.semana[0])
      : 0;
    if (!(week >= 1 && week <= 53)) return rows;

    var by = {};
    rows.forEach(function (r) {
      var ymd = String((r && r.fecha) || "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
        by[ymd] = {
          fecha: ymd,
          fechaLarga: r.fechaLarga || (QBE.parser && QBE.parser.fechaLarga ? QBE.parser.fechaLarga(ymd) : ymd),
          label: ymd.slice(8, 10) + "/" + ymd.slice(5, 7),
          hrs: Number(r.hrs) || 0,
          imp: Number(r.imp) || 0,
          colaboradores: Number(r.colaboradores) || 0,
        };
      }
    });

    var year = evolYearGuess(rows, agg, filters);
    var dates = [];
    if (year && QBE.parser && QBE.parser.isoWeekDates) {
      try { dates = QBE.parser.isoWeekDates(week, year) || []; } catch (errW) { dates = []; }
    }
    /* Si no hay calendario ISO, usar fechas reales ordenadas (mín. los días con HE). */
    if (!dates.length) {
      dates = Object.keys(by).sort();
      return dates.map(function (ymd) { return by[ymd]; });
    }
    return dates.map(function (ymd) {
      return by[ymd] || blankDayRow(ymd);
    });
  }
  function setChartTitles(grain) {
    grain = grain || "month";
    var evolTitle =
      grain === "day"
        ? "Horas Extras – Evolución diaria"
        : "Horas Extras – Evolución mensual";
    var evolGoal =
      grain === "day"
        ? "Horas extras por día de la semana seleccionada."
        : "Horas extras por mes (elige Semana para ver días).";
    var map = {
      "chart-title-hrs-area": evolTitle,
      "chart-title-fundo": "Distribución de HE por fundo",
      "chart-title-week": "Horas extras por actividad",
      "chart-title-cost-area": "Horas extras por área",
    };
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.textContent = map[id];
    });
    var goals = {
      "chart-hrs-area": evolGoal + " Clic en una barra para filtrar.",
      "chart-fundo": "Distribución del total de HE por fundo. Clic = filtrar.",
      "chart-week": "Distribución del total de HE por actividad. Clic = filtrar.",
      "chart-cost-area": "Distribución del total de HE por área (Código Grupo). Clic = filtrar.",
    };
    Object.keys(goals).forEach(function (cid) {
      var card = document.getElementById(cid);
      var goal = card && card.parentElement ? card.parentElement.querySelector(".chart-goal") : null;
      if (goal) goal.textContent = goals[cid];
    });
    var dlHrs = document.querySelector('[data-chart-dl="chart-hrs-area"]');
    var dlFundo = document.querySelector('[data-chart-dl="chart-fundo"]');
    var dlWeek = document.querySelector('[data-chart-dl="chart-week"]');
    var dlCost = document.querySelector('[data-chart-dl="chart-cost-area"]');
    if (dlHrs) dlHrs.setAttribute("data-title", evolTitle);
    if (dlFundo) dlFundo.setAttribute("data-title", "Distribución de horas extras por fundo");
    if (dlWeek) dlWeek.setAttribute("data-title", "Horas extras por actividad");
    if (dlCost) dlCost.setAttribute("data-title", "Horas extras por área (Código Grupo)");
  }
  function slug(s) {
    return String(s || "grafico")
      .toLowerCase()
      .replace(/á/g, "a").replace(/é/g, "e").replace(/í/g, "i").replace(/ó/g, "o").replace(/ú/g, "u").replace(/ñ/g, "n")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "grafico";
  }
  function formalStamp() {
    var d = new Date();
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return p(d.getDate()) + "/" + p(d.getMonth() + 1) + "/" + d.getFullYear() +
      "  " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }
  function chartOrientation(ch) {
    try {
      var opt = ch.getOption() || {};
      var x = opt.xAxis;
      var x0 = Array.isArray(x) ? x[0] : x;
      if (x0 && x0.type === "category") return "vertical";
      var y = opt.yAxis;
      var y0 = Array.isArray(y) ? y[0] : y;
      if (y0 && y0.type === "category") return "horizontal";
    } catch (err) {}
    return "vertical";
  }
  function categoryCount(ch) {
    try {
      var opt = ch.getOption() || {};
      var orient = chartOrientation(ch);
      var axis = orient === "horizontal" ? opt.yAxis : opt.xAxis;
      var a0 = Array.isArray(axis) ? axis[0] : axis;
      var data = (a0 && a0.data) || [];
      return Math.max(1, data.length);
    } catch (err) {
      return 1;
    }
  }
  function composeExport(chartUrl, label, done, fail) {
    var img = new Image();
    img.onload = function () {
      /* Márgenes proporcionales al gráfico en pantalla (no estirar en alto). */
      var pad = Math.max(28, Math.round(Math.min(img.width, img.height) * 0.035));
      var titleBoxH = Math.max(52, Math.round(pad * 1.7));
      var footH = Math.max(44, Math.round(pad * 1.4));
      var gap = Math.max(12, Math.round(pad * 0.45));
      var w = img.width + pad * 2;
      var h = img.height + pad * 2 + titleBoxH + gap + footH;
      var canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext("2d");
      if (!ctx) {
        if (fail) fail();
        return;
      }
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#145a34";
      ctx.lineWidth = Math.max(2, Math.round(pad / 12));
      ctx.strokeRect(2, 2, w - 4, h - 4);
      ctx.strokeStyle = "#d7e3cf";
      ctx.lineWidth = 1;
      ctx.strokeRect(8, 8, w - 16, h - 16);
      var tbX = pad;
      var tbY = pad;
      var tbW = w - pad * 2;
      ctx.fillStyle = "#eef5e6";
      roundRect(ctx, tbX, tbY, tbW, titleBoxH, 12);
      ctx.fill();
      ctx.strokeStyle = "#145a34";
      ctx.lineWidth = 2;
      roundRect(ctx, tbX, tbY, tbW, titleBoxH, 12);
      ctx.stroke();
      var titleSize = Math.max(18, Math.min(28, Math.round(titleBoxH * 0.42)));
      ctx.fillStyle = "#145a34";
      ctx.font = "700 " + titleSize + "px Manrope, Segoe UI, Calibri, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(clipTitle(ctx, label, tbW - 36), w / 2, tbY + titleBoxH / 2);
      var chartY = pad + titleBoxH + gap;
      ctx.drawImage(img, pad, chartY);
      var stamp = formalStamp();
      var footY = chartY + img.height + Math.round(gap * 0.45);
      ctx.strokeStyle = "#d7e3cf";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad, footY);
      ctx.lineTo(w - pad, footY);
      ctx.stroke();
      var footSize = Math.max(13, Math.min(18, Math.round(pad * 0.5)));
      ctx.fillStyle = "#5f6b63";
      ctx.font = "600 " + footSize + "px Manrope, Segoe UI, Calibri, sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("Fecha y hora: " + stamp, pad, footY + Math.round(footH * 0.45));
      ctx.textAlign = "right";
      ctx.fillStyle = "#145a34";
      ctx.font = "700 " + footSize + "px Manrope, Segoe UI, Calibri, sans-serif";
      ctx.fillText("QBerries · Horas Extras", w - pad, footY + Math.round(footH * 0.45));
      if (done) done(canvas.toDataURL("image/png"));
    };
    img.onerror = function () { if (fail) fail(); };
    img.src = chartUrl;
  }
  function downloadPng(id, title) {
    var ch = get(id);
    var el = document.getElementById(id);
    if (!ch || !el) return;
    var label = String(title || "Gráfico").trim() || "Gráfico";
    var prevH = el.style.height;
    var prevMin = el.style.minHeight;
    var prevW = el.style.width;
    var prevMaxW = el.style.maxWidth;
    var n = categoryCount(ch);
    var orient = chartOrientation(ch);
    var viewH = el.clientHeight || (narrow() ? 340 : 420);
    var viewW = el.clientWidth || 560;
    /* Misma altura que en pantalla; si hay muchas categorías, un poco más de ancho. */
    var exportH;
    var exportW;
    if (orient === "vertical") {
      exportH = Math.max(viewH, narrow() ? 340 : 420);
      exportH = Math.min(520, exportH);
      exportW = Math.max(viewW, Math.min(1400, 72 + n * 58));
    } else {
      exportW = viewW;
      exportH = Math.max(viewH, Math.min(1600, 90 + n * 40));
    }
    var busy = false;
    function restore() {
      if (busy) return;
      busy = true;
      el.style.height = prevH;
      el.style.minHeight = prevMin;
      el.style.width = prevW;
      el.style.maxWidth = prevMaxW;
      try { ch.resize(); } catch (e1) {}
      if (lastAgg) {
        try { update(lastAgg, lastFilters); } catch (e2) {}
      }
    }
    el.style.height = exportH + "px";
    el.style.minHeight = exportH + "px";
    if (orient === "vertical" && exportW > viewW) {
      el.style.width = exportW + "px";
      el.style.maxWidth = "none";
    }
    try {
      var zoomAxis = orient === "horizontal"
        ? { yAxisIndex: 0 }
        : { xAxisIndex: 0 };
      ch.setOption({
        animation: false,
        dataZoom: [Object.assign({
          type: "inside",
          start: 0,
          end: 100,
          disabled: true,
        }, zoomAxis)],
        tooltip: { show: false },
      }, { replaceMerge: ["dataZoom"], lazyUpdate: false });
      ch.resize();
    } catch (errPrep) {}
    setTimeout(function () {
      var chartUrl = "";
      try {
        chartUrl = ch.getDataURL({
          type: "png",
          pixelRatio: 2,
          backgroundColor: "#ffffff",
        });
      } catch (err) {
        restore();
        if (QBE.shell && QBE.shell.toast) QBE.shell.toast("No se pudo descargar el gráfico", true);
        return;
      }
      composeExport(chartUrl, label, function (out) {
        restore();
        var a = document.createElement("a");
        a.href = out;
        a.download = slug(label) + "-" + formalStamp().replace(/[/: ]+/g, "-") + ".png";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        if (QBE.audit) QBE.audit.add("Descargar gráfico", label);
        if (QBE.shell && QBE.shell.toast) QBE.shell.toast("Imagen descargada");
      }, function () {
        restore();
        if (QBE.shell && QBE.shell.toast) QBE.shell.toast("No se pudo armar la imagen", true);
      });
    }, 100);
  }
  function roundRect(ctx, x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
  function clipTitle(ctx, text, maxW) {
    var s = String(text || "");
    if (ctx.measureText(s).width <= maxW) return s;
    while (s.length > 3 && ctx.measureText(s + "…").width > maxW) s = s.slice(0, -1);
    return s + "…";
  }
  function bind() {
    if (bind.ok) return;
    bind.ok = true;
    document.addEventListener("click", function (e) {
      var btn = e.target && e.target.closest ? e.target.closest("[data-chart-dl]") : null;
      if (!btn) return;
      var id = btn.getAttribute("data-chart-dl");
      var title = btn.getAttribute("data-title") || "grafico";
      var ask = QBE.modal && QBE.modal.confirm
        ? QBE.modal.confirm({
            title: "Descargar gráfico",
            message: "Se descargará la imagen completa de \"" + title + "\" (todas las categorías), con título, borde y fecha/hora.",
            confirmLabel: "Descargar",
          })
        : Promise.resolve(true);
      ask.then(function (ok) {
        if (ok) downloadPng(id, title);
      });
    });
  }

  function emptyOption(message) {
    return {
      title: {
        text: message || "Sin datos de horas extras",
        left: "center",
        top: "middle",
        textStyle: { color: themeAxis(), fontSize: 13, fontWeight: 600 },
      },
      legend: { show: false, data: [] },
      xAxis: { type: "category", data: [], show: false },
      yAxis: { type: "value", show: false },
      series: [],
      dataZoom: [],
      tooltip: { show: false },
    };
  }

  function updateAreaHe(agg) {
    var ch = get("chart-cost-area");
    if (!ch) return;
    var areas = agg.areas || [];
    var byArea = agg.byArea || {};
    var totInt = Math.round(Number((agg.kpis && agg.kpis.totalHrs) || 0));
    var rows = areas.map(function (a) {
      var x = byArea[a] || {};
      return {
        area: a,
        hrs: Number(x.hrsHe != null ? x.hrsHe : (x.hrs || 0)) || 0,
        personas: x.colaboradores || Object.keys(x.personas || {}).length || 0,
        imp: Number(x.impHe != null ? x.impHe : (x.imp || 0)) || 0,
        resumen: x.resumen || "",
        grupos: x.grupos || [],
      };
    }).filter(function (r) {
      /* Solo áreas con HE: evita ejes vacíos (ACOPIO, PROD…) que confunden al filtrar. */
      return Number(r.hrs) > 0;
    }).sort(function (a, b) { return b.hrs - a.hrs || String(a.area).localeCompare(String(b.area), "es"); });
    if (QBE.data && QBE.data.snapRowsHrs) {
      rows = QBE.data.snapRowsHrs(rows, totInt);
    }
    if (!rows.length) {
      ch.setOption(emptyOption("Sin áreas con horas extras"), { notMerge: true });
      return;
    }
    fitVerticalChart("chart-cost-area");
    var cats = rows.map(function (r) { return shortLabel(r.area || "SIN ÁREA", 14); });
    var maxVal = 0;
    rows.forEach(function (r) { if (Number(r.hrs) > maxVal) maxVal = Number(r.hrs); });
    var small = narrow();
    var selArea = String(selOf(lastFilters).area || "");
    var barData = rows.map(function (r, i) {
      var key = String(r.area || "");
      return {
        value: r.hrs,
        tipHtml: tipHtmlLite({
          title: r.area || "Área",
          kind: "Área (Código Grupo)",
          hrs: r.hrs,
          personas: countPeople(r),
          imp: r.imp,
        }),
        itemStyle: barItemStyle(i, selArea, key),
      };
    });
    ch.setOption(Object.assign(chartPerf(), {
      color: PALETTE,
      grid: verticalGrid(small, false),
      dataZoom: xZoom(cats.length),
      tooltip: Object.assign(tipBase(), { formatter: tipFromData }),
      xAxis: {
        type: "category",
        data: cats,
        axisTick: { alignWithLabel: true },
        axisLabel: xCatAxisLabel(small, cats.length),
        axisLine: { lineStyle: { color: "#d7dee6" } },
      },
      yAxis: {
        type: "value",
        name: "Horas Extras (h)",
        nameTextStyle: { color: themeInk(), fontSize: 11, fontWeight: 700 },
        min: 0,
        max: yMaxHeadroom(maxVal),
        axisLabel: {
          color: themeAxis(),
          fontSize: small ? 8 : 9,
          formatter: function (v) { return axisNum(v); },
        },
        splitLine: { lineStyle: { color: "#edf1f4" } },
      },
      series: [{
        name: "Total de horas",
        type: "bar",
        barMaxWidth: small ? 40 : 52,
        barCategoryGap: "32%",
        clip: false,
        cursor: "pointer",
        data: barData,
        label: barLabelTop(small),
        emphasis: barEmphasis(),
      }],
    }), { notMerge: true });
    bindBarPick(ch, rows, function (row) {
      if (!(Number(row.hrs) > 0)) return null;
      return {
        dim: "area",
        value: String(row.area || ""),
        label: row.area || "Área",
      };
    });
  }

  function updateEvolucion(agg, filters) {
    var ch = get("chart-hrs-area");
    if (!ch) return;
    var grain = evolGrain(filters);
    var rows;
    var emptyMsg;
    if (grain === "day") {
      /* Nunca usar months aquí: con Semana el eje X son días. */
      rows = evolDayRows(agg || {}, filters || {});
      emptyMsg = "Sin días en la semana seleccionada";
    } else {
      rows = ((agg && agg.months) || []).slice();
      emptyMsg = "Sin meses con horas extras";
    }
    if (!rows.length) {
      ch.setOption(emptyOption(emptyMsg), { notMerge: true });
      return;
    }
    fitVerticalChart("chart-hrs-area");
    var cats = rows.map(function (r) {
      if (grain === "day" && r.fecha) {
        return r.label || (String(r.fecha).slice(8, 10) + "/" + String(r.fecha).slice(5, 7));
      }
      return r.label || r.labelLargo || String(r.semana || r.mes || "");
    });
    var maxHrs = 0;
    rows.forEach(function (r) {
      var v = Number(r.hrs) || 0;
      if (v > maxHrs) maxHrs = v;
    });
    var small = narrow();
    var sel = selOf(filters);
    var selKey = grain === "day" ? String(sel.fecha || "") : String(sel.mes || "");
    var barData = rows.map(function (r, i) {
      var title = r.labelLargo || r.fechaLarga || r.label || "";
      var key = grain === "day" ? String(r.fecha || "") : String(r.mes || "");
      var tip =
        "<b>" + escHtml(title) + "</b>" +
        "<br/>Horas extras: <b>" + fmtHrs(r.hrs) + " h</b>" +
        "<br/>Valorizado: <b>" + money(r.imp) + "</b>" +
        (r.colaboradores != null ? "<br/>Personas: <b>" + r.colaboradores + "</b>" : "") +
        "<br/><i>Clic para filtrar</i>";
      return {
        value: Number(r.hrs) || 0,
        tipHtml: tip,
        itemStyle: barItemStyle(i, selKey, key),
      };
    });
    var series = [{
      name: "Horas Extras (h)",
      type: "bar",
      barMaxWidth: grain === "day" ? (small ? 36 : 48) : (small ? 40 : 52),
      barCategoryGap: grain === "day" ? "28%" : "32%",
      clip: false,
      cursor: "pointer",
      data: barData,
      label: barLabelTop(small),
      emphasis: barEmphasis(),
      z: 2,
    }];
    /* Solo evolución mensual: tendencia fina + círculos huecos. */
    if (grain === "month" && rows.length >= 2) {
      var trendVals = rows.map(function (r) { return Number(r.hrs) || 0; });
      series.push({
        name: "Tendencia",
        type: "line",
        data: trendVals,
        smooth: 0.18,
        symbol: "circle",
        symbolSize: small ? 5 : 6,
        showSymbol: true,
        clip: false,
        silent: true,
        tooltip: { show: false },
        z: 5,
        lineStyle: {
          width: 1.15,
          color: "#1faa66",
          opacity: 0.95,
          shadowBlur: 0,
          cap: "round",
          join: "round",
        },
        itemStyle: {
          color: "#ffffff",
          borderColor: "#1faa66",
          borderWidth: 1.35,
        },
        emphasis: { disabled: true },
      });
    }
    ch.setOption(Object.assign(chartPerf(), {
      title: { show: false, text: "" },
      color: PALETTE,
      legend: { show: false, data: [] },
      grid: verticalGrid(small, false),
      dataZoom: xZoom(cats.length),
      tooltip: Object.assign(tipBase(), { formatter: tipFromData }),
      xAxis: {
        type: "category",
        data: cats,
        axisTick: { alignWithLabel: true },
        axisLabel: Object.assign(xCatAxisLabel(small, cats.length), {
          show: true,
          hideOverlap: false,
          rotate: grain === "day" ? 0 : (cats.length > 8 ? 35 : 0),
          fontSize: small ? 8 : 9,
        }),
        axisLine: { lineStyle: { color: "#d7dee6" } },
      },
      yAxis: {
        type: "value",
        name: "Horas Extras (h)",
        nameTextStyle: { color: themeInk(), fontSize: 11, fontWeight: 700 },
        min: 0,
        max: yMaxHeadroom(maxHrs),
        axisLabel: {
          color: themeAxis(),
          fontSize: small ? 8 : 9,
          formatter: function (v) { return axisNum(v); },
        },
        splitLine: { lineStyle: { color: "#edf1f4" } },
      },
      series: series,
    }), { notMerge: true });
    bindBarPick(ch, rows, function (row) {
      if (grain === "day" && row.fecha) {
        return { dim: "fecha", value: String(row.fecha).slice(0, 10), label: row.fechaLarga || row.label || row.fecha };
      }
      if (row.mes >= 1 && row.mes <= 12) {
        return { dim: "mes", value: Number(row.mes), label: row.labelLargo || row.label || ("Mes " + row.mes) };
      }
      return null;
    });
  }

  function updatePersonas(agg) {
    var ch = get("chart-week");
    if (!ch) return;
    var rows = (agg.actividades || agg.personasActividad || []).slice().filter(function (r) {
      return Number(r.hrs || 0) > 0;
    });
    if (!rows.length) {
      ch.setOption(emptyOption("Sin horas por actividad"), { notMerge: true });
      return;
    }
    fitVerticalChart("chart-week");
    var cats = rows.map(function (r) { return shortLabel(r.actividad || "SIN ACTIVIDAD", 18); });
    var maxVal = 0;
    rows.forEach(function (r) {
      var v = Number(r.hrs) || 0;
      if (v > maxVal) maxVal = v;
    });
    var small = narrow();
    var selAct = String(selOf(lastFilters).actividad || "");
    var barData = rows.map(function (r, i) {
      var key = String(r.actividad || "SIN DATO");
      var tip =
        "<b>" + escHtml(r.actividad || "Actividad") + "</b>" +
        "<br/>Horas extras: <b>" + fmtHrs(r.hrs) + " h</b>" +
        (r.personas != null || r.colaboradores != null
          ? "<br/>Personas: <b>" + (r.personas != null ? r.personas : r.colaboradores) + "</b>"
          : "") +
        (r.imp ? "<br/>Valorizado: <b>" + money(r.imp) + "</b>" : "") +
        "<br/><i>Clic para filtrar</i>";
      return {
        value: Number(r.hrs) || 0,
        tipHtml: tip,
        itemStyle: barItemStyle(i, selAct, key),
      };
    });
    ch.setOption(Object.assign(chartPerf(), {
      color: PALETTE,
      grid: verticalGrid(small, false),
      dataZoom: xZoom(cats.length),
      tooltip: Object.assign(tipBase(), { formatter: tipFromData }),
      xAxis: {
        type: "category",
        data: cats,
        axisTick: { alignWithLabel: true },
        axisLabel: xCatAxisLabel(small, cats.length),
        axisLine: { lineStyle: { color: "#d7dee6" } },
      },
      yAxis: {
        type: "value",
        name: "Horas Extras (h)",
        nameTextStyle: { color: themeInk(), fontSize: 11, fontWeight: 700 },
        min: 0,
        max: yMaxHeadroom(maxVal),
        axisLabel: {
          color: themeAxis(),
          fontSize: small ? 8 : 9,
          formatter: function (v) { return axisNum(v); },
        },
        splitLine: { lineStyle: { color: "#edf1f4" } },
      },
      series: [{
        name: "Horas Extras (h)",
        type: "bar",
        barMaxWidth: small ? 40 : 52,
        barCategoryGap: "32%",
        clip: false,
        cursor: "pointer",
        data: barData,
        label: barLabelTop(small),
        emphasis: barEmphasis(),
      }],
    }), { notMerge: true });
    bindBarPick(ch, rows, function (row) {
      return {
        dim: "actividad",
        value: String(row.actividad || "SIN DATO"),
        label: row.actividad || "SIN DATO",
      };
    });
  }

  function updateFundo(agg) {
    var ch = get("chart-fundo");
    if (!ch) return;
    var rows = (agg.fundos || []).slice().filter(function (r) {
      return Number(r.hrs || 0) > 0;
    });
    if (!rows.length) {
      ch.setOption(emptyOption("Sin distribución por fundo"), { notMerge: true });
      return;
    }
    fitVerticalChart("chart-fundo");
    var cats = rows.map(function (r) {
      return shortLabel(r.fundo || "SIN DATO", 14);
    });
    var maxVal = 0;
    rows.forEach(function (r) {
      var v = Number(r.hrs) || 0;
      if (v > maxVal) maxVal = v;
    });
    var small = narrow();
    var selFundo = String(selOf(lastFilters).fundo || "");
    var barData = rows.map(function (r, i) {
      var key = String(r.fundo || "SIN DATO");
      return {
        value: Number(r.hrs) || 0,
        tipHtml: tipHtmlLite({
          title: r.fundo || "SIN DATO",
          kind: "Fundo",
          hrs: r.hrs,
          personas: countPeople(r),
          imp: r.imp,
        }),
        itemStyle: barItemStyle(i, selFundo, key),
      };
    });
    ch.setOption(Object.assign(chartPerf(), {
      color: PALETTE,
      grid: verticalGrid(small, false),
      dataZoom: xZoom(cats.length),
      tooltip: Object.assign(tipBase(), { formatter: tipFromData }),
      xAxis: {
        type: "category",
        data: cats,
        axisTick: { alignWithLabel: true },
        axisLabel: xCatAxisLabel(small, cats.length),
        axisLine: { lineStyle: { color: "#d7dee6" } },
      },
      yAxis: {
        type: "value",
        name: "Horas Extras (h)",
        nameTextStyle: { color: themeInk(), fontSize: 11, fontWeight: 700 },
        min: 0,
        max: yMaxHeadroom(maxVal),
        axisLabel: {
          color: themeAxis(),
          fontSize: small ? 8 : 9,
          formatter: function (v) { return axisNum(v); },
        },
        splitLine: { lineStyle: { color: "#edf1f4" } },
      },
      series: [{
        name: "Total de horas",
        type: "bar",
        barMaxWidth: small ? 40 : 52,
        barCategoryGap: "32%",
        clip: false,
        cursor: "pointer",
        data: barData,
        label: barLabelTop(small),
        emphasis: barEmphasis(),
      }],
    }), { notMerge: true });
    bindBarPick(ch, rows, function (row) {
      return {
        dim: "fundo",
        value: String(row.fundo || "SIN DATO"),
        label: row.fundo || "SIN DATO",
      };
    });
  }

  var lastFilters = {};

  function update(agg, filters) {
    bind();
    if (!ready()) return;
    lastAgg = agg || lastAgg || {};
    if (filters) lastFilters = filters;
    var grain = evolGrain(lastFilters);
    setChartTitles(grain);
    try {
      updateEvolucion(lastAgg, lastFilters);
    } catch (e1) {
      try {
        var chErr = get("chart-hrs-area");
        if (chErr) chErr.setOption(emptyOption("No se pudo armar la evolución"), { notMerge: true });
      } catch (e1b) {}
    }
    try { updateFundo(lastAgg); } catch (e4) {}
    try { updatePersonas(lastAgg); } catch (e3) {}
    try { updateAreaHe(lastAgg); } catch (e2) {}
    /* Un solo resize al final (sin llamar resize en cada gráfico). */
    if (root.requestAnimationFrame) {
      root.requestAnimationFrame(function () { resize(); });
    } else {
      setTimeout(resize, 16);
    }
  }

  function resize() {
    Object.keys(charts).forEach(function (id) {
      var el = document.getElementById(id);
      if (el && el.clientHeight < 160) {
        el.style.minHeight = "300px";
        el.style.height = "300px";
      }
      if (charts[id] && !charts[id].isDisposed()) charts[id].resize();
    });
  }

  function dispose() {
    Object.keys(charts).forEach(function (id) {
      if (charts[id] && !charts[id].isDisposed()) charts[id].dispose();
    });
    charts = {};
  }

  QBE.charts = {
    update: update,
    resize: resize,
    dispose: dispose,
    get: get,
    download: downloadPng,
    bind: bind,
    setPickHandler: setPickHandler,
  };
})(typeof window !== "undefined" ? window : globalThis);

/* Filtros MES / SEMANA / FUNDO / ÁREA / DESDE / HASTA. El año se deduce de los datos. */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});

  function readSelect(id) {
    var el = document.getElementById(id);
    if (!el) return [];
    var val = String(el.value || "");
    if (!val || val === "*" || val === "todas" || val === "todos") return [];
    if (id === "f-area" || id === "f-fundo") return [val];
    var n = Number(val);
    return isFinite(n) && n ? [n] : [];
  }

  function readDate(id) {
    var el = document.getElementById(id);
    if (!el) return "";
    var v = String(el.value || "").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
  }

  function escAttr(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;");
  }

  function fillSelect(id, items, formatter, placeholder) {
    var el = document.getElementById(id);
    if (!el) return;
    var prev = el.value;
    var html = '<option value="*">' + placeholder + "</option>";
    (items || []).forEach(function (it) {
      var label = formatter(it);
      var title = label;
      var sub = "";
      if (label && typeof label === "object") {
        title = label.title || label.label || "";
        sub = label.sub || "";
      } else {
        var parts = String(label == null ? "" : label).split(/\n+/);
        title = String(parts[0] || "").trim();
        sub = parts.slice(1).join(" ").replace(/\s+/g, " ").trim();
      }
      html += '<option value="' + escAttr(it) + '"' +
        (sub ? ' data-sub="' + escAttr(sub) + '"' : "") +
        ">" + escAttr(title) + (sub ? "\n" + escAttr(sub) : "") + "</option>";
    });
    el.innerHTML = html;
    if (prev && Array.prototype.some.call(el.options, function (o) { return o.value === prev; })) {
      el.value = prev;
    } else {
      el.value = "*";
    }
    if (QBE.select && QBE.select.refresh) QBE.select.refresh(el);
  }

  function searchValue() {
    var a = document.getElementById("q-table");
    var b = document.getElementById("q-detalle");
    var c = document.getElementById("q");
    return String((a && a.value) || (b && b.value) || (c && c.value) || "").trim();
  }

  function current() {
    var mes = readSelect("f-mes");
    var hasMes = !!(mes && mes.length);
    var desde = hasMes ? readDate("f-desde") : "";
    var hasta = hasMes ? readDate("f-hasta") : "";
    if (desde && hasta && desde > hasta) {
      var swap = desde;
      desde = hasta;
      hasta = swap;
    }
    return {
      mes: mes,
      /* Cascada: sin mes no hay semana ni rango. */
      semana: hasMes ? readSelect("f-semana") : [],
      fundo: readSelect("f-fundo"),
      area: readSelect("f-area"),
      desde: desde,
      hasta: hasta,
      q: searchValue(),
    };
  }

  function render(options) {
    /* Cierra selects abiertos: al rellenar options no deben quedar menús flotando. */
    if (QBE.select && QBE.select.closeAll) QBE.select.closeAll();
    var P = QBE.parser;
    var meta = (options && options.semanaMeta) || {};
    fillSelect("f-mes", options.meses, function (m) { return P.mesNombre(m); }, "Todas");
    fillSelect("f-semana", options.semanas, function (s) {
      var m = meta[s];
      var title = "Semana " + String(s);
      if (m && m.desde && m.hasta && P.fechaCorta) {
        var a = P.fechaCorta(m.desde);
        var b = P.fechaCorta(m.hasta);
        if (a && b && a !== b) return { title: title, sub: a + " – " + b };
        if (a) return { title: title, sub: a };
      }
      return { title: title, sub: "" };
    }, "Todas");
    fillSelect("f-fundo", options.fundos, function (f) { return f; }, "Todos");
    fillSelect("f-area", options.areas, function (a) { return a; }, "Todas");
    if (QBE.select && QBE.select.enhance) {
      QBE.select.enhance(document.querySelector(".shared-filters") || document);
    }
  }

  function bind(onChange) {
    ["f-mes", "f-semana", "f-fundo", "f-area"].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("change", onChange);
    });
    ["f-desde", "f-hasta"].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("change", onChange);
      /* input con debounce: evita refrescos seguidos al tipear/elegir fecha. */
      el.addEventListener(
        "input",
        QBE.perf && QBE.perf.debounce
          ? QBE.perf.debounce(onChange, 120, "filter-date-" + id)
          : onChange
      );
    });
    ["q-table", "q-detalle"].forEach(function (id) {
      var q = document.getElementById(id);
      if (!q) return;
      q.addEventListener("input", QBE.perf.debounce(function () {
        ["q-table", "q-detalle", "q"].forEach(function (other) {
          var el = document.getElementById(other);
          if (el && el !== q) el.value = q.value;
        });
        onChange();
      }, 180, "search"));
    });
  }

  function clearDates() {
    ["f-desde", "f-hasta"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.value = "";
      if (QBE.datepicker && QBE.datepicker.clearBounds) QBE.datepicker.clearBounds(id);
      else if (QBE.datepicker && QBE.datepicker.refresh) QBE.datepicker.refresh(id);
    });
  }

  QBE.filters = {
    current: current,
    render: render,
    bind: bind,
    clearDates: clearDates,
  };
})(typeof window !== "undefined" ? window : globalThis);

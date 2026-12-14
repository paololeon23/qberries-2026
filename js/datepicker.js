/**
 * Calendario formal QBerries para Desde / Hasta.
 * Soporta min/max (p. ej. mes o semana del filtro) y abre en ese mes.
 */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var openPop = null;
  var MES = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
  ];
  var DOW = ["Do", "Lu", "Ma", "Mi", "Ju", "Vi", "Sa"];

  function pad(n) {
    n = Number(n) || 0;
    return n < 10 ? "0" + n : String(n);
  }
  function ymd(d) {
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function parseYmd(s) {
    var m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (isNaN(d.getTime())) return null;
    return d;
  }
  function fmtUi(s) {
    var d = parseYmd(s);
    if (!d) return "dd/mm/aaaa";
    return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear();
  }
  function inRange(val, min, max) {
    if (!val) return false;
    if (min && val < min) return false;
    if (max && val > max) return false;
    return true;
  }
  function monthStart(d) {
    return new Date(d.getFullYear(), d.getMonth(), 1);
  }
  function boundsOf(wrap) {
    var inp = wrap && wrap.querySelector("input[type='date']");
    var min = String((wrap && wrap._min) || (inp && inp.min) || "").slice(0, 10);
    var max = String((wrap && wrap._max) || (inp && inp.max) || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(min)) min = "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(max)) max = "";
    return { min: min, max: max };
  }
  function defaultView(wrap, inp) {
    var b = boundsOf(wrap);
    var selected = parseYmd(inp && inp.value);
    if (selected && inRange(ymd(selected), b.min, b.max)) {
      return monthStart(selected);
    }
    var focus = parseYmd(wrap._focus) || parseYmd(b.min) || parseYmd(b.max);
    if (focus) return monthStart(focus);
    return monthStart(new Date());
  }
  function canNav(wrap, step) {
    var b = boundsOf(wrap);
    if (!wrap._view) return true;
    var next = new Date(wrap._view.getFullYear(), wrap._view.getMonth() + step, 1);
    var nextEnd = ymd(new Date(next.getFullYear(), next.getMonth() + 1, 0));
    var nextStart = ymd(next);
    if (step < 0 && b.min && nextEnd < b.min) return false;
    if (step > 0 && b.max && nextStart > b.max) return false;
    return true;
  }

  function closeAll() {
    document.querySelectorAll(".qbe-date.is-open").forEach(function (w) {
      w.classList.remove("is-open");
      var pop = w.querySelector(".qbe-date-pop");
      var btn = w.querySelector(".qbe-date-btn");
      if (pop) pop.hidden = true;
      if (btn) btn.setAttribute("aria-expanded", "false");
    });
    openPop = null;
  }

  function syncBtn(wrap) {
    var inp = wrap.querySelector("input[type='date']");
    var label = wrap.querySelector(".qbe-date-label");
    if (!inp || !label) return;
    var v = String(inp.value || "");
    label.textContent = v ? fmtUi(v) : "dd/mm/aaaa";
    label.classList.toggle("is-empty", !v);
  }

  function paint(wrap) {
    var pop = wrap.querySelector(".qbe-date-pop");
    var inp = wrap.querySelector("input[type='date']");
    if (!pop || !inp) return;
    var b = boundsOf(wrap);
    var view = wrap._view || defaultView(wrap, inp);
    wrap._view = monthStart(view);
    if (b.min) {
      var minD = parseYmd(b.min);
      if (minD && wrap._view < monthStart(minD)) wrap._view = monthStart(minD);
    }
    if (b.max) {
      var maxD = parseYmd(b.max);
      if (maxD && wrap._view > monthStart(maxD)) wrap._view = monthStart(maxD);
    }
    var y = wrap._view.getFullYear();
    var m = wrap._view.getMonth();
    var selected = String(inp.value || "");
    var today = ymd(new Date());
    var todayOk = inRange(today, b.min, b.max);
    var prevOk = canNav(wrap, -1);
    var nextOk = canNav(wrap, 1);

    var title = MES[m] + " de " + y;
    var firstDow = new Date(y, m, 1).getDay();
    var daysIn = new Date(y, m + 1, 0).getDate();
    var prevDays = new Date(y, m, 0).getDate();

    var cells = "";
    var i;
    for (i = 0; i < firstDow; i += 1) {
      var pd = prevDays - firstDow + i + 1;
      var pm = m === 0 ? 11 : m - 1;
      var py = m === 0 ? y - 1 : y;
      cells += dayBtn(py, pm, pd, true, selected, today, b);
    }
    for (i = 1; i <= daysIn; i += 1) {
      cells += dayBtn(y, m, i, false, selected, today, b);
    }
    var filled = firstDow + daysIn;
    var extra = filled % 7 === 0 ? 0 : 7 - (filled % 7);
    for (i = 1; i <= extra; i += 1) {
      var nm = m === 11 ? 0 : m + 1;
      var ny = m === 11 ? y + 1 : y;
      cells += dayBtn(ny, nm, i, true, selected, today, b);
    }

    pop.innerHTML =
      '<div class="qbe-date-head">' +
        '<button type="button" class="qbe-date-nav" data-nav="-1" aria-label="Mes anterior"' +
          (prevOk ? "" : " disabled") + ">‹</button>" +
        '<div class="qbe-date-title">' + title + "</div>" +
        '<button type="button" class="qbe-date-nav" data-nav="1" aria-label="Mes siguiente"' +
          (nextOk ? "" : " disabled") + ">›</button>" +
      "</div>" +
      '<div class="qbe-date-weekdays">' +
        DOW.map(function (d) { return "<span>" + d + "</span>"; }).join("") +
      "</div>" +
      '<div class="qbe-date-grid" role="grid">' + cells + "</div>" +
      '<div class="qbe-date-foot">' +
        '<button type="button" class="qbe-date-link" data-act="clear">Borrar</button>' +
        '<button type="button" class="qbe-date-link" data-act="today"' +
          (todayOk ? "" : " disabled") + ">Hoy</button>" +
      "</div>";
    syncBtn(wrap);
  }

  function dayBtn(y, m, day, out, selected, today, b) {
    var val = y + "-" + pad(m + 1) + "-" + pad(day);
    var disabled = !inRange(val, b.min, b.max);
    var cls = "qbe-date-day";
    if (out) cls += " is-out";
    if (disabled) cls += " is-disabled";
    if (val === selected) cls += " is-on";
    if (val === today && !disabled) cls += " is-today";
    return '<button type="button" class="' + cls + '" data-ymd="' + val + '"' +
      (disabled ? " disabled" : "") +
      ' role="gridcell">' + day + "</button>";
  }

  function setValue(wrap, value, fire) {
    var inp = wrap.querySelector("input[type='date']");
    if (!inp) return;
    var b = boundsOf(wrap);
    var next = value || "";
    if (next && (b.min || b.max) && !inRange(next, b.min, b.max)) next = "";
    inp.value = next;
    syncBtn(wrap);
    if (fire) {
      try {
        inp.dispatchEvent(new Event("change", { bubbles: true }));
        inp.dispatchEvent(new Event("input", { bubbles: true }));
      } catch (err) {
        var ev = document.createEvent("HTMLEvents");
        ev.initEvent("change", true, false);
        inp.dispatchEvent(ev);
      }
    }
  }

  function applyBounds(wrap, opts) {
    opts = opts || {};
    var inp = wrap.querySelector("input[type='date']");
    if (!inp) return;
    var min = String(opts.min || "").slice(0, 10);
    var max = String(opts.max || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(min)) min = "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(max)) max = "";
    if (min && max && min > max) {
      var swap = min;
      min = max;
      max = swap;
    }
    wrap._min = min;
    wrap._max = max;
    wrap._focus = String(opts.focus || min || max || "").slice(0, 10);
    if (min) inp.min = min; else inp.removeAttribute("min");
    if (max) inp.max = max; else inp.removeAttribute("max");
    var cur = String(inp.value || "");
    if (cur && !inRange(cur, min, max)) {
      inp.value = "";
      syncBtn(wrap);
    }
    wrap._view = defaultView(wrap, inp);
    if (wrap.classList.contains("is-open")) paint(wrap);
    else syncBtn(wrap);
  }

  function wrapInput(inp) {
    if (!inp || inp.closest(".qbe-date")) return inp.closest(".qbe-date");
    var wrap = document.createElement("div");
    wrap.className = "qbe-date";
    wrap.setAttribute("data-qbe-date", inp.id || "");
    inp.parentNode.insertBefore(wrap, inp);
    wrap.appendChild(inp);
    inp.classList.add("qbe-date-native");
    inp.tabIndex = -1;
    inp.setAttribute("aria-hidden", "true");

    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "qbe-date-btn";
    btn.setAttribute("aria-haspopup", "dialog");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML =
      '<span class="qbe-date-label is-empty">dd/mm/aaaa</span>' +
      '<span class="qbe-date-ico" aria-hidden="true"></span>';
    wrap.appendChild(btn);

    var pop = document.createElement("div");
    pop.className = "qbe-date-pop";
    pop.hidden = true;
    wrap.appendChild(pop);

    btn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (btn.disabled || inp.disabled || wrap.classList.contains("is-locked")) return;
      var was = wrap.classList.contains("is-open");
      closeAll();
      /* Cerrar selects abiertos para que no tapen ni coman los clics del calendario. */
      if (QBE.select && QBE.select.closeAll) QBE.select.closeAll();
      if (was) return;
      wrap._view = defaultView(wrap, inp);
      paint(wrap);
      wrap.classList.add("is-open");
      pop.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      openPop = wrap;
    });

    pop.addEventListener("click", function (e) {
      e.stopPropagation();
      var t = e.target && e.target.closest ? e.target.closest("[data-ymd], [data-nav], [data-act]") : null;
      if (!t || t.disabled) return;
      if (t.getAttribute("data-nav")) {
        var step = Number(t.getAttribute("data-nav")) || 0;
        if (!canNav(wrap, step)) return;
        wrap._view = new Date(wrap._view.getFullYear(), wrap._view.getMonth() + step, 1);
        paint(wrap);
        return;
      }
      if (t.getAttribute("data-act") === "clear") {
        setValue(wrap, "", true);
        closeAll();
        return;
      }
      if (t.getAttribute("data-act") === "today") {
        var today = ymd(new Date());
        var bb = boundsOf(wrap);
        if (!inRange(today, bb.min, bb.max)) return;
        setValue(wrap, today, true);
        closeAll();
        return;
      }
      var ymdVal = t.getAttribute("data-ymd");
      if (ymdVal) {
        var b2 = boundsOf(wrap);
        if (!inRange(ymdVal, b2.min, b2.max)) return;
        setValue(wrap, ymdVal, true);
        closeAll();
      }
    });

    inp.addEventListener("change", function () { syncBtn(wrap); });
    paint(wrap);
    pop.hidden = true;
    wrap.classList.remove("is-open");
    return wrap;
  }

  function enhance(scope) {
    (scope || document).querySelectorAll("input[type='date']").forEach(function (inp) {
      if (inp.closest(".qbe-date")) {
        syncBtn(inp.closest(".qbe-date"));
        return;
      }
      wrapInput(inp);
    });
  }

  function refresh(id) {
    var inp = typeof id === "string" ? document.getElementById(id) : id;
    if (!inp) return;
    var wrap = inp.closest(".qbe-date") || wrapInput(inp);
    if (wrap) syncBtn(wrap);
  }

  function setBounds(id, opts) {
    var inp = typeof id === "string" ? document.getElementById(id) : id;
    if (!inp) return;
    var wrap = inp.closest(".qbe-date") || wrapInput(inp);
    if (wrap) applyBounds(wrap, opts || {});
  }

  function clearBounds(id) {
    setBounds(id, { min: "", max: "", focus: "" });
  }

  function setLocked(id, locked, tip) {
    var inp = typeof id === "string" ? document.getElementById(id) : id;
    if (!inp) return;
    var on = !!locked;
    inp.disabled = on;
    var wrap = inp.closest(".qbe-date") || wrapInput(inp);
    if (!wrap) return;
    wrap.classList.toggle("is-locked", on);
    var btn = wrap.querySelector(".qbe-date-btn");
    if (btn) {
      btn.disabled = on;
      btn.title = on ? (tip || "Seleccione un mes primero") : "";
      btn.setAttribute("aria-disabled", on ? "true" : "false");
    }
    if (on) {
      if (inp.value) inp.value = "";
      clearBounds(inp);
      closeAll();
    }
    syncBtn(wrap);
  }

  function bind() {
    if (bind.ok) return;
    bind.ok = true;
    document.addEventListener("click", function () { closeAll(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeAll();
    });
    enhance(document);
  }

  QBE.datepicker = {
    enhance: enhance,
    refresh: refresh,
    setBounds: setBounds,
    clearBounds: clearBounds,
    setLocked: setLocked,
    bind: bind,
    closeAll: closeAll,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})(typeof window !== "undefined" ? window : globalThis);

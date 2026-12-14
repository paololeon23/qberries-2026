/**
 * Modal formal QBerries.
 * confirm({ title, message, confirmLabel, danger, html, wide }) → Promise<boolean>
 * detail({ title, message, html, closeLabel, wide }) → Promise
 * Tablas con [data-modal-pager] reciben paginación automática al abrir.
 */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var pending = null;
  var mode = "confirm";
  var pagerCleanups = [];

  function $(id) { return document.getElementById(id); }

  function clearPagers() {
    pagerCleanups.forEach(function (fn) {
      try { fn(); } catch (err) {}
    });
    pagerCleanups = [];
  }

  function close(result) {
    clearPagers();
    var overlay = $("qbe-modal");
    if (overlay) {
      overlay.hidden = true;
      overlay.setAttribute("aria-hidden", "true");
      overlay.classList.remove("is-detail", "is-wide", "is-form");
    }
    var panelClose = overlay && overlay.querySelector(".qbe-modal-panel");
    if (panelClose) panelClose.classList.remove("is-detail", "is-wide", "is-form");
    document.documentElement.classList.remove("modal-open");
    var resolve = pending;
    pending = null;
    mode = "confirm";
    if (resolve) resolve(!!result);
  }

  function bindTablePagers(root) {
    if (!root) return;
    clearPagers();
    var blocks = root.querySelectorAll("[data-modal-pager]");
    Array.prototype.forEach.call(blocks, function (block) {
      var tbody = block.querySelector("tbody");
      var pager = block.querySelector(".qbe-modal-pager");
      if (!tbody || !pager) return;
      var size = Math.max(3, Number(block.getAttribute("data-page-size")) || 8);
      var rows = Array.prototype.slice.call(tbody.querySelectorAll("tr"));
      var page = 1;
      var pages = Math.max(1, Math.ceil(rows.length / size) || 1);

      function paint() {
        if (page > pages) page = pages;
        if (page < 1) page = 1;
        var from = (page - 1) * size;
        var to = from + size;
        rows.forEach(function (tr, i) {
          tr.hidden = i < from || i >= to;
        });
        if (!rows.length) {
          pager.innerHTML = "";
          pager.hidden = true;
          return;
        }
        pager.hidden = pages <= 1;
        pager.innerHTML =
          '<button type="button" class="ghost-btn qbe-modal-pg" data-pg="-1" ' +
            (page <= 1 ? "disabled" : "") + ">‹</button>" +
          '<span class="qbe-modal-pg-meta">Página ' + page + " de " + pages +
            " · " + rows.length.toLocaleString("es-PE") + " filas</span>" +
          '<button type="button" class="ghost-btn qbe-modal-pg" data-pg="1" ' +
            (page >= pages ? "disabled" : "") + ">›</button>";
      }

      function onClick(e) {
        var btn = e.target && e.target.closest ? e.target.closest("[data-pg]") : null;
        if (!btn || btn.disabled) return;
        var delta = Number(btn.getAttribute("data-pg")) || 0;
        page += delta;
        paint();
      }

      pager.addEventListener("click", onClick);
      pagerCleanups.push(function () {
        pager.removeEventListener("click", onClick);
      });
      paint();
    });
  }

  function open(opts) {
    opts = opts || {};
    var overlay = $("qbe-modal");
    if (!overlay) return Promise.resolve(false);
    if (pending) close(false);

    mode = opts.mode === "detail" ? "detail" : "confirm";
    var title = $("qbe-modal-title");
    var msg = $("qbe-modal-message");
    var body = $("qbe-modal-body");
    var ok = $("qbe-modal-ok");
    var cancel = $("qbe-modal-cancel");
    var icon = $("qbe-modal-icon");
    var panel = overlay.querySelector(".qbe-modal-panel");
    var wide = !!opts.wide || mode === "detail";
    var isForm = !!(opts.html && /remun-modal-form|qbe-form/.test(opts.html));

    if (panel) {
      panel.classList.toggle("is-detail", mode === "detail");
      panel.classList.toggle("is-wide", wide);
      panel.classList.toggle("is-form", isForm);
    }
    overlay.classList.toggle("is-detail", mode === "detail");
    overlay.classList.toggle("is-wide", wide);
    overlay.classList.toggle("is-form", isForm);

    if (title) {
      title.textContent = opts.title || (mode === "detail" ? "Detalle" : "Confirmar");
    }

    if (mode === "detail") {
      if (msg) {
        msg.textContent = opts.message || "";
        msg.hidden = !opts.message;
      }
      if (body) {
        body.innerHTML = opts.html || "";
        body.hidden = !opts.html;
      }
      if (cancel) cancel.hidden = true;
      if (ok) {
        ok.textContent = opts.closeLabel || "Cerrar";
        ok.className = "tool-btn";
        ok.hidden = false;
      }
      if (icon) {
        icon.className = "qbe-modal-icon is-info";
        icon.hidden = false;
        icon.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
          '<circle cx="12" cy="12" r="8.2"/>' +
          '<path d="M12 10.2v5.2M12 8h.01"/>' +
          "</svg>";
      }
    } else {
      if (msg) {
        if (opts.message) {
          msg.hidden = false;
          msg.textContent = opts.message;
        } else if (opts.html) {
          msg.hidden = true;
          msg.textContent = "";
        } else {
          msg.hidden = false;
          msg.textContent = "¿Desea continuar?";
        }
      }
      if (body) {
        body.innerHTML = opts.html || "";
        body.hidden = !opts.html;
      }
      if (cancel) {
        cancel.hidden = false;
        cancel.textContent = opts.cancelLabel || "Cancelar";
      }
      if (ok) {
        ok.hidden = false;
        ok.textContent = opts.confirmLabel || "Confirmar";
        ok.className = "tool-btn" + (opts.danger ? " is-danger-solid" : "");
      }
      if (icon) {
        icon.hidden = false;
        icon.className = "qbe-modal-icon" + (opts.danger ? " is-danger" : "");
        icon.innerHTML = opts.danger
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.2"/><path d="M12 8v4.5M12 15.8h.01"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.2"/><path d="M8.8 12.2 11 14.4l4.4-4.8"/></svg>';
      }
    }

    overlay.hidden = false;
    overlay.setAttribute("aria-hidden", "false");
    document.documentElement.classList.add("modal-open");

    if (body && !body.hidden) bindTablePagers(body);

    setTimeout(function () {
      if (ok) ok.focus();
    }, 30);

    return new Promise(function (resolve) {
      pending = resolve;
    });
  }

  function bind() {
    var overlay = $("qbe-modal");
    if (!overlay || overlay.getAttribute("data-bound")) return;
    overlay.setAttribute("data-bound", "1");
    var ok = $("qbe-modal-ok");
    var cancel = $("qbe-modal-cancel");
    var panel = overlay.querySelector(".qbe-modal-panel");
    if (ok) ok.addEventListener("click", function () { close(true); });
    if (cancel) cancel.addEventListener("click", function () { close(false); });
    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) close(false);
    });
    if (panel) panel.addEventListener("click", function (e) { e.stopPropagation(); });
    document.addEventListener("keydown", function (e) {
      if (overlay.hidden) return;
      if (e.key === "Escape") {
        e.preventDefault();
        close(false);
      }
    });
  }

  QBE.modal = {
    confirm: function (opts) {
      bind();
      opts = opts || {};
      opts.mode = "confirm";
      return open(opts);
    },
    detail: function (opts) {
      bind();
      opts = opts || {};
      opts.mode = "detail";
      return open(opts);
    },
    close: function () { close(false); },
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})(typeof window !== "undefined" ? window : globalThis);

/**
 * Select personalizado QBerries.
 * Menú SIEMPRE dentro del wrap (sin portal a body) para que no quede flotando.
 * Al scroll / resize / re-render se cierra.
 */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var openWrap = null;

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function menuOf(wrap) {
    if (!wrap) return null;
    if (wrap._qbeMenu && wrap._qbeMenu.isConnected) return wrap._qbeMenu;
    var m = wrap.querySelector(".qbe-select-menu");
    if (m) {
      wrap._qbeMenu = m;
      return m;
    }
    /* Menú huérfano en body (versión vieja): recuperarlo. */
    var id = wrap.getAttribute("data-qbe-select") || "";
    if (id) {
      var orphan = document.body.querySelector('.qbe-select-menu[data-owner="' + id + '"]');
      if (orphan) {
        wrap.appendChild(orphan);
        wrap._qbeMenu = orphan;
        return orphan;
      }
    }
    return null;
  }

  function resetMenuStyle(menu) {
    if (!menu) return;
    menu.hidden = true;
    menu.style.position = "";
    menu.style.top = "";
    menu.style.left = "";
    menu.style.right = "";
    menu.style.bottom = "";
    menu.style.width = "";
    menu.style.maxHeight = "";
    menu.style.zIndex = "";
  }

  function closeAll() {
    document.querySelectorAll(".qbe-select.is-open").forEach(function (w) {
      w.classList.remove("is-open");
      var menu = menuOf(w);
      var btn = w.querySelector(".qbe-select-btn");
      if (menu) {
        if (menu.parentNode !== w) w.appendChild(menu);
        resetMenuStyle(menu);
      }
      if (btn) btn.setAttribute("aria-expanded", "false");
    });
    /* Limpia cualquier menú suelto en body (bug anterior). */
    document.querySelectorAll("body > .qbe-select-menu").forEach(function (m) {
      resetMenuStyle(m);
      var ownerId = m.getAttribute("data-owner") || "";
      var wrap = ownerId
        ? document.querySelector('.qbe-select[data-qbe-select="' + ownerId + '"]')
        : null;
      if (wrap) wrap.appendChild(m);
      else if (m.parentNode) m.parentNode.removeChild(m);
    });
    openWrap = null;
  }

  function placeMenu(wrap) {
    var menu = menuOf(wrap);
    var btn = wrap.querySelector(".qbe-select-btn");
    if (!menu || !btn) return;
    /* Siempre dentro del wrap: al scrollear el panel se mueve con el select. */
    if (menu.parentNode !== wrap) wrap.appendChild(menu);
    menu.style.position = "absolute";
    menu.style.left = "0";
    menu.style.right = "0";
    menu.style.width = "100%";
    menu.style.zIndex = "5000";
    var rect = btn.getBoundingClientRect();
    var spaceBelow = window.innerHeight - rect.bottom - 12;
    var spaceAbove = rect.top - 12;
    var maxH = Math.min(240, Math.max(120, spaceBelow > 140 ? spaceBelow : spaceAbove));
    var openUp = spaceBelow < 140 && spaceAbove > spaceBelow;
    menu.style.maxHeight = maxH + "px";
    if (openUp) {
      menu.style.top = "auto";
      menu.style.bottom = "calc(100% + 6px)";
    } else {
      menu.style.bottom = "auto";
      menu.style.top = "calc(100% + 6px)";
    }
  }

  function labelParts(opt) {
    if (!opt) return { title: "Seleccione", sub: "" };
    var sub = String(opt.getAttribute("data-sub") || "").trim();
    var text = String(opt.textContent || "");
    var parts = text.split(/\n+/);
    var title = String(parts[0] || "").trim();
    if (!sub) sub = parts.slice(1).join(" ").replace(/\s+/g, " ").trim();
    return { title: title || "Seleccione", sub: sub };
  }

  function optionHtml(title, sub) {
    var html = '<span class="qbe-select-main">' + esc(title) + "</span>";
    if (sub) html += '<span class="qbe-select-sub">' + esc(sub) + "</span>";
    return html;
  }

  function syncButton(wrap) {
    var sel = wrap.querySelector("select");
    var btn = wrap.querySelector(".qbe-select-btn");
    var label = wrap.querySelector(".qbe-select-label");
    if (!sel || !btn || !label) return;
    var parts = labelParts(sel.options[sel.selectedIndex]);
    label.textContent = parts.title;
    label.title = parts.sub ? parts.title + " · " + parts.sub : parts.title;
  }

  function paintMenu(wrap) {
    var sel = wrap.querySelector("select");
    var menu = menuOf(wrap);
    if (!sel || !menu) return;
    if (menu.parentNode !== wrap) wrap.appendChild(menu);
    var html = "";
    var i;
    for (i = 0; i < sel.options.length; i += 1) {
      var o = sel.options[i];
      var parts = labelParts(o);
      var on = o.selected ? " is-on" : "";
      var dual = parts.sub ? " is-dual" : "";
      html += '<button type="button" class="qbe-select-option' + on + dual + '" role="option" data-value="' +
        esc(o.value) + '" aria-selected="' + (o.selected ? "true" : "false") + '">' +
        optionHtml(parts.title, parts.sub) + "</button>";
    }
    menu.innerHTML = html || '<div class="qbe-select-empty">Sin opciones</div>';
    syncButton(wrap);
  }

  function wrapSelect(sel) {
    if (!sel || sel.closest(".qbe-select")) return sel.closest(".qbe-select");
    var wrap = document.createElement("div");
    wrap.className = "qbe-select";
    wrap.setAttribute("data-qbe-select", sel.id || "");
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.classList.add("qbe-select-native");
    sel.tabIndex = -1;
    sel.setAttribute("aria-hidden", "true");

    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "qbe-select-btn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = '<span class="qbe-select-label"></span><span class="qbe-select-caret" aria-hidden="true"></span>';
    wrap.appendChild(btn);

    var menu = document.createElement("div");
    menu.className = "qbe-select-menu";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("data-owner", sel.id || "");
    menu.hidden = true;
    wrap.appendChild(menu);
    wrap._qbeMenu = menu;

    btn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (btn.disabled || sel.disabled || wrap.classList.contains("is-locked")) return;
      var open = wrap.classList.contains("is-open");
      closeAll();
      if (!open) {
        paintMenu(wrap);
        wrap.classList.add("is-open");
        menu.hidden = false;
        placeMenu(wrap);
        btn.setAttribute("aria-expanded", "true");
        openWrap = wrap;
      }
    });

    menu.addEventListener("click", function (e) {
      var opt = e.target && e.target.closest ? e.target.closest(".qbe-select-option") : null;
      if (!opt) return;
      e.preventDefault();
      e.stopPropagation();
      sel.value = opt.getAttribute("data-value");
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      paintMenu(wrap);
      closeAll();
    });

    sel.addEventListener("change", function () {
      syncButton(wrap);
    });

    paintMenu(wrap);
    return wrap;
  }

  function enhance(rootEl) {
    closeAll();
    var scope = rootEl || document;
    scope.querySelectorAll("select").forEach(function (sel) {
      if (sel.closest(".qbe-select")) {
        paintMenu(sel.closest(".qbe-select"));
        return;
      }
      wrapSelect(sel);
    });
  }

  function refresh(id) {
    var sel = typeof id === "string" ? document.getElementById(id) : id;
    if (!sel) return;
    var wrap = sel.closest(".qbe-select") || wrapSelect(sel);
    if (wrap) {
      if (wrap.classList.contains("is-open")) closeAll();
      paintMenu(wrap);
    }
  }

  function setLocked(id, locked, tip) {
    var sel = typeof id === "string" ? document.getElementById(id) : id;
    if (!sel) return;
    var on = !!locked;
    sel.disabled = on;
    var wrap = sel.closest(".qbe-select") || wrapSelect(sel);
    if (!wrap) return;
    wrap.classList.toggle("is-locked", on);
    var btn = wrap.querySelector(".qbe-select-btn");
    if (btn) {
      btn.disabled = on;
      btn.title = on ? (tip || "Seleccione un mes primero") : "";
      btn.setAttribute("aria-disabled", on ? "true" : "false");
    }
    if (on) closeAll();
    paintMenu(wrap);
  }

  function onScrollClose(e) {
    if (!openWrap) return;
    /* No cerrar si el scroll es dentro del propio menú. */
    var menu = menuOf(openWrap);
    if (menu && e && e.target && menu.contains(e.target)) return;
    closeAll();
  }

  function bind() {
    if (bind.ok) return;
    bind.ok = true;
    document.addEventListener("click", function () { closeAll(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeAll();
    });
    /* Cualquier scroll (ventana o panel interno) cierra el menú. */
    document.addEventListener("scroll", onScrollClose, true);
    window.addEventListener("resize", function () { if (openWrap) closeAll(); });
    enhance(document);
    /* Limpia menús huérfanos de sesiones anteriores. */
    closeAll();
  }

  QBE.select = {
    enhance: enhance,
    refresh: refresh,
    setLocked: setLocked,
    bind: bind,
    closeAll: closeAll,
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})(typeof window !== "undefined" ? window : globalThis);

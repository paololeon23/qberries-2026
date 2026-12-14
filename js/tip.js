/* Tooltips formales: reemplaza el title nativo del navegador. */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var bubble = null;
  var hideT = null;
  var active = null;

  function ensure() {
    if (bubble && bubble.isConnected) return bubble;
    bubble = document.createElement("div");
    bubble.id = "qbe-tip";
    bubble.className = "qbe-tip";
    bubble.setAttribute("role", "tooltip");
    bubble.hidden = true;
    document.body.appendChild(bubble);
    return bubble;
  }

  function textOf(el) {
    if (!el || el.nodeType !== 1) return "";
    return String(el.getAttribute("data-tip") || el.getAttribute("title") || "").trim();
  }

  function upgrade(el) {
    if (!el || el.nodeType !== 1) return;
    if (el.getAttribute("data-tip")) {
      if (el.hasAttribute("title")) el.removeAttribute("title");
      return;
    }
    var t = el.getAttribute("title");
    if (!t) return;
    el.setAttribute("data-tip", t);
    el.removeAttribute("title");
  }

  function place(el, tip) {
    var r = el.getBoundingClientRect();
    var pad = 10;
    var gap = 8;
    tip.hidden = false;
    tip.style.left = "0px";
    tip.style.top = "0px";
    tip.classList.remove("is-below");
    var tw = tip.offsetWidth;
    var th = tip.offsetHeight;
    var left = r.left + r.width / 2 - tw / 2;
    var top = r.top - th - gap;
    if (top < pad) {
      top = r.bottom + gap;
      tip.classList.add("is-below");
    }
    if (left < pad) left = pad;
    if (left + tw > window.innerWidth - pad) left = Math.max(pad, window.innerWidth - tw - pad);
    tip.style.left = Math.round(left) + "px";
    tip.style.top = Math.round(top) + "px";
  }

  function show(el) {
    var txt = textOf(el);
    if (!txt) return;
    upgrade(el);
    var tip = ensure();
    clearTimeout(hideT);
    active = el;
    tip.textContent = txt;
    tip.classList.add("is-on");
    place(el, tip);
  }

  function hide() {
    clearTimeout(hideT);
    hideT = setTimeout(function () {
      active = null;
      if (!bubble) return;
      bubble.classList.remove("is-on", "is-below");
      bubble.hidden = true;
      bubble.textContent = "";
    }, 60);
  }

  function closestTip(node) {
    var el = node;
    while (el && el.nodeType === 1) {
      if (el.hasAttribute("data-tip") || el.hasAttribute("title")) return el;
      el = el.parentElement;
    }
    return null;
  }

  function onOver(e) {
    var el = closestTip(e.target);
    if (!el) {
      if (active) hide();
      return;
    }
    if (el === active) return;
    show(el);
  }

  function onOut(e) {
    var to = e.relatedTarget;
    if (active && to && active.contains(to)) return;
    if (active && to && closestTip(to) === active) return;
    hide();
  }

  function onMove() {
    if (!active || !bubble || bubble.hidden) return;
    place(active, bubble);
  }

  function scan(root) {
    var scope = root && root.querySelectorAll ? root : document;
    var list = scope.querySelectorAll ? scope.querySelectorAll("[title]") : [];
    var i;
    for (i = 0; i < list.length; i += 1) upgrade(list[i]);
  }

  function boot() {
    if (boot.done) return;
    boot.done = true;
    ensure();
    scan(document);
    document.addEventListener("mouseover", onOver, true);
    document.addEventListener("mouseout", onOut, true);
    document.addEventListener("focusin", function (e) {
      var el = closestTip(e.target);
      if (el) show(el);
    }, true);
    document.addEventListener("focusout", hide, true);
    document.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", hide);
    if (typeof MutationObserver !== "undefined") {
      var mo = new MutationObserver(function (muts) {
        var i, j, n, nodes;
        for (i = 0; i < muts.length; i += 1) {
          nodes = muts[i].addedNodes;
          for (j = 0; j < nodes.length; j += 1) {
            n = nodes[j];
            if (n.nodeType !== 1) continue;
            upgrade(n);
            if (n.querySelectorAll) scan(n);
          }
        }
      });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  QBE.tip = { boot: boot, scan: scan, upgrade: upgrade };
})(typeof window !== "undefined" ? window : globalThis);

/* Sidebar, menú, cuenta y rutas de la plantilla. */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var booted = false;

  function $(id) { return document.getElementById(id); }
  function toast(msg, bad) {
    var el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.className = "toast" + (bad ? " is-bad" : "");
    el.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { el.hidden = true; }, 2800);
  }
  function closeMenu() {
    var side = $("sidebar");
    var back = $("backdrop");
    if (side) side.classList.remove("open");
    if (back) back.classList.remove("show");
  }
  function paintUser() {
    var s = QBE.auth.session() || {};
    var name = s.nombre || s.usuario || "Administrador";
    ["hello-name", "side-account-name"].forEach(function (id) {
      var el = $(id);
      if (el) el.textContent = name;
    });
  }
  function route() {
    var h = String(location.hash || "#/dashboard");
    document.querySelectorAll(".nav a").forEach(function (a) {
      a.classList.toggle("on", a.getAttribute("href") === h || (h === "#/dashboard" && a.getAttribute("href") === "#/dashboard"));
    });
    document.querySelectorAll(".page").forEach(function (p) {
      var id = "#/" + p.getAttribute("data-page");
      p.classList.toggle("on", id === h || (h === "#/dashboard" && p.getAttribute("data-page") === "dashboard"));
    });
    var page = String(h.replace(/^#\/?/, "") || "dashboard");
    var bar = $("shared-filters");
    if (bar) {
      var allow = String(bar.getAttribute("data-filters-for") || "dashboard detalle").split(/\s+/);
      var show = allow.indexOf(page) >= 0;
      bar.classList.toggle("on", show);
      bar.classList.toggle("is-detalle", page === "detalle");
      bar.hidden = !show;
      var home = $("filters-home");
      var detalleSlot = $("detalle-filters-slot");
      var kpis = $("dash-kpis");
      if (show && page === "detalle" && detalleSlot) {
        if (bar.parentNode !== detalleSlot) detalleSlot.appendChild(bar);
      } else if (home) {
        if (bar.parentNode !== home) home.appendChild(bar);
      }
      if (kpis) kpis.hidden = page !== "dashboard";
    }
    closeMenu();
    if (h === "#/movimientos" && QBE.audit) {
      QBE.audit.bind();
      QBE.audit.render();
    }
    if (QBE.audit && route.last && route.last !== h) {
      var names = {
        "#/dashboard": "Dashboard",
        "#/detalle": "Detalle HE",
        "#/sueldos": "Área y sueldos",
        "#/planilla": "Cargar planilla",
        "#/movimientos": "Movimientos",
      };
      QBE.audit.add("Página", names[h] || h);
    }
    route.last = h;
    if (h === "#/sueldos" && QBE.app && QBE.app.paintSueldos) QBE.app.paintSueldos();
    if (h === "#/dashboard" && QBE.charts && QBE.charts.resize) {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          try { QBE.charts.resize(); } catch (err) {}
        });
      });
    }
  }
  function bind() {
    if ($("menu")) $("menu").addEventListener("click", function () {
      $("sidebar").classList.toggle("open");
      $("backdrop").classList.toggle("show");
    });
    if ($("backdrop")) $("backdrop").addEventListener("click", closeMenu);
    var accountBtn = $("side-account-btn");
    var accountMenu = $("side-account-menu");
    function closeAccount() {
      if (accountBtn) accountBtn.setAttribute("aria-expanded", "false");
      if (accountMenu) accountMenu.hidden = true;
    }
    if (accountBtn && accountMenu) {
      accountBtn.addEventListener("click", function () {
        var open = accountBtn.getAttribute("aria-expanded") === "true";
        accountBtn.setAttribute("aria-expanded", open ? "false" : "true");
        accountMenu.hidden = open;
      });
      document.addEventListener("click", function (e) {
        var foot = document.querySelector(".side-foot");
        if (foot && !foot.contains(e.target)) closeAccount();
      });
    }
    function closeHello() { closeAccount(); }
    if ($("menu-refresh")) $("menu-refresh").addEventListener("click", function () {
      closeHello();
      var ask = QBE.modal && QBE.modal.confirm
        ? QBE.modal.confirm({
            title: "Actualizar app",
            message: "Se actualizará la información mostrada en el panel.",
            confirmLabel: "Actualizar",
          })
        : Promise.resolve(true);
      ask.then(function (ok) {
        if (!ok) return;
        if (QBE.app && QBE.app.reload) QBE.app.reload();
        else toast("Vista actualizada");
      });
    });
    if ($("menu-planilla")) $("menu-planilla").addEventListener("click", function () {
      closeHello();
      location.hash = "#/planilla";
    });
    if ($("menu-ajustes")) $("menu-ajustes").addEventListener("click", function () {
      closeHello();
      location.hash = "#/movimientos";
      toast("Ajustes · movimientos del sistema");
    });
    if ($("logout-btn")) $("logout-btn").addEventListener("click", function () {
      closeHello();
      var ask = QBE.modal && QBE.modal.confirm
        ? QBE.modal.confirm({
            title: "Cerrar sesión",
            message: "Se cerrará la sesión del administrador en este equipo.",
            confirmLabel: "Cerrar sesión",
            danger: true,
          })
        : Promise.resolve(window.confirm("¿Cerrar sesión?"));
      ask.then(function (ok) {
        if (!ok) return;
        QBE.auth.logout();
        location.hash = "#/dashboard";
        location.reload();
      });
    });
    if ($("refresh-btn")) $("refresh-btn").addEventListener("click", function () {
      var ask = QBE.modal && QBE.modal.confirm
        ? QBE.modal.confirm({
            title: "Actualizar vista",
            message: "Se actualizarán los datos mostrados en el panel.",
            confirmLabel: "Actualizar",
          })
        : Promise.resolve(true);
      ask.then(function (ok) {
        if (!ok) return;
        if (QBE.app && QBE.app.reload) QBE.app.reload();
      });
    });
    var topQ = $("q");
    if (topQ) {
      topQ.addEventListener("input", QBE.perf.debounce(function () {
        ["q-table", "q-detalle"].forEach(function (id) {
          var el = $(id);
          if (el) el.value = topQ.value;
        });
        if (QBE.app && QBE.app.onFilter) QBE.app.onFilter();
      }, 180, "topq"));
    }
    window.addEventListener("hashchange", route);
  }
  function afterLogin() {
    paintUser();
    if (!booted && QBE.app && QBE.app.boot) {
      booted = true;
      QBE.app.boot();
    }
    if (!location.hash) location.hash = "#/dashboard";
    route();
    toast("Bienvenido a QBerries");
  }
  function start() {
    bind();
    if (QBE.auth.require()) afterLogin();
  }

  QBE.shell = { start: start, afterLogin: afterLogin, toast: toast, route: route };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})(typeof window !== "undefined" ? window : globalThis);

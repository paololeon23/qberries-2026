/* Registro de movimientos del sistema. Se guarda solo en este equipo. */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var KEY = "qbe.he.audit";
  var MAX = 400;
  var SIZE = 15;
  var page = 1;

  function userName() {
    var s = QBE.auth && QBE.auth.session && QBE.auth.session();
    return (s && (s.nombre || s.usuario)) || "Administrador";
  }
  function nowLabel() {
    try {
      return new Date().toLocaleString("es-PE", {
        timeZone: (QBE.config && QBE.config.tz) || "America/Lima",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      });
    } catch (err) {
      return new Date().toLocaleString("es-PE");
    }
  }
  function load() {
    var rows = QBE.perf.lsGet(KEY);
    return Array.isArray(rows) ? rows : [];
  }
  function save(rows) {
    QBE.perf.lsSet(KEY, rows.slice(0, MAX));
  }
  function add(accion, detalle) {
    var rows = load();
    rows.unshift({
      at: Date.now(),
      cuando: nowLabel(),
      usuario: userName(),
      accion: String(accion || "Movimiento"),
      detalle: String(detalle || ""),
    });
    save(rows);
    if (document.getElementById("audit-body")) render();
  }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function splitCuando(r) {
    var raw = String((r && r.cuando) || "").trim();
    if (raw) {
      var parts = raw.split(",");
      if (parts.length >= 2) {
        return {
          fecha: parts[0].trim(),
          hora: parts.slice(1).join(",").trim(),
        };
      }
      var sp = raw.split(/\s+/);
      if (sp.length >= 2 && /^\d{1,2}:\d{2}/.test(sp[sp.length - 1])) {
        return { fecha: sp.slice(0, -1).join(" "), hora: sp[sp.length - 1] };
      }
      return { fecha: raw, hora: "—" };
    }
    if (r && r.at) {
      try {
        var d = new Date(r.at);
        return {
          fecha: d.toLocaleDateString("es-PE", {
            timeZone: (QBE.config && QBE.config.tz) || "America/Lima",
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
          }),
          hora: d.toLocaleTimeString("es-PE", {
            timeZone: (QBE.config && QBE.config.tz) || "America/Lima",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
          }),
        };
      } catch (err) {}
    }
    return { fecha: "—", hora: "—" };
  }
  function render() {
    var body = document.getElementById("audit-body");
    var pager = document.getElementById("audit-pager");
    if (!body) return;
    var rows = load();
    var pages = Math.max(1, Math.ceil(rows.length / SIZE));
    if (page > pages) page = pages;
    if (page < 1) page = 1;
    var from = (page - 1) * SIZE;
    var slice = rows.slice(from, from + SIZE);
    if (!slice.length) {
      body.innerHTML = '<tr class="empty"><td colspan="5"><div class="empty-block">' +
        '<span class="empty-title">No hay registros</span>' +
        '<span class="empty-sub">Aún no hay movimientos en el sistema.</span></div></td></tr>';
    } else {
      body.innerHTML = slice.map(function (r) {
        var wh = splitCuando(r);
        return "<tr>" +
          '<td class="audit-fecha">' + esc(wh.fecha) + "</td>" +
          '<td class="audit-hora">' + esc(wh.hora) + "</td>" +
          "<td>" + esc(r.usuario) + "</td>" +
          "<td>" + esc(r.accion) + "</td>" +
          "<td>" + esc(r.detalle) + "</td>" +
          "</tr>";
      }).join("");
    }
    if (pager) {
      pager.innerHTML = '<button type="button" data-pg="-1" ' + (page <= 1 ? "disabled" : "") + ">‹</button>" +
        "<span>Página " + page + " de " + pages + "</span>" +
        '<button type="button" data-pg="1" ' + (page >= pages ? "disabled" : "") + ">›</button>";
    }
  }
  function bind() {
    var pager = document.getElementById("audit-pager");
    if (!pager || pager.getAttribute("data-bound")) return;
    pager.setAttribute("data-bound", "1");
    pager.addEventListener("click", function (e) {
      var btn = e.target.closest("button");
      if (!btn) return;
      page += Number(btn.getAttribute("data-pg") || 0);
      if (page < 1) page = 1;
      render();
    });
  }

  QBE.audit = { add: add, render: render, bind: bind, load: load };
})(typeof window !== "undefined" ? window : globalThis);

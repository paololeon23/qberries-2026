/* Lee Excel fuera del hilo de la UI para que el loader no se pause. */
/* global importScripts, XLSX */
self.onmessage = function (ev) {
  var msg = ev.data || {};
  if (msg.type !== "parse") return;
  try {
    if (typeof XLSX === "undefined") {
      importScripts("https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js");
    }
    var wb = XLSX.read(msg.buffer, {
      type: "array",
      cellDates: true,
      cellStyles: false,
      cellHTML: false,
      sheetStubs: false,
    });
    var sheets = [];
    (wb.SheetNames || []).forEach(function (name) {
      var ws = wb.Sheets[name];
      if (!ws) return;
      var aoa = XLSX.utils.sheet_to_json(ws, {
        header: 1,
        raw: true,
        defval: "",
        blankrows: false,
      });
      sheets.push({ name: name, rows: aoa });
    });
    self.postMessage({ ok: true, id: msg.id, sheets: sheets });
  } catch (err) {
    self.postMessage({
      ok: false,
      id: msg.id,
      message: String((err && err.message) || err || "No se pudo leer el Excel"),
    });
  }
};

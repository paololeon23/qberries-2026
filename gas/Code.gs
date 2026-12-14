/**
 * QBerries Horas Extras — Code.gs (archivo único)
 *
 * Pegue SOLO este archivo. Lee la planilla del mismo spreadsheet.
 *
 * 1. Ejecute instalar() una vez y autorice
 * 2. Implementar > Aplicación web > Ejecutar como Yo > Cualquier usuario
 * 3. Copie la URL /exec en index.html (meta qberries-api)
 *
 * Flujo: POST JSON { action, payload } → lock → login | he
 * Lectura: GET /exec?action=he → { ok, records, sheets, generatedAt }
 *
 * NO renombra ni borra sus pestañas de planilla. Solo lee lo que ya está.
 * Fuente de verdad: solo la hoja visible HE_OFICIAL (GET y push).
 * Si HE_OFICIAL está vacía → GET devuelve 0 HE (no lee otras pestañas).
 * Ya no se usa _QBE_CLOUD (si queda una hoja vieja, clearcloud la borra).
 *
 * Formato principal: Reporte_Horas
 *   Documento, Trabajador, Macro Partida, Fecha, Total Horas…
 *   Suma horas del día por persona. Si Total > 9.6 → extras = Total − 9.6.
 * Formato legado: Planilla General Detallado (HORAS EXTRAS / 100%).
 */

var TZ = "America/Lima";
var APP = "QBerries Horas Extras";
var CACHE_KEY = "QBE_HE_PACK";
var CACHE_TTL = 90;
var CACHE_MAX = 90000; /* CacheService ~100 KB; no guardar packs grandes ahí. */
var CLOUD_SHEET = "_QBE_CLOUD"; /* legado: ya no se escribe; solo limpieza */
var OFICIAL_SHEET = "HE_OFICIAL";
/* Catálogo de trabajadores registrados (modal Sueldos). No es planilla HE. */
var REMUN_SHEET = "REMUNERACION";
var USUARIO_ACCESO = "Administrador";
var CLAVE_ACCESO = "eduardo2026";
var JORNADA_BASE = 9.6;
var OFICIAL_HEADERS = [
  "DNI",
  "Apellidos y nombres",
  "Área",
  "Actividad",
  "F. trabajo",
  "Semana",
  "Mes",
  "Total h",
  "H.E.",
  "S/",
  "Fundo",
  "H. inicio",
  "H. fin",
];
/* Mismas columnas del Excel Remuneración + fecha/hora de guardado. */
var REMUN_HEADERS = [
  "Código",
  "Apellidos y nombres",
  "DNI",
  "Gerencia",
  "Área mayor",
  "Área",
  "Fecha ingreso planilla",
  "AFAM",
  "Fecha registro",
  "Jornal diario ordinario",
  "Guardado",
];
var REMUN_GERENCIA = "GERENCIA AGRICOLA";

var MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Setiembre", "Octubre", "Noviembre", "Diciembre"];

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    var action = String(p.action || "").toLowerCase();
    if (action === "ping" || !action) return json_({ ok: true, app: APP, tz: TZ });
    if (action === "meta") return json_(meta_());
    if (action === "remun" || action === "remun_get") return json_(readRemunPack_());
    if (action === "he_diag" || action === "diag") return json_(diagnosticoHeGet_());
    if (action === "repair_aseg" || action === "repair_calidad") return json_(repairAsegCalidadAreas());
    /* action=he (o cualquier otra) → pack HE_OFICIAL, con paginación opcional. */
    return json_(loadPack_({
      page: p.page,
      pageSize: p.pageSize || p.limit,
      autoPage: true,
      fresh: String(p.fresh || "") === "1" || String(p.fresh || "").toLowerCase() === "true",
    }));
  } catch (err) {
    return json_({
      ok: false,
      error: "lectura_fallida",
      message: String(err && err.message ? err.message : err),
      records: [],
      sheets: [],
      total: 0,
    });
  }
}

function doPost(e) {
  var body = {};
  try {
    body = parseBody_(e);
  } catch (err) {
    return json_({ ok: false, error: "json_invalido", message: "No se pudo leer la petición." });
  }
  return handle_(String((body && body.action) || ""), body.payload || {});
}

function handle_(action, payload) {
  action = String(action || "").toLowerCase();
  /* Lecturas rápidas: sin lock. Escritura: lock corto. */
  if (action === "ping" || !action) return json_({ ok: true, app: APP, tz: TZ });
  if (action === "login") return json_(login_(payload));
  /* POST he: pack completo (sin paginar). GET usa paginación automática. */
  if (action === "he") return json_(loadPack_({ autoPage: false }));
  if (action === "meta") return json_(meta_());
  if (action === "he_diag" || action === "diag") return json_(diagnosticoHeGet_());
  if (action === "remun" || action === "remun_get") return json_(readRemunPack_());
  if (
    action !== "push" &&
    action !== "sync" &&
    action !== "clearcloud" &&
    action !== "clear_cloud" &&
    action !== "remun_upsert" &&
    action !== "remun_delete" &&
    action !== "remun_remove" &&
    action !== "remun_push" &&
    action !== "remun_sync"
  ) {
    return json_({ ok: false, error: "accion_desconocida", message: "El servidor no reconoció la petición." });
  }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (err) {
    return json_({ ok: false, error: "lock_timeout", message: "El servidor está ocupado. Intente de nuevo." });
  }
  try {
    if (action === "remun_push" || action === "remun_sync") return json_(pushRemun_(payload));
    if (action === "remun_upsert") return json_(upsertRemun_(payload));
    if (action === "remun_delete" || action === "remun_remove") return json_(deleteRemun_(payload));
    if (action === "push" || action === "sync") return json_(pushHe_(payload));
    return json_(clearCloudAction_(payload));
  } catch (err) {
    return json_({
      ok: false,
      error: "json_invalido",
      message: String(err && err.message ? err.message : err),
    });
  } finally {
    try {
      lock.releaseLock();
    } catch (e2) {}
  }
}

function login_(payload) {
  var usuario = String((payload && payload.usuario) || "").replace(/\s+/g, " ").trim().toLowerCase();
  var clave = String((payload && payload.clave) || "");
  if (usuario !== USUARIO_ACCESO.toLowerCase() || clave !== CLAVE_ACCESO) {
    return { ok: false, error: "clave_invalida", message: "Usuario o clave incorrectos." };
  }
    return {
    ok: true,
    data: { id: "USR-ADMIN", usuario: USUARIO_ACCESO, nombre: USUARIO_ACCESO, rol: "admin" },
  };
}

function instalar() {
  var ss = getSpreadsheet();
  ensureTrigger_(ss);
  try { CacheService.getScriptCache().remove(CACHE_KEY); } catch (err) {}
  try { clearLegacyCloudProps_(); } catch (err2) {}
  try { removeLegacyCloudSheet_(); } catch (err3) {}
  try { oficialSheet_(true); } catch (err4) {}
  try { remunSheet_(true); } catch (err5) {}
  try {
    PropertiesService.getScriptProperties().deleteProperty("ASEG_CALIDAD_REPAIR_V3");
  } catch (errFlag) {}
  try { ensureAsegCalidadRepaired_(); } catch (errRep) {}
  PropertiesService.getScriptProperties().setProperty("SPREADSHEET_ID", ss.getId());
  return ss.getUrl();
}

function onChange(e) {
  onSheetChange_(e);
}

function onSheetChange_(e) {
  try {
    CacheService.getScriptCache().remove(CACHE_KEY);
  } catch (err) {}
  if (!e || e.changeType !== "INSERT_GRID") return;
  try {
    var ss = e.source || SpreadsheetApp.getActive();
    var sh = ss && ss.getActiveSheet ? ss.getActiveSheet() : null;
    if (sh) sheetFecha_(sh, sh.getName(), true);
  } catch (err2) {}
}

function ensureTrigger_(ss) {
  if (typeof ScriptApp === "undefined" || !ScriptApp.getProjectTriggers || !ss) return;
  var fn = "onSheetChange_";
  var list = [];
  try {
    list = ScriptApp.getProjectTriggers() || [];
  } catch (err) {
    return;
  }
  var i;
  for (i = 0; i < list.length; i += 1) {
    try {
      if (list[i].getHandlerFunction() === fn) return;
    } catch (err2) {}
  }
  try {
    ScriptApp.newTrigger(fn).forSpreadsheet(ss).onChange().create();
  } catch (err3) {}
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj || {})).setMimeType(ContentService.MimeType.JSON);
}

function parseBody_(e) {
  if (!e || !e.postData || !e.postData.contents) return { action: "", payload: {}, session: null };
  return JSON.parse(e.postData.contents);
}

function getSpreadsheet() {
  var props = PropertiesService.getScriptProperties();
  var id = "";
  try { id = props.getProperty("SPREADSHEET_ID") || ""; } catch (err) { id = ""; }
  var ss = null;
  if (id) {
    try { ss = SpreadsheetApp.openById(id); } catch (err2) { ss = null; }
  }
  if (!ss) {
    try { ss = SpreadsheetApp.getActive(); } catch (err3) { ss = null; }
  }
  if (!ss) {
    throw new Error("No hay planilla vinculada. Abra el spreadsheet y ejecute instalar().");
  }
  try { props.setProperty("SPREADSHEET_ID", ss.getId()); } catch (err4) {}
  return ss;
}

function hoyYmd_() {
  return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd");
}

function sheetFecha_(sh, name, stamp) {
  var fromName = parseSheetPeriod_(name || "").fecha;
  if (fromName) return fromName;
  var key = "";
  try { key = "HOJA_FECHA_" + sh.getSheetId(); } catch (err) { key = ""; }
  if (key) {
    try {
      var hit = PropertiesService.getScriptProperties().getProperty(key);
      if (hit) return hit;
    } catch (err2) {}
  }
  if (!stamp) return "";
  var ymd = hoyYmd_();
  if (key) {
    try { PropertiesService.getScriptProperties().setProperty(key, ymd); } catch (err3) {}
  }
  return ymd;
}

function skipSheetName_(name) {
  var n = String(name || "");
  if (/^config/i.test(n) || /^instrucc/i.test(n)) return true;
  if (n === CLOUD_SHEET || n === OFICIAL_SHEET || n === REMUN_SHEET || /^_QBE_/i.test(n)) return true;
  return false;
}

function sanitizeCell_(v) {
  if (v == null || v === "") return "";
  var t = typeof v;
  if (t === "number") return isFinite(v) ? v : 0;
  if (t === "boolean") return v ? 1 : 0;
  if (t === "string") return v;
  if (Object.prototype.toString.call(v) === "[object Date]") return isNaN(v.getTime()) ? "" : v;
  try {
    if (typeof v.getMessage === "function" || v.name === "Error") return "";
  } catch (err) {}
  try { return String(v); } catch (err2) { return ""; }
}

function sanitizeGrid_(grid) {
  var out = [];
  var i, j, row, copy;
  for (i = 0; i < grid.length; i += 1) {
    row = grid[i] || [];
    copy = [];
    for (j = 0; j < row.length; j += 1) copy.push(sanitizeCell_(row[j]));
    out.push(copy);
  }
  return out;
}

function sheetValues_(sh) {
  var last = 0;
  var lastCol = 0;
  try {
    last = Number(sh.getLastRow()) || 0;
    lastCol = Number(sh.getLastColumn()) || 0;
  } catch (err) {
    return [];
  }
  if (last < 1 || lastCol < 1) return [];
  lastCol = Math.min(lastCol, 80);
  var CHUNK = 2500;
  var grid = [];
  var r = 1;
  while (r <= last) {
    var n = Math.min(CHUNK, last - r + 1);
    var part = sh.getRange(r, 1, n, lastCol).getValues();
    var i;
    for (i = 0; i < part.length; i += 1) grid.push(part[i]);
    r += n;
  }
  return sanitizeGrid_(grid);
}

function fingerprint_(rec) {
  return [
    rec.dni, rec.fecha, rec.area, rec.cargo, rec.semana,
    rec.hrsHe, rec.impHe, rec.hrs25, rec.hrs35, rec.hrs100, rec.imp,
  ].join("|");
}

function readOneSheet_(sh) {
  var name = "";
  try { name = String(sh.getName() || ""); } catch (err) { return { skip: true }; }
  if (skipSheetName_(name)) return { skip: true };
  var last = 0;
  try { last = Number(sh.getLastRow()) || 0; } catch (err2) { last = 0; }
  if (name === "PlanillaGeneralDetallado" && last <= 3) {
    return { meta: { name: name, tipo: "plantilla", filas: 0, columnas: [], omitidas: 0 } };
  }
  var values = sheetValues_(sh);
  if (!values.length || values.length < 2) {
    return { meta: { name: name, tipo: "vacia", filas: 0, columnas: [], omitidas: 0 } };
  }
  var parsed;
  try {
    parsed = parseAoA_(values, name, sheetFecha_(sh, name, values.length > 3));
  } catch (errP) {
    return {
      meta: {
        name: name,
        tipo: "error",
        filas: 0,
        columnas: [],
        omitidas: 0,
        error: String(errP && errP.message ? errP.message : errP),
      },
    };
  }
    return {
    meta: {
      name: name,
      tipo: parsed.tipo,
      filas: parsed.records.length,
      columnas: parsed.columnas,
      omitidas: parsed.omitidas,
    },
    records: parsed.records || [],
    areas: parsed.areas || [],
  };
}

function clearLegacyCloudProps_() {
  var props = PropertiesService.getScriptProperties();
  var n = Number(props.getProperty("QBE_CLOUD_CHUNKS") || 0);
  if (!n) {
    try { props.deleteProperty("QBE_CLOUD_AT"); } catch (err0) {}
    try { props.deleteProperty("QBE_CLOUD_FILE_ID"); } catch (err1) {}
    try { props.deleteProperty("QBE_CLOUD_ROWS"); } catch (err2) {}
    return;
  }
  var i;
  for (i = 0; i < n; i += 1) {
    try { props.deleteProperty("QBE_CLOUD_" + i); } catch (err) {}
  }
  try { props.deleteProperty("QBE_CLOUD_CHUNKS"); } catch (err2) {}
  try { props.deleteProperty("QBE_CLOUD_AT"); } catch (err3) {}
  try { props.deleteProperty("QBE_CLOUD_FILE_ID"); } catch (err4) {}
  try { props.deleteProperty("QBE_CLOUD_ROWS"); } catch (err5) {}
}

function removeLegacyCloudSheet_() {
  var ss = getSpreadsheet();
  var sh = null;
  try { sh = ss.getSheetByName(CLOUD_SHEET); } catch (err) { sh = null; }
  if (!sh) return;
  try {
    if (ss.getSheets().length <= 1) {
      sh.clear();
      return;
    }
    ss.deleteSheet(sh);
  } catch (err2) {
    try { sh.clear(); } catch (err3) {}
  }
}

function clearCloudPack_() {
  try {
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty("QBE_CLOUD_CHUNKS")) clearLegacyCloudProps_();
    else {
      try { props.deleteProperty("QBE_CLOUD_AT"); } catch (errA) {}
      try { props.deleteProperty("QBE_CLOUD_ROWS"); } catch (errB) {}
    }
  } catch (errL) {}
  try { removeLegacyCloudSheet_(); } catch (err) {}
  try { CacheService.getScriptCache().remove(CACHE_KEY); } catch (err2) {}
}

function sortLikeDetalle_(records) {
  var rows = (records || []).slice();
  rows.sort(function (a, b) {
    var fa = String((a && a.fecha) || "");
    var fb = String((b && b.fecha) || "");
    if (fa !== fb) return fa < fb ? -1 : 1;
    var na = String((a && a.nombres) || "").localeCompare(String((b && b.nombres) || ""), "es");
    if (na) return na;
    return String((a && a.dni) || "").localeCompare(String((b && b.dni) || ""), "es");
  });
  return rows;
}

function dayKey_(rec) {
  return String((rec && rec.dni) || "") + "|" + String((rec && rec.fecha) || "");
}

function mergeCloudRecords_(base, incoming) {
  var byKey = {};
  function put(rec) {
    if (!rec) return;
    var k = dayKey_(rec);
    if (!k || k === "|") return;
    byKey[k] = rec;
  }
  (base || []).forEach(put);
  (incoming || []).forEach(put);
  return sortLikeDetalle_(Object.keys(byKey).map(function (k) { return byKey[k]; }));
}

function oficialSheet_(create) {
  var ss = getSpreadsheet();
  var sh = null;
  try { sh = ss.getSheetByName(OFICIAL_SHEET); } catch (err) { sh = null; }
  /* Si renombraron la pestaña, buscar por nombre parecido. */
  if (!sh) {
    try {
      var sheets = ss.getSheets() || [];
      var i;
      for (i = 0; i < sheets.length; i += 1) {
        var nm = String(sheets[i].getName() || "");
        var fold = fold_(nm).replace(/\s+/g, "");
        if (fold === "heoficial" || fold === "he_oficial" || fold.indexOf("heoficial") === 0) {
          sh = sheets[i];
          break;
        }
      }
    } catch (errFind) {}
  }
  if (!sh && create) {
    sh = ss.insertSheet(OFICIAL_SHEET);
    try {
      ss.setActiveSheet(sh);
      ss.moveActiveSheet(1);
    } catch (err2) {}
  }
  return sh;
}

/** Hoja REMUNERACION: mismas columnas del Excel de remuneración. */
function remunSheet_(create) {
  var ss = getSpreadsheet();
  var sh = null;
  try { sh = ss.getSheetByName(REMUN_SHEET); } catch (err) { sh = null; }
  if (!sh && create) {
    sh = ss.insertSheet(REMUN_SHEET);
    sh.getRange(1, 1, 1, REMUN_HEADERS.length).setValues([REMUN_HEADERS.slice()]);
    styleRemunHeader_(sh);
  } else if (sh && create) {
    try {
      var lastCol = Math.max(sh.getLastColumn(), REMUN_HEADERS.length);
      var head = sh.getRange(1, 1, 1, lastCol).getValues()[0] || [];
      if (!String(head[0] || "").trim()) {
        sh.getRange(1, 1, 1, REMUN_HEADERS.length).setValues([REMUN_HEADERS.slice()]);
      }
      styleRemunHeader_(sh);
    } catch (err3) {}
  }
  return sh;
}

/** Mismo estilo de encabezado que HE_OFICIAL. */
function styleRemunHeader_(sh) {
  if (!sh) return;
  try {
    var head = sh.getRange(1, 1, 1, REMUN_HEADERS.length);
    head.setBackground("#145a34");
    head.setFontColor("#ffffff");
    head.setFontWeight("bold");
    head.setHorizontalAlignment("center");
    sh.setFrozenRows(1);
  } catch (err) {}
}

function remunStamp_() {
  return Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd HH:mm:ss");
}

/** DNI peruano: 8 dígitos; Sheets a veces pierde el 0 a la izquierda. */
function remunDni_(v) {
  var d = String(v == null ? "" : v).replace(/\D/g, "");
  if (!d) return "";
  if (d.length < 8) {
    while (d.length < 8) d = "0" + d;
  }
  return d.slice(0, 12);
}

function remunFold_(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[áàäâ]/g, "a")
    .replace(/[éèëê]/g, "e")
    .replace(/[íìïî]/g, "i")
    .replace(/[óòöô]/g, "o")
    .replace(/[úùüû]/g, "u")
    .trim();
}

function remunMoney2_(n) {
  var x = Number(n);
  if (!isFinite(x)) return 0;
  return Math.round(x * 100) / 100;
}

function remunMoney4_(n) {
  var x = Number(n);
  if (!isFinite(x)) return 0;
  return Math.round(x * 10000) / 10000;
}

function remunRowFrom_(t, stamp) {
  t = t || {};
  var dni = remunDni_(t.dni);
  var nombres = String(t.nombres || "").replace(/\s+/g, " ").trim().toUpperCase();
  var areaSel = String(t.area || t.areaMayor || "").replace(/\s+/g, " ").trim().toUpperCase();
  var areaMayor = String(t.areaMayor || t.area || areaSel).replace(/\s+/g, " ").trim().toUpperCase();
  var area = areaSel || areaMayor;
  var codigo = String(t.codigo || "").trim();
  if (!codigo && dni) codigo = "1" + dni;
  var jornal = remunMoney2_(t.jornalDiario != null ? t.jornalDiario : t.jornal);
  var ingreso = String(t.fechaIngreso || t.ingreso || "").slice(0, 10);
  if (ingreso.indexOf("T") > 0) ingreso = ingreso.slice(0, 10);
  var registro = String(t.fechaRegistro || t.registro || ingreso || "").slice(0, 10);
  if (registro.indexOf("T") > 0) registro = registro.slice(0, 10);
  if (!registro) registro = ingreso;
  var afam = !!(t.afam === true || t.afam === "si" || t.afam === "sí" || t.afam === "Sí" || t.afam === 1 || t.afam === "1");
  var guardado = String(t.guardado || t.actualizado || stamp || remunStamp_()).trim();
  return [
    codigo,
    nombres,
    dni,
    REMUN_GERENCIA,
    areaMayor,
    area,
    ingreso,
    afam ? "Sí" : "No",
    registro,
    jornal,
    guardado,
  ];
}

function formatRemunDniColumn_(sh, fromRow, toRow) {
  if (!sh || toRow < fromRow) return;
  try {
    sh.getRange(fromRow, 3, toRow, 3).setNumberFormat("@");
  } catch (err) {}
}

function writeRemunSheet_(trabajadores) {
  var sh = remunSheet_(true);
  if (!sh) throw new Error("No se pudo crear la hoja " + REMUN_SHEET + ".");
  var list = trabajadores || [];
  var stamp = remunStamp_();
  var rows = [REMUN_HEADERS.slice()];
  var i;
  /* Conserva el orden recibido (cliente manda lo nuevo primero). */
  for (i = 0; i < list.length; i += 1) {
    var line = remunRowFrom_(list[i], stamp);
    var dni = String(line[2] || "");
    var jornal = Number(line[9]);
    if (!dni || dni.length < 8) continue;
    if (!(jornal > 0) || jornal > 500) continue;
    if (!line[1]) continue;
    if (!line[5] && !line[4]) continue;
    rows.push(line);
  }
  var prevLast = 0;
  try { prevLast = Number(sh.getLastRow()) || 0; } catch (errLast) { prevLast = 0; }
  if (prevLast > 0) {
    sh.getRange(1, 1, prevLast, Math.max(sh.getLastColumn(), REMUN_HEADERS.length)).clearContent();
  }
  sh.getRange(1, 1, rows.length, REMUN_HEADERS.length).setValues(rows);
  styleRemunHeader_(sh);
  if (rows.length > 1) formatRemunDniColumn_(sh, 2, rows.length);
  try {
    if (list.length <= 800) sh.autoResizeColumns(1, REMUN_HEADERS.length);
  } catch (errResize) {}
  return rows.length - 1;
}

/** GET remun: lee la hoja con DNI/áreas/fechas precisos. Nuevos primero. */
function readRemunPack_() {
  var empty = {
    ok: true,
    app: APP,
    sheet: REMUN_SHEET,
    source: "remun",
    total: 0,
    trabajadores: [],
    jornadaBase: JORNADA_BASE,
    divisorHoraPago: 8,
    montoFormula: "jornalDiario / 8 · HE 25%/35%",
    moneda: "PEN",
    generatedAt: Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ss"),
    version: "sheet-0",
  };
  var sh = remunSheet_(false);
  if (!sh) return empty;
  var last = Number(sh.getLastRow()) || 0;
  var width = Math.max(Number(sh.getLastColumn()) || 0, REMUN_HEADERS.length);
  if (last < 2) return empty;
  try { formatRemunDniColumn_(sh, 2, last); } catch (errFmt) {}
  var values = sh.getRange(1, 1, last, width).getDisplayValues();
  var raw = sh.getRange(1, 1, last, width).getValues();
  var head = (values[0] || []).map(function (h) { return remunFold_(h); });
  function col() {
    var names = Array.prototype.slice.call(arguments);
    var i;
    var j;
    for (i = 0; i < names.length; i += 1) {
      var want = remunFold_(names[i]);
      for (j = 0; j < head.length; j += 1) {
        if (head[j] === want) return j;
      }
    }
    return -1;
  }
  var iCodigo = col("código", "codigo");
  var iNombres = col("apellidos y nombres", "nombres");
  var iDni = col("dni");
  var iAreaMayor = col("área mayor", "area mayor");
  var iArea = col("área", "area");
  var iIngreso = col("fecha ingreso planilla", "fecha ingreso", "ingreso");
  var iAfam = col("afam");
  var iRegistro = col("fecha registro", "fecha de registro", "vigencia");
  var iJornal = col("jornal diario ordinario", "jornal diario ordinario", "jornal diario", "jornal");
  var iGuardado = col("guardado", "actualizado");
  /* Fallback por posición del Excel si faltan encabezados. */
  if (iCodigo < 0) iCodigo = 0;
  if (iNombres < 0) iNombres = 1;
  if (iDni < 0) iDni = 2;
  if (iAreaMayor < 0) iAreaMayor = 4;
  if (iArea < 0) iArea = 5;
  if (iIngreso < 0) iIngreso = 6;
  if (iAfam < 0) iAfam = 7;
  if (iRegistro < 0 && width > 10) iRegistro = 8;
  if (iJornal < 0) iJornal = iRegistro >= 0 ? 9 : 8;
  if (iGuardado < 0 && width > (iJornal + 1)) iGuardado = iJornal + 1;
  var list = [];
  var seen = {};
  var r;
  for (r = 1; r < values.length; r += 1) {
    var disp = values[r] || [];
    var row = raw[r] || [];
    var dni = remunDni_(disp[iDni] != null && String(disp[iDni]).trim() !== "" ? disp[iDni] : row[iDni]);
    if (!dni || dni.length < 8) continue;
    if (seen[dni]) continue;
    var nombres = String(disp[iNombres] != null ? disp[iNombres] : (row[iNombres] || ""))
      .replace(/\s+/g, " ").trim().toUpperCase();
    if (!nombres) continue;
    var areaMayor = String(disp[iAreaMayor] != null ? disp[iAreaMayor] : (row[iAreaMayor] || ""))
      .replace(/\s+/g, " ").trim().toUpperCase();
    var area = String(disp[iArea] != null ? disp[iArea] : (row[iArea] || ""))
      .replace(/\s+/g, " ").trim().toUpperCase() || areaMayor;
    if (!area && !areaMayor) continue;
    var jornalRaw = row[iJornal];
    if (jornalRaw === "" || jornalRaw == null) jornalRaw = disp[iJornal];
    var jornal = remunMoney2_(String(jornalRaw).replace(",", "."));
    if (!(jornal > 0) || jornal > 500) continue;
    var afamRaw = String(disp[iAfam] != null ? disp[iAfam] : (row[iAfam] || "")).trim().toLowerCase();
    var afam = afamRaw === "si" || afamRaw === "sí" || afamRaw === "1" || afamRaw === "true";
    function parseRemunDay_(cellRaw, cellDisp) {
      if (cellRaw instanceof Date && !isNaN(cellRaw.getTime())) {
        return Utilities.formatDate(cellRaw, TZ, "yyyy-MM-dd");
      }
      var txt = String(cellDisp != null ? cellDisp : (cellRaw || "")).trim();
      var mIso = txt.match(/(\d{4})-(\d{2})-(\d{2})/);
      if (mIso) return mIso[1] + "-" + mIso[2] + "-" + mIso[3];
      var mDmY = txt.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
      if (mDmY) {
        var dd = Number(mDmY[1]) < 10 ? "0" + Number(mDmY[1]) : String(mDmY[1]);
        var mm = Number(mDmY[2]) < 10 ? "0" + Number(mDmY[2]) : String(mDmY[2]);
        return mDmY[3] + "-" + mm + "-" + dd;
      }
      return "";
    }
    var fechaIngreso = parseRemunDay_(row[iIngreso], disp[iIngreso]);
    var fechaRegistro = "";
    if (iRegistro >= 0) fechaRegistro = parseRemunDay_(row[iRegistro], disp[iRegistro]);
    if (!fechaRegistro) fechaRegistro = fechaIngreso;
    var guardado = "";
    if (iGuardado >= 0) {
      var g = row[iGuardado];
      if (g instanceof Date && !isNaN(g.getTime())) {
        guardado = Utilities.formatDate(g, TZ, "yyyy-MM-dd HH:mm:ss");
      } else {
        guardado = String(disp[iGuardado] != null ? disp[iGuardado] : (g || "")).trim();
      }
    }
    var codigo = String(disp[iCodigo] != null ? disp[iCodigo] : (row[iCodigo] || "")).trim();
    if (!codigo) codigo = "1" + dni;
    seen[dni] = 1;
    list.push({
      codigo: codigo,
      dni: dni,
      nombres: nombres,
      gerencia: REMUN_GERENCIA,
      areaMayor: areaMayor || area,
      area: area || areaMayor,
      fechaIngreso: fechaIngreso,
      fechaRegistro: fechaRegistro,
      afam: afam,
      jornalDiario: jornal,
      valorHoraNormal: remunMoney4_(jornal / 8),
      montoHoraHe: remunMoney4_((jornal / 8) * 1.25),
      guardado: guardado,
    });
  }
  /* Hoja: lo nuevo va arriba (fila 2); la tabla respeta ese orden. */
  return {
    ok: true,
    app: APP,
    sheet: REMUN_SHEET,
    source: "remun",
    total: list.length,
    trabajadores: list,
    jornadaBase: JORNADA_BASE,
    divisorHoraPago: 8,
    montoFormula: "jornalDiario / 8 · HE 25%/35%",
    moneda: "PEN",
    generatedAt: Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ss"),
    version: "sheet-" + list.length + "-" + Utilities.formatDate(new Date(), TZ, "yyyyMMddHHmmss"),
  };
}

/** POST remun_push: sube el catálogo completo (misma forma del Excel). */
function pushRemun_(payload) {
  var list = (payload && payload.trabajadores) || [];
  if (!list.length && payload && payload.trabajador) list = [payload.trabajador];
  var n = 0;
  try {
    n = writeRemunSheet_(list);
  } catch (err) {
    return {
      ok: false,
      error: "hoja_remun",
      message: "No se pudo guardar en " + REMUN_SHEET + ": " +
        String(err && err.message ? err.message : err),
    };
  }
  return {
    ok: true,
    sheet: REMUN_SHEET,
    total: n,
    message: "Guardado en hoja " + REMUN_SHEET + " · " + n + " trabajador(es).",
  };
}

function upsertRemun_(payload) {
  var row = (payload && payload.trabajador) || payload || {};
  var stamp = remunStamp_();
  row.guardado = stamp;
  var line = remunRowFrom_(row, stamp);
  var dni = String(line[2] || "");
  var nombres = String(line[1] || "");
  var area = String(line[5] || line[4] || "");
  var jornal = Number(line[9]);
  if (!dni || dni.length < 8) {
    return { ok: false, error: "dni_invalido", message: "Indique un DNI válido." };
  }
  if (!nombres) {
    return { ok: false, error: "nombres", message: "Indique apellidos y nombres." };
  }
  if (!area) {
    return { ok: false, error: "area", message: "Indique el área." };
  }
  if (!(jornal > 0) || jornal > 500) {
    return { ok: false, error: "jornal", message: "Indique un jornal diario válido." };
  }
  var sh = remunSheet_(true);
  if (!sh) {
    return { ok: false, error: "hoja_remun", message: "No se pudo crear la hoja " + REMUN_SHEET + "." };
  }
  var last = sh.getLastRow();
  if (last < 1) {
    sh.getRange(1, 1, 1, REMUN_HEADERS.length).setValues([REMUN_HEADERS.slice()]);
    styleRemunHeader_(sh);
    last = 1;
  } else {
    /* Asegura encabezados al estilo HE_OFICIAL. */
    try {
      var headNow = sh.getRange(1, 1, 1, REMUN_HEADERS.length).getValues()[0] || [];
      if (String(headNow[0] || "").trim() !== REMUN_HEADERS[0] || headNow.length < REMUN_HEADERS.length) {
        sh.getRange(1, 1, 1, REMUN_HEADERS.length).setValues([REMUN_HEADERS.slice()]);
      }
      styleRemunHeader_(sh);
    } catch (errHead) {}
  }
  last = Number(sh.getLastRow()) || 1;
  var vals = last > 1 ? sh.getRange(2, 3, last, 3).getDisplayValues() : [];
  var hit = -1;
  var i;
  for (i = 0; i < vals.length; i += 1) {
    if (remunDni_(vals[i][0]) === dni) {
      hit = i + 2;
      break;
    }
  }
  /* Si ya existe, quita la fila vieja y vuelve a insertar arriba (justo bajo el encabezado). */
  if (hit > 0) {
    try { sh.deleteRow(hit); } catch (errDel) {
      sh.getRange(hit, 1, hit, REMUN_HEADERS.length).setValues([line]);
      formatRemunDniColumn_(sh, hit, hit);
      return {
        ok: true,
        sheet: REMUN_SHEET,
        dni: dni,
        area: area,
        guardado: stamp,
        message: "Actualizado en hoja " + REMUN_SHEET + ".",
      };
    }
  }
  try {
    sh.insertRowAfter(1);
  } catch (errIns) {}
  sh.getRange(2, 1, 2, REMUN_HEADERS.length).setValues([line]);
  formatRemunDniColumn_(sh, 2, 2);
  return {
    ok: true,
    sheet: REMUN_SHEET,
    dni: dni,
    area: area,
    guardado: stamp,
    message: "Guardado primero en hoja " + REMUN_SHEET + ".",
  };
}

/** POST remun_delete: elimina un trabajador por DNI. */
function deleteRemun_(payload) {
  var dni = remunDni_((payload && (payload.dni || (payload.trabajador && payload.trabajador.dni))) || "");
  if (!dni || dni.length < 8) {
    return { ok: false, error: "dni_invalido", message: "Indique un DNI válido." };
  }
  var sh = remunSheet_(false);
  if (!sh) {
    return { ok: false, error: "hoja_remun", message: "No existe la hoja " + REMUN_SHEET + "." };
  }
  var last = Number(sh.getLastRow()) || 0;
  if (last < 2) {
    return { ok: false, error: "no_encontrado", message: "No hay trabajadores en la hoja." };
  }
  var vals = sh.getRange(2, 3, last, 3).getDisplayValues();
  var hit = -1;
  var i;
  for (i = 0; i < vals.length; i += 1) {
    if (remunDni_(vals[i][0]) === dni) {
      hit = i + 2;
      break;
    }
  }
  if (hit < 0) {
    return { ok: false, error: "no_encontrado", message: "No se encontró el DNI " + dni + " en " + REMUN_SHEET + "." };
  }
  sh.deleteRow(hit);
  return {
    ok: true,
    sheet: REMUN_SHEET,
    dni: dni,
    message: "Eliminado de hoja " + REMUN_SHEET + ".",
  };
}

function writeOficialSheet_(records) {
  var sh = oficialSheet_(true);
  if (!sh) throw new Error("No se pudo crear la hoja HE_OFICIAL.");
  /* Ya viene ordenado del cliente/pushHe_; no reordenar otra vez. */
  var list = records || [];
  var rows = [OFICIAL_HEADERS.slice()];
  var i;
  for (i = 0; i < list.length; i += 1) {
    var r = list[i] || {};
    /* Fecha siempre texto yyyy-MM-dd (evita corrimiento por zona horaria). */
    var fechaTxt = parseDay_(r.fecha) || String(r.fecha || "").slice(0, 10);
    var totalHrs = Number(r.totalHrs) || 0;
    var hrsHe = Number(r.hrsHe) || Number(r.hrs) || 0;
    /* HE = Total − 9.6 (corrige filas con hrsHe = jornada). */
    if (totalHrs > JORNADA_BASE) {
      hrsHe = money_(totalHrs - JORNADA_BASE);
    } else if (!(hrsHe > 0) || Math.abs(hrsHe - JORNADA_BASE) < 0.05) {
      hrsHe = 0;
    }
    if (!(hrsHe > 0)) continue;
    if (!(totalHrs > 0)) totalHrs = money_(JORNADA_BASE + hrsHe);
    var actOut = r.actividad || r.cargo || "";
    var areaOut = areaFromRecord_(r.area || "", actOut);
    rows.push([
      r.dni || "",
      r.nombres || "",
      areaOut,
      actOut,
      fechaTxt,
      Number(r.semana) || "",
      Number(r.mes) || (fechaTxt ? Number(fechaTxt.slice(5, 7)) : "") || "",
      totalHrs,
      hrsHe,
      Number(r.impHe) || Number(r.imp) || 0,
      r.fundo || r.etapa || "",
      formatClockList_(r.hInicio || ""),
      formatClockList_(r.hFin || ""),
    ]);
  }
  /* Limpia filas previas para no dejar HE viejas debajo del lote nuevo. */
  var prevLast = 0;
  try { prevLast = Number(sh.getLastRow()) || 0; } catch (errLast) { prevLast = 0; }
  if (prevLast > 0) {
    sh.getRange(1, 1, prevLast, OFICIAL_HEADERS.length).clearContent();
  }
  /* Columna F. trabajo como texto plano antes de escribir. */
  try {
    sh.getRange(1, 5, Math.max(rows.length, 1), 5).setNumberFormat("@");
  } catch (errFmtFecha) {}
  sh.getRange(1, 1, rows.length, OFICIAL_HEADERS.length).setValues(rows);
  try {
    var head = sh.getRange(1, 1, 1, OFICIAL_HEADERS.length);
    head.setBackground("#145a34");
    head.setFontColor("#ffffff");
    head.setFontWeight("bold");
    head.setHorizontalAlignment("center");
    sh.setFrozenRows(1);
    /* autoResizeColumns es muy lento con miles de filas: solo en lotes chicos. */
    if (list.length <= 800) sh.autoResizeColumns(1, OFICIAL_HEADERS.length);
  } catch (errFmt) {}
  return rows.length - 1;
}

function clearCloudAction_(payload) {
  clearCloudPack_();
  try {
    var sh = oficialSheet_(false);
    if (sh) sh.clear();
  } catch (err) {}
  try { clearHeStamp_(); } catch (err2) {}
  try { saveHeStamp_([]); } catch (err3) {}
  return {
    ok: true,
    total: 0,
    fingerprint: "0",
    message: "Lote vaciado (HE_OFICIAL). El GET queda en 0 hasta el próximo push.",
  };
}

/** Horas numéricas de HE_OFICIAL (no tratar 0.8 como fracción de día). */
function hoursPlain_(v) {
  if (v == null || v === "") return 0;
  if (typeof v === "number") {
    if (!isFinite(v)) return 0;
    /* Solo serial de reloj típico de Sheets (< 1) → horas. */
    if (v > 0 && v < 1) return money_(v * 24);
    return money_(v);
  }
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v.getTime())) {
    if (v.getFullYear() < 1970) {
      return money_(v.getUTCHours() + v.getUTCMinutes() / 60 + v.getUTCSeconds() / 3600);
    }
    return money_(v.getHours() + v.getMinutes() / 60 + v.getSeconds() / 3600);
  }
  return hours_(v);
}

function moneyPlain_(v) {
  if (v == null || v === "") return 0;
  if (typeof v === "number" && isFinite(v)) return money_(v);
  return money_(asNumber_(v));
}

/** Lee solo HE_OFICIAL (tabla del push). Vacía → null. */
function readOficialPack_() {
  var sh = oficialSheet_(false);
  if (!sh) return null;
  var last = 0;
  var width = Math.max(OFICIAL_HEADERS.length, 13);
  try { last = Number(sh.getLastRow()) || 0; } catch (err) { last = 0; }
  if (last < 2) return null;
  var lastCol = width;
  try { lastCol = Math.max(Number(sh.getLastColumn()) || 0, width); } catch (errCol) {}
  var values = [];
  var displays = null;
  try {
    values = sh.getRange(1, 1, last, lastCol).getValues();
  } catch (err2) {
    return null;
  }
  if (!values || values.length < 2) return null;
  /* Sin getDisplayValues (duplicaba el tiempo de lectura). parseDay_ ya maneja Date. */
  displays = null;
  var start = 1;
  var records = [];
  var areasMap = {};
  var skippedFecha = 0;
  var i;
  for (i = start; i < values.length; i += 1) {
    var row = values[i] || [];
    var disp = (displays && displays[i]) || null;
    var dni = digits_(row[0]);
    var nombres = asText_(row[1]);
    var fecha = parseDay_(row[4]);
    if (!fecha && disp) fecha = parseDay_(disp[4]);
    if (!fecha && !dni && !nombres) continue;
    if (!fecha) {
      skippedFecha += 1;
      continue;
    }
    var hrsHe = hoursPlain_(row[8]);
    var totalHrs = hoursPlain_(row[7]);
    /* Fuente de verdad: Total − 9.6. Corrige hrsHe=jornada (9.6) mal guardado. */
    if (totalHrs > JORNADA_BASE) {
      hrsHe = money_(totalHrs - JORNADA_BASE);
    } else if (!(hrsHe > 0)) {
      hrsHe = 0;
    } else if (Math.abs(hrsHe - JORNADA_BASE) < 0.05) {
      hrsHe = 0;
    }
    if (!(hrsHe > 0) && !(totalHrs > 0) && !dni) continue;
    if (!(hrsHe > 0)) continue;
    var actividad = asText_(row[3]);
    /* COSECHA + actividad CALIDAD → Área ASEG. CALIDAD (corrige Código Grupo). */
    var area = areaFromRecord_(row[2], actividad);
    var fundo = asText_(row[10]);
    var semana = Number(row[5]) || isoWeek_(fecha) || 0;
    var mes = Number(row[6]) || Number(String(fecha).slice(5, 7)) || 0;
    var anio = Number(String(fecha).slice(0, 4)) || 0;
    if (area) areasMap[area] = 1;
    records.push({
      dni: dni,
      nombres: nombres,
      area: area,
      cargo: actividad,
      actividad: actividad,
      fundo: fundo,
      etapa: fundo,
      fecha: fecha,
      anio: anio,
      mes: mes,
      semana: semana,
      totalHrs: totalHrs > 0 ? totalHrs : money_(JORNADA_BASE + hrsHe),
      jornada: JORNADA_BASE,
      hrs: hrsHe,
      hrsHe: hrsHe,
      imp: moneyPlain_(row[9]),
      impHe: moneyPlain_(row[9]),
      /* Relojes HH:mm (no asText_/fecha → evita 1899-12-30). */
      hInicio: formatClockList_(row[11]),
      hFin: formatClockList_(row[12]),
      hrs25: 0,
      hrs35: 0,
      hrs100: 0,
      imp25: 0,
      imp35: 0,
      imp100: 0,
      split: false,
    });
  }
  if (!records.length) {
    return {
      records: [],
      areas: [],
      sheets: [{
        name: sh.getName(),
        tipo: "oficial_vacia",
        filas: 0,
        lastRow: last,
        skippedFecha: skippedFecha,
      }],
      _empty: true,
      _lastRow: last,
      _skippedFecha: skippedFecha,
    };
  }
  return {
    records: sortLikeDetalle_(records),
    areas: Object.keys(areasMap).sort(),
    sheets: [{ name: sh.getName(), tipo: "oficial", filas: records.length }],
    _lastRow: last,
    _skippedFecha: skippedFecha,
  };
}

function pushHe_(payload) {
  var incoming = (payload && payload.records) || [];
  if (!incoming.length) {
    return { ok: false, error: "sin_datos", message: "No hay registros para subir." };
  }
  /* Primero corrige filas ya guardadas: Actividad CALIDAD → Área ASEG. CALIDAD. */
  try { ensureAsegCalidadRepaired_(); } catch (errRepPush) {}
  /* replace=true: snapshot completo. Si no, combina con lo que ya hay en HE_OFICIAL. */
  var replace = !!(payload && (payload.replace === true || payload.replace === "true" || payload.replace === 1));
  var prev = null;
  try { prev = readOficialPack_(); } catch (errPrev) { prev = null; }
  var prevN = (prev && prev.records && prev.records.length) || 0;
  /*
    Seguridad año completo: si mandan replace con un lote mucho más chico que
    lo ya guardado, forzar merge para no borrar el resto del año por error.
    (p. ej. subida sin haber podido leer el servidor).
  */
  if (replace && prevN > 0 && incoming.length < Math.max(50, Math.floor(prevN * 0.35))) {
    replace = false;
  }
  var records = replace
    ? sortLikeDetalle_(incoming)
    : mergeCloudRecords_((prev && prev.records) || [], incoming);
  var areasMap = {};
  ((prev && prev.areas) || []).concat((payload && payload.areas) || []).forEach(function (a) {
    if (a) areasMap[String(a)] = 1;
  });
  if (!Object.keys(areasMap).length) {
    records.forEach(function (r) {
      if (r && r.area) areasMap[String(r.area)] = 1;
    });
  }
  var pack = {
    ok: true,
    app: APP,
    records: records,
    areas: Object.keys(areasMap).sort(),
    sheets: (payload && payload.sheets) || (prev && prev.sheets) || [{ name: OFICIAL_SHEET, tipo: "oficial", filas: records.length }],
    generatedAt: Utilities.formatDate(new Date(), TZ, "dd-MM-yyyy HH:mm:ss"),
    total: records.length,
    source: "oficial",
  };
  try {
    writeOficialSheet_(records);
  } catch (errSheet) {
    return {
      ok: false,
      error: "hoja_oficial",
      message: "No se pudo guardar en " + OFICIAL_SHEET + ": " +
        String(errSheet && errSheet.message ? errSheet.message : errSheet),
    };
  }
  try {
    hePageCacheClear_();
    saveHeStamp_(records);
  } catch (errStamp) {}
  try { clearCloudPack_(); } catch (errClean) {}
  var cover = heOficialCoverage_(records);
  var fp = heFingerprint_(records);
  return {
    ok: true,
    total: records.length,
    generatedAt: pack.generatedAt,
    merged: !replace,
    sheet: OFICIAL_SHEET,
    fingerprint: fp,
    years: cover.years,
    months: cover.months,
    message: replace
      ? ("Guardado en hoja " + OFICIAL_SHEET + " · " + records.length + " HE · " + cover.label + ".")
      : ("Combinado en hoja " + OFICIAL_SHEET + " · " + records.length + " HE · " + cover.label + "."),
  };
}

/** Resumen de cobertura por año/mes en HE_OFICIAL (para validar el año). */
function heOficialCoverage_(records) {
  var years = {};
  var months = {};
  var i;
  for (i = 0; i < (records || []).length; i += 1) {
    var f = String(((records[i] && records[i].fecha) || "")).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) continue;
    var y = f.slice(0, 4);
    var ym = f.slice(0, 7);
    years[y] = (years[y] || 0) + 1;
    months[ym] = (months[ym] || 0) + 1;
  }
  var yearList = Object.keys(years).sort();
  var monthList = Object.keys(months).sort();
  var label = !yearList.length
    ? "sin fechas"
    : (yearList.join(", ") + " · " + monthList.length + " mes(es)");
  return {
    years: yearList,
    months: monthList,
    byYear: years,
    byMonth: months,
    label: label,
  };
}

/**
 * Ejecutar desde el editor: validarHeOficial()
 * Revisa HE_OFICIAL: totales, años, meses y fechas inválidas.
 */
function validarHeOficial() {
  var pack = null;
  try { pack = readOficialPack_(); } catch (err) {
    return { ok: false, message: String(err && err.message ? err.message : err) };
  }
  var records = (pack && pack.records) || [];
  var cover = heOficialCoverage_(records);
  var badFecha = 0;
  var sinHe = 0;
  var i;
  for (i = 0; i < records.length; i += 1) {
    var r = records[i] || {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.fecha || ""))) badFecha += 1;
    if (!(Number(r.hrsHe) > 0) && !(Number(r.hrs) > 0)) sinHe += 1;
  }
  var out = {
    ok: true,
    sheet: OFICIAL_SHEET,
    total: records.length,
    years: cover.years,
    months: cover.months,
    byYear: cover.byYear,
    byMonth: cover.byMonth,
    badFecha: badFecha,
    sinHe: sinHe,
    message:
      "HE_OFICIAL · " + records.length + " HE · " + cover.label +
      (badFecha ? (" · " + badFecha + " fecha(s) inválida(s)") : "") +
      (sinHe ? (" · " + sinHe + " sin HE") : ""),
  };
  try { Logger.log(JSON.stringify(out)); } catch (errLog) {}
  return out;
}

function loadPack_(opts) {
  /* Solo HE_OFICIAL. Vacía → 0 HE. Caché de páginas = GET rápido tras el 1.er hit. */
  opts = opts || {};
  var now = Utilities.formatDate(new Date(), TZ, "dd-MM-yyyy HH:mm:ss");
  var pageSize = Number(opts.pageSize || opts.limit || 0) || 0;
  var page = Math.max(0, Number(opts.page) || 0);
  var autoPage = opts.autoPage !== false;
  var forceFresh = !!opts.fresh;

  /* Stamp del push: sirve para hit de caché sin releer la hoja. */
  var propsFp = "";
  var propsTotal = 0;
  try {
    var props = PropertiesService.getScriptProperties();
    propsFp = String(props.getProperty("HE_FP") || "");
    propsTotal = Number(props.getProperty("HE_TOTAL") || 0) || 0;
  } catch (errProps) {}

  if (!forceFresh && propsFp && pageSize > 0) {
    var cached = hePageCacheGet_(propsFp, pageSize, page);
    if (cached && cached.ok) {
      cached.readAt = now;
      cached.cached = true;
      cached.fresh = false;
      return cached;
    }
  }

  /* Un solo proceso lee la hoja y calienta caché (evita 4 lecturas en paralelo). */
  var lock = LockService.getScriptLock();
  var gotLock = false;
  try {
    gotLock = lock.tryLock(45000);
  } catch (errLock) { gotLock = false; }
  if (gotLock) {
    try {
      if (!forceFresh && propsFp && pageSize > 0) {
        var cached2 = hePageCacheGet_(propsFp, pageSize, page);
        if (cached2 && cached2.ok) {
          cached2.readAt = now;
          cached2.cached = true;
          cached2.fresh = false;
          try { lock.releaseLock(); } catch (errRel) {}
          return cached2;
        }
      }
    } catch (errHit2) {}
  }

  /* GET sin repair en hoja: solo lectura (+ caché). Repair va en push/instalar. */
  var oficial = null;
  try { oficial = readOficialPack_(); } catch (errOf) { oficial = null; }
  var all = (oficial && oficial.records) || [];
  var total = all.length;
  /* Páginas grandes: menos idas/vueltas si el cliente pide GET paginado. */
  if (autoPage && !pageSize && total > 2500) pageSize = 12000;
  if (!pageSize) pageSize = total > 0 ? total : 0;
  var pages = pageSize > 0 ? Math.max(1, Math.ceil(total / pageSize)) : 1;
  if (page > pages - 1) page = Math.max(0, pages - 1);
  var shName = OFICIAL_SHEET;
  try {
    if (oficial && oficial.sheets && oficial.sheets[0] && oficial.sheets[0].name) {
      shName = oficial.sheets[0].name;
    }
  } catch (errNm) {}
  var fp = heFingerprint_(all);
  try { saveHeStamp_(all); } catch (errStamp) {}

  if (!(total > 0)) {
    hePageCacheClear_();
    if (gotLock) { try { lock.releaseLock(); } catch (errRel0) {} }
    return {
      ok: true,
      app: APP,
      records: [],
      areas: [],
      sheets: (oficial && oficial.sheets) || [{ name: shName, tipo: "vacia", filas: 0 }],
      generatedAt: now,
      readAt: now,
      total: 0,
      page: 0,
      pageSize: 0,
      pages: 0,
      fingerprint: "0",
      source: "oficial",
      sheet: shName,
      cached: false,
      fresh: true,
      lastRow: (oficial && oficial._lastRow) || 0,
      skippedFecha: (oficial && oficial._skippedFecha) || 0,
    };
  }

  /* Calienta caché de TODAS las páginas (el resto de GET salen de caché). */
  var areas = (oficial && oficial.areas) || [];
  var sheets = (oficial && oficial.sheets) || [];
  var skippedFecha = (oficial && oficial._skippedFecha) || 0;
  var pg;
  var requested = null;
  try {
    for (pg = 0; pg < pages; pg += 1) {
      var from = pg * pageSize;
      var slice = all.slice(from, from + pageSize);
      var payload = {
        ok: true,
        app: APP,
        records: slimHeRecords_(slice),
        areas: areas,
        sheets: sheets,
        generatedAt: now,
        readAt: now,
        total: total,
        page: pg,
        pageSize: pageSize || total,
        pages: pages,
        fingerprint: fp,
        source: "oficial",
        sheet: shName,
        cached: false,
        fresh: true,
        skippedFecha: skippedFecha,
      };
      hePageCachePut_(fp, pageSize, pg, pages, total, payload);
      if (pg === page) requested = payload;
    }
  } finally {
    if (gotLock) { try { lock.releaseLock(); } catch (errRel1) {} }
  }
  if (!requested) {
    var from2 = page * pageSize;
    requested = {
      ok: true,
      app: APP,
      records: slimHeRecords_(all.slice(from2, from2 + pageSize)),
      areas: areas,
      sheets: sheets,
      generatedAt: now,
      readAt: now,
      total: total,
      page: page,
      pageSize: pageSize || total,
      pages: pages,
      fingerprint: fp,
      source: "oficial",
      sheet: shName,
      cached: false,
      fresh: true,
      skippedFecha: skippedFecha,
    };
  }
  return requested;
}

/** JSON liviano del GET (sin campos 0 / duplicados). */
function slimHeRecords_(records) {
  var out = [];
  var i;
  for (i = 0; i < (records || []).length; i += 1) {
    var r = records[i] || {};
    var tot = Number(r.totalHrs) || 0;
    var he = Number(r.hrsHe) || Number(r.hrs) || 0;
    if (tot > JORNADA_BASE) he = money_(tot - JORNADA_BASE);
    else if (he > 0 && Math.abs(he - JORNADA_BASE) < 0.05) he = 0;
    if (!(he > 0)) continue;
    if (!(tot > 0)) tot = money_(JORNADA_BASE + he);
    var act = r.actividad || r.cargo || "";
    var fundo = r.fundo || r.etapa || "";
    var imp = Number(r.impHe) || Number(r.imp) || 0;
    var row = {
      dni: r.dni || "",
      nombres: r.nombres || "",
      area: r.area || "",
      actividad: act,
      cargo: act,
      fundo: fundo,
      fecha: r.fecha || "",
      anio: Number(r.anio) || 0,
      mes: Number(r.mes) || 0,
      semana: Number(r.semana) || 0,
      totalHrs: tot,
      hrs: he,
      hrsHe: he,
      imp: imp,
    };
    if (r.hInicio) row.hInicio = r.hInicio;
    if (r.hFin) row.hFin = r.hFin;
    out.push(row);
  }
  return out;
}

/** Caché de páginas GET (gzip + trozos). Evita re-leer la hoja en cada page. */
function hePageCacheKey_(pageSize, page, part) {
  return "HEC_" + String(pageSize) + "_" + String(page) + "_" + String(part);
}
function hePageCacheClear_() {
  try {
    var cache = CacheService.getScriptCache();
    var keys = ["HE_FP_CACHE", "HE_PAGES_META"];
    var ps;
    var pg;
    var part;
    for (ps = 0; ps < 3; ps += 1) {
      var size = ps === 0 ? 4000 : (ps === 1 ? 6000 : 2000);
      for (pg = 0; pg < 40; pg += 1) {
        keys.push(hePageCacheKey_(size, pg, "M"));
        for (part = 0; part < 12; part += 1) keys.push(hePageCacheKey_(size, pg, part));
      }
    }
    cache.removeAll(keys);
  } catch (err) {}
}
function hePageCachePut_(fp, pageSize, page, pages, total, payloadObj) {
  try {
    var cache = CacheService.getScriptCache();
    var raw = JSON.stringify(payloadObj);
    var gz = Utilities.base64Encode(
      Utilities.gzip(Utilities.newBlob(raw, "application/json")).getBytes()
    );
    var chunk = 90000;
    var n = Math.ceil(gz.length / chunk);
    if (n > 15) return false;
    var ttl = 21600; /* 6 h */
    cache.put(hePageCacheKey_(pageSize, page, "M"), JSON.stringify({
      n: n,
      fp: fp,
      page: page,
      pageSize: pageSize,
      pages: pages,
      total: total,
    }), ttl);
    var i;
    for (i = 0; i < n; i += 1) {
      cache.put(hePageCacheKey_(pageSize, page, i), gz.substring(i * chunk, (i + 1) * chunk), ttl);
    }
    cache.put("HE_FP_CACHE", String(fp || ""), ttl);
    cache.put("HE_PAGES_META", JSON.stringify({
      fp: fp,
      pageSize: pageSize,
      pages: pages,
      total: total,
    }), ttl);
    return true;
  } catch (err) {
    return false;
  }
}
function hePageCacheGet_(fp, pageSize, page) {
  try {
    var cache = CacheService.getScriptCache();
    if (String(cache.get("HE_FP_CACHE") || "") !== String(fp || "")) return null;
    var metaRaw = cache.get(hePageCacheKey_(pageSize, page, "M"));
    if (!metaRaw) return null;
    var meta = JSON.parse(metaRaw);
    if (!meta || Number(meta.n) < 1) return null;
    var parts = [];
    var i;
    for (i = 0; i < Number(meta.n); i += 1) {
      var bit = cache.get(hePageCacheKey_(pageSize, page, i));
      if (!bit) return null;
      parts.push(bit);
    }
    var gz = parts.join("");
    var blob = Utilities.newBlob(Utilities.base64Decode(gz));
    var plain = Utilities.ungzip(blob).getDataAsString();
    return JSON.parse(plain);
  } catch (err) {
    return null;
  }
}

/** Diagnóstico liviano del GET (sin mandar todos los records). */
function diagnosticoHeGet_() {
  var sh = oficialSheet_(false);
  var last = 0;
  try { last = sh ? Number(sh.getLastRow()) || 0 : 0; } catch (err) { last = 0; }
  var pack = null;
  try { pack = readOficialPack_(); } catch (err2) { pack = null; }
  var n = (pack && pack.records && pack.records.length) || 0;
  var cover = heOficialCoverage_((pack && pack.records) || []);
  var ssId = "";
  try { ssId = getSpreadsheet().getId(); } catch (err3) {}
  return {
    ok: true,
    sheet: sh ? sh.getName() : "(no existe)",
    spreadsheetId: ssId,
    lastRow: last,
    parsed: n,
    skippedFecha: (pack && pack._skippedFecha) || 0,
    years: cover.years,
    months: cover.months,
    message: sh
      ? ("HE_OFICIAL lastRow=" + last + " · parseados=" + n + " · " + cover.label)
      : "No se encontró la hoja HE_OFICIAL en el spreadsheet vinculado.",
  };
}

function heFingerprint_(records) {
  var list = records || [];
  var n = list.length;
  if (!n) return "0";
  var first = String((list[0] && list[0].fecha) || "");
  var last = String((list[n - 1] && list[n - 1].fecha) || "");
  var mid = list[Math.floor(n / 2)];
  var midF = String((mid && mid.fecha) || "");
  var sampleHrs = Number((list[0] && list[0].hrs) || 0) +
    Number((list[n - 1] && list[n - 1].hrs) || 0) +
    Number((mid && mid.hrs) || 0);
  return n + "|" + first + "|" + midF + "|" + last + "|" + Math.round(sampleHrs * 100);
}

function saveHeStamp_(records) {
  try {
    var props = PropertiesService.getScriptProperties();
    props.setProperty("HE_FP", heFingerprint_(records || []));
    props.setProperty("HE_TOTAL", String((records || []).length));
    props.setProperty("HE_AT", Utilities.formatDate(new Date(), TZ, "dd-MM-yyyy HH:mm:ss"));
  } catch (err) {}
}

function clearHeStamp_() {
  try {
    var props = PropertiesService.getScriptProperties();
    props.deleteProperty("HE_FP");
    props.deleteProperty("HE_TOTAL");
    props.deleteProperty("HE_AT");
  } catch (err) {}
  hePageCacheClear_();
}

function meta_() {
  /* Rápido: stamp del último push. Si no hay, calcula una vez desde HE_OFICIAL. */
  var props = PropertiesService.getScriptProperties();
  var fp = "";
  var total = 0;
  var at = "";
  try {
    fp = String(props.getProperty("HE_FP") || "");
    total = Number(props.getProperty("HE_TOTAL") || 0) || 0;
    at = String(props.getProperty("HE_AT") || "");
  } catch (err) {}
  if (!fp) {
    var pack = null;
    try { pack = readOficialPack_(); } catch (err2) { pack = null; }
    var records = (pack && pack.records) || [];
    fp = heFingerprint_(records);
    total = records.length;
    at = Utilities.formatDate(new Date(), TZ, "dd-MM-yyyy HH:mm:ss");
    saveHeStamp_(records);
  }
  var sh = null;
  try { sh = oficialSheet_(false); } catch (err3) { sh = null; }
  return {
    ok: true,
    app: APP,
    generatedAt: at || Utilities.formatDate(new Date(), TZ, "dd-MM-yyyy HH:mm:ss"),
    total: total,
    fingerprint: fp || "0",
    sheet: sh ? sh.getName() : OFICIAL_SHEET,
    sheets: [{ name: sh ? sh.getName() : OFICIAL_SHEET, tipo: total ? "oficial" : "vacia", filas: total }],
  };
}

function fold_(s) {
  var t = String(s == null ? "" : s).toLowerCase();
  try { t = t.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); } catch (err) {
    t = t.replace(/á/g, "a").replace(/é/g, "e").replace(/í/g, "i").replace(/ó/g, "o").replace(/ú/g, "u").replace(/ñ/g, "n");
  }
  return t.replace(/[^a-z0-9%]+/g, " ").replace(/\s+/g, " ").trim();
}
function pad_(n) {
  n = Number(n) || 0;
  return n < 10 ? "0" + n : String(n);
}
function asText_(v) {
  if (v == null || v === "") return "";
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v.getTime())) {
    return Utilities.formatDate(v, TZ, "yyyy-MM-dd");
  }
  return String(v).replace(/\s+/g, " ").trim();
}
/** Código Grupo corto: primera palabra → COSECHA II 12 / SANIDAD II / RIEGO 2 → base. */
function areaKey_(s) {
  var raw = String(s || "").trim().toUpperCase();
  if (!raw) return "SIN ÁREA";
  var fold = raw.replace(/\s+/g, " ").trim();
  /* Solo Código Grupo de calidad → ASEG. CALIDAD. No tocar COSECHA/RIEGO/etc. */
  if (
    fold === "ASEG" ||
    fold === "CALIDAD" ||
    fold === "ASEG. CALIDAD" ||
    fold === "ASEG CALIDAD" ||
    fold.indexOf("ASEG.") === 0 ||
    fold.indexOf("ASEG ") === 0 ||
    fold.indexOf("CALIDAD ") === 0
  ) {
    return "ASEG. CALIDAD";
  }
  var m = fold.match(/^([A-ZÑ]+)/);
  var key = m ? m[1] : raw;
  if (key === "ASEG" || key === "CALIDAD") return "ASEG. CALIDAD";
  if (key === "COSEHA") return "COSECHA"; /* typo viejo */
  return key;
}
/**
 * Actividades de Aseguramiento de Calidad.
 * Incluye: CALIDAD, EVALUADOR DE PESOS Y CALIBRES.
 * No tocar ESTIBA KIA, SUPERVISOR DE COSECHA, AUXILIAR DE RIEGO, etc.
 */
function isCalidadActividad_(act) {
  var a = String(act || "").toUpperCase().replace(/\s+/g, " ").trim();
  if (!a) return false;
  if (
    a === "CALIDAD" ||
    a === "ASEG. CALIDAD" ||
    a === "ASEG CALIDAD" ||
    a === "ASEGURAMIENTO DE CALIDAD" ||
    a === "ASEGURAMIENTO CALIDAD"
  ) return true;
  if (a.indexOf("EVALUADOR") >= 0 && (a.indexOf("PESO") >= 0 || a.indexOf("CALIBR") >= 0)) {
    return true;
  }
  if (a.indexOf("PESOS Y CALIBR") >= 0 || a.indexOf("PESO Y CALIBR") >= 0) return true;
  return false;
}
/** Solo remapea CALIDAD → ASEG. CALIDAD; otras áreas se respetan. */
function areaFromRecord_(area, actividad) {
  var base = areaKey_(area);
  if (base === "ASEG. CALIDAD") return "ASEG. CALIDAD";
  if (isCalidadActividad_(actividad)) return "ASEG. CALIDAD";
  return base;
}
/**
 * Una vez tras deploy: corrige en la hoja a quienes YA están
 * con Actividad CALIDAD y Área distinta (ej. COSECHA).
 */
function ensureAsegCalidadRepaired_() {
  try {
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty("ASEG_CALIDAD_REPAIR_V3") === "1") return null;
    var out = repairAsegCalidadAreas();
    props.setProperty("ASEG_CALIDAD_REPAIR_V3", "1");
    return out;
  } catch (err) {
    return null;
  }
}
/**
 * Ejecutar desde el editor: repairAsegCalidadAreas()
 * Reescribe Área = ASEG. CALIDAD cuando Actividad es CALIDAD
 * (aunque Código Grupo diga COSECHA / otra área).
 * Incluye gente YA registrada.
 */
function repairAsegCalidadAreas() {
  var sh = oficialSheet_(false);
  if (!sh) {
    var empty = { ok: false, fixed: 0, message: "No hay hoja HE_OFICIAL." };
    try { Logger.log(JSON.stringify(empty)); } catch (e0) {}
    return empty;
  }
  var last = Number(sh.getLastRow()) || 0;
  if (last < 2) {
    var none = { ok: true, fixed: 0, message: "HE_OFICIAL vacía." };
    try { Logger.log(JSON.stringify(none)); } catch (e1) {}
    return none;
  }
  var vals = sh.getRange(2, 1, last - 1, 4).getValues();
  var fixed = 0;
  var i;
  for (i = 0; i < vals.length; i += 1) {
    var areaRaw = vals[i][2];
    var actRaw = vals[i][3];
    var corrected = areaFromRecord_(areaRaw, actRaw);
    var current = String(areaRaw || "").trim().toUpperCase();
    if (corrected === "ASEG. CALIDAD" && current !== "ASEG. CALIDAD") {
      vals[i][2] = "ASEG. CALIDAD";
      fixed += 1;
    }
  }
  if (fixed > 0) {
    /* Solo columna C (Área). */
    var colC = [];
    for (i = 0; i < vals.length; i += 1) colC.push([vals[i][2]]);
    sh.getRange(2, 3, vals.length, 1).setValues(colC);
    try { CacheService.getScriptCache().remove(CACHE_KEY); } catch (e2) {}
    try { hePageCacheClear_(); } catch (e3) {}
  }
  var out = {
    ok: true,
    fixed: fixed,
    scanned: vals.length,
    message: fixed
      ? ("Corregidas " + fixed + " fila(s): Actividad CALIDAD → Área ASEG. CALIDAD.")
      : ("Sin cambios · " + vals.length + " filas revisadas."),
  };
  try { Logger.log(JSON.stringify(out)); } catch (e4) {}
  return out;
}
function asNumber_(v) {
  if (v == null || v === "") return 0;
  if (typeof v === "number") {
    if (!isFinite(v)) return 0;
    if (v > 0 && v < 1.5) return v * 24;
    return v;
  }
  if (typeof v === "boolean") return v ? 1 : 0;
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v.getTime())) {
    if (v.getFullYear() < 1970) {
      return v.getUTCHours() + v.getUTCMinutes() / 60 + v.getUTCSeconds() / 3600;
    }
    return v.getHours() + v.getMinutes() / 60 + v.getSeconds() / 3600;
  }
  var s = String(v).trim();
  if (!s || s.charAt(0) === "#") return 0;
  if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)) {
    var p = s.split(":");
    return Number(p[0]) + Number(p[1]) / 60 + Number(p[2] || 0) / 3600;
  }
  s = s.replace(/s\/\.?/gi, "").replace(/\s/g, "");
  if (s.indexOf(",") >= 0 && s.indexOf(".") >= 0) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (s.indexOf(",") >= 0 && /^\d{1,3}(,\d{3})+$/.test(s)) {
    s = s.replace(/,/g, "");
  } else if (s.indexOf(",") >= 0) {
    s = s.replace(",", ".");
  }
  var n = parseFloat(s);
  return isFinite(n) ? n : 0;
}
function money_(n) {
  var x = Number(n);
  if (!isFinite(x)) return 0;
  return Math.round(x * 100) / 100;
}
function hours_(n) {
  return money_(n);
}
function digits_(s) {
  if (typeof s === "number" && isFinite(s)) return String(Math.round(Math.abs(s))).slice(0, 12);
  return String(s == null ? "" : s).replace(/\D/g, "").slice(0, 12);
}
function parseDay_(v) {
  if (v == null || v === "") return "";
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v.getTime())) {
    /* Sheets a veces entrega Date en UTC; formatear en TZ Lima evita correr el día. */
    try {
      return Utilities.formatDate(v, TZ, "yyyy-MM-dd");
    } catch (errTz) {
      return v.getFullYear() + "-" + pad_(v.getMonth() + 1) + "-" + pad_(v.getDate());
    }
  }
  if (typeof v === "number" && v > 20000 && v < 80000) {
    var d = new Date(Math.round((v - 25569) * 86400000));
    if (!isNaN(d.getTime())) return Utilities.formatDate(d, TZ, "yyyy-MM-dd");
  }
  var s = String(v).trim();
  var iso = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  if (iso) return iso[1] + "-" + pad_(iso[2]) + "-" + pad_(iso[3]);
  var pe = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if (pe) {
    var y = Number(pe[3]);
    if (y < 100) y += 2000;
    if (Number(pe[1]) <= 31 && Number(pe[2]) <= 12) return y + "-" + pad_(pe[2]) + "-" + pad_(pe[1]);
  }
  return "";
}
function monthIndex_(name) {
  var f = fold_(name);
  var i;
  for (i = 0; i < MESES.length; i += 1) if (fold_(MESES[i]) === f) return i;
  if (f === "septiembre") return 8;
  return -1;
}
function isoWeek_(ymd) {
  if (!ymd) return 0;
  var p = ymd.split("-");
  var date = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
  var day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  var yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
}
function mesNombre_(m) {
  return MESES[(Number(m) || 1) - 1] || "";
}
function fechaLarga_(ymd) {
  if (!ymd) return "";
  var p = ymd.split("-");
  var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  if (isNaN(d.getTime())) return ymd;
  var dias = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  return dias[d.getDay()] + ", " + pad_(d.getDate()) + " de " + mesNombre_(d.getMonth() + 1).toLowerCase() + " de " + d.getFullYear();
}
function fechaCorta_(ymd) {
  if (!ymd) return "";
  var p = String(ymd).split("-");
  if (p.length < 3) return String(ymd);
  return pad_(Number(p[2])) + "/" + pad_(Number(p[1])) + "/" + p[0];
}
function formatClock_(v) {
  if (v == null || v === "") return "";
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v.getTime())) {
    /* Excel time serial → Date 1899-12-30 + hora real (usar local o UTC según valor). */
    var hh = v.getHours();
    var mm = v.getMinutes();
    var uh = v.getUTCHours();
    var um = v.getUTCMinutes();
    /* Si local es 0:00 y UTC tiene hora, preferir UTC (SheetJS/GAS time). */
    if (hh === 0 && mm === 0 && (uh !== 0 || um !== 0)) {
      hh = uh;
      mm = um;
    }
    return pad_(hh) + ":" + pad_(mm);
  }
  if (typeof v === "number" && isFinite(v)) {
    var frac = v % 1;
    if (frac < 0) frac += 1;
    if ((v >= 0 && v < 1.5) || v > 48) {
      var totalMin = Math.round(frac * 24 * 60);
      return pad_(Math.floor(totalMin / 60) % 24) + ":" + pad_(totalMin % 60);
    }
  }
  var s = String(v).trim();
  if (!s) return "";
  /* "1899-12-30 13:00:00" / ISO con hora. */
  var epoch = s.match(/1899-12-3[01][ T](\d{1,2}):(\d{2})/);
  if (epoch) return pad_(Number(epoch[1])) + ":" + pad_(Number(epoch[2]));
  var withDate = s.match(/\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\s+(\d{1,2}):(\d{2})/);
  if (withDate) return pad_(Number(withDate[1])) + ":" + pad_(Number(withDate[2]));
  var iso = s.match(/\d{4}-\d{2}-\d{2}[ T](\d{1,2}):(\d{2})/);
  if (iso) return pad_(Number(iso[1])) + ":" + pad_(Number(iso[2]));
  var only = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (only) return pad_(Number(only[1])) + ":" + pad_(Number(only[2]));
  var m = s.match(/(\d{1,2}):(\d{2})/);
  if (m) return pad_(Number(m[1])) + ":" + pad_(Number(m[2]));
  /* Solo fecha 1899 sin hora → vacío (dato corrupto). */
  if (/^1899-12-3[01]/.test(s)) return "";
  return "";
}
/** Uno o varios turnos: "13:00" o "07:30 / 13:00". */
function formatClockList_(v) {
  if (v == null || v === "") return "";
  if (Object.prototype.toString.call(v) === "[object Date]" || typeof v === "number") {
    return formatClock_(v);
  }
  var s = String(v).trim();
  if (!s) return "";
  if (s.indexOf("/") < 0 && s.indexOf("|") < 0 && s.indexOf("\n") < 0) {
    return formatClock_(s);
  }
  var parts = s.split(/\s*\/\s*|\s*\|\s*|\n+/);
  var out = [];
  var i;
  for (i = 0; i < parts.length; i += 1) {
    var c = formatClock_(parts[i]);
    if (c) out.push(c);
  }
  return out.join(" / ");
}
function clockToMins_(hhmm) {
  var m = String(hhmm || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}
function clockPairHours_(hi, hf) {
  var a = clockToMins_(hi);
  var b = clockToMins_(hf);
  if (!hi || !hf) return 0;
  var d = b - a;
  if (d < 0) d += 24 * 60;
  return d / 60;
}
/** Suma real de turnos: 07:30–12:00 + 13:00–18:06 = 9.6 h. */
function hoursFromTurnos_(turnos) {
  var sum = 0;
  var n = 0;
  var i;
  for (i = 0; i < (turnos || []).length; i += 1) {
    var t = turnos[i];
    if (!t || !t.hi || !t.hf) continue;
    sum += clockPairHours_(t.hi, t.hf);
    n += 1;
  }
  return n ? hours_(sum) : 0;
}
function clocksFromTurnos_(turnos, field) {
  var list = (turnos || []).slice();
  list.sort(function (a, b) {
    return (a.ord - b.ord) || String(a.hi || "").localeCompare(String(b.hi || ""));
  });
  var out = [];
  var seen = {};
  var i;
  for (i = 0; i < list.length; i += 1) {
    var s = String((list[i] && list[i][field]) || "").trim();
    if (!s || seen[s]) continue;
    seen[s] = 1;
    out.push(s);
  }
  return out.join(" / ");
}
function horasPagoCell_(v) {
  if (v == null || v === "") return 0;
  if (typeof v === "number" && isFinite(v)) {
    if (v > 0 && v < 1.5) return hours_(v * 24);
    return hours_(v);
  }
  var s = String(v).trim().replace(/,/g, ".");
  if (!s) return 0;
  if (s.indexOf("+") >= 0) {
    var sum = 0;
    s.split("+").forEach(function (part) {
      var n = parseFloat(String(part).replace(/[^0-9.\-]/g, ""));
      if (isFinite(n)) sum += n;
    });
    return hours_(sum);
  }
  return hours_(asNumber_(v));
}
function fillRight_(row) {
  var out = row.slice();
  var last = "";
  var i;
  for (i = 0; i < out.length; i += 1) {
    var t = asText_(out[i]);
    if (t) last = t;
    else if (last) out[i] = last;
  }
  return out;
}
function parseSheetPeriod_(name) {
  var raw = String(name || "");
  var f = fold_(name);
  var out = { anio: 0, mes: 0, semana: 0, fecha: "" };
  var iso = raw.match(/(20\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})/);
  var pe = raw.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if (iso) {
    out.anio = Number(iso[1]);
    out.mes = Number(iso[2]);
    out.fecha = iso[1] + "-" + pad_(iso[2]) + "-" + pad_(iso[3]);
  } else if (pe && Number(pe[1]) <= 31 && Number(pe[2]) <= 12) {
    var y = Number(pe[3]);
    if (y < 100) y += 2000;
    out.anio = y;
    out.mes = Number(pe[2]);
    out.fecha = y + "-" + pad_(pe[2]) + "-" + pad_(pe[1]);
  }
  var w = f.match(/semana\s*(\d{1,2})/);
  if (w) out.semana = Number(w[1]);
  if (!out.anio) {
    var y2 = f.match(/(20\d{2})/);
    if (y2) out.anio = Number(y2[1]);
  }
  if (!out.mes) {
    var i;
    for (i = 0; i < MESES.length; i += 1) if (f.indexOf(fold_(MESES[i])) >= 0) out.mes = i + 1;
  }
  if (out.fecha && !out.semana) out.semana = isoWeek_(out.fecha);
  return out;
}
function incomeKind_(group) {
  var g = fold_(group);
  if (!g) return "";
  if (g.indexOf("25") >= 0 && (g.indexOf("hora") >= 0 || g.indexOf("he") >= 0 || g.indexOf("hrs") >= 0 || g.indexOf("%") >= 0)) return "he25";
  if (g.indexOf("35") >= 0 && (g.indexOf("hora") >= 0 || g.indexOf("he") >= 0 || g.indexOf("hrs") >= 0 || g.indexOf("%") >= 0)) return "he35";
  if (g.indexOf("100") >= 0 && (g.indexOf("hora") >= 0 || g.indexOf("he") >= 0 || g.indexOf("hrs") >= 0 || g.indexOf("%") >= 0)) return "he100";
  if (g === "horas extras" || g === "hora extras" || g === "h extras" || g === "hrs extras" || g === "he" || g === "total h e" || g === "total he") return "he";
  if (g.indexOf("hrs extras s") === 0) return "impHeOnly";
  return "";
}
function qtyOrImp_(label) {
  var g = fold_(label);
  if (!g) return "";
  if (g.indexOf("imp") === 0 || g.indexOf("importe") >= 0 || g === "costo" || g.indexOf("s/") === 0 || g.indexOf("hrs extras s") === 0) return "imp";
  if (g === "cantidad" || g === "cant" || g === "horas" || g === "hrs" || g === "total h e" || g === "total he") return "qty";
  return "";
}
function cap_(kind) {
  if (kind === "he") return "He";
  if (kind === "he25") return "25";
  if (kind === "he35") return "35";
  if (kind === "he100") return "100";
  return kind;
}
function findSemanaCol_(row0, row1, row2, width) {
  var c;
  for (c = 0; c < width; c += 1) {
    var f = fold_(row0[c]) + " " + fold_(row1[c]) + " " + fold_(row2[c]);
    if (f.indexOf("semana") >= 0 || f === "sem" || (" " + f + " ").indexOf(" sem ") >= 0) return c;
  }
  if (width >= 26) return 25;
  return null;
}
function weekNum_(v) {
  var n = asNumber_(v);
  if (n >= 1 && n <= 53) return Math.round(n);
  var m = String(v == null ? "" : v).match(/(^|[^\d])(\d{1,2})([^\d]|$)/);
  if (m) {
    n = Number(m[2]);
    if (n >= 1 && n <= 53) return n;
  }
  return 0;
}
function identityKey_(a) {
  if (a === "apellidos y nombres" || a === "trabajador" || a === "nombres y apellidos" || a === "nombre" || a === "apellidos" || a === "nombres") return "nombres";
  if (a === "dni" || a === "documento" || a === "nro documento" || a === "numero documento" || a === "codigo trabajador" || a === "cod trabajador") return "dni";
  if (a === "fecha ingreso" || a === "f ingreso") return "fechaIngreso";
  if (a === "fecha cese" || a === "f cese") return "fechaCese";
  if (a === "cargo" || a === "tipo de planilla") return "cargo";
  if (a === "area" || a === "ceco" || a === "centro de costo" || a === "macro partida") return "area";
  if (a === "etapa" || a === "fundo") return "etapa";
  if (a === "jornal") return "jornal";
  if (a === "f trabajo" || a === "fecha trabajo" || a === "fecha" || a === "f trabajo" || a === "f-trabajo") return "fecha";
  if (a === "semana" || a === "sem" || a === "nro semana" || a === "numero semana" || a === "semana iso") return "semana";
  if (a === "mes") return "mes";
  if (a === "ano" || a === "anio" || a === "year") return "anio";
  return "";
}

function buildColumnMap_(rows) {
  var maxScan = Math.min(rows.length, 12);
  var best = { score: -1, headerRows: 1, start: 0, map: {}, kinds: {} };
  var r;
  for (r = 0; r < maxScan; r += 1) {
    var row0 = (rows[r] || []).map(asText_);
    var folded = row0.map(fold_);
    var hasDni = folded.some(function (x) { return x === "dni" || x === "documento"; });
    var hasName = folded.some(function (x) { return x.indexOf("apellido") >= 0 || x.indexOf("nombre") >= 0 || x === "trabajador"; });
    if (!hasDni && !hasName) continue;
    var row1 = rows[r + 1] ? rows[r + 1].map(asText_) : [];
    var row2 = rows[r + 2] ? rows[r + 2].map(asText_) : [];
    var widthPad = Math.max(row0.length, row1.length, row2.length, 1);
    function padRow(row) {
      var copy = row.slice();
      while (copy.length < widthPad) copy.push("");
  return copy;
}
    row0 = padRow(row0);
    row1 = padRow(row1);
    row2 = padRow(row2);
    var filled0 = fillRight_(row0);
    var filled1 = fillRight_(row1);
    function isLeaf_(x) {
      var f = fold_(x);
      return f === "cantidad" || f === "importe" || f === "cant" || f === "hrs" || f === "horas";
    }
    var headerRows = 1;
    if (row2.some(isLeaf_)) headerRows = 3;
    else if (row1.some(isLeaf_)) headerRows = 2;
    var map = {};
    var kinds = {};
    var width = Math.max(filled0.length, filled1.length, row2.length, 1);
    var c;
    for (c = 0; c < width; c += 1) {
      var a = fold_(filled0[c]);
      var b = fold_(filled1[c]);
      var d = fold_(row2[c]);
      var ident = identityKey_(fold_(row0[c])) || identityKey_(fold_(row1[c])) || identityKey_(fold_(row2[c])) || identityKey_(a) || identityKey_(b);
      if (ident) { map[ident] = c; continue; }
      var group = headerRows === 3 ? (b || a) : (a.indexOf("ingreso") >= 0 ? b : a);
      var leaf = headerRows === 3 ? d : (headerRows === 2 ? b : "");
      var kind = incomeKind_(group) || incomeKind_(a) || incomeKind_(b);
      var qi = qtyOrImp_(leaf) || qtyOrImp_(b) || qtyOrImp_(a);
      if (kind === "impHeOnly") { map.impHe = c; kinds.he = true; continue; }
      if (!kind) continue;
      kinds[kind] = true;
      if (qi === "imp") map["imp" + cap_(kind)] = c;
      else map["hrs" + cap_(kind)] = c;
    }
    if (map.semana == null) {
      var z = findSemanaCol_(row0, row1, row2, width);
      if (z != null) map.semana = z;
    }
    var score = Object.keys(map).length + (map.dni != null ? 5 : 0) + (map.nombres != null ? 3 : 0);
    if (kinds.he || kinds.he25 || kinds.he100) score += 8;
    if (score > best.score) best = { score: score, headerRows: headerRows, start: r, map: map, kinds: kinds };
  }
  return best;
}

function headerMapFlat_(row) {
  var map = {};
  var i;
  for (i = 0; i < (row || []).length; i += 1) {
    var f = fold_(row[i]);
    if (!f || map[f] != null) continue;
    map[f] = i;
  }
  return map;
}
function colOf_(map, names) {
  var i;
  for (i = 0; i < names.length; i += 1) {
    if (map[names[i]] != null) return map[names[i]];
  }
  return null;
}
function isReporteHoras_(rows) {
  var scan = Math.min((rows || []).length, 6);
  var r;
  for (r = 0; r < scan; r += 1) {
    var m = headerMapFlat_(rows[r]);
    var hasDoc = colOf_(m, ["documento", "dni", "codigo trabajador"]) != null;
    var hasName = colOf_(m, ["trabajador", "apellidos y nombres", "nombres y apellidos"]) != null;
    var hasTotal = colOf_(m, ["total horas", "horas", "hrs"]) != null;
    var hasFecha = colOf_(m, ["fecha", "f trabajo", "f. trabajo"]) != null;
    var hasMacro = colOf_(m, ["macro partida", "ceco", "actividad", "codigo grupo", "grupo"]) != null;
    if (hasDoc && hasName && hasTotal && hasFecha && (hasMacro || colOf_(m, ["hora inicio", "hora fin", "horas pago"]) != null)) return r;
  }
  return -1;
}
function parseReporteHoras_(rows, sheetName) {
  var headerAt = isReporteHoras_(rows);
  if (headerAt < 0) {
    return { tipo: "desconocido", records: [], columnas: [], omitidas: 0 };
  }
  var mapFlat = headerMapFlat_(rows[headerAt]);
  var ix = {
    dni: colOf_(mapFlat, ["documento", "dni"]),
    codigo: colOf_(mapFlat, ["codigo trabajador"]),
    nombres: colOf_(mapFlat, ["trabajador", "apellidos y nombres", "nombres y apellidos", "nombre"]),
    cargo: colOf_(mapFlat, ["actividad", "partida presupuestaria", "tipo de planilla", "cargo"]),
    actividad: colOf_(mapFlat, ["actividad"]),
    area: colOf_(mapFlat, ["codigo grupo", "grupo", "area", "macro partida", "ceco"]),
    macro: colOf_(mapFlat, ["macro partida", "ceco"]),
    fundo: colOf_(mapFlat, ["fundo"]),
    etapa: colOf_(mapFlat, ["fundo", "etapa", "modulo"]),
    supervisor: colOf_(mapFlat, ["supervisor"]),
    fecha: colOf_(mapFlat, ["fecha", "f trabajo", "f. trabajo"]),
    ingreso: colOf_(mapFlat, ["f ingreso", "f. ingreso", "fecha ingreso"]),
    cese: colOf_(mapFlat, ["f cese", "f. cese", "fecha cese"]),
    hInicio: colOf_(mapFlat, ["h inicio", "hora inicio", "hora de inicio", "horainicio", "inicio"]),
    hFin: colOf_(mapFlat, ["h fin", "hora fin", "hora de fin", "horafin", "fin"]),
    hPago: colOf_(mapFlat, ["horas pago", "h pago", "hrs pago", "horas pagadas", "hora pago"]),
    total: colOf_(mapFlat, ["total horas", "suma h", "suma horas", "horas", "hrs"]),
  };
  function topKey_(mapObj, fallback) {
    var best = fallback || "";
    var bestHrs = -1;
    var keysMap = Object.keys(mapObj || {});
    var t;
    for (t = 0; t < keysMap.length; t += 1) {
      if (mapObj[keysMap[t]] > bestHrs) {
        bestHrs = mapObj[keysMap[t]];
        best = keysMap[t];
      }
    }
    return best;
  }
  var buckets = {};
  var areasSeen = {};
  function noteArea_(name) {
    var k = areaKey_(name);
    if (k) areasSeen[k] = 1;
  }
  var skipped = 0;
  var i;
  var lastFecha = "";
  var lastDni = "";
  var lastNombres = "";
  var usePago = ix.hPago != null;
  for (i = headerAt + 1; i < rows.length; i += 1) {
    var row = rows[i] || [];
    var empty = true;
    var k;
    for (k = 0; k < row.length; k += 1) {
      if (row[k] !== "" && row[k] != null) { empty = false; break; }
    }
    if (empty) continue;
    var nombres = asText_(cell_(row, ix.nombres)) || lastNombres;
    var dni = digits_(cell_(row, ix.dni) || cell_(row, ix.codigo)) || lastDni;
    var nomFold = fold_(nombres);
    if (nomFold === "total" || nomFold.indexOf("total general") === 0 || nomFold.indexOf("totales") === 0 || fold_(dni) === "total") {
      skipped += 1;
      continue;
    }
    if (!dni && !nombres) { skipped += 1; continue; }
    var fecha = parseDay_(cell_(row, ix.fecha));
    if (!fecha) fecha = parseDay_(cell_(row, ix.hInicio)) || parseDay_(cell_(row, ix.hFin));
    if (!fecha) fecha = lastFecha;
    if (!fecha) { skipped += 1; continue; }
    lastFecha = fecha;
    if (dni) lastDni = dni;
    if (nombres) lastNombres = nombres;
    var hi = formatClock_(cell_(row, ix.hInicio));
    var hf = formatClock_(cell_(row, ix.hFin));
    var hrsSeg = usePago ? horasPagoCell_(cell_(row, ix.hPago)) : 0;
    var hrsDia = hours_(asNumber_(cell_(row, ix.total)));
    if (!(hrsSeg > 0) && !(hrsDia > 0) && !hi && !hf) { skipped += 1; continue; }
    var area = asText_(cell_(row, ix.area));
    var macro = asText_(cell_(row, ix.macro));
    var actividad = asText_(cell_(row, ix.actividad)) || asText_(cell_(row, ix.cargo));
    var cargo = actividad || asText_(cell_(row, ix.cargo));
    var fundo = asText_(cell_(row, ix.fundo)) || asText_(cell_(row, ix.etapa));
    var supervisor = asText_(cell_(row, ix.supervisor));
    var key = dni + "|" + fecha;
    var b = buckets[key];
    if (!b) {
      b = {
        dni: dni,
        nombres: nombres,
        cargo: cargo,
        actividad: actividad,
        area: area,
        macro: macro,
        fundo: fundo,
        supervisor: supervisor,
        etapa: fundo,
        fechaIngreso: parseDay_(cell_(row, ix.ingreso)),
        fechaCese: parseDay_(cell_(row, ix.cese)),
        fecha: fecha,
        pagoSum: 0,
        segSum: 0,
        dayMax: 0,
        usedPago: false,
        turnos: [],
        areaHrs: {},
        actividadHrs: {},
        fundoHrs: {},
        supervisorHrs: {},
        hoja: sheetName || "",
        fila: i + 1,
      };
      buckets[key] = b;
    }
    if (hrsSeg > 0) {
      b.pagoSum += hrsSeg;
      b.usedPago = true;
    }
    if (hrsDia > 0) {
      b.segSum += hrsDia;
      if (hrsDia > b.dayMax) b.dayMax = hrsDia;
    }
    if (hi || hf) {
      b.turnos.push({
        hi: hi || "",
        hf: hf || "",
        ord: clockToMins_(hi || hf),
      });
    }
    var weight = hrsSeg > 0 ? hrsSeg : (hrsDia > 0 ? hrsDia : 0.01);
    if (nombres) b.nombres = nombres;
    if (cargo) b.cargo = cargo;
    if (actividad) {
      b.actividadHrs[actividad] = (b.actividadHrs[actividad] || 0) + weight;
      b.actividad = actividad;
      b.cargo = actividad;
    }
    if (area) {
      b.areaHrs[area] = (b.areaHrs[area] || 0) + weight;
      b.area = area;
      noteArea_(area);
    }
    if (macro) b.macro = macro;
    if (fundo) {
      b.fundoHrs[fundo] = (b.fundoHrs[fundo] || 0) + weight;
      b.fundo = fundo;
    }
    if (supervisor) {
      b.supervisorHrs[supervisor] = (b.supervisorHrs[supervisor] || 0) + weight;
      b.supervisor = supervisor;
    }
  }
  var records = [];
  var keys = Object.keys(buckets);
  for (i = 0; i < keys.length; i += 1) {
    var buck = buckets[keys[i]];
    var fromClocks = hoursFromTurnos_(buck.turnos);
    var fromSheet = hours_(
      buck.usedPago && buck.pagoSum > 0
        ? buck.pagoSum
        : (buck.segSum > 0 ? buck.segSum : buck.dayMax)
    );
    var total = hours_(fromClocks > 0 ? fromClocks : fromSheet);
    var topArea = topKey_(buck.areaHrs, buck.area || "");
    if (topArea) noteArea_(topArea);
    if (!(total > JORNADA_BASE)) {
      skipped += 1;
      continue;
    }
    var extras = hours_(total - JORNADA_BASE);
    var topAct = topKey_(buck.actividadHrs, buck.actividad || buck.cargo || "");
    var topFundo = topKey_(buck.fundoHrs, buck.fundo || "");
    var topSup = topKey_(buck.supervisorHrs, buck.supervisor || "");
    var rec = {
      dni: buck.dni,
      nombres: String(buck.nombres || "").toUpperCase(),
      cargo: String(topAct || "").toUpperCase(),
      actividad: String(topAct || "").toUpperCase(),
      area: areaFromRecord_(topArea || "", topAct || ""),
      macro: String(buck.macro || "").toUpperCase(),
      fundo: String(topFundo || "").toUpperCase(),
      supervisor: String(topSup || "").toUpperCase(),
      etapa: String(topFundo || "").toUpperCase(),
      jornal: 0,
      fechaIngreso: buck.fechaIngreso || "",
      fechaCese: buck.fechaCese || "",
      fecha: buck.fecha,
      hInicio: clocksFromTurnos_(buck.turnos, "hi"),
      hFin: clocksFromTurnos_(buck.turnos, "hf"),
      anio: Number(String(buck.fecha).slice(0, 4)) || 0,
      mes: Number(String(buck.fecha).slice(5, 7)) || 0,
      mesNombre: "",
      semana: isoWeek_(buck.fecha),
      hrs25: 0,
      imp25: 0,
      hrs35: 0,
      imp35: 0,
      hrs100: 0,
      imp100: 0,
      hrsHe: extras,
      impHe: 0,
      hrs: extras,
      imp: 0,
      totalHrs: total,
      jornada: JORNADA_BASE,
      split: false,
      hoja: buck.hoja,
      fila: buck.fila,
    };
    rec.mesNombre = rec.mes ? mesNombre_(rec.mes) : "";
    rec.fechaLarga = rec.fecha ? fechaLarga_(rec.fecha) : "";
    rec.fechaCorta = rec.fecha ? fechaCorta_(rec.fecha) : "";
    records.push(rec);
  }
  var areasList = Object.keys(areasSeen).sort(function (a, b) {
    return String(a).localeCompare(String(b));
  });
  return {
    tipo: "reporte_horas",
    records: records,
    areas: areasList,
    columnas: Object.keys(ix),
    omitidas: skipped,
  };
}

function parseAoA_(rows, sheetName, extraFecha) {
  rows = rows || [];
  if (isReporteHoras_(rows) >= 0) return parseReporteHoras_(rows, sheetName);
  var period = parseSheetPeriod_(sheetName || "");
  if (!period.fecha && extraFecha) {
    period.fecha = extraFecha;
    period.anio = Number(String(extraFecha).slice(0, 4)) || 0;
    period.mes = Number(String(extraFecha).slice(5, 7)) || 0;
    period.semana = isoWeek_(extraFecha);
  }
  var found = buildColumnMap_(rows);
  var map = found.map || {};
  var start = (found.start || 0) + (found.headerRows || 1);
  var hasSplitCols = map.hrs25 != null || map.imp25 != null || map.hrs35 != null || map.imp35 != null;
  var records = [];
  var skipped = 0;
  var i;
  for (i = start; i < rows.length; i += 1) {
    var row = rows[i] || [];
    var empty = true;
    var k;
    for (k = 0; k < row.length; k += 1) {
      if (row[k] !== "" && row[k] != null) { empty = false; break; }
    }
    if (empty) continue;
    var nombres = asText_(cell_(row, map.nombres));
    var dni = digits_(cell_(row, map.dni));
    var nomFold = fold_(nombres);
    if (nomFold === "total" || nomFold.indexOf("total general") === 0 || nomFold.indexOf("totales") === 0 || fold_(dni) === "total") {
      skipped += 1;
      continue;
    }
    if (!dni && !nombres) { skipped += 1; continue; }
    var rec = {
      dni: dni,
      nombres: nombres.toUpperCase(),
      cargo: asText_(cell_(row, map.cargo)).toUpperCase(),
      area: asText_(cell_(row, map.area)).toUpperCase(),
      etapa: asText_(cell_(row, map.etapa)).toUpperCase(),
      jornal: money_(asNumber_(cell_(row, map.jornal))),
      fechaIngreso: parseDay_(cell_(row, map.fechaIngreso)),
      fechaCese: parseDay_(cell_(row, map.fechaCese)),
      fecha: parseDay_(cell_(row, map.fecha)),
      anio: asNumber_(cell_(row, map.anio)) || 0,
      mes: 0,
      mesNombre: "",
      semana: weekNum_(cell_(row, map.semana)),
      hrs25: hours_(asNumber_(cell_(row, map.hrs25))),
      imp25: money_(asNumber_(cell_(row, map.imp25))),
      hrs35: hours_(asNumber_(cell_(row, map.hrs35))),
      imp35: money_(asNumber_(cell_(row, map.imp35))),
      hrs100: hours_(asNumber_(cell_(row, map.hrs100))),
      imp100: money_(asNumber_(cell_(row, map.imp100))),
      hrsHe: hours_(asNumber_(cell_(row, map.hrsHe))),
      impHe: money_(asNumber_(cell_(row, map.impHe))),
      hrs: 0,
      imp: 0,
      split: false,
      hoja: sheetName || "",
      fila: i + 1,
    };
    if (map.mes != null) {
      var mv = cell_(row, map.mes);
      var mi = monthIndex_(mv);
      rec.mes = mi >= 0 ? mi + 1 : asNumber_(mv);
    }
    rec.split = !!(hasSplitCols && (rec.hrs25 || rec.hrs35 || rec.imp25 || rec.imp35));
    if (rec.split) {
      rec.hrs = hours_(rec.hrs25 + rec.hrs35 + rec.hrs100);
      rec.imp = money_(rec.imp25 + rec.imp35 + rec.imp100);
  } else {
      rec.hrs = hours_(rec.hrsHe + rec.hrs100 + rec.hrs25 + rec.hrs35);
      rec.imp = money_(rec.impHe + rec.imp100 + rec.imp25 + rec.imp35);
    }
    if (!rec.fecha && period.fecha) rec.fecha = period.fecha;
    if (rec.fecha) {
      rec.anio = rec.anio || Number(String(rec.fecha).slice(0, 4));
      rec.mes = rec.mes || Number(String(rec.fecha).slice(5, 7));
      rec.semana = rec.semana || isoWeek_(rec.fecha);
    }
    if (!rec.anio) rec.anio = period.anio || 0;
    if (!rec.mes) rec.mes = period.mes || 0;
    if (!rec.semana) rec.semana = period.semana || 0;
    rec.mesNombre = rec.mes ? mesNombre_(rec.mes) : "";
    rec.fechaLarga = rec.fecha ? fechaLarga_(rec.fecha) : "";
    if (rec.hrs <= 0.0001 && rec.imp <= 0.0001) { skipped += 1; continue; }
    records.push(rec);
  }
  return {
    tipo: found.score > 0 ? "planilla" : "desconocido",
    records: records,
    columnas: Object.keys(map),
    omitidas: skipped,
  };
}

function cell_(row, idx) {
  if (idx == null || idx < 0) return "";
  return row[idx];
}

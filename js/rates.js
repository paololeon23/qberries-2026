/**
 * Importe HE desde remuneración local por DNI (normativa).
 *
 * Valor hora normal = jornalDiario ÷ 8
 * Primeras 2 h.e. → × 1.25 (25%)
 * Desde la 3.ª h.e. → × 1.35 (35%)
 *
 * Las horas extras (cantidad) siguen saliendo de jornada laboral 9.6 h
 * (Total − 9.6). Solo el valorizado usa ÷ 8 y los tramos 25/35.
 */
(function (root) {
  var QBE = root.QBE || (root.QBE = {});
  var KEY = "qbe.he.rates";
  var DIVISOR_HORA = 8;
  var TOPE_25 = 2;
  var FACTOR_25 = 1.25;
  var FACTOR_35 = 1.35;

  function money(n) {
    var x = Number(n);
    if (!isFinite(x)) return 0;
    return Math.round(x * 100) / 100;
  }
  function money6(n) {
    var x = Number(n);
    if (!isFinite(x)) return 0;
    return Math.round(x * 1e6) / 1e6;
  }
  function valorHoraNormal(jornalDiario) {
    var j = Number(jornalDiario);
    if (!(j > 0)) return 0;
    return money6(j / DIVISOR_HORA);
  }
  /** Parte HE en tramos 25% / 35% y calcula importes. */
  function calcHeImporte(jornalDiario, hrsHe) {
    var he = Math.max(0, Number(hrsHe) || 0);
    var vNormal = valorHoraNormal(jornalDiario);
    if (!(vNormal > 0) || !(he > 0)) {
      return {
        valorHoraNormal: vNormal,
        valorHora25: money6(vNormal * FACTOR_25),
        valorHora35: money6(vNormal * FACTOR_35),
        hrs25: 0,
        hrs35: 0,
        hrs100: 0,
        imp25: 0,
        imp35: 0,
        imp100: 0,
        impHe: 0,
        imp: 0,
        montoHora: money(vNormal * FACTOR_25),
      };
    }
    var v25 = money6(vNormal * FACTOR_25);
    var v35 = money6(vNormal * FACTOR_35);
    var hrs25 = Math.min(he, TOPE_25);
    var hrs35 = Math.max(0, he - TOPE_25);
    var imp25 = money6(hrs25 * v25);
    var imp35 = money6(hrs35 * v35);
    var impHe = money(imp25 + imp35);
    return {
      valorHoraNormal: vNormal,
      valorHora25: v25,
      valorHora35: v35,
      hrs25: money(hrs25),
      hrs35: money(hrs35),
      hrs100: 0,
      imp25: money(imp25),
      imp35: money(imp35),
      imp100: 0,
      impHe: impHe,
      imp: impHe,
      /* Referencia UI: tarifa del tramo 25% (primera hora extra). */
      montoHora: money(v25),
    };
  }
  function remunRate(rec) {
    if (!QBE.remuneracion) return null;
    var ymd = String((rec && rec.fecha) || "").slice(0, 10);
    /* Jornal vigente en la fecha de trabajo (Fecha registro + historial). */
    var t = QBE.remuneracion.byDniAt
      ? QBE.remuneracion.byDniAt(rec && rec.dni, ymd)
      : (QBE.remuneracion.byDni ? QBE.remuneracion.byDni(rec && rec.dni) : null);
    if (!t || !(Number(t.jornalDiario) > 0)) return null;
    var desde = t.fechaRegistro || t.fechaIngreso || "2000-01-01";
    if (ymd && t.fechaIngreso && ymd < String(t.fechaIngreso).slice(0, 10)) return null;
    var vNormal = valorHoraNormal(t.jornalDiario);
    return {
      id: "REM-" + t.dni,
      tipo: "usuario",
      key: t.dni,
      nombre: t.nombres || t.dni,
      montoHora: money(vNormal * FACTOR_25),
      valorHoraNormal: vNormal,
      desde: desde,
      hasta: "",
      source: "remuneracion",
      jornalDiario: Number(t.jornalDiario) || 0,
    };
  }
  function rateFor(rec) {
    return remunRate(rec);
  }
  function apply(records) {
    (records || []).forEach(function (rec) {
      if (!rec) return;
      var rate = rateFor(rec);
      var he = Number(rec.hrsHe) || Number(rec.hrs) || 0;
      if (!rate) {
        rec.montoHora = 0;
        rec.valorHoraNormal = 0;
        rec.hrs25 = 0;
        rec.hrs35 = 0;
        rec.hrs100 = 0;
        rec.imp25 = 0;
        rec.imp35 = 0;
        rec.imp100 = 0;
        rec.impHe = 0;
        rec.imp = 0;
        rec.split = false;
        return;
      }
      var calc = calcHeImporte(rate.jornalDiario, he);
      rec.montoHora = calc.montoHora;
      rec.valorHoraNormal = calc.valorHoraNormal;
      rec.hrs25 = calc.hrs25;
      rec.hrs35 = calc.hrs35;
      rec.hrs100 = 0;
      rec.imp25 = calc.imp25;
      rec.imp35 = calc.imp35;
      rec.imp100 = 0;
      rec.impHe = calc.impHe;
      rec.imp = calc.imp;
      rec.split = calc.hrs35 > 0;
    });
    return records || [];
  }
  function clearLegacy() {
    try {
      if (root.localStorage) root.localStorage.removeItem(KEY);
    } catch (err) {}
  }

  QBE.rates = {
    KEY: KEY,
    DIVISOR_HORA: DIVISOR_HORA,
    TOPE_25: TOPE_25,
    FACTOR_25: FACTOR_25,
    FACTOR_35: FACTOR_35,
    list: function () { return []; },
    upsert: function () { throw new Error("Las tarifas manuales ya no se usan."); },
    remove: function () {},
    clear: clearLegacy,
    rateFor: rateFor,
    remunRate: remunRate,
    apply: apply,
    money: money,
    valorHoraNormal: valorHoraNormal,
    calcHeImporte: calcHeImporte,
  };
})(typeof window !== "undefined" ? window : globalThis);

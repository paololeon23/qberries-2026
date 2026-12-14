# -*- coding: utf-8 -*-
"""Convierte Remuneración (12).xlsx → data/remuneracion.json + remuneracion.pack.js."""
import json
import os
import re
import sys
from datetime import date, datetime

try:
    import openpyxl
except ImportError:
    sys.exit("pip install openpyxl")

XLSX = r"c:\Users\CRISTOPHERPAOLOLEONA\Downloads\Remuneración (12).xlsx"
OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "data")
JORNADA = 9.6


def main():
    wb = openpyxl.load_workbook(XLSX, data_only=True)
    ws = wb["RemuneracionTrabajador"]
    out = []
    seen = set()
    skipped = []

    for r in ws.iter_rows(min_row=6, max_row=ws.max_row, values_only=True):
        if not r:
            continue
        codigo = str(r[1] or "").strip()
        nombres = str(r[2] or "").strip().upper()
        dni_raw = str(r[3] or "").strip()
        dni = re.sub(r"\D", "", dni_raw)

        if codigo.lower() == "total" or nombres.lower() == "total" or (not dni and not nombres):
            skipped.append(("skip", codigo, nombres, dni_raw, r[10]))
            continue
        if not dni:
            skipped.append(("no-dni", codigo, nombres, dni_raw, r[10]))
            continue
        if dni in seen:
            skipped.append(("dup", codigo, nombres, dni, r[10]))
            continue
        seen.add(dni)

        gerencia = str(r[4] or "").strip().upper()
        area_mayor = str(r[5] or "").strip().upper()
        area = str(r[6] or "").strip().upper() or area_mayor

        fi = r[8]
        if isinstance(fi, datetime):
            fi = fi.date().isoformat()
        elif isinstance(fi, date):
            fi = fi.isoformat()
        else:
            s = str(fi or "").strip()
            m = re.match(r"(\d{4}-\d{2}-\d{2})", s)
            fi = m.group(1) if m else ""

        af = str(r[9] or "").strip().lower()
        afam = af in ("si", "sí", "s", "yes", "1", "true")

        try:
            jornal = round(float(r[10] or 0), 2)
        except (TypeError, ValueError):
            jornal = 0.0

        if jornal <= 0 or jornal > 500:
            skipped.append(("bad-jornal", codigo, nombres, dni, jornal))
            continue

        out.append(
            {
                "codigo": codigo,
                "dni": dni,
                "nombres": nombres,
                "gerencia": gerencia,
                "areaMayor": area_mayor,
                "area": area,
                "fechaIngreso": fi,
                "afam": afam,
                "jornalDiario": jornal,
                "montoHoraHe": round(jornal / JORNADA, 4),
            }
        )

    out.sort(key=lambda t: (t["nombres"], t["dni"]))
    pack = {
        "app": "QBerries Horas Extras",
        "sourceFile": "Remuneración (12).xlsx",
        "sheet": "RemuneracionTrabajador",
        "generatedAt": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
        "version": "2026-12-13-r12",
        "jornadaBase": JORNADA,
        "montoFormula": "jornalDiario / jornadaBase",
        "moneda": "PEN",
        "total": len(out),
        "trabajadores": out,
    }

    os.makedirs(OUT_DIR, exist_ok=True)
    json_path = os.path.join(OUT_DIR, "remuneracion.json")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(pack, f, ensure_ascii=False, indent=2)

    js_path = os.path.join(OUT_DIR, "remuneracion.pack.js")
    with open(js_path, "w", encoding="utf-8") as f:
        f.write("/* Auto: Remuneración (12).xlsx → catálogo local sueldos. No editar a mano. */\n")
        f.write("(function(root){root.QBE_REMUN_PACK=")
        json.dump(pack, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";})(typeof window!==\"undefined\"?window:globalThis);\n")

    print("workers", len(out))
    print("skipped", skipped)
    print("json_bytes", os.path.getsize(json_path))
    print("pack_bytes", os.path.getsize(js_path))
    print("sample", out[0]["dni"], out[0]["jornalDiario"], out[0]["montoHoraHe"])


if __name__ == "__main__":
    main()

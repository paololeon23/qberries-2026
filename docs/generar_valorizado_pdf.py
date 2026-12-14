# -*- coding: utf-8 -*-
"""Genera PDF con la formula normativa de Valorizado HE."""
from __future__ import annotations

from pathlib import Path


def esc(s: str) -> str:
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def latin1(s: str) -> str:
    table = str.maketrans(
        {
            "á": "a", "é": "e", "í": "i", "ó": "o", "ú": "u",
            "Á": "A", "É": "E", "Í": "I", "Ó": "O", "Ú": "U",
            "ñ": "n", "Ñ": "N", "ü": "u", "¿": "?", "¡": "!",
            "—": "-", "–": "-", "·": "-", "÷": "/", "×": "x",
            "%": "%",
        }
    )
    return "".join(ch if ord(ch) < 128 else "?" for ch in s.translate(table))


def page_stream(lines: list[tuple[str, float, bool]], height: float = 841.89) -> bytes:
    parts = ["BT"]
    y = height - 52
    left = 48
    for text, size, bold in lines:
        font = "/F2" if bold else "/F1"
        if y < 48:
            break
        parts.append(f"{font} {size:.1f} Tf")
        parts.append(f"1 0 0 1 {left:.1f} {y:.1f} Tm")
        parts.append(f"({esc(latin1(text))}) Tj")
        y -= size + (9 if bold and size >= 13 else 5)
    parts.append("ET")
    return "\n".join(parts).encode("latin-1", errors="replace")


def build_pdf(out_path: Path) -> None:
    lines: list[tuple[str, float, bool]] = [
        ("QBerries - Horas Extras", 16, True),
        ("Calculo de Valorizado HE (normativa)", 13, True),
        ("", 8, False),
        ("1) Horas extras del dia", 12, True),
        ("Jornada laboral de control = 9.6 h (reloj / Excel).", 10, False),
        ("  HE = max(0, Total horas del dia - 9.6)", 11, True),
        ("", 10, False),
        ("2) Valor hora (pago)", 12, True),
        ("  Valor hora normal = Jornal diario / 8", 11, True),
        ("  HE 25% = Valor hora normal x 1.25", 11, True),
        ("  HE 35% = Valor hora normal x 1.35", 11, True),
        ("", 10, False),
        ("3) Tramos de pago", 12, True),
        ("  Primeras 2 horas extras -> 25%", 11, True),
        ("  Desde la 3a hora extra -> 35%", 11, True),
        ("", 8, False),
        ("  hrs25 = min(HE, 2)", 11, True),
        ("  hrs35 = max(0, HE - 2)", 11, True),
        ("  Imp25 = hrs25 x (jornal/8) x 1.25", 11, True),
        ("  Imp35 = hrs35 x (jornal/8) x 1.35", 11, True),
        ("  Valorizado = Imp25 + Imp35", 11, True),
        ("", 12, False),
        ("4) Ejemplo A - Jornal S/ 41.00 · 1.5 HE", 12, True),
        ("  Hora normal = 41 / 8 = 5.125", 10, False),
        ("  Hora 25% = 5.125 x 1.25 = 6.40625", 10, False),
        ("  Importe = 1.5 x 6.40625 = S/ 9.61", 10, False),
        ("", 10, False),
        ("5) Ejemplo B - Jornal S/ 50.00 · 3 HE", 12, True),
        ("  Hora normal = 50 / 8 = 6.25", 10, False),
        ("  2 h al 25% = 2 x 7.8125 = 15.625", 10, False),
        ("  1 h al 35% = 1 x 8.4375 = 8.4375", 10, False),
        ("  Total = S/ 24.06", 10, False),
        ("", 12, False),
        ("Notas", 12, True),
        ("- 9.6 define cuantas HE hay; 8 define el valor hora de pago.", 10, False),
        ("- Sin jornal en Area y sueldos -> importe 0.", 10, False),
        ("- Codigo: js/rates.js · js/remuneracion.js", 10, False),
    ]
    stream = page_stream(lines)
    content_obj = (
        f"<< /Length {len(stream)} >>\nstream\n".encode("latin-1")
        + stream
        + b"\nendstream"
    )
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] "
            b"/Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>"
        ),
        content_obj,
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
    ]
    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for i, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out.extend(f"{i} 0 obj\n".encode("latin-1"))
        out.extend(obj)
        out.extend(b"\nendobj\n")
    xref = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n".encode("latin-1"))
    out.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        out.extend(f"{off:010d} 00000 n \n".encode("latin-1"))
    out.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode(
            "latin-1"
        )
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(bytes(out))


if __name__ == "__main__":
    dest = Path(__file__).resolve().parent / "Valorizado_HE_formula.pdf"
    build_pdf(dest)
    print(dest)

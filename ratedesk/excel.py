"""Read Excel in memory, map headers and build a fresh, formula-safe BOQ."""

from io import BytesIO
from zipfile import ZipFile
from decimal import Decimal, ROUND_HALF_UP
import math
import re
import textwrap
import openpyxl
import xlrd
import xlsxwriter
from .rates import norm, ZONES, EDITIONS, integer

MAX_ROWS = 15000
MAX_COLS = 160
MAX_CELLS = 600000
ALIASES = {
    "description": (
        "item",
        "description",
        "item description",
        "particulars",
        "description of work",
        "work description",
        "description of items",
        "name of item",
        "item name",
        "material",
        "name of work",
        "particular",
        "details",
        "boq description",
        "description of item",
        "item details",
        "বিবরণ",
    ),
    "code": (
        "pwd code",
        "pwd item",
        "item code",
        "pwd item code",
        "pwd item no",
        "sor code",
        "code",
        "item no",
        "schedule code",
        "item number",
    ),
    "qty": (
        "quantity",
        "qty",
        "qnty",
        "quantities",
        "total qty",
        "boq qty",
        "total quantity",
        "q ty",
        "পরিমাণ",
    ),
    "unit": ("unit", "uom", "unit of measure", "units", "unit type", "একক"),
    "spec": (
        "spec",
        "specification",
        "specifications",
        "technical specifications",
        "technical specification",
        "size",
        "specs",
    ),
}


def text(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def detect(row):
    mapping = {}
    for i, v in enumerate(row):
        val = re.sub(r"[.:_()/\s-]+", " ", norm(v)).strip()
        for field, variants in ALIASES.items():
            if val in variants:
                mapping.setdefault(field, i)
    return mapping


def unpack(raw, kind):
    """Keep compact raw cells only until mapping is confirmed. Never use uploaded filenames."""
    result = []
    count = 0
    remaining = MAX_ROWS + 200

    def read(name, rows):
        nonlocal count, remaining
        body = []
        best = (-1, 0, {})
        for index, row in enumerate(rows):
            remaining -= 1
            if remaining < 0 or len(row) > MAX_COLS:
                raise ValueError(
                    "Workbook exceeds the row or column limit. Split it into smaller files."
                )
            vals = list(row)
            while vals and vals[-1] in (None, ""):
                vals.pop()
            count += len(vals)
            if count > MAX_CELLS:
                raise ValueError(
                    "Workbook exceeds 600,000 cells. Remove unused columns."
                )
            body.append(vals)
            if index < 60 and vals:
                m = detect(vals)
                score = len(m) + 3 * ("description" in m) + 2 * ("qty" in m)
                if score > best[0]:
                    best = score, index, m
        if best[0] >= 0:
            result.append(
                {"name": name, "rows": body, "header": best[1], "map": best[2]}
            )

    try:
        if kind == "xlsx":
            with ZipFile(BytesIO(raw)) as z:
                entries = z.infolist()
                if (
                    len(entries) > 3000
                    or sum(i.file_size for i in entries) > 45 * 1024 * 1024
                ):
                    raise ValueError("Workbook is too large when expanded.")
                if any("vbaproject" in i.filename.lower() for i in entries):
                    raise ValueError("Save a macro-free .xlsx copy first.")
            wb = openpyxl.load_workbook(
                BytesIO(raw), read_only=True, data_only=True, keep_links=False
            )
            try:
                for ws in wb.worksheets:
                    if ws.sheet_state != "visible":
                        continue
                    ws.reset_dimensions()
                    read(ws.title, ws.iter_rows(values_only=True))
            finally:
                wb.close()
        elif kind == "xls":
            wb = xlrd.open_workbook(file_contents=raw, on_demand=True)
            try:
                for ws in wb.sheets():
                    if ws.visibility == 0:
                        read(ws.name, (ws.row_values(i) for i in range(ws.nrows)))
            finally:
                wb.release_resources()
        else:
            raise ValueError("Choose an .xlsx or .xls file.")
    except ValueError as exc:
        if str(exc).startswith(("Workbook ", "Save a ", "Choose an ")):
            raise
        raise ValueError(
            "Invalid cells. Re-save the workbook in Excel and try again."
        ) from None
    except Exception:
        raise ValueError(
            "Cannot read workbook. Use a valid, unencrypted .xlsx or .xls file."
        ) from None
    if not result:
        raise ValueError("No visible worksheet with data was found.")
    return result


def preview(sheet, index, header):
    header = integer(header, 0, len(sheet["rows"]) - 1)
    data = sheet["rows"]
    n = max(map(len, data))
    return {
        "id": index,
        "name": sheet["name"],
        "length": len(data),
        "header": header,
        "map": detect(data[header]),
        "names": [text(x)[:100] for x in data[header]] + [""] * (n - len(data[header])),
    }


def quantity(value):
    try:
        s = text(value)
        if re.fullmatch(r"[+-]?\d{1,3}(,\d{3})+(\.\d+)?", s):
            s = s.replace(",", "")
        v = float(s)
        if math.isfinite(v) and abs(v) <= 1e12:
            return v
    except (TypeError, ValueError):
        pass
    return None


def mapped(sheets, configs):
    output = []
    used = set()
    for cfg in configs:
        sid = integer(cfg["id"], 0, len(sheets) - 1)
        if sid in used:
            raise ValueError("A sheet can only be selected once.")
        used.add(sid)
        sheet = sheets[sid]
        start = integer(cfg["header"], 0, len(sheet["rows"]) - 1) + 1
        cols = {
            k: integer(v, 0, MAX_COLS - 1)
            for k, v in cfg["map"].items()
            if k in ALIASES and v not in (None, "", -1)
        }
        if not ("code" in cols or "description" in cols) or "qty" not in cols:
            raise ValueError("Select a quantity column and either an item or PWD code.")
        if len(cols) != len(set(cols.values())):
            raise ValueError("Choose a different column for each field.")
        for n, row in enumerate(sheet["rows"][start:], start + 1):

            def cell(k):
                ix = cols.get(k, len(row))
                return text(row[ix]) if ix < len(row) else ""

            desc, code, u, q = (
                cell("description"),
                cell("code").rstrip("."),
                cell("unit"),
                cell("qty"),
            )
            if not (desc or code or q):
                continue
            if (
                re.fullmatch(
                    r"(?:grand\s+|sub\s*)?total(?:\s+(?:amount|bdt|tk))?[:.]?",
                    norm(desc),
                )
                and not code
            ):
                continue
            if "qty" in detect(row) and "description" in detect(row):
                continue
            if cell("spec"):
                desc = (desc + " · " + cell("spec")).strip(" ·")
            if len(output) >= MAX_ROWS:
                raise ValueError("At most 15,000 BOQ rows can be processed at once.")
            qty = quantity(q)
            reason = ""
            if not desc and not code:
                reason = "Missing item or PWD code."
            elif qty is None:
                reason = "Missing or invalid quantity. Check formula results and section headings."
            elif len(desc) > 1600 or len(code) > 48 or len(u) > 36:
                reason = (
                    "One or more item fields are too long. Shorten and upload again."
                )
            output.append(
                {
                    "id": len(output),
                    "sheet": sheet["name"],
                    "row": n,
                    "description": desc[:32000],
                    "code": code,
                    "unit": u,
                    "qty": qty,
                    "original_qty": q,
                    "state": "review" if reason else "queued",
                    "note": reason,
                    "invalid": bool(reason),
                    "rate": None,
                    "candidate": None,
                }
            )
    if not output:
        raise ValueError(
            "No items below the chosen header. Check the column selections."
        )
    return output


def _book():
    stream = BytesIO()
    wb = xlsxwriter.Workbook(
        stream,
        {"in_memory": True, "strings_to_urls": False, "strings_to_formulas": False},
    )
    wb.set_properties({"title": "RateDesk • PWD pricing", "author": "RateDesk"})

    def fmt(**kw):
        return wb.add_format(
            {
                "font_name": "Calibri",
                "font_size": 11,
                "font_color": "#16354A",
                "align": "center",
                "valign": "vcenter",
                "border": 1,
                "border_color": "#D7E3E6",
                **kw,
            }
        )

    f = {
        "title": fmt(
            bg_color="#123046",
            font_color="#FFFFFF",
            font_size=16,
            bold=True,
            align="left",
            indent=1,
        ),
        "sub": fmt(
            bg_color="#E3F4F1",
            font_color="#13675D",
            align="left",
            indent=1,
            text_wrap=True,
        ),
        "head": fmt(bg_color="#116C65", font_color="white", bold=True, text_wrap=True),
        "text": fmt(text_wrap=True),
        "item": fmt(align="left", indent=1, text_wrap=True),
        "cost": fmt(
            num_format="#,##0.00;[Red](#,##0.00);0.00", bg_color="#F0F9F7", bold=True
        ),
        "price": fmt(num_format="#,##0.00", font_color="#165999"),
        "warn": fmt(bg_color="#FFF3D7", font_color="#935917", text_wrap=True),
        "ok": fmt(bg_color="#E6F7EF", font_color="#19694E", text_wrap=True),
        "link": fmt(font_color="#166BC0", underline=1),
    }
    return wb, stream, f


def table(wb, f, name, title, detail, cols, widths, freeze=1):
    ws = wb.add_worksheet(name)
    ws.hide_gridlines(2)
    ws.set_tab_color("#10776C")
    ws.set_landscape()
    ws.fit_to_pages(1, 0)
    ws.freeze_panes(4, freeze)
    ws.repeat_rows(0, 3)
    ws.set_row(0, 34)
    ws.set_row(1, 30)
    ws.set_row(2, 7)
    ws.set_row(3, 31)
    ws.merge_range(0, 0, 0, len(cols) - 1, title, f["title"])
    ws.merge_range(1, 0, 1, len(cols) - 1, detail, f["sub"])
    for i, (label, w) in enumerate(zip(cols, widths)):
        ws.set_column(i, i, w)
        ws.write(3, i, label, f["head"])
    return ws


def template():
    wb, b, f = _book()
    ws = table(
        wb,
        f,
        "BOQ",
        "Bill of quantities",
        "Enter one item per line. Use the PWD item code when available. Recalculate formulas before upload.",
        ["PWD Code", "Item description", "Specification", "Unit", "Qty"],
        [18, 48, 44, 16, 14],
    )
    for i in range(4, 44):
        ws.set_row(i, 24)
        for j in range(5):
            ws.write_blank(i, j, None, f["text"])
    ws.data_validation(
        4,
        4,
        15003,
        4,
        {
            "validate": "decimal",
            "criteria": "between",
            "minimum": -1e12,
            "maximum": 1e12,
        },
    )
    wb.close()
    return b.getvalue()


def export(rows, ed, zone):
    from xlsxwriter.utility import xl_col_to_name as letter

    wb, b, f = _book()
    zones = [i for i, z in enumerate(ZONES) if zone in ("all", z)]
    names = [ZONES[i] for i in zones]
    title = EDITIONS[ed].replace("•", "/") + "   •   BDT"
    missing = sum(r["rate"] is None for r in rows)
    complete = f"{len(rows) - missing:,} of {len(rows):,} rows priced. " + (
        "Partial totals exclude unpriced rows." if missing else "All rows priced."
    )
    cols = (
        ["Item", "Qty"]
        + [z + " rate" for z in names]
        + [z + " amount" for z in names]
        + ["Unit", "PWD code", "Status", "Input sheet", "Row"]
    )
    boq = table(
        wb,
        f,
        "Priced BOQ",
        "Priced bill of quantities   /   " + title,
        complete,
        cols,
        [46, 12] + [17] * len(names) + [20] * len(names) + [13, 18, 18, 21, 9],
        2,
    )
    summary = table(
        wb,
        f,
        "Summary",
        "Cost summary   /   " + title,
        complete,
        ["Region", "Priced lines", "Unpriced lines", "Subtotal (BDT)"],
        [27, 20, 22, 28],
    )
    refs = table(
        wb,
        f,
        "References",
        "Source register   /   " + title,
        "Verify the source page and scope before tender submission. PDF links open the schedule online.",
        [
            "BOQ row",
            "PWD code",
            "Schedule description",
            "Scope",
            "Unit",
            "PDF page",
            "Source",
            "Basis",
        ],
        [12, 18, 65, 58, 12, 12, 20, 19],
    )
    review = table(
        wb,
        f,
        "Review",
        "Unpriced items   /   " + title,
        "These rows need attention. No estimated or zero rates were inserted.",
        ["Input sheet", "Row", "Item", "Code", "Unit", "Input qty", "Reason"],
        [20, 9, 46, 19, 14, 15, 56],
    )
    amounts = [0.0] * len(names)
    k = t = 4
    for i, r in enumerate(rows, 4):
        rate = r["rate"]
        name = r["description"] or r["code"]
        height = min(400, max(31, 16 * (len(textwrap.wrap(name, 41)) + 1)))
        boq.set_row(i, height)
        boq.write_string(i, 0, name, f["item"])
        boq.write(i, 1, r["qty"], f["text"])
        for j, idx in enumerate(zones):
            col = 2 + j
            v = rate["rates"][idx] if rate else None
            boq.write(i, col, v, f["price"])
            x = letter(col) + str(i + 1)
            formula = f'=IF(COUNT(B{i + 1},{x})=2,ROUND(B{i + 1}*{x},2),"")'
            cached = ""
            if rate:
                cached = float(
                    (Decimal(str(v)) * Decimal(str(r["qty"]))).quantize(
                        Decimal("0.01"), rounding=ROUND_HALF_UP
                    )
                )
                amounts[j] += cached
            boq.write_formula(i, col + len(names), formula, f["cost"], cached)
        values = [
            r["unit"] or (rate or {}).get("unit", ""),
            (rate or {}).get("code", r["code"]),
            "Priced" if rate else "Review",
            r["sheet"],
            r["row"],
        ]
        for j, v in enumerate(values):
            (boq.write_string if isinstance(v, str) else boq.write)(
                i,
                2 + len(names) * 2 + j,
                v,
                f["text" if j != 2 else ("ok" if rate else "warn")],
            )
        if rate:
            refs.set_row(
                t,
                min(
                    400,
                    17
                    * (
                        1
                        + max(
                            len(textwrap.wrap(rate["description"], 59)),
                            len(textwrap.wrap(rate["context"], 52)),
                        )
                    ),
                ),
            )
            for j, v in enumerate(
                [
                    i + 1,
                    rate["code"],
                    rate["description"],
                    rate["context"],
                    rate["unit"],
                    rate["page"],
                ]
            ):
                (refs.write_string if isinstance(v, str) else refs.write)(
                    t, j, v, f["item" if j in (2, 3) else "text"]
                )
            refs.write_url(t, 6, rate["url"], f["link"], "Open PWD PDF")
            refs.write(t, 7, r["state"].capitalize(), f["ok"])
            t += 1
        else:
            review.set_row(k, max(height, 53))
            for j, v in enumerate(
                [
                    r["sheet"],
                    r["row"],
                    name,
                    r["code"],
                    r["unit"],
                    r["original_qty"],
                    r["note"],
                ]
            ):
                (review.write_string if isinstance(v, str) else review.write)(
                    k, j, v, f["warn" if j == 6 else "text"]
                )
            k += 1
    for ws, end, ncols in (
        (boq, len(rows) + 4, len(cols)),
        (refs, t, 8),
        (review, k, 7),
    ):
        if end > 4:
            ws.autofilter(3, 0, end - 1, ncols - 1)
        else:
            ws.merge_range(
                4,
                0,
                4,
                ncols - 1,
                "All rows priced." if ws == review else "No priced rows.",
                f["sub"],
            )
    for j, z in enumerate(names):
        col = letter(2 + len(names) + j)
        area = f"'Priced BOQ'!{col}5:{col}{len(rows) + 4}"
        summary.set_row(4 + j, 32)
        summary.write(4 + j, 0, z, f["text"])
        summary.write_formula(4 + j, 1, f"=COUNT({area})", f["ok"], len(rows) - missing)
        summary.write_formula(
            4 + j,
            2,
            f"=ROWS({area})-B{5 + j}",
            f["warn" if missing else "text"],
            missing,
        )
        summary.write_formula(
            4 + j,
            3,
            f'=IF(B{5 + j}>0,SUM({area}),"")',
            f["cost"],
            round(amounts[j], 2) if missing < len(rows) else "",
        )
    wb.close()
    return b.getvalue()


def estimate_report(data):
    """Write a new all-region BOQ with cached line results and live Excel formulas."""
    from xlsxwriter.utility import xl_col_to_name

    wb, output, f = _book()
    edition = EDITIONS[data["edition"]]
    head = [label for zone in ZONES for label in (zone + " rate", zone + " amount")]
    sheet = table(
        wb,
        f,
        "Estimate",
        "Regional cost estimate   /   " + edition,
        "Amounts in BDT. Change the quantity or a unit rate to recalculate the four regional totals.",
        ["PWD code", "Item description", "Unit", "Quantity", *head],
        [18, 49, 12, 15, *([17, 20] * 4)],
        2,
    )
    summary = table(
        wb,
        f,
        "Summary",
        "Regional totals   /   " + edition,
        "Each region is a separate estimate for the same bill of quantities.",
        ["Region", "Items", "Grand total (BDT)"],
        [24, 15, 28],
    )
    refs = table(
        wb,
        f,
        "References",
        "PWD schedule references   /   " + edition,
        "Check the linked source and scope before using these prices in a tender.",
        [
            "PWD code",
            "Item description",
            "Specification and scope",
            "Unit",
            "Chapter",
            "PDF page",
            "Source",
            "Status",
        ],
        [18, 50, 68, 14, 13, 12, 20, 15],
    )
    qty_format = wb.add_format(
        {
            "num_format": "General",
            "border": 1,
            "border_color": "#D7E3E6",
            "bg_color": "#FFF7E7",
            "align": "center",
            "valign": "vcenter",
            "font_color": "#714B0F",
        }
    )
    for idx, record in enumerate(data["items"], 4):
        r = record["rate"]
        height = max(36, min(400, 17 * (len(textwrap.wrap(r["description"], 44)) + 1)))
        sheet.set_row(idx, height)
        refs.set_row(
            idx, max(height, min(400, 17 * (len(textwrap.wrap(r["context"], 60)) + 1)))
        )
        for col, k in enumerate(("code", "description", "unit")):
            sheet.write_string(idx, col, r[k], f["item" if col == 1 else "text"])
        sheet.write_number(idx, 3, float(record["qty"]), qty_format)
        for j, price in enumerate(r["rates"]):
            col = 4 + 2 * j
            sheet.write_number(idx, col, price, f["price"])
            sheet.write_formula(
                idx,
                col + 1,
                f"=ROUND($D{idx + 1}*{xl_col_to_name(col)}{idx + 1},2)",
                f["cost"],
                float(record["amounts"][j]),
            )
        for col, k in enumerate(
            ("code", "description", "context", "unit", "section", "page")
        ):
            refs.write(idx, col, r[k], f["item" if col in (1, 2) else "text"])
        refs.write_url(idx, 6, r["url"], f["link"], "Open PWD PDF")
        refs.write_string(idx, 7, r["state"].capitalize(), f["ok"])
    count = len(data["items"])
    end = count + 4
    sheet.autofilter(3, 0, end - 1, 11)
    refs.autofilter(3, 0, end - 1, 7)
    sheet.data_validation(
        4, 3, end - 1, 3, {"validate": "decimal", "criteria": ">", "value": 0}
    )
    sheet.set_row(end, 32)
    sheet.merge_range(end, 0, end, 3, "Grand total (BDT)", f["head"])
    for j, zone in enumerate(ZONES):
        col = 5 + 2 * j
        letter = xl_col_to_name(col)
        amount = float(data["totals"][j])
        sheet.write_string(end, col - 1, zone, f["head"])
        sheet.write_formula(
            end, col, f"=ROUND(SUM({letter}5:{letter}{end}),2)", f["cost"], amount
        )
        summary.set_row(4 + j, 32)
        summary.write_string(4 + j, 0, zone, f["text"])
        summary.write_number(4 + j, 1, count, f["text"])
        summary.write_formula(
            4 + j, 2, f"=Estimate!{letter}{end + 1}", f["cost"], amount
        )
    wb.close()
    return output.getvalue()


def project_book(p):
    """Use just the project's regional projection, including saved PDF references."""
    wb, stream, f = _book()
    zone = p["region"]
    label = f"{zone}  •  PWD {EDITIONS[p['edition']]}  •  BDT"
    title = p["name"]
    ws = table(
        wb,
        f,
        "Estimate",
        title,
        label,
        [
            "PWD code",
            "Description",
            "Unit",
            "Quantity",
            f"{zone} rate (BDT)",
            "Amount (BDT)",
        ],
        [19, 57, 14, 16, 22, 23],
    )
    specs = table(
        wb,
        f,
        "References",
        title,
        label + ("  •  " + p["description"] if p["description"] else ""),
        ["PWD code", "Description", "Specification / scope", "Section", "PDF page"],
        [19, 45, 58, 14, 15],
    )
    for sheet in [ws, specs]:
        sheet.set_row(0, 50 if len(title) > 65 else 34)
    specs.set_row(1, 30 + 15 * (len(p["description"]) // 90))
    for i, line in enumerate(p["items"], 4):
        r = line["rate"]
        n = i + 1
        for sheet, width in [(ws, 51), (specs, 39)]:
            sheet.write_string(i, 0, r["code"], f["text"])
            sheet.write_string(i, 1, r["description"], f["text"])
            height = max(
                len(textwrap.wrap(r["description"], width)),
                len(textwrap.wrap(r["context"] or "", 50)) if sheet == specs else 1,
            )
            sheet.set_row(i, min(400, max(32, 16 * height + 10)))
        ws.write_string(i, 2, r["unit"], f["text"])
        ws.write_number(i, 3, float(line["qty"]), f["text"])
        ws.write_number(i, 4, r["price"], f["price"])
        ws.write_formula(i, 5, f"=ROUND(D{n}*E{n},2)", f["cost"], float(line["amount"]))
        specs.write_string(i, 2, r["context"] or "—", f["text"])
        specs.write_string(i, 3, str(r["section"]), f["text"])
        specs.write_url(i, 4, r["url"], f["link"], "Page " + str(r["page"]))
    end = 4 + len(p["items"])
    ws.set_row(end, 30)
    ws.merge_range(end, 0, end, 4, zone + " grand total (BDT)", f["head"])
    if end > 4:
        ws.write_formula(
            end, 5, f"=ROUND(SUM(F5:F{end}),2)", f["cost"], float(p["total"])
        )
        ws.data_validation(
            4,
            3,
            end - 1,
            3,
            {
                "validate": "decimal",
                "criteria": "between",
                "minimum": 0.000001,
                "maximum": 99999999.999999,
            },
        )
    else:
        ws.write_number(end, 5, 0, f["cost"])
    wb.close()
    return stream.getvalue()

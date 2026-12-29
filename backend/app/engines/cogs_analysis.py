"""Product costs for Finance. Reuse channel rules and retain missing costs as unknown."""
from collections import Counter, defaultdict
from functools import lru_cache
from io import BytesIO
from zipfile import ZipFile
import re

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.worksheet.datavalidation import DataValidation

from . import retail, shopee, shopee_analysis, tiktok
from .common import norm, to_iso_date
from .tiktok_product import _allocate
from .variant_cost import make_cost_map


def issue(result):
    if result.get("status") != "ok" or not result.get("unit_cost"):
        return result.get("reason") or "Chưa có giá vốn hợp lệ"
    bundle = result.get("bundle") or {}
    if bundle.get("suspicious") and not bundle["matched"]:
        return "Chưa xác định được số áo trong combo"
    return ""


def line(channel, day, code, variant, qty, net, cost, reason="", source="", key=""):
    return dict(channel=channel, date=day, code=code or "UNKNOWN", variant=variant or "Chưa ghi phân loại",
                qty=qty, net=net, cost=cost, reason=reason, source=source, key=key)


def balance(rows, net, cost):
    # Allocate rounding differences before grouping. Never assign a cost to an unresolved line.
    for k, total in (("net", net), ("cost", cost)):
        for row, value in zip(rows, _allocate(total, [x[k] for x in rows])):
            row[k] = value
    return rows


def tiktok_rows(facts, resolve, assumptions, start, end):
    if not facts:
        return []
    headers = sorted(set().union(*(r.keys() for r in facts)))
    parsed = tiktok.parse_rows([headers] + [[r.get(h) for h in headers] for r in facts], resolve)
    days = [d for d in parsed["dates"] if start <= d["date"] <= end]
    total = tiktok.calc_pnl(days, assumptions)["total"]
    rows = []
    for d in parsed["detail"]:
        if not d["isActive"] or not start <= d["date"] <= end:
            continue
        r = resolve(d["product"], d["sku"], d["lineQty"])
        reason = issue(r) if d["lineQty"] else "Thiếu số lượng bán"
        rows.append(line("tiktok", d["date"], d["family"], d["sku"], d["lineQty"],
                         d["gmv"], d["cogs"], reason, r["source"], d["costKey"]))
    return balance(rows, total["gmvAfter"], total["cogsAfter"])


def synced_rows(lines, resolve):
    """Order lines of synced TikTok days: (day, product to look up, variation, units, net revenue, share not returned).
    Priced here, so that a price change can be tried on them as on uploaded files."""
    rows = []
    price = lru_cache(maxsize=None)(resolve)
    for day, product, sku, qty, net, factor in lines:
        r = price(product, sku, qty)
        reason = issue(r) if qty else "Thiếu số lượng bán"
        rows.append(line("tiktok", day, r.get("family"), sku, qty, net, round((r.get("cogs") or 0) * factor), reason,
                         r.get("source", ""), r.get("cost_key") or ""))
    return rows


def shopee_rows(facts, resolve, settings, start, end):
    reserve, recovery = float(settings["returnRate"]), float(settings["returnCostRecovery"])
    report = shopee.estimate(facts, [], date_from=start, date_to=end, resolver=resolve,
                             return_rate=reserve, return_cost_recovery=recovery)
    groups = defaultdict(list)
    for row in facts:
        f = row.get("fields", row)
        order = str(row.get("order") or shopee.value(f, "Mã đơn hàng", "Order ID") or "").strip()
        day = to_iso_date(row.get("date") or shopee.value(f, "Ngày đặt hàng", "Ngày tạo đơn"))
        if order and day and start <= day <= end:
            groups[order].append(f)
    combos = {(x["order"], x["title"], x["variation"]) for x in report["quality"]["comboReviewDetails"]}
    rows = []
    # The estimator already excluded cancellations. Split its per-order amounts among variants.
    orders = report["orders"]
    total = report["total"]
    revenues = _allocate(round(total["gmv"]) - round(total["returnReserve"]), [o["gmv"] for o in orders])
    costs = _allocate(total["cogs"], [o["cogs"] for o in orders])
    for o, revenue, cost in zip(orders, revenues, costs):
        items = []
        for f in groups[o["order"]]:
            code, title, sku = shopee_analysis.product(f)
            variant = str(shopee.value(f, "Tên phân loại hàng", "Tên phân loại"))
            _, canceled, ret, qty, back = shopee_analysis.state(f)
            if canceled or not qty:
                continue
            r = resolve(f"{title} {code}", f"{variant} {sku}", 1)
            reason = issue(r)
            if not reason and (o["order"], title, variant) in combos:
                reason = "Cần kiểm tra số món trong set/combo"
            if ret and not back:
                reason = reason or "Chưa rõ số lượng hoàn"
            weight = r["cogs"] * (qty - recovery / 100 * (back + reserve / 100 * (qty - back)))
            items.append(line("shopee", o["date"], code, variant or sku, qty - back,
                              shopee.revenue_line(f) * (qty - back) / qty, weight, reason, r["source"], r["cost_key"]))
        rows.extend(balance(items, revenue, cost))
    return rows


def retail_rows(orders):
    rows = []
    for order in orders:
        if order["status"] != "completed":
            continue
        amounts = retail.order_amounts(order)
        weights = [x["net"] for x in amounts["lines"]]
        # Include shipping collected from customers, as in the retail P&L.
        net = _allocate(amounts["revenue"], weights if sum(weights) else [1] * len(weights))
        for item, values, revenue in zip(order["lines"], amounts["lines"], net):
            rows.append(line("retail", order["date"], item["product_code"].strip().upper(), item.get("variation"),
                             item["quantity"], revenue, values["cogs"] or 0,
                             "Đơn thiếu giá đã lưu" if values["cogs"] is None else "", "saved"))
    return rows


def grouped(rows):
    buckets = {}
    for row in rows:
        k = tuple(row[a] for a in ("channel", "date", "code", "variant", "source", "key", "reason"))
        if k not in buckets:
            buckets[k] = dict(row)
        else:
            for field in ("net", "cost", "qty"):
                buckets[k][field] += row[field]
    for item in buckets.values():
        if item["reason"]:
            item["cost"] = None
    return sorted(buckets.values(), key=lambda x: (x["date"], x["code"], x["channel"], x["variant"]))


HEADERS = ("Mã sản phẩm", "Giá vốn một áo (VND)", "Ghi chú")
MAX_ROWS = 2000


def template():
    book = Workbook()
    sheet = book.active
    sheet.title = "Giá vốn"
    sheet.append(HEADERS)
    sheet.freeze_panes = "A2"
    sheet.row_dimensions[1].height = 30
    for c, width in zip(sheet[1], [30, 32, 60]):
        sheet.column_dimensions[c.column_letter].width = width
        c.fill = PatternFill("solid", fgColor="115E59")
        c.font = Font(bold=True, color="FFFFFF")
        c.alignment = Alignment(vertical="center", indent=1)
    rule = DataValidation(type="whole", operator="between", formula1="1", formula2="100000000",
                          showErrorMessage=True, error="Nhập số nguyên từ 1 đến 100.000.000.")
    sheet.add_data_validation(rule)
    rule.add(f"B2:B{MAX_ROWS + 1}")
    for i in range(2, MAX_ROWS + 2):
        sheet.cell(i, 1).number_format = "@"
        sheet.cell(i, 2).number_format = "#,##0"
    help_sheet = book.create_sheet("Hướng dẫn")
    help_sheet.column_dimensions["A"].width = 110
    for text in ("COMS-FLOW  /  NHẬP GIÁ VỐN", "Điền trang Giá vốn từ dòng 2, mỗi mã một dòng. Giữ nguyên tiêu đề.",
                 "Ví dụ  •  MIU88  |  32400  |  Áo cộc tay. Chỉ nhập giá một áo, không nhân số áo trong combo.",
                 "Ghi chú có thể bỏ trống để giữ ghi chú cũ. Tối đa 2.000 dòng. Không dùng công thức.",
                 "Giá theo phân loại được ưu tiên. Kiểm tra thay đổi trên màn hình trước khi xác nhận."):
        help_sheet.append([text])
    help_sheet["A1"].font = Font(bold=True, color="115E59", size=14)
    out = BytesIO()
    book.save(out)
    return out.getvalue()


def read_sheet(body):
    try:
        with ZipFile(BytesIO(body)) as archive:
            if sum(f.file_size for f in archive.infolist()) > 20_000_000:
                raise ValueError
        book = load_workbook(BytesIO(body), read_only=True, data_only=False, keep_links=False)
    except Exception as exc:
        raise ValueError("Không đọc được Excel. Hãy dùng file mẫu .xlsx, không đặt mật khẩu.") from exc
    try:
        if "Giá vốn" not in book.sheetnames:
            raise ValueError("Thiếu trang Giá vốn. Hãy tải lại file mẫu.")
        sheet = book["Giá vốn"]
        sheet.reset_dimensions()
        data = sheet.iter_rows(max_col=4)
        if tuple(c.value for c in next(data, [])) != (*HEADERS, None):
            raise ValueError("Sai tiêu đề. Giữ nguyên ba cột của file mẫu.")
        records = []
        for i, cells in enumerate(data, 2):
            if i > MAX_ROWS + 1:
                raise ValueError("File vượt quá 2.000 dòng. Hãy tách thành nhiều file.")
            values = [c.value for c in cells]
            if all(v is None or v == "" for v in values):
                continue
            key, cost, note, extra = values
            error = ""
            if any(c.data_type in ("f", "e") for c in cells) or extra is not None:
                error = "Chỉ nhập giá trị vào ba cột, không dùng công thức."
            if not isinstance(key, str):
                error = "Nhập mã dạng văn bản để giữ đủ các chữ số."
            records.append(dict(row=i, key=str(key or "").strip(), cost=cost, note=str(note or "").strip(), error=error))
        if not records:
            raise ValueError("File chưa có dữ liệu. Điền từ dòng 2 rồi thử lại.")
        return records
    finally:
        book.close()


def validate(records, current, structures, preserve_note=False):
    existing = {norm(r["key"]): r for r in current}
    counts = Counter(norm(r["key"]) for r in records)
    aliases = defaultdict(set)
    for k in [r["key"] for r in current] + [r["key"] for r in records]:
        for alias in make_cost_map([(k, 1)]):
            aliases[alias].add(norm(k))
    changes = []
    for r in records:
        name = r["key"].strip()
        code = norm(name)
        old = existing.get(code)
        key = old["key"] if old else name.upper()
        note = r["note"].strip()
        if preserve_note and old and not note:
            note = old["note"]
        cost = str(r["cost"]).strip()
        error = r.get("error", "")
        if not code or len(key) > 100 or re.search(r"[/\\\x00-\x1f]", name) or name.startswith("="):
            error = "Cần mã hợp lệ, tối đa 100 ký tự, không chứa dấu /."
        elif counts[code] > 1:
            error = "Mã bị lặp trong danh sách."
        elif any(len(aliases[a]) > 1 for a in make_cost_map([(key, 1)])):
            error = "Trùng khóa tính giá với mã khác. Kiểm tra lại mã."
        elif not re.fullmatch(r"[0-9]{1,9}", cost) or not 0 < int(cost) <= 100_000_000:
            error = "Nhập số nguyên từ 1 đến 100.000.000 ₫."
        elif len(note) > 300 or "\x00" in note:
            error = "Ghi chú không hợp lệ hoặc dài quá 300 ký tự."
        changes.append(dict(row=r["row"], key=key, cost=int(cost) if not error else None, note=note,
                            previous=old, structured=code in structures, error=error))
    return changes

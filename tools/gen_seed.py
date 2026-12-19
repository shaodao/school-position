# -*- coding: utf-8 -*-
"""把学校现用的座位 Excel 转成 samples/seed.js（示例班级）和 samples/导入模板.xlsx。
运行：python tools/gen_seed.py
"""
import json
import os
import re

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = r"C:\Users\34798\Desktop\四（6）班座位11.11.xlsx"

LABEL_RE = re.compile(r"第\s*([0-9]+)\s*列")
SKIP_WORDS = ("过道", "走廊", "讲台", "黑板", "门", "空调", "柜", "墙")


def read_source():
    wb = load_workbook(SRC, data_only=True)
    ws = wb[wb.sheetnames[0]]
    rows = []
    for r in range(1, ws.max_row + 1):
        row = []
        for c in range(1, ws.max_column + 1):
            v = ws.cell(row=r, column=c).value
            row.append("" if v is None else str(v).strip())
        rows.append(row)
    return rows


def main():
    rows = read_source()

    # 1) 找列标签行
    label_row = None
    for i, row in enumerate(rows):
        hits = [LABEL_RE.search(cell) for cell in row]
        if sum(1 for h in hits if h) >= 3:
            label_row = i
            break
    if label_row is None:
        raise SystemExit("没认出列标签行")

    label_map = {}
    for c, cell in enumerate(rows[label_row]):
        m = LABEL_RE.search(cell)
        if m:
            label_map[c] = int(m.group(1))
    seat_cols = max(label_map.values())

    # 2) 找标题
    title = ""
    for row in rows:
        for cell in row:
            if cell and ("班" in cell) and ("座位" in cell or "表" in cell):
                title = cell
                break
        if title:
            break

    # 3) 数据行 = 标签行上方的非空行（标签在下方 → 最后一行是第1排）
    data_rows = []
    above = list(range(label_row - 1, -1, -1))
    for i in above:
        text = "".join(rows[i])
        if not text.strip():
            break
        data_rows.append(i)
    data_rows.reverse()  # 从上到下

    n = len(data_rows)
    # Excel 第 r 行（从上往下数 data_rows 内）→ 第 (n - idx) 排
    cells = []
    names = []
    label_count = {}
    for idx, excel_i in enumerate(data_rows):
        rank = n - idx  # 1 起，第几排
        for c, ord_ in label_map.items():
            name = rows[excel_i][c] if c < len(rows[excel_i]) else ""
            if not name:
                continue
            if any(w in name for w in SKIP_WORDS):
                continue
            if len(name) > 12:
                continue
            label_count[name] = label_count.get(name, 0) + 1
            if label_count[name] > 1:
                name = "%s(%d)" % (name, label_count[name])
            cells.append({"r": rank - 1, "ord": ord_, "i": len(names)})
            names.append(name)

    class_name = re.sub(r"座位.*$", "", title).strip() or "四（6）班"

    # 4) 固定位：小睿（第8列）、小禾（第2列）
    fixed = []
    for cell in cells:
        if names[cell["i"]] in ("小睿", "小禾"):
            fixed.append({"r": cell["r"], "ord": cell["ord"]})

    # 5) 没有桌子的格子：有的排只有中间一两个座位（学校最后一排就是这样），
    #    其余格子不能摆人，标成 blocked（界面上表现为空白，不参与调位）。
    row_counts = {}
    for cell in cells:
        row_counts[cell["r"]] = row_counts.get(cell["r"], 0) + 1
    blocked = []
    for rank in range(n):
        cnt = row_counts.get(rank, 0)
        if cnt == 0 or cnt > 3 or seat_cols < 6:
            continue
        occupied = set(c["ord"] for c in cells if c["r"] == rank)
        for ord_ in sorted(label_map.values()):
            if ord_ not in occupied:
                blocked.append({"r": rank, "ord": ord_})

    seed = {
        "name": class_name,
        "rows": n,
        "seatCols": seat_cols,
        "aisleAfter": [x for x in range(2, seat_cols, 2)],
        "students": [{"name": nm} for nm in names],
        "cells": cells,
        "fixed": fixed,
        "blocked": blocked,
    }

    out_js = os.path.join(ROOT, "samples", "seed.js")
    os.makedirs(os.path.dirname(out_js), exist_ok=True)
    with open(out_js, "w", encoding="utf-8") as f:
        f.write("/* 示例班级：由学校现用的座位表自动生成（%s），仅用于演示/试手，可随时清空。 */\n" % os.path.basename(SRC))
        f.write("window.SEAT_SEED = ")
        f.write(json.dumps(seed, ensure_ascii=False, indent=2))
        f.write(";\n")

    print("seed.js 写好：", len(names), "人 /", n, "排 /", seat_cols, "列；固定位", fixed)
    print("cells 例子：", cells[:3])
    return seed


def make_template():
    wb = Workbook()
    ws = wb.active
    ws.title = "导入模板"
    thin = Side(style="thin", color="FFB7B7B7")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    yellow = PatternFill("solid", fgColor="FFFFF3CC")

    ws.merge_cells("A1:H1")
    ws["A1"] = "班级座位表（示例：把名字换成学生的即可，多出来的空行留空就行）"
    ws["A1"].font = Font(size=16, bold=True)
    ws["A1"].alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[1].height = 30

    demo = [["张小明", "李小红"], ["王小刚", "赵小美"], ["孙小龙", "周小雨"], ["吴小海", "郑小云"]]
    for i, line in enumerate(demo):
        for j in range(8):
            cell = ws.cell(row=2 + i, column=j + 1)
            cell.value = line[j] if j < len(line) else ""
            cell.border = border
            cell.alignment = Alignment(horizontal="center", vertical="center")
            cell.font = Font(size=12)
        ws.row_dimensions[2 + i].height = 28

    for j in range(8):
        cell = ws.cell(row=6, column=j + 1)
        cell.value = "第%d列" % (j + 1)
        cell.fill = yellow
        cell.border = border
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.font = Font(size=11, bold=True)
    ws.row_dimensions[6].height = 22

    ws.merge_cells("A7:H7")
    ws["A7"] = "规则：一行一个「第N列」标签；标签在下方时，最下面那行是第 1 排（靠黑板）。过道不用画。"
    ws["A7"].font = Font(size=9, color="FF666666")
    ws["A7"].alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
    ws.row_dimensions[7].height = 24

    for j in range(8):
        ws.column_dimensions[get_column_letter(j + 1)].width = 11

    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True

    path = os.path.join(ROOT, "samples", "导入模板.xlsx")
    wb.save(path)
    print("模板写好：", path)


if __name__ == "__main__":
    main()
    make_template()

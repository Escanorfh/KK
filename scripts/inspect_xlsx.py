import sys
import openpyxl

path = sys.argv[1]
wb = openpyxl.load_workbook(path, data_only=True, read_only=False)

print("SHEETS:", wb.sheetnames)
print("ACTIVE:", wb.active.title)
print("PROPS:", wb.properties.creator, wb.properties.created, wb.properties.modified)

for ws in wb.worksheets:
    print("\n=== SHEET", ws.title, "===")
    print("DIM", ws.max_row, ws.max_column, "STATE", ws.sheet_state)
    print("MERGED", [str(r) for r in list(ws.merged_cells.ranges)[:30]])
    print("TABLES", {k: v.ref for k, v in ws.tables.items()})
    print("FREEZE", ws.freeze_panes, "AUTOFILTER", ws.auto_filter.ref)
    print("VALIDATIONS", len(ws.data_validations.dataValidation))
    print("COLWIDTHS", {k: v.width for k, v in list(ws.column_dimensions.items())[:20]})

    for r in range(1, min(ws.max_row, 15) + 1):
        vals = []
        for c in range(1, min(ws.max_column, 24) + 1):
            v = ws.cell(r, c).value
            if isinstance(v, str) and len(v) > 120:
                v = v[:117] + "..."
            vals.append(v)
        print("ROW", r, vals)
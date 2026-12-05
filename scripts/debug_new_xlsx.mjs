import ExcelJS from 'exceljs';

const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile('C:/Users/karen o_o/Downloads/طلبات_صرف_المواقع_بيان_الاصناف_2026-12-.xlsx');
console.log('Sheets:', wb.worksheets.map(w => w.name));
for (const ws of wb.worksheets) {
  console.log('\n--- Sheet:', ws.name, 'rows:', ws.rowCount, 'cols:', ws.columnCount);
  for (let r = 1; r <= Math.min(8, ws.rowCount); r++) {
    const row = ws.getRow(r);
    const vals = [];
    row.eachCell({includeEmpty: true}, (c, n) => vals.push(String(c.value ?? '')));
    console.log('Row', r, ':', vals);
  }
}

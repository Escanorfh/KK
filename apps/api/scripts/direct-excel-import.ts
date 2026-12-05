import { Pool } from "pg";
import "dotenv/config";
import ExcelJS from "exceljs";
import crypto from "node:crypto";
import { closePool, getPool } from "@disbursement/database";

interface ParsedRow {
  rowNumber: number;
  permitNumber: string;
  permitDate: string;
  projectText: string;
  sectorText: string | null;
  requestingEntityText: string | null;
  itemName: string;
  itemCode: string | null;
  unitText: string | null;
  quantity: number | null;
  equipmentCode: string | null;
  itemNotes: string | null;
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object" && v && "text" in v) return String((v as any).text ?? "").trim();
  if (typeof v === "object" && v && "result" in v) return String((v as any).result ?? "").trim();
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, "0");
    const d = String(v.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(v).trim();
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const y = Number(value.slice(0, 4));
  const m = Number(value.slice(5, 7));
  const d = Number(value.slice(8, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseDateValue(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}`;
  }
  const s = cellText(v);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n > 20000 && n < 60000) {
      const d = new Date(Math.round((n - 25569) * 86400 * 1000));
      if (!Number.isNaN(d.getTime())) {
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
      }
    }
  }
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

function normalizeHeader(v: unknown): string {
  return String(v ?? "").replace(/\s+/g, " ").trim();
}

async function parseWorkbook(buffer: Buffer): Promise<{ rows: ParsedRow[]; errors: { rowNumber: number; field: string; message: string }[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  const ws = wb.getWorksheet("بيانات_الأصناف") || wb.worksheets[0];
  console.log(`📄 الورقة: ${ws.name} (أبعاد: ${ws.rowCount} صف × ${ws.columnCount} عمود)`);

  // Scan first 5 rows to find actual header row containing "أمر الصرف" or "اسم الصنف"
  let headerRowNum = 1;
  for (let r = 1; r <= Math.min(5, ws.rowCount); r++) {
    const cells: string[] = [];
    ws.getRow(r).eachCell({ includeEmpty: true }, (cell) => {
      cells.push(normalizeHeader(cell.value));
    });
    if (cells.some(h => h.includes("أمر الصرف") || h.includes("اسم الصنف") || h === "م")) {
      headerRowNum = r;
      console.log(`🔍 تم اكتشاف رأس البيانات في الصف ${r}:`, cells.filter(Boolean).join(" | "));
      break;
    }
  }

  const errors: { rowNumber: number; field: string; message: string }[] = [];
  const rows: ParsedRow[] = [];

  const headers: string[] = [];
  ws.getRow(headerRowNum).eachCell({ includeEmpty: true }, (cell, colNumber) => {
    headers[colNumber - 1] = normalizeHeader(cell.value);
  });

  const idxMap = new Map<string, number>();
  headers.forEach((h, i) => { if (h) idxMap.set(h, i); });

  const getCol = (header: string, rowNum: number): string => {
    const idx = idxMap.get(header);
    if (idx === undefined) return "";
    const cell = ws.getRow(rowNum).getCell(idx + 1);
    return cellText(cell.value);
  };

  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= headerRowNum) return;

    const permitNumber = getCol("أمر الصرف", rowNumber);
    const rawDate = ws.getRow(rowNumber).getCell(idxMap.get("التاريخ") ?? 0 + 1).value;
    const permitDate = parseDateValue(rawDate) || getCol("التاريخ", rowNumber);
    const projectText = getCol("المشروع", rowNumber);
    const sectorText = getCol("القطاع", rowNumber) || null;
    const requestingEntityText = getCol("مسجل الطلب", rowNumber) || null;
    const itemName = getCol("اسم الصنف", rowNumber);
    const itemCode = getCol("كود الصنف", rowNumber) || null;
    const unitText = getCol("الوحدة", rowNumber) || null;
    const equipmentCode = getCol("كود المعدة", rowNumber) || null;
    const itemNotes = getCol("ملاحظات", rowNumber) || null;

    let rowErrors: { rowNumber: number; field: string; message: string }[] = [];
    
    // Skip completely empty rows (no permit number AND no item name)
    if (!permitNumber && !itemName) {
      return;
    }
    
    if (!permitNumber) rowErrors.push({ rowNumber, field: "أمر الصرف", message: "رقم أمر الصرف مطلوب." });
    if (!isValidIsoDate(permitDate)) rowErrors.push({ rowNumber, field: "التاريخ", message: "التاريخ غير صالح. استخدم YYYY-MM-DD." });
    if (!projectText) rowErrors.push({ rowNumber, field: "المشروع", message: "المشروع مطلوب." });
    if (!itemName) rowErrors.push({ rowNumber, field: "اسم الصنف", message: "اسم الصنف مطلوب." });
    errors.push(...rowErrors);

    if (rowErrors.length > 0) return;

    const quantityText = getCol("الكمية", rowNumber);
    let quantity: number | null = null;
    if (quantityText) {
      const n = Number(quantityText);
      if (!Number.isFinite(n) || n < 0) {
        errors.push({ rowNumber, field: "الكمية", message: "الكمية يجب أن تكون رقمًا موجبًا أو صفرًا." });
        return;
      }
      quantity = n;
    }

    rows.push({
      rowNumber,
      permitNumber,
      permitDate,
      projectText,
      sectorText,
      requestingEntityText,
      itemName,
      itemCode,
      unitText,
      quantity,
      equipmentCode,
      itemNotes,
    });
  });

  return { rows, errors };
}

// --- Map: groupKey = permitNumber|permitDate|project|sector|requestingEntity
function groupKeyOf(r: ParsedRow): string {
  return JSON.stringify([r.permitNumber, r.permitDate, r.projectText, r.sectorText, r.requestingEntityText]);
}

async function main() {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error("❌ يرجى تحديد مسار الملف.");
    process.exit(1);
  }
  const userId = process.env.IMPORT_USER_ID ?? crypto.randomUUID();
  const deviceId = process.env.IMPORT_DEVICE_ID ?? crypto.randomUUID();
  console.log(`👤 משתמש: ${userId}`);
  console.log(`📱 מכשיר: ${deviceId}`);

  console.log(`📥 قراءة الملف: ${filePath}`);
  const buffer = require("node:fs").readFileSync(filePath);

  const { rows, errors } = await parseWorkbook(buffer);
  console.log(`📊 إجمالي الصفوف: ${rows.length}`);
  console.log(`❌ أخطاء في الصفوف: ${errors.length}`);
  if (errors.length > 0) {
    for (const e of errors.slice(0, 20)) {
      console.log(`   صف ${e.rowNumber}: [${e.field}] ${e.message}`);
    }
    process.exit(1);
  }

  // تجميع إلى أذونات
  const groups = new Map<string, ParsedRow[]>();
  for (const r of rows) {
    const key = groupKeyOf(r);
    const arr = groups.get(key) ?? [];
    arr.push(r);
    groups.set(key, arr);
  }
  console.log(`🧾 عدد الأذونات الفريدة بعد التجميع: ${groups.size}`);

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });
  const client = await pool.connect();
  let operationId = crypto.randomUUID();
  let acceptedPermits = 0;
  let acceptedItems = 0;

  // Find an existing user for FK constraints
  let resolvedUserId = userId;
  let resolvedDeviceId = deviceId;
  try {
    const userRows = await client.query("SELECT id FROM public.users LIMIT 1");
    if (userRows.rows.length > 0) {
      resolvedUserId = userRows.rows[0].id;
      console.log(`👤 משתמש קיימם במערכת: ${resolvedUserId}`);
    } else {
      console.log(`⚠️ אין משתמשים במערכת — ידלג על רישום לוגי ייבוא`);
    }
  } catch {
    console.log(`⚠️ לא ניתן לאמת משתמשים במערכת — ידלג על רישום לוגי ייבוא`);
  }

  try {
    const deviceRows = await client.query("SELECT id FROM public.devices LIMIT 1");
    if (deviceRows.rows.length > 0) {
      resolvedDeviceId = deviceRows.rows[0].id;
      console.log(`📱 تم العثور على جهاز موجود: ${resolvedDeviceId}`);
    } else {
      console.log(`📱 جاري إنشاء جهاز مؤقت...`);
      const cols = await client.query(`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_name = 'devices' AND is_nullable = 'NO'
          AND column_name NOT IN ('id', 'created_at', 'updated_at')
        ORDER BY ordinal_position
      `);
      const colNames = cols.rows.map(r => r.column_name);
      const params: any[] = [resolvedDeviceId];
      const sqlParts: string[] = ["$1"];
      let paramIndex = 2;
      colNames.forEach((cn) => {
        if (cn === "device_uuid") {
          sqlParts.push("gen_random_uuid()");
        } else if (cn === "user_id") {
          sqlParts.push(`$${paramIndex++}`);
          params.push(resolvedUserId);
        } else if (cn === "device_name") {
          sqlParts.push(`$${paramIndex++}`);
          params.push("direct-import-device");
        } else if (cn === "platform") {
          sqlParts.push(`$${paramIndex++}`);
          params.push("server");
        } else if (cn === "os_version") {
          sqlParts.push(`$${paramIndex++}`);
          params.push("1.0");
        } else if (cn === "app_version") {
          sqlParts.push(`$${paramIndex++}`);
          params.push("1.0");
        } else if (cn === "status") {
          sqlParts.push(`$${paramIndex++}`);
          params.push("active");
        } else if (cn === "last_seen_at") {
          sqlParts.push("NOW()");
        } else {
          sqlParts.push(`$${paramIndex++}`);
          params.push(null);
        }
      });
      const sql = `INSERT INTO public.devices (id, ${colNames.join(", ")}, created_at, updated_at) VALUES (${sqlParts.join(", ")}, NOW(), NOW())`;
      await client.query(sql, params);
      console.log(`✅ تم إنشاء الجهاز المؤقت: ${resolvedDeviceId}`);
    }
  } catch (err) {
    console.error(`⚠️ فشل التعامل مع الجهاز: ${(err as Error).message}`);
    process.exit(1);
  }

  try {
    await client.query("BEGIN");


    // רישום פעולת הייבוא (רק אם יש משתמש ומכשיר קיימים) — עטוף ב-SAVEPOINT כדי לא לפגוע בטרנזקציה המרכזית
    if (resolvedUserId !== userId || resolvedDeviceId !== deviceId || true) {
      try {
        await client.query("SAVEPOINT import_log");
        await client.query(
          `INSERT INTO import_operations
            (operation_id, user_id, device_id, source, file_name, file_hash, template_version, status, total_rows, valid_rows, accepted_rows, rejected_rows, started_at, created_at, updated_at)
           VALUES ($1,$2,$3,'direct_import',$4,$5,'v1','started',$6,$7,0,0,NOW(),NOW(),NOW())`,
          [operationId, resolvedUserId, resolvedDeviceId, filePath, crypto.createHash("sha256").update(buffer).digest("hex"), rows.length, rows.length]
        );
        await client.query("RELEASE SAVEPOINT import_log");
      } catch (err) {
        await client.query("ROLLBACK TO SAVEPOINT import_log").catch(() => undefined);
        console.log(`⚠️ לא ניתן לרשום פעולת ייבוא (יידלג): ${(err as Error).message}`);
      }
    }

    // إدراج الأذونات دفعة واحدة (batch insert)
    const permitSqlParts: string[] = [];
    const permitParams: any[] = [];
    let pIdx = 1;
    const permitKeyToFirst: Map<string, ParsedRow> = new Map();
    for (const [key, groupRows] of groups) {
      const first = groupRows[0];
      if (!first) continue;
      permitKeyToFirst.set(first.permitNumber, first);
      permitSqlParts.push(`($${pIdx++},$${pIdx++},NULL,NULL,NULL,$${pIdx++},$${pIdx++},$${pIdx++},NULL,$${pIdx++},$${pIdx++},$${pIdx++},$${pIdx++},1)`);
      permitParams.push(first.permitNumber, first.permitDate, first.projectText, first.sectorText, first.requestingEntityText, resolvedUserId, resolvedUserId, resolvedDeviceId, resolvedDeviceId);
    }
    const permitSql = `INSERT INTO disbursement_permits
      (permit_number, permit_date, project_id, sector_id, requesting_entity_id,
       project_text, sector_text, requesting_entity_text, notes,
       created_by_user_id, updated_by_user_id, created_by_device_id, updated_by_device_id, version)
     VALUES ${permitSqlParts.join(",")} RETURNING id, permit_number`;
    const permitRes = await client.query(permitSql, permitParams);
    const permitIdByNumber = new Map<string, string>();
    for (const r of permitRes.rows) {
      permitIdByNumber.set(r.permit_number, r.id);
    }
    acceptedPermits = permitRes.rows.length;

    // إدراج الأصناف دفعة واحدة على دفعات من 500 لتفادي حد المعاملات
    const BATCH = 500;
    const itemSqlParts: string[] = [];
    const itemParams: any[] = [];
    let iIdx = 1;
    for (const [key, groupRows] of groups) {
      const first = groupRows[0];
      if (!first) continue;
      const permitId = permitIdByNumber.get(first.permitNumber);
      for (let j = 0; j < groupRows.length; j++) {
        const it = groupRows[j];
        itemSqlParts.push(`($${iIdx++},$${iIdx++},$${iIdx++},$${iIdx++},$${iIdx++},NULL,$${iIdx++},$${iIdx++},$${iIdx++})`);
        itemParams.push(permitId, j + 1, it.itemName, it.itemCode, it.quantity, it.unitText, it.equipmentCode, it.itemNotes);
        acceptedItems++;
        if (itemSqlParts.length >= BATCH) {
          await client.query(`INSERT INTO disbursement_items (permit_id, line_number, item_name, item_code, quantity, unit_id, unit_text, equipment_code, notes) VALUES ${itemSqlParts.join(",")} ON CONFLICT (permit_id, line_number) DO NOTHING`, itemParams);
          itemSqlParts.length = 0;
          itemParams.length = 0;
          iIdx = 1;
        }
      }
    }
    if (itemSqlParts.length > 0) {
      await client.query(`INSERT INTO disbursement_items (permit_id, line_number, item_name, item_code, quantity, unit_id, unit_text, equipment_code, notes) VALUES ${itemSqlParts.join(",")} ON CONFLICT (permit_id, line_number) DO NOTHING`, itemParams);
    }

    // تحديث عملية الاستيراد كمكتملة
    await client.query(
      `UPDATE import_operations
       SET status='committed', valid_rows=$1, accepted_rows=$2, rejected_rows=0, completed_at=NOW(), updated_at=NOW()
       WHERE operation_id=$3`,
      [rows.length, acceptedPermits, operationId]
    );

    await client.query("COMMIT");
    console.log(`✅ تم الاستيراد بنجاح:`);
    console.log(`   عدد الأذونات: ${acceptedPermits}`);
    console.log(`   عدد الأصناف: ${acceptedItems}`);
    console.log(`   معرف العملية: ${operationId}`);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    console.error("❌ فشل الاستيراد:", err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("❌ خطأ غير معالج:", err);
  process.exit(1);
});

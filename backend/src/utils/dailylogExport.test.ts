import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDailyLogExportRow,
  dailyLogRecordNo,
  DAILYLOG_CSV_HEADERS,
  PROJECT_CODE_FACTOR,
} from "../modules/dailylogs/dailylogExport";

test("export row uses the record snapshot, not equipment.project", () => {
  const row = buildDailyLogExportRow({
    id: 1,
    date: new Date("2024-03-05"),
    equipment: { code: "EX50", name: "Excavator" },
    projectName: "المشروع من الملف",
    projectCode: "P-EX",
    sectorName: "القطاع من الملف",
    // deliberately conflicting equipment source values are NOT passed
  } as any);
  assert.equal(row[14], "المشروع من الملف");
  assert.equal(row[16], "القطاع من الملف");
});

test("export row falls back projectCode then 'غير محدد'", () => {
  const row = buildDailyLogExportRow({
    id: 2,
    date: new Date("2024-03-05"),
    equipment: { code: "EX50", name: "Excavator" },
    projectName: null,
    projectCode: "P-9",
    sectorName: null,
  } as any);
  assert.equal(row[14], "P-9");
  assert.equal(row[16], "غير محدد");
});

test("export headers include project and sector", () => {
  assert.ok(DAILYLOG_CSV_HEADERS.includes("المشروع:"));
  assert.ok(DAILYLOG_CSV_HEADERS.includes("القطاع"));
});

test("record number = id + project code digits × 1,000,000", () => {
  assert.equal(PROJECT_CODE_FACTOR, 1_000_000);
  assert.equal(dailyLogRecordNo({ id: 7, projectCode: "105" }), 105_000_007);
  assert.equal(dailyLogRecordNo({ id: 7, projectCode: "P-105" }), 105_000_007);
  assert.equal(dailyLogRecordNo({ id: 7, projectCode: " 0105 " }), 105_000_007);
});

test("record number falls back to id when the project code has no digits", () => {
  assert.equal(dailyLogRecordNo({ id: 42, projectCode: null }), 42);
  assert.equal(dailyLogRecordNo({ id: 42, projectCode: "" }), 42);
  assert.equal(dailyLogRecordNo({ id: 42, projectCode: "P-EX" }), 42);
});

test("export first column is the computed record number", () => {
  const row = buildDailyLogExportRow({
    id: 9,
    date: new Date("2024-03-05"),
    equipment: { code: "EX50", name: "Excavator" },
    projectName: null,
    projectCode: "12",
    sectorName: null,
  } as any);
  assert.equal(row[0], 12_000_009);
});

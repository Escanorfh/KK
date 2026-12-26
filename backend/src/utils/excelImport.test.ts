import test from "node:test";
import assert from "node:assert/strict";
import {
  buildImportedSnapshot,
  cellText,
  createMasterIndex,
  deriveFilterHoursInterval,
  deriveFilterKmInterval,
  deriveOilHoursInterval,
  deriveOilKmInterval,
  detectDailyLogColumns,
  detectDailyLogEquipmentColumns,
  detectOilHoursIntervalColumn,
  detectOilKmIntervalColumn,
  detectOilLastChangeColumns,
  extractSheet2OilHours,
  extractTitleProjectSector,
  extractTitleDate,
  matchProjectId,
  matchSectorId,
  normHeader,
  oilCodeKey,
} from "../modules/data/excelImport";

test("detects project and sector columns from the real all_DB header", () => {
  const headers = [
    "كود المعدة",
    "الصلاحية",
    "ساعات التشغيل",
    "عداد الساعات",
    "عداد الكياومترات",
    "سائق النهار",
    "سائق الليل",
    "السولار",
    "عدد الانتاجية ",
    "نوع الانتاجية",
    "ملاحظات",
    "الساعة",
    "الكيلو",
    "المشروع",
    "التاريخ",
    "القطاع",
    "بواسطة",
  ];
  const layout = detectDailyLogColumns(headers);
  assert.equal(layout.projectNameIndex, 13);
  assert.equal(layout.sectorIndex, 15);
  assert.equal(layout.hasProject, true);
  assert.equal(layout.hasSector, true);
  assert.equal(layout.warnings.length, 0);
});

test("recognizes Arabic variants and colon-terminated headers", () => {
  const headers = ["كود المعدة", "التاريخ", "المشروع:", "القطاع", "اسم المشروع", "كود المشروع"];
  const layout = detectDailyLogColumns(headers);
  // exact match wins; "المشروع:" normalizes to "المشروع"
  assert.equal(layout.projectNameIndex, 2);
  assert.equal(layout.projectCodeIndex, 5);
  assert.equal(layout.sectorIndex, 3);
});

test("does not confuse a project code column with the project name", () => {
  const headers = ["كود المعدة", "التاريخ", "كود المشروع", "القطاع"];
  const layout = detectDailyLogColumns(headers);
  assert.equal(layout.projectNameIndex, null);
  assert.equal(layout.projectCodeIndex, 2);
  assert.equal(layout.hasProject, true);
  // only a code column exists -> no warning (project is still detected)
  assert.equal(layout.warnings.filter((w) => w.includes("المشروع")).length, 0);
});

test("detects equipment code column and falls back to serial number", () => {
  const withCode = detectDailyLogEquipmentColumns([
    "م",
    "كود المعدة",
    "الصلاحية",
    "التاريخ",
    "المشروع:",
    "القطاع",
  ]);
  assert.equal(withCode.keyIndex, 1);
  assert.equal(withCode.keySource, "code");

  const serialOnly = detectDailyLogEquipmentColumns(["الرقم التسلسلي", "التاريخ", "القطاع"]);
  assert.equal(serialOnly.keyIndex, 0);
  assert.equal(serialOnly.keySource, "serial");

  const none = detectDailyLogEquipmentColumns(["التاريخ", "العداد"]);
  assert.equal(none.keyIndex, null);
  assert.equal(none.keySource, null);
});

test("detects project/sector/date on the real SOUTH MED day sheet merged header", () => {
  const row3 = [
    "م",
    "كود المعدة",
    "الصلاحية",
    "ساعات التشغيل",
    "عداد ساعات",
    "عداد الكيلومترات",
    "اسم السائق",
    "",
    "السولار",
    "الانتاجية ",
    "",
    "ملاحظات",
  ];
  const row4 = [
    "",
    "",
    "",
    "",
    "",
    "",
    "نهاري",
    "ليلي",
    "",
    "عدد",
    "النوع",
    "",
    "معدل تغيير الزيت\\الساعة",
    "معدل تغيير زيت \\كيلو متر",
    "المشروع:",
    "التاريخ",
    "القطاع",
  ];
  const width = Math.max(row3.length, row4.length);
  const merged = Array.from({ length: width }, (_, i) => row3[i] || row4[i] || "");
  const layout = detectDailyLogColumns(merged);
  assert.equal(layout.projectNameIndex, 14);
  assert.equal(layout.sectorIndex, 16);
  assert.equal(layout.hasProject, true);
  assert.equal(layout.hasSector, true);
  assert.equal(merged[15], "التاريخ");
});

test("new day layout: labels one row ABOVE the header still detect project/sector/date", () => {
  // SOTH MED NEW day sheet: rows below the header are empty beyond col 10, so
  // المشروع:/التاريخ/القطاع live in the row directly above the header row.
  const merged = [
    "م",
    "كود المعدة",
    "الصلاحية",
    "ساعات التشغيل",
    "عداد ساعات",
    "عداد الكيلومترات",
    "اسم السائق",
    "ليلي",
    "السولار",
    "الانتاجية ",
    "عدد",
    "ملاحظات",
    "معدل تغيير الزيت\\الساعة",
    "معدل تغيير زيت \\كيلو متر",
    "المشروع:",
    "التاريخ",
    "القطاع",
  ];
  const layout = detectDailyLogColumns(merged);
  assert.equal(layout.projectNameIndex, 14);
  assert.equal(layout.sectorIndex, 16);
  assert.equal(layout.hasProject, true);
  assert.equal(layout.hasSector, true);
  assert.equal(merged[15], "التاريخ");
});

test("title extraction skips label-like values in the new day sheet", () => {
  const rows: unknown[][] = [
    [],
    [],
    [
      "المشروع:",
      "",
      "ساوثميد",
      "",
      "",
      "صيانة دورية",
      "زيت محرك",
      "",
      "",
      "التاريخ:",
      46341,
      "",
      "معدل تغيير الزيت\\الساعة",
      "معدل تغيير زيت \\كيلو متر",
      "المشروع:",
      "التاريخ",
      "القطاع",
      "نسبة تغيير الزيت",
      "نسبه تغيير الزيت -كيلومتر",
      "اَخر عداد تغيير زيت",
      "عداد كيلومتر",
    ],
    [
      "م",
      "كود المعدة",
      "الصلاحية",
      "ساعات التشغيل",
      "عداد ساعات",
      "عداد الكيلومترات",
      "اسم السائق",
      "",
      "السولار",
      "الانتاجية ",
      "",
      "ملاحظات",
    ],
  ];
  const title = extractTitleProjectSector(rows, 3);
  assert.equal(title.projectName, "ساوثميد");
  // Before the guard this wrongly returned "نسبة تغيير الزيت".
  assert.equal(title.sectorName, null);
});

test("missing headers produce warnings and hasProject/hasSector false", () => {
  const headers = ["كود المعدة", "التاريخ", "العداد"];
  const layout = detectDailyLogColumns(headers);
  assert.equal(layout.hasProject, false);
  assert.equal(layout.hasSector, false);
  assert.equal(layout.warnings.length, 2);
});

test("preserves Arabic text verbatim (only trims edges)", () => {
  assert.equal(cellText("  ساوث  ميد  "), "ساوث  ميد");
  assert.equal(cellText(""), null);
  assert.equal(cellText(null), null);
});

test("buildImportedSnapshot keeps text even without master match", () => {
  const snap = buildImportedSnapshot(
    { projectName: "مشروع غير موجود", projectCode: "X-9", sectorName: "قطاع غير موجود" },
    { hasProject: true, hasSector: true },
    { projectId: null, sectorId: null }
  );
  assert.ok(snap);
  assert.equal(snap!.projectId, null);
  assert.equal(snap!.projectName, "مشروع غير موجود");
  assert.equal(snap!.projectCode, "X-9");
  assert.equal(snap!.sectorId, null);
  assert.equal(snap!.sectorName, "قطاع غير موجود");
  assert.equal(snap!.contextSource, "SNAPSHOT");
});

test("empty cells remain empty/UNKNOWN", () => {
  const snap = buildImportedSnapshot(
    { projectName: "", projectCode: "", sectorName: "" },
    { hasProject: true, hasSector: true },
    { projectId: null, sectorId: null }
  );
  assert.ok(snap);
  assert.equal(snap!.projectName, null);
  assert.equal(snap!.sectorName, null);
  assert.equal(snap!.contextSource, "UNKNOWN");
});

test("returns null when no project and no sector column exist", () => {
  const snap = buildImportedSnapshot(
    { projectName: "anything", projectCode: "", sectorName: "" },
    { hasProject: false, hasSector: false },
    { projectId: 1, sectorId: 2 }
  );
  assert.equal(snap, null);
});

test("master matching resolves by exact name/code and stays null otherwise", () => {
  const index = createMasterIndex(
    [
      { id: 10, code: "P1", name: "ساوثميد" },
      { id: 20, code: "P2", name: "ابوقير طرق" },
    ],
    [{ projectId: 10, sectorId: 100, sectorName: "المعدات" }]
  );
  assert.equal(matchProjectId(index, "ساوثميد", null), 10);
  assert.equal(matchProjectId(index, null, "P2"), 20);
  assert.equal(matchProjectId(index, "مشروع وهمي", null), null);
  assert.equal(matchSectorId(index, 10, "المعدات"), 100);
  assert.equal(matchSectorId(index, 10, "قطاع وهمي"), null);
  assert.equal(matchSectorId(index, 999, "المعدات"), null);
});

test("ambiguous master rows resolve to null instead of guessing", () => {
  const index = createMasterIndex(
    [
      { id: 1, code: null, name: "نفس الاسم" },
      { id: 2, code: null, name: "نفس الاسم" },
    ],
    []
  );
  assert.equal(matchProjectId(index, "نفس الاسم", null), null);
});

test("normHeader normalizes Arabic variants", () => {
  assert.equal(normHeader("المشروع:"), "المشروع");
  assert.equal(normHeader("أإآ"), "ااا");
});

test("extractTitleDate reads the sheet-level date cell", () => {
  const rows: unknown[][] = [
    [],
    ["المشروع:", "", "رأس التين", "", "صيانة دورية", "زيت محرك", "", "", "التاريخ:", 46343],
    ["م", "كود المعدة", "الصلاحية"],
  ];
  assert.equal(extractTitleDate(rows, 2), 46343);
});

test("extractTitleDate ignores text labels beside the date header", () => {
  const rows: unknown[][] = [
    [],
    ["المشروع:", "رأس التين", "التاريخ:", "القطاع", "المعدات"],
    ["م", "كود المعدة", "التاريخ"],
  ];
  assert.equal(extractTitleDate(rows, 2), null);
});

test("extractTitleDate accepts dd/mm/yyyy text", () => {
  const rows: unknown[][] = [[], ["التاريخ:", "17/11/2026"], ["م", "كود المعدة"]];
  assert.equal(extractTitleDate(rows, 2), "17/11/2026");
});

test("detectOilHoursIntervalColumn: day header معدل تغيير الزيت\\الساعة", () => {
  const headers = [
    "كود المعدة",
    "ساعات التشغيل",
    "عداد الساعات",
    "معدل تغيير الزيت\\الساعة",
    "معدل تغيير زيت \\كيلو متر",
  ];
  assert.equal(detectOilHoursIntervalColumn(headers), 3);
});

test("detectOilHoursIntervalColumn: legacy Sheet2 bare الساعة (not ساعات التشغيل/عداد الساعات)", () => {
  const headers = [
    "كود المعدة",
    "ساعات التشغيل",
    "عداد الساعات",
    "عداد الكيلومترات",
    "الساعة",
    "الكيلو",
  ];
  assert.equal(detectOilHoursIntervalColumn(headers), 4);
  assert.equal(detectOilHoursIntervalColumn(["ساعات التشغيل", "عداد الساعات"]), null);
});

test("dynamic oil/filter intervals: الساعة = oil, and filter = الساعة × 2", () => {
  assert.equal(deriveOilHoursInterval(150), 150);
  assert.equal(deriveFilterHoursInterval(150), 300);
  assert.equal(deriveOilHoursInterval(2500), 2500);
  assert.equal(deriveFilterHoursInterval(2500), 5000);
  assert.equal(deriveOilHoursInterval(0), null);
  assert.equal(deriveOilHoursInterval(null), null);
  assert.equal(deriveFilterHoursInterval(undefined), null);
});

test("extractSheet2OilHours: reads per-equipment «الساعة» from SHEET2, last value wins", () => {
  const rows: unknown[][] = [
    [71000000, "كود المعدة", "الصلاحية", "ساعات التشغيل", "عداد الساعات", "الساعة", "الكيلو"],
    [1, "LO57", "صالح", 3, 91, 150, 222],
    [2, "GR03", "صالح", 3, 88, 150, 222],
    [3, "lo57", "صالح", 5, 96, 2500, 222],
  ];
  const cfg = extractSheet2OilHours(rows);
  assert.ok(cfg, "expected SHEET2 config to be detected");
  assert.equal(cfg.hourColumnIndex, 5);
  assert.equal(cfg.codeColumnIndex, 1);
  assert.equal(cfg.byCode.get("LO57"), 2500);
  assert.equal(cfg.byCode.get("GR03"), 150);
  // rows carry two different values → no blanket single fallback
  assert.equal(cfg.singleValue, null);
  assert.equal(oilCodeKey(" lo57 "), "LO57");
  // 2500 → oil 2500, filter 5000
  assert.equal(deriveOilHoursInterval(cfg.byCode.get("LO57")), 2500);
  assert.equal(deriveFilterHoursInterval(cfg.byCode.get("LO57")), 5000);
});

test("extractSheet2OilHours: single shared value becomes fallback for new equipment codes", () => {
  const rows: unknown[][] = [
    ["كود المعدة", "الصلاحية", "الساعة"],
    ["LO53", "صالح", 150],
    ["GR03", "صالح", 150],
  ];
  const cfg = extractSheet2OilHours(rows);
  assert.ok(cfg);
  assert.equal(cfg.byCode.get("LO53"), 150);
  assert.equal(cfg.singleValue, 150);
});

test("extractSheet2OilHours: ignores daily reading columns and non-config sheets", () => {
  const dayHeaders: unknown[][] = [
    ["م", "كود المعدة", "الصلاحية", "ساعات التشغيل", "عداد الساعات", "معدل تغيير الزيت\\الساعة"],
    [1, "LO57", "صالح", 3, 91, 150],
  ];
  assert.equal(extractSheet2OilHours(dayHeaders), null);
});

test("detectOilKmIntervalColumn: day header معدل تغيير زيت \\كيلو متر and legacy Sheet2 الكيلو", () => {
  const dayHeaders = [
    "كود المعدة",
    "عداد الكيلومترات",
    "معدل تغيير الزيت\\الساعة",
    "معدل تغيير زيت \\كيلو متر",
  ];
  assert.equal(detectOilKmIntervalColumn(dayHeaders), 3);
  const sheet2Headers = ["كود المعدة", "عداد الكياومترات", "الساعة", "الكيلو"];
  assert.equal(detectOilKmIntervalColumn(sheet2Headers), 3);
  assert.equal(detectOilKmIntervalColumn(["عداد الكيلومترات", "عداد الكياومترات"]), null);
});

test("extractSheet2OilHours: reads «الكيلو» per equipment (3217 → 5000)", () => {
  const rows: unknown[][] = [
    ["كود المعدة", "الصلاحية", "عداد الساعات", "الساعة", "الكيلو"],
    ["EX17", "صالح", 5366, 150, 222],
    ["3217", "متوقف", 3560, 2500, 5000],
    ["3217", "متوقف", 3560, 2500, 5000],
    ["LO57", "صالح", 100, 150, 222],
  ];
  const cfg = extractSheet2OilHours(rows);
  assert.ok(cfg);
  assert.equal(cfg.hourColumnIndex, 3);
  assert.equal(cfg.kmColumnIndex, 4);
  assert.equal(cfg.byCode.get("3217"), 2500);
  assert.equal(cfg.kmByCode.get("3217"), 5000);
  assert.equal(cfg.byCode.get("EX17"), 150);
  assert.equal(cfg.kmByCode.get("EX17"), 222);
  assert.equal(cfg.singleKmValue, null);
  assert.equal(deriveOilKmInterval(cfg.kmByCode.get("3217")), 5000);
  assert.equal(deriveFilterKmInterval(cfg.kmByCode.get("3217")), 10000);
  assert.equal(deriveFilterKmInterval(150), 300);
  assert.equal(deriveOilKmInterval(0), null);
});

test("detectOilLastChangeColumns: standard headers and RAS EL TEEN headerless columns 19/20", () => {
  const standard = Array.from({ length: 21 }, (_, i) => `col${i}`);
  standard[19] = "اَخر عداد تغيير زيت";
  standard[20] = "عداد كيلومتر";
  assert.deepEqual(detectOilLastChangeColumns(standard), { hoursIndex: 19, kmIndex: 20 });

  // RAS EL TEEN day sheet: headers end at col 16, columns 19/20 are blank.
  const ras: unknown[] = Array.from({ length: 17 }, (_, i) => `col${i}`);
  ras[1] = "كود المعدة";
  ras[4] = "عداد ساعات";
  ras[5] = "عداد الكيلومترات";
  ras[12] = "الساعة";
  ras[13] = "الكيلو";
  ras[15] = "التاريخ";
  assert.deepEqual(detectOilLastChangeColumns(ras), { hoursIndex: 19, kmIndex: 20 });

  // Standard headers must win even though bare الساعة/الكيلو exist.
  const sidi = Array.from({ length: 21 }, (_, i) => `col${i}`);
  sidi[12] = "معدل تغيير الزيت\\الساعة";
  sidi[13] = "معدل تغيير زيت \\كيلو متر";
  sidi[19] = "اَخر عداد تغيير زيت";
  sidi[20] = "عداد كيلومتر";
  assert.deepEqual(detectOilLastChangeColumns(sidi), { hoursIndex: 19, kmIndex: 20 });

  assert.deepEqual(detectOilLastChangeColumns(["كود المعدة", "عداد الساعات"]), {
    hoursIndex: null,
    kmIndex: null,
  });
});

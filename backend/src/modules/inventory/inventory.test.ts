/**
 * اختبارات تكامل مخزون MMS (وحدة inventory) — بلا أي اتصال حقيقي:
 * بديل fetch في الذاكرة يحاكي /storages و/storages/:id/items بأشكال مختلفة،
 * وprisma مزروع بأدنى حد (scope عبر requireAuth يحتاج userProject — هنا نختبر
 * طبقة managers + controller mapping عبر دوال مباشرة حيثما أمكن).
 *
 * الهدف: إثبات أن (1) التحويل من أشكال MMS المختلفة لDTO ثابت يعمل،
 * (2) الفشل الجزئي يظهر كتحذير لا يُخفى، (3) الفشل الكلي خطأ صريح لا بيانات وهمية،
 * (4) لا يتسرب التوكن في أي رسالة.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as managers from "../../utils/managers";
import * as inventoryService from "./inventory.service";

process.env.DATABASE_URL = "postgresql://stub:***@127.0.0.1:1/efms_inventory_test";
delete process.env.EFMS_MODE;

const TOKEN = "mock-token-not-a-secret-do-not-leak";
const baseUrl = "http://127.0.0.1:9/api";
const originalFetch = globalThis.fetch;
let fetchInstalled = false;

type RouteHandler = (url: string, init?: RequestInit) => Response | Promise<Response>;

let handler: RouteHandler | null = null;

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const auth = headers.Authorization ?? headers.authorization ?? "";
  if (!auth.includes(TOKEN)) {
    return jsonResponse(401, { ok: false, message: "unauthorized" });
  }
  if (!handler) return jsonResponse(404, { ok: false, message: "no handler" });
  return handler(raw, init);
}

async function installFake(): Promise<void> {
  if (!fetchInstalled) {
    globalThis.fetch = fakeFetch as typeof globalThis.fetch;
    fetchInstalled = true;
  }
  process.env.MANAGERS_API_URL = baseUrl;
  process.env.MANAGERS_API_TOKEN = TOKEN;
}

test.after(() => {
  globalThis.fetch = originalFetch;
});



test("١) مصفوفة مباشرة من MMS تُحوَّل لDTO ثابت (balance)", async () => {
  await installFake();
  managers.clearManagersCache();
  handler = (url) => {
    if (url.endsWith("/storages")) {
      return jsonResponse(200, [{ id: 5, name: "مخزن الدخيلة الرئيسي" }]);
    }
    if (url.includes("/storages/5/items")) {
      return jsonResponse(200, [
        { itemId: "IT-1", itemName: "فلتر زيت", unit: "عدد", balance: 42 },
        { itemId: 9, item_name: "زيت محرك", unit: "لتر", balance: "1,250.5", consumed: 10 },
      ]);
    }
    return jsonResponse(404, { ok: false, message: "not found" });
  };

  const inv = await inventoryService.getProjectInventory(8);
  assert.equal(inv.projectId, 8);
  assert.equal(inv.source, "MMS");
  assert.equal(inv.items.length, 2);
  assert.equal(inv.items[0].itemName, "فلتر زيت");
  assert.equal(inv.items[0].initialBalance, 42);
  assert.equal(inv.items[0].consumed, null);
  assert.equal(inv.items[0].remaining, null);
  assert.equal(inv.items[1].initialBalance, 1250.5);
  assert.equal(inv.items[1].consumed, 10);
  assert.equal(inv.items[1].remaining, 1240.5);
  assert.equal(inv.storages[0].storageName, "مخزن الدخيلة الرئيسي");
  assert.ok(inv.warnings.some((w) => w.code === "INVENTORY_SCOPE_NOTE"));
});

test("٢) غلاف {data:[...]} وحقول بديلة (quantity/storage_id) تعمل", async () => {
  await installFake();
  managers.clearManagersCache();
  handler = (url) => {
    if (url.endsWith("/storages")) {
      return jsonResponse(200, { ok: true, data: [{ storage_id: "ST-7", title: "مخزن الورشة" }] });
    }
    if (url.includes("/storages/ST-7/items")) {
      return jsonResponse(200, {
        ok: true,
        data: [{ id: "A1", name: "سير كاتينة", quantity: 7, unit_name: "قطعة" }],
      });
    }
    return jsonResponse(404, { ok: false, message: "not found" });
  };

  const inv = await inventoryService.getProjectInventory(8);
  assert.equal(inv.items.length, 1);
  assert.equal(inv.items[0].itemName, "سير كاتينة");
  assert.equal(inv.items[0].initialBalance, 7);
  assert.equal(inv.items[0].storageId, "ST-7");
});

test("٣) فشل مخزن واحد → تحذير جزئي صريح والباقي يُعرض", async () => {
  await installFake();
  managers.clearManagersCache();
  handler = (url) => {
    if (url.endsWith("/storages")) {
      return jsonResponse(200, [
        { id: 1, name: "مخزن سليم" },
        { id: 2, name: "مخزن مكسور" },
      ]);
    }
    if (url.includes("/storages/1/items")) {
      return jsonResponse(200, [{ itemId: "X1", itemName: "صنف سليم", balance: 3 }]);
    }
    if (url.includes("/storages/2/items")) {
      return jsonResponse(500, { ok: false, message: "upstream boom" });
    }
    return jsonResponse(404, { ok: false, message: "not found" });
  };

  const inv = await inventoryService.getProjectInventory(8);
  assert.equal(inv.items.length, 1);
  assert.ok(
    inv.warnings.some(
      (w) => w.code === "INVENTORY_PARTIAL_FAILURE" && w.message.includes("مخزن مكسور")
    )
  );
});

test("٤) فشل كل المخازن → خطأ صريح (لا بيانات وهمية)", async () => {
  await installFake();
  managers.clearManagersCache();
  handler = (url) => {
    if (url.endsWith("/storages")) {
      return jsonResponse(200, [{ id: 3, name: "وحيد" }]);
    }
    return jsonResponse(530, { message: "tunnel down" });
  };

  await assert.rejects(
    () => inventoryService.getProjectInventory(8),
    (err: unknown) => {
      const e = err as Error;
      assert.match(e.message, /تعذّر تحميل أرصدة كل مخازن/);
      assert.ok(!e.message.includes(TOKEN), "التوكن لا يتسرب في رسالة الخطأ");
      return true;
    }
  );
});

test("٥) شكل ردّ غير مفهوم → خطأ صريح MMS_INVALID (502)", async () => {
  await installFake();
  managers.clearManagersCache();
  handler = () => jsonResponse(200, { unexpected: "shape" });

  await assert.rejects(
    () => inventoryService.getProjectInventory(8),
    (err: unknown) => {
      const e = err as Error & { status?: number };
      assert.equal(e.status, 502);
      assert.ok(!e.message.includes(TOKEN));
      return true;
    }
  );
});

test("٦) قائمة مخازن فارغة من MMS → نتيجة فارغة صريحة بلا خطأ", async () => {
  await installFake();
  managers.clearManagersCache();
  handler = (url) => {
    if (url.endsWith("/storages")) return jsonResponse(200, []);
    return jsonResponse(404, { ok: false, message: "not found" });
  };

  const inv = await inventoryService.getProjectInventory(8);
  assert.equal(inv.items.length, 0);
  assert.equal(inv.storages.length, 0);
});

test("٧) توكن مرفوض عند MMS (401) → رسالة باسم المتغير بلا تسريب التوكن", async () => {
  await installFake();
  managers.clearManagersCache();
  process.env.MANAGERS_API_TOKEN = "revoked-token-value";
  try {
    handler = (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const auth = headers.Authorization ?? "";
      if (!auth.includes("revoked-token-value")) {
        return jsonResponse(401, { ok: false, message: "bad token" });
      }
      return jsonResponse(401, { ok: false, message: "token revoked at MMS" });
    };
    // ملاحظة: fakeFetch أعلاه يرفض أي توكن غير TOKEN الأصلي بـ401 قبل handler —
    // النتيجة المطلوبة واحدة: خطأ 401 يسمّي MANAGERS_API_TOKEN ولا يطبع قيمته.
    await assert.rejects(
      () => inventoryService.getProjectInventory(8),
      (err: unknown) => {
        const e = err as Error;
        assert.match(e.message, /MANAGERS_API_TOKEN/);
        assert.ok(!e.message.includes("revoked-token-value"));
        assert.ok(!e.message.includes(TOKEN));
        return true;
      }
    );
  } finally {
    process.env.MANAGERS_API_TOKEN = TOKEN;
  }
});

test("٨) عقد MMS الجديد: /balance يرفض بدون صنف، فالعميل يقرأ الأصناف والرصيد من /storages/:id/items", async () => {
  await installFake();
  managers.clearManagersCache();
  let balanceCalls = 0;
  handler = (url) => {
    if (url.endsWith("/storages")) {
      return jsonResponse(200, [{ id: 5, name: "مخزن الدخيلة الرئيسي" }]);
    }
    if (url.includes("/balance")) {
      balanceCalls++;
      return jsonResponse(400, {
        ok: false,
        error: "يرجى تحديد اسم الصنف (item_name) أو كود الصنف (item_code) للبحث عنه وإرجاع رصيده.",
      });
    }
    if (url.includes("/storages/5/items")) {
      return jsonResponse(200, {
        ok: true,
        items: [
          {
            id: 11,
            item_name: "زيت محرك",
            item_code: "OIL-1",
            unit: "لتر",
            balance: 4,
            storage_id: "5",
            storage_name: "مخزن الدخيلة الرئيسي",
          },
        ],
      });
    }
    return jsonResponse(404, { ok: false, message: "not found" });
  };

  const inv = await inventoryService.getProjectInventory(8);
  assert.equal(balanceCalls, 0, "لا يجب نداء /balance بعد تغيّر عقد MMS");
  assert.equal(inv.items.length, 1);
  assert.equal(inv.items[0].itemName, "زيت محرك");
  assert.equal(inv.items[0].initialBalance, 4);
  assert.equal(inv.items[0].storageId, "5");
});

test("٩) قراءة /items لكل المخازن بالتوازي — لا تتسلسل فتستهلك مهلة الخادم", async () => {
  await installFake();
  managers.clearManagersCache();
  const metas = [1, 2, 3, 4].map((id) => ({ id, name: `مخزن ${id}` }));
  handler = async (url) => {
    if (url.endsWith("/storages")) return jsonResponse(200, metas);
    for (const meta of metas) {
      if (url.includes(`/storages/${meta.id}/items`)) {
        await new Promise((resolve) => setTimeout(resolve, 120));
        return jsonResponse(200, [
          { itemId: `IT-${meta.id}`, itemName: `صنف ${meta.id}`, balance: meta.id },
        ]);
      }
    }
    return jsonResponse(404, { ok: false, message: "not found" });
  };

  const started = Date.now();
  const inv = await inventoryService.getProjectInventory(8);
  const elapsed = Date.now() - started;
  assert.equal(inv.items.length, 4);
  assert.equal(inv.storages.length, 4);
  assert.ok(elapsed < 400, `المتوقع قراءة متوازية (<400ms) لكن استغرقت ${elapsed}ms`);
});

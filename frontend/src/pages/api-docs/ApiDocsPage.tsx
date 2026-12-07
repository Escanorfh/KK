import { useState } from "react";
import {
  FileText,
  Code2,
  List,
  ChevronRight,
  Shield,
  Lock,
  Search,
  KeyRound,
  Copy,
  Eye,
  EyeOff,
} from "lucide-react";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";

const GROUP_LABELS: Record<string, string> = {
  "الاستهلكات": "الاستهلكات (Oil Consumptions)",
  "المشاريع": "المشاريع (Projects)",
  "التصدير": "التصدير والاستيراد (Data Export/Import)",
  "البيانات": "السجلات والإحصائيات (Data & Stats)",
  "النظام": "النظام والصحة (System & Health)",
  "المدرين": "التكامل مع نظام المديرين (Managers)",
};

const GROUP_COLORS: Record<string, string> = {
  "الاستهلكات": "text-blue-600",
  "المشاريع": "text-emerald-600",
  "التصدير": "text-purple-600",
  "البيانات": "text-slate-600",
  "النظام": "text-amber-600",
  "المدرين": "text-orange-600",
};

interface ApiEndpoint {
  method: string;
  path: string;
  description: string;
  auth: boolean;
  group: string;
}

const ENDPOINTS: ApiEndpoint[] = [
  // --- الاستهلاكات ---
  {
    method: "GET",
    path: "/api/oil-consumptions",
    description:
      "جلب قائمة استهلاكات الزيوت مع دعم التصفح (pagination)، التصفية حسب المشروع، نوع الزيت، التاريخ، والبحث.",
    auth: true,
    group: "الاستهلكات",
  },
  {
    method: "GET",
    path: "/api/oil-consumptions/summary",
    description:
      "جلب ملخص الاستهلاكات مجمعة حسب المشروع ونوع الزيت (إجمالي اللترات، القيمة، وعدد القيود).",
    auth: true,
    group: "الاستهلكات",
  },
  {
    method: "POST",
    path: "/api/oil-consumptions",
    description:
      "تسجيل قيد استهلاك زيت جديد (معدة × تاريخ × نوع زيت × كمية باللتر). source يمكن أن يكون MANUAL (يدوي) أو MAINTENANCE (من صيانة).",
    auth: true,
    group: "الاستهلكات",
  },
  {
    method: "PUT",
    path: "/api/oil-consumptions/:id",
    description: "تعديل قيد استهلاك موجود بواسطة المعرف (id).",
    auth: true,
    group: "الاستهلكات",
  },
  {
    method: "DELETE",
    path: "/api/oil-consumptions/:id",
    description: "حذف قيد استهلاك بواسطة المعرف (id).",
    auth: true,
    group: "الاستهلكات",
  },
  {
    method: "POST",
    path: "/api/oil-consumptions/sync",
    description: "مزامنة استهلاكات الزيوت تلقائيًا من أوامر الصيانة (idempotent).",
    auth: true,
    group: "الاستهلكات",
  },

  // --- المشاريع ---
  {
    method: "GET",
    path: "/api/projects",
    description: "جلب قائمة المشاريع مع دعم التصفح والتصفح حسب القطاع.",
    auth: true,
    group: "المشاريع",
  },
  {
    method: "GET",
    path: "/api/projects/options",
    description: "جلب خيارات المشاريع المبسطة (id, code, name) للاستخدام في القوائم المنسدلة.",
    auth: true,
    group: "المشاريع",
  },
  {
    method: "POST",
    path: "/api/projects",
    description: "إنشاء مشروع جديد (الكود، الاسم، الوصف).",
    auth: true,
    group: "المشاريع",
  },
  {
    method: "PUT",
    path: "/api/projects/:id",
    description: "تعديل بيانات مشروع موجود بواسطة المعرف (id).",
    auth: true,
    group: "المشاريع",
  },
  {
    method: "DELETE",
    path: "/api/projects/:id",
    description: "حذف مشروع بواسطة المعرف (id).",
    auth: true,
    group: "المشاريع",
  },

  // --- التصدير ---
  {
    method: "GET",
    path: "/api/data/export-project/:id",
    description: "تصدير بيانات مشروع معين كملف XLSM (Excel macro-enabled) للتحميل المباشر.",
    auth: true,
    group: "التصدير",
  },
  {
    method: "GET",
    path: "/api/data/imports",
    description: "جلب سجلات الاستيراد السابقة مع دعم التصفح.",
    auth: true,
    group: "البيانات",
  },
  {
    method: "GET",
    path: "/api/data/stats",
    description: "جلب إحصائيات عامة عن البيانات في النظام.",
    auth: true,
    group: "البيانات",
  },

  // --- النظام ---
  {
    method: "GET",
    path: "/api/health",
    description: "فحص حالة السيرفر ( alive / dead ).",
    auth: false,
    group: "النظام",
  },
  {
    method: "GET",
    path: "/api/health/db",
    description: "فحص اتصال السيرفر بقاعدة بيانات PostgreSQL.",
    auth: false,
    group: "النظام",
  },

  // --- التكامل مع نظام المديرين (EFMS ← Managers) ---
  {
    method: "GET",
    path: "{{MANAGERS_API_URL}}/requisitions/projects",
    description: "جلب المشاريع المصرّح بها للتوكن مع قطاعاتها (rooms) في نظام المديرين.",
    auth: true,
    group: "المدرين",
  },
  {
    method: "GET",
    path: "{{MANAGERS_API_URL}}/requisitions/sectors",
    description: "جلب قطاعات طلبات الاحتياج المصرّح بها للتوكن (المصدر الصحيح لمعرّف room_id).",
    auth: true,
    group: "المدرين",
  },
  {
    method: "POST",
    path: "{{MANAGERS_API_URL}}/requisitions",
    description: "إنشاء طلب احتياج جديد في نظام المديرين (انظر نموذج JSON بالأسفل).",
    auth: true,
    group: "المدرين",
  },
  {
    method: "PUT",
    path: "{{MANAGERS_API_URL}}/requisitions/:id",
    description: "تحديث طلب احتياج مرسل مسبقًا (القسم/الملاحظات/البنود).",
    auth: true,
    group: "المدرين",
  },
  {
    method: "DELETE",
    path: "{{MANAGERS_API_URL}}/requisitions/:id",
    description: "حذف طلب احتياج من نظام المديرين.",
    auth: true,
    group: "المدرين",
  },
  {
    method: "POST",
    path: "{{MANAGERS_API_URL}}/repair-orders",
    description: "إنشاء أمر إصلاح جديد في نظام المديرين (انظر نموذج JSON بالأسفل).",
    auth: true,
    group: "المدرين",
  },
  {
    method: "PUT",
    path: "{{MANAGERS_API_URL}}/repair-orders/:id",
    description: "تحديث أمر إصلاح مرسل مسبقًا (الحالة/التكلفة/تاريخ الإتمام).",
    auth: true,
    group: "المدرين",
  },
  {
    method: "DELETE",
    path: "{{MANAGERS_API_URL}}/repair-orders/:id",
    description: "حذف أمر إصلاح من نظام المديرين.",
    auth: true,
    group: "المدرين",
  },
];

const REQUISITION_CREATE_JSON = `{
  "project_id": 12,
  "room_id": 34,
  "department": "مخازن",
  "notes": "طلب احتياج EFMS رقم 1042 — الجهة: مخازن",
  "header": {
    "requester_name": "أحمد محمد",
    "requesting_entity": "مخازن المشروع",
    "department": "مخازن",
    "date": "2026-12-07"
  },
  "items": [
    {
      "item_name_model": "فلتر زيت محرك",
      "item_code": "FLT-001",
      "unit": "عدد",
      "requested_quantity": 5,
      "equipment_code_name": "EX-102 حفار",
      "current_balance": 2,
      "local_supply": 1,
      "external_supply": 0,
      "notes": "مطلوب عاجل"
    }
  ]
}`;

const REQUISITION_UPDATE_JSON = `{
  "department": "مشتريات",
  "notes": "طلب احتياج EFMS رقم 1042 — الجهة: مشتريات",
  "items": [
    {
      "item_name_model": "فلتر زيت محرك",
      "item_code": "FLT-001",
      "unit": "عدد",
      "requested_quantity": 5,
      "equipment_code_name": "EX-102 حفار",
      "current_balance": 2,
      "local_supply": 1,
      "external_supply": 0
    }
  ]
}`;

const REPAIR_ORDER_CREATE_JSON = `{
  "item_name": "طلمبة هيدروليك",
  "part_model": "CAT 320",
  "item_code": "PMP-77",
  "equipment_code": "EX-102",
  "equipment_model": "حفار كاتربيلر 320",
  "technical_code": "EX-102",
  "quantity": 1,
  "unit": "عدد",
  "item_condition": "عاطلة",
  "project_id": 12,
  "project_name": "مشروع ...",
  "site_name": "قطاع أ",
  "requester_name": "أحمد محمد",
  "workshop_name": "الورشة المركزية",
  "technician_phone": "01001234567",
  "problem_description": "تسريب زيت من الطلمبة",
  "estimated_cost": 15000,
  "sent_date": "2026-12-07",
  "delivery_date": "2026-12-01",
  "notes": "أمر إصلاح EFMS رقم 512\\nنوع العمل: خارجي\\nتاريخ الدخول: 2026-12-01"
}`;

const REPAIR_ORDER_UPDATE_JSON = `{
  "item_name": "طلمبة هيدروليك",
  "equipment_code": "EX-102",
  "item_condition": "تم إصلاحها",
  "workshop_name": "الورشة المركزية",
  "problem_description": "تسريب زيت من الطلمبة",
  "action_taken": "تم الفك والتركيب والاختبار",
  "actual_cost": 14500,
  "completion_date": "2026-12-10",
  "notes": "أمر إصلاح EFMS رقم 512\\nتاريخ الخروج: 2026-12-10"
}`;

const METHOD_STYLES: Record<string, string> = {
  GET: "bg-blue-50 text-blue-700 border-blue-100",
  POST: "bg-emerald-50 text-emerald-700 border-emerald-100",
  PUT: "bg-amber-50 text-amber-700 border-amber-100",
  DELETE: "bg-rose-50 text-rose-700 border-rose-100",
};

export default function ApiDocsPage() {
  const [filter, setFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");

  const { user } = useAuth();
  const isRoot = user?.role === "ROOT";
  const [efmsToken, setEfmsToken] = useState<string | null>(null);
  const [tokenLoading, setTokenLoading] = useState(false);
  const [tokenMissing, setTokenMissing] = useState(false);
  const [tokenError, setTokenError] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadToken = async () => {
    setTokenLoading(true);
    setTokenMissing(false);
    setTokenError(false);
    try {
      const { data } = await api.get<{ configured: boolean; token: string | null }>(
        "/auth/integration-token"
      );
      if (!data.configured || !data.token) {
        setTokenMissing(true);
        return;
      }
      setEfmsToken(data.token);
    } catch {
      setTokenError(true);
    } finally {
      setTokenLoading(false);
    }
  };

  const copyToken = async () => {
    if (!efmsToken) return;
    try {
      await navigator.clipboard.writeText(efmsToken);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* الحافظة قد تكون غير متاحة في بعض السياقات */
    }
  };

  const groups = [
    "الاستهلكات",
    "المشاريع",
    "التصدير",
    "البيانات",
    "النظام",
    "المدرين",
  ] as const;

  const filtered = ENDPOINTS.filter((e) => {
    const matchText =
      !filter ||
      e.path.toLowerCase().includes(filter.toLowerCase()) ||
      e.description.toLowerCase().includes(filter.toLowerCase());
    const matchGroup = !groupFilter || e.group === groupFilter;
    return matchText && matchGroup;
  });

  return (
    <div className="space-y-6">
      {/* ترويسة الصفحة */}
      <div className="bg-slate-900 rounded-xl p-6 text-white shadow-lg">
        <div className="flex items-center gap-3 mb-3">
          <FileText size={28} className="text-primary-400" />
          <div>
            <h1 className="text-2xl font-extrabold">توثيق الـ APIs</h1>
            <p className="text-slate-300 text-sm">
              جميع النقط (endpoints) والمسارات المتاحة للاستهلاك والنظام
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-sm">
          <div className="bg-slate-800/50 p-3 rounded-lg border border-slate-700">
            <div className="text-[10px] text-slate-400 uppercase mb-1">총 النقاط</div>
            <div className="font-bold">{ENDPOINTS.length}</div>
          </div>
          <div className="bg-slate-800/50 p-3 rounded-lg border border-slate-700">
            <div className="text-[10px] text-slate-400 uppercase mb-1">المجموعات</div>
            <div className="font-bold">{groups.length}</div>
          </div>
          <div className="bg-slate-800/50 p-3 rounded-lg border border-slate-700">
            <div className="text-[10px] text-slate-400 uppercase mb-1">يتطلب مصادقة</div>
            <div className="font-bold">
              {ENDPOINTS.filter((e) => e.auth).length}
            </div>
          </div>
          <div className="bg-slate-800/50 p-3 rounded-lg border border-slate-700">
            <div className="text-[10px] text-slate-400 uppercase mb-1">بدون مصادقة</div>
            <div className="font-bold">
              {ENDPOINTS.filter((e) => !e.auth).length}
            </div>
          </div>
        </div>
      </div>

      {/* التكامل مع نظام المديرين */}
      <div className="bg-white border border-orange-200 rounded-xl p-5 shadow-sm space-y-4">
        <div className="flex items-center gap-2">
          <Shield size={20} className="text-orange-600" />
          <h2 className="text-lg font-extrabold text-slate-800">
            ربط نظام المديرين (Managers) بـ EFMS
          </h2>
        </div>
        <div className="text-sm text-slate-600 space-y-2">
          <p>
            الاتصال خادم-لخادم: يُرسل EFMS طلباته إلى نظام المديرين برأس{" "}
            <code
              className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 text-xs"
              dir="ltr"
            >
              Authorization: Bearer &lt;MANAGERS_API_TOKEN&gt;
            </code>
          </p>
          <p>
            يُنشأ التوكن من لوحة تحكم نظام المديرين (مسار{" "}
            <code dir="ltr">/admin/api-tokens</code>)، ويُخزَّن في متغيّر البيئة{" "}
            <code dir="ltr">MANAGERS_API_TOKEN</code> على Vercel (Production) مع{" "}
            <code dir="ltr">MANAGERS_API_URL</code> المنتهي بـ{" "}
            <code dir="ltr">/api</code>. قيمة التوكن لا تظهر في الواجهة أبدًا لأسباب
            أمنية — تُدار من إعدادات الاستضافة فقط.
          </p>
          <p>
            الرد المتوقع عند الإنشاء: يحتوي <code dir="ltr">id</code> ورقم المستند (
            <code dir="ltr">requisition_number</code> لطلبات الاحتياج /{" "}
            <code dir="ltr">order_number</code> لأوامر الإصلاح). الحقول الاختيارية
            تُرسل فقط عند توفّر قيمتها، وكل الحقول التالية مطابقة لما يبنيه EFMS فعليًّا.
          </p>
        </div>
        <div className="space-y-3">
          {[
            {
              title: "إنشاء طلب احتياج — POST /requisitions",
              body: REQUISITION_CREATE_JSON,
            },
            {
              title: "تحديث طلب احتياج — PUT /requisitions/:id",
              body: REQUISITION_UPDATE_JSON,
            },
            {
              title: "إنشاء أمر إصلاح — POST /repair-orders",
              body: REPAIR_ORDER_CREATE_JSON,
            },
            {
              title: "تحديث أمر إصلاح — PUT /repair-orders/:id",
              body: REPAIR_ORDER_UPDATE_JSON,
            },
          ].map((ex) => (
            <details
              key={ex.title}
              className="border border-slate-200 rounded-lg overflow-hidden"
            >
              <summary className="px-4 py-2.5 text-sm font-bold text-slate-700 cursor-pointer hover:bg-slate-50">
                نموذج JSON — <span dir="ltr">{ex.title}</span>
              </summary>
              <pre
                dir="ltr"
                className="text-left text-xs bg-slate-900 text-emerald-100 p-4 overflow-x-auto"
                style={{ whiteSpace: "pre" }}
              >
                {ex.body}
              </pre>
            </details>
          ))}
        </div>
      </div>

      {/* توكن EFMS للربط الخارجي */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound size={20} className="text-slate-700" />
          <h2 className="text-lg font-extrabold text-slate-800">
            توكن EFMS لربط الأنظمة الخارجية
          </h2>
        </div>
        <div className="text-sm text-slate-600 space-y-2">
          <p>
            يقدّم النظام الخارجي (مثل نظام المديرين) هذا التوكن في رأس{" "}
            <code
              className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 text-xs"
              dir="ltr"
            >
              Authorization: Bearer &lt;EFMS_API_TOKEN&gt;
            </code>{" "}
            للنداء على EFMS بدل توكن تسجيل الدخول (JWT) قصير العمر.
          </p>
          <p>
            تُحسب النداءات على مستخدم EFMS المُعدّ في متغيّر البيئة{" "}
            <code dir="ltr">EFMS_API_TOKEN_USERNAME</code> (وإلا أول حساب ROOT نشط)،
            ويُخزَّن التوكن نفسه في <code dir="ltr">EFMS_API_TOKEN</code> على
            السيرفر فقط.
          </p>
        </div>
        {isRoot ? (
          <div className="space-y-2">
            {efmsToken ? (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  dir="ltr"
                  readOnly
                  value={efmsToken}
                  className="flex-1 min-w-64 px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 font-mono text-xs text-slate-800"
                />
                <button
                  type="button"
                  onClick={copyToken}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-sm font-bold hover:bg-slate-700"
                >
                  <Copy size={14} /> {copied ? "تم النسخ" : "نسخ التوكن"}
                </button>
                <button
                  type="button"
                  onClick={() => setEfmsToken(null)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 text-slate-700 text-sm font-bold hover:bg-slate-200"
                >
                  <EyeOff size={14} /> إخفاء
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={loadToken}
                disabled={tokenLoading}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-sm font-bold hover:bg-slate-700 disabled:opacity-50"
              >
                <Eye size={14} /> {tokenLoading ? "جارٍ التحميل..." : "إظهار التوكن"}
              </button>
            )}
            {tokenMissing && (
              <p className="text-sm text-amber-700">
                التوكن غير مُعدّ على السيرفر بعد (EFMS_API_TOKEN فارغ).
              </p>
            )}
            {tokenError && (
              <p className="text-sm text-rose-600">
                تعذّر جلب التوكن — حاول مجددًا.
              </p>
            )}
          </div>
        ) : (
          <p className="text-sm text-slate-500">
            عرض التوكن متاح فقط لحسابات ROOT.
          </p>
        )}
      </div>

      {/* فلاتر */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3 shadow-sm">
        <div className="flex items-center gap-2">
          <Search size={16} className="text-slate-400 shrink-0" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="ابحث في المسار أو الوصف..."
            className="w-full md:w-80 input-style"
          />
        </div>
        <div className="flex items-center gap-2">
          <List size={16} className="text-slate-400 shrink-0" />
          <select
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="input-style min-w-[180px]"
          >
            <option value="">كل المجموعات</option>
            {groups.map((g) => (
              <option key={g} value={g}>
                {GROUP_LABELS[g]}
              </option>
            ))}
          </select>
        </div>
        <div className="ml-auto text-xs text-slate-400">
          {filtered.length} نقطة من أصل {ENDPOINTS.length}
        </div>
      </div>

      {/* الجدول */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 text-[11px] font-bold text-slate-500 uppercase tracking-wider w-16">
                  الطريقة
                </th>
                <th className="px-4 py-3 text-[11px] font-bold text-slate-500 uppercase tracking-wider w-40">
                  المسار
                </th>
                <th className="px-4 py-3 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  الوصف
                </th>
                <th className="px-4 py-3 text-[11px] font-bold text-slate-500 uppercase tracking-wider w-16">
                  المصادقة
                </th>
                <th className="px-4 py-3 text-[11px] font-bold text-slate-500 uppercase tracking-wider w-32">
                  المجموعة
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((ep) => (
                <tr
                  key={ep.method + ep.path}
                  className="hover:bg-slate-50/50 transition-colors"
                >
                  <td className="px-4 py-3 font-mono text-xs font-bold">
                    <span
                      className={`px-2 py-1 rounded text-[10px] border ${METHOD_STYLES[ep.method]}`}
                    >
                      {ep.method}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                    {ep.path}
                  </td>
                  <td className="px-4 py-3 text-sm text-slate-600">
                    {ep.description}
                  </td>
                  <td className="px-4 py-3 flex items-center gap-2">
                    {ep.auth ? (
                      <Lock size={14} className="text-rose-500" />
                    ) : (
                      <Shield size={14} className="text-emerald-500" />
                    )}
                    <span className="text-[11px] text-slate-500">
                      {ep.auth ? "مطلوبة" : "غير مطلوبة"}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-semibold border ${GROUP_COLORS[ep.group]}-50 ${GROUP_COLORS[ep.group]}-text border-${GROUP_COLORS[ep.group]}-100`}
                    >
                      <Code2 size={12} className="shrink-0" />
                      {GROUP_LABELS[ep.group]}
                    </span>
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400 text-sm">
                    لا توجد نقاط تتوافق مع التصفية الحالية
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* تذييل */}
        <div className="bg-slate-50 border-t border-slate-200 p-4 text-xs text-slate-500">
          <ChevronRight size={14} className="mr-1.5 text-slate-400" />
          جميع الطلبات تتطلب رأس `Authorization: Bearer token` ما لم يُذكر غير ذلك.
          <br />
          يتم جلب التوكن تلقائيًا من `localStorage` تحت المفتاح `efms_token`.
        </div>
      </div>
    </div>
  );
}



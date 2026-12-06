import { useState } from "react";
import {
  FileText,
  Code2,
  List,
  ChevronRight,
  Shield,
  Lock,
  Search,
} from "lucide-react";

const GROUP_LABELS: Record<string, string> = {
  "الاستهلكات": "الاستهلكات (Oil Consumptions)",
  "المشاريع": "المشاريع (Projects)",
  "التصدير": "التصدير والاستيراد (Data Export/Import)",
  "البيانات": "السجلات والإحصائيات (Data & Stats)",
  "النظام": "النظام والصحة (System & Health)",
};

const GROUP_COLORS: Record<string, string> = {
  "الاستهلكات": "text-blue-600",
  "المشاريع": "text-emerald-600",
  "التصدير": "text-purple-600",
  "البيانات": "text-slate-600",
  "النظام": "text-amber-600",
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
];

const METHOD_STYLES: Record<string, string> = {
  GET: "bg-blue-50 text-blue-700 border-blue-100",
  POST: "bg-emerald-50 text-emerald-700 border-emerald-100",
  PUT: "bg-amber-50 text-amber-700 border-amber-100",
  DELETE: "bg-rose-50 text-rose-700 border-rose-100",
};

export default function ApiDocsPage() {
  const [filter, setFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");

  const groups = [
    "الاستهلكات",
    "المشاريع",
    "التصدير",
    "البيانات",
    "النظام",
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



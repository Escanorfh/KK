export default function HomePage() {
  return (
    <main className="min-h-screen p-8">
      <div className="mx-auto max-w-5xl rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-sm font-medium text-slate-500">المرحلة 1 — التأسيس</p>
        <h1 className="mt-2 text-3xl font-bold text-slate-900">
          نظام تسجيل ومتابعة أذونات الصرف وحركة البوابة
        </h1>
        <p className="mt-4 leading-8 text-slate-700">
          تم إنشاء هيكل المشروع الأساسي بنجاح. هذه الصفحة المؤقتة تؤكد أن تطبيق الويب يعمل ضمن
          هيكل Monorepo، وسيتم استبدالها لاحقًا بوحدات تسجيل الدخول ولوحة المتابعة وتسجيل
          الأذونات.
        </p>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-slate-200 p-4">
            <h2 className="font-semibold text-slate-900">الحالة</h2>
            <p className="mt-2 text-sm text-slate-600">تم تهيئة الأساس التقني للمشروع.</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-4">
            <h2 className="font-semibold text-slate-900">التالي</h2>
            <p className="mt-2 text-sm text-slate-600">
              إعداد قاعدة البيانات والمصادقة وتدفق العمل الأساسي.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}

import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";

/**
 * RequireProject — Phase B Project Guard.
 * يمنع الدخول إلى صفحات مساحة العمل بدون مشروع نشط.
 * يستثنى بموجب التخطيط من الاستخدام: /login, /select, /projects, /users, /data-management, /tracking-modes.
 * يسمح بالدخول إلى /dashboard دون مشروع نشط (وضع تخطي اختيار المشروع).
 */
export default function RequireProject() {
  const { activeProjectId } = useAuth();
  const location = useLocation();

  // السماح بالدخول إلى لوحة التحكم بدون مشروع نشط (تخطي اختيار المشروع)
  if (location.pathname === "/dashboard") {
    return <Outlet />;
  }

  if (!activeProjectId) {
    return <Navigate to="/select" state={{ from: location.pathname }} replace />;
  }

  return <Outlet />;
}

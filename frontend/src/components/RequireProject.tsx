import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";

/**
 * RequireProject — Phase B Project Guard.
 * يمنع الدخول إلى صفحات مساحة العمل بدون مشروع نشط.
 * يستثنى بموجب التخطيط من الاستخدام: /login, /select, /projects, /users, /data-management, /tracking-modes.
 */
export default function RequireProject() {
  const { activeProjectId } = useAuth();
  const location = useLocation();

  if (!activeProjectId) {
    return <Navigate to="/select" state={{ from: location.pathname }} replace />;
  }

  return <Outlet />;
}

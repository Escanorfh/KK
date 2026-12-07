import { Routes, Route, Navigate } from "react-router-dom";
import LoginPage from "./pages/auth/LoginPage";
import DashboardPage from "./pages/dashboard/DashboardPage";
import DayPage from "./pages/day/DayPage";
import DataDayPage from "./pages/data-day/DataDayPage";
import WorkPage from "./pages/work/WorkPage";
import DataWorkPage from "./pages/data-work/DataWorkPage";
import FaultsPage from "./pages/faults/FaultsPage";
import OilAlertsPage from "./pages/oil-alerts/OilAlertsPage";
import OilConsumptionsPage from "./pages/oil-consumptions/OilConsumptionsPage";
import EquipmentPage from "./pages/equipment/EquipmentPage";
import RegisterEquipmentPage from "./pages/equipment/RegisterEquipmentPage";
import TransfersPage from "./pages/transfers/TransfersPage";
import TrackingModesPage from "./pages/tracking-modes/TrackingModesPage";
import RepairOrdersPage from "./pages/repair-orders/RepairOrdersPage";
import NeedRequestsPage from "./pages/need-requests/NeedRequestsPage";
import ReviewPage from "./pages/review/ReviewPage";
import ProjectsPage from "./pages/projects/ProjectsPage";
import UsersPage from "./pages/users/UsersPage";
import DataManagementPage from "./pages/data-management/DataManagementPage";
import AppLayout from "./components/layout/AppLayout";
import RequireAuth from "./components/RequireAuth";
import RequireProject from "./components/RequireProject";
import ReloadPrompt from "./components/ReloadPrompt";
import InstallPrompt from "./components/InstallPrompt";
import ProjectSelectionPage from "./pages/project-selection/ProjectSelectionPage";

export default function App() {
  return (
    <>
      <ReloadPrompt />
      <InstallPrompt />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/select"
          element={
            <RequireAuth>
              <ProjectSelectionPage />
            </RequireAuth>
          }
        />
        <Route
          element={
            <RequireAuth>
              <AppLayout />
            </RequireAuth>
          }
        >
          {/* مساحة العمل: تتطلب مشروعًا نشطًا (Phase B) */}
          <Route element={<RequireProject />}>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/day" element={<DayPage />} />
            <Route path="/data-day" element={<DataDayPage />} />
            <Route path="/work" element={<WorkPage />} />
            <Route path="/data-work" element={<DataWorkPage />} />
            <Route path="/faults" element={<FaultsPage />} />
            <Route path="/oil-alerts" element={<OilAlertsPage />} />
            <Route path="/oil-consumptions" element={<OilConsumptionsPage />} />
            <Route path="/equipment" element={<EquipmentPage />} />
            <Route path="/transfers" element={<TransfersPage />} />
            <Route path="/repair-orders" element={<RepairOrdersPage />} />
            <Route path="/need-requests" element={<NeedRequestsPage />} />
            <Route
              path="/review"
              element={
                <RequireAuth roles={["ROOT", "ADMIN"]}>
                  <ReviewPage />
                </RequireAuth>
              }
            />
            <Route
              path="/equipment/new"
              element={
                <RequireAuth roles={["ROOT"]}>
                  <RegisterEquipmentPage />
                </RequireAuth>
              }
            />
          </Route>

          {/* استثناءات — خارج مساحة العمل (Global/Admin): محكمة بأدوارها الحالية فقط */}
          <Route
            path="/tracking-modes"
            element={
              <RequireAuth roles={["ROOT", "ADMIN"]}>
                <TrackingModesPage />
              </RequireAuth>
            }
          />
          <Route path="/projects" element={<RequireAuth><ProjectsPage /></RequireAuth>} />
          <Route
            path="/users"
            element={
              <RequireAuth roles={["ROOT"]}>
                <UsersPage />
              </RequireAuth>
            }
          />
          <Route
            path="/data-management"
            element={
              <RequireAuth roles={["ROOT"]}>
                <DataManagementPage />
              </RequireAuth>
            }
          />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}

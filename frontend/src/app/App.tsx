import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Loading, Toasts } from "../components/common/ui";
import { AdminLayout, RequireRole, UserLayout } from "../components/layout/Layouts";
import { toast, useAuth } from "../store";

const Landing = lazy(() => import("../pages/public/Landing"));
const Auth = () => import("../pages/public/AuthPages");
const UserLogin = lazy(() => Auth().then((m) => ({ default: m.UserLogin })));
const UserRegister = lazy(() => Auth().then((m) => ({ default: m.UserRegister })));
const AdminLogin = lazy(() => Auth().then((m) => ({ default: m.AdminLogin })));
const UserHome = lazy(() => import("../pages/user/Home"));
const LP = () => import("../pages/public/LegalPages");
const Terms = lazy(() => LP().then((m) => ({ default: m.Terms })));
const Privacy = lazy(() => LP().then((m) => ({ default: m.Privacy })));
const FindRoute = lazy(() => import("../pages/user/FindRoute"));
const Journeys = lazy(() => import("../pages/user/Journeys"));
const Places = lazy(() => import("../pages/user/Places"));
const AS = () => import("../pages/admin/AdminSimple");
const AdminRouteSim = lazy(() => AS().then((m) => ({ default: m.AdminRouteSim })));
const AdminDataSourcesPage = lazy(() => AS().then((m) => ({ default: m.AdminDataSources })));
const AdminModelSettings = lazy(() => AS().then((m) => ({ default: m.AdminModelSettings })));
const AdminSystem = lazy(() => AS().then((m) => ({ default: m.AdminSystem })));
const AdminRiskOptimization = lazy(() => AS().then((m) => ({ default: m.AdminRiskOptimization })));
const AdminAuditLogs = lazy(() => AS().then((m) => ({ default: m.AdminAuditLogs })));
const CheckConditions = lazy(() => import("../pages/user/CheckConditions"));
const ExploreMap = lazy(() => import("../pages/user/ExploreMap"));
const TravelSafety = lazy(() => import("../pages/user/TravelSafety"));
const AwsArchitecture = lazy(() => import("../pages/public/AwsArchitecture"));
const RP = () => import("../pages/user/ReportsProfile");
const UserProfile = lazy(() => RP().then((m) => ({ default: m.UserProfile })));
const AC = () => import("../pages/admin/AdminCore");
const AO = () => import("../pages/admin/AdminOps");
const DataSources = lazy(() => import("../pages/public/DataSources"));
const AdminDashboard = lazy(() => AC().then((m) => ({ default: m.AdminDashboard })));
const AdminUsers = lazy(() => AC().then((m) => ({ default: m.AdminUsers })));
const AdminProfile = lazy(() => AO().then((m) => ({ default: m.AdminProfile })));

function DeniedNotice() {
  const loc = useLocation();
  useEffect(() => {
    const denied = (loc.state as { denied?: string } | null)?.denied;
    if (denied) toast.error(`Access to ${denied} is not permitted for this account.`);
  }, [loc.state]);
  return null;
}

/** Redirects a signed-in visitor of a login page to their own panel. */
function GuestOnly({ children }: { children: React.ReactNode }) {
  const { user, checked, refresh } = useAuth();
  useEffect(() => { if (!checked) refresh(); }, [checked, refresh]);
  if (!checked) return <Loading label="Checking session" />;
  if (user) return <Navigate to={user.role === "ADMIN" ? "/admin/dashboard" : "/user/dashboard"} replace />;
  return <>{children}</>;
}

function NotFound() {
  return (
    <div className="min-h-screen grid place-items-center p-6 text-center carto-grid">
      <div><div className="label-caps opacity-55">404</div><h1 className="font-display text-4xl mt-2">This road is not on the map.</h1>
        <Link to="/" className="inline-block mt-6 underline underline-offset-4">Back to VisibilitySim</Link></div>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <DeniedNotice />
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/data-sources" element={<DataSources />} />
          <Route path="/aws" element={<AwsArchitecture />} />
          <Route path="/user/login" element={<GuestOnly><UserLogin /></GuestOnly>} />
          <Route path="/user/register" element={<GuestOnly><UserRegister /></GuestOnly>} />
          <Route path="/admin/login" element={<GuestOnly><AdminLogin /></GuestOnly>} />
          <Route path="/user" element={<RequireRole role="USER"><UserLayout /></RequireRole>}>
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<UserHome />} />
            <Route path="route" element={<FindRoute />} />
            <Route path="journeys" element={<Journeys />} />
            <Route path="places" element={<Places />} />
            <Route path="trips" element={<Navigate to="/user/journeys?tab=saved" replace />} />
            <Route path="profile" element={<UserProfile />} />
            {/* single-place check and its detail views (reached from Home / Find route / Saved results) */}
            <Route path="check" element={<CheckConditions />} />
            <Route path="map" element={<ExploreMap />} />
            <Route path="safety" element={<TravelSafety />} />
            {/* former pages: consolidated */}
            {["results", "reports", "history", "exports", "overview", "simulation", "scenarios", "hazards", "optimization"].map((p) =>
              <Route key={p} path={p} element={<Navigate to="/user/journeys" replace />} />)}
          </Route>
          <Route path="/admin" element={<RequireRole role="ADMIN"><AdminLayout /></RequireRole>}>
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<AdminDashboard />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="simulations" element={<AdminRouteSim />} />
            <Route path="data-sources" element={<AdminDataSourcesPage />} />
            <Route path="model-settings" element={<AdminModelSettings />} />
            <Route path="system" element={<AdminSystem />} />
            <Route path="risk" element={<AdminRiskOptimization />} />
            <Route path="audit" element={<AdminAuditLogs />} />
            <Route path="profile" element={<AdminProfile />} />
            {/* former pages: consolidated */}
            {[["scenarios", "/admin/simulations?tab=scenarios"], ["optimization", "/admin/risk"], ["3d", "/admin/risk?tab=twin"],
              ["simulation-lab", "/admin/simulations?tab=lab"], ["geographic-data", "/admin/data-sources"], ["real-world-data", "/admin/data-sources"],
              ["road-network", "/admin/data-sources"], ["weather-data", "/admin/data-sources"], ["fog-model", "/admin/risk?tab=fog"],
              ["risk-model", "/admin/risk?tab=risk"], ["configuration", "/admin/model-settings"], ["aws", "/admin/system"],
              ["monitoring", "/admin/system"], ["system-health", "/admin/system"], ["analytics", "/admin/simulations?tab=activity"], ["audit-logs", "/admin/audit"]].map(([p, to]) =>
              <Route key={p} path={p} element={<Navigate to={to} replace />} />)}
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
      <Toasts />
    </BrowserRouter>
  );
}

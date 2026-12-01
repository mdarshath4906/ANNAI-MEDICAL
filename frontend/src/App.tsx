import { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import { AuthProvider, useAuth } from "./context/AuthContext";
import LoginPage from "./pages/LoginPage";

const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const PharmacyPage = lazy(() => import("./pages/PharmacyPage"));
const InventoryPage = lazy(() => import("./pages/InventoryPage"));
const ExpiryPage = lazy(() => import("./pages/ExpiryPage"));
const PosPage = lazy(() => import("./pages/PosPage"));
const SuppliersPage = lazy(() => import("./pages/SuppliersPage"));
const PurchasesPage = lazy(() => import("./pages/PurchasesPage"));
const ReportsPage = lazy(() => import("./pages/ReportsPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));

function PageLoader() {
  return (
    <div className="rounded-2xl bg-white border border-slate-200/80 p-8 text-sm text-slate-500 animate-pulse">
      Loading module...
    </div>
  );
}

function AppRoutes() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F7F9FC] flex items-center justify-center text-sm text-slate-500">
        Loading ANNAI MEDICAL...
      </div>
    );
  }

  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }

  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/pharmacy" element={<PharmacyPage />} />
          <Route path="/inventory" element={<InventoryPage />} />
          <Route path="/expiry" element={<ExpiryPage />} />
          <Route path="/pos" element={<PosPage />} />
          <Route path="/suppliers" element={<SuppliersPage />} />
          <Route path="/purchases" element={<PurchasesPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}

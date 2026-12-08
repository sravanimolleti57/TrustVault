import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import AccountPage from "./pages/AccountPage.jsx";
import AdminDashboardPage from "./pages/AdminDashboardPage.jsx";
import AppShell from "./pages/AppShell.jsx";
import AuditPage from "./pages/AuditPage.jsx";
import AuthLayout from "./pages/AuthLayout.jsx";
import DashboardPage from "./pages/DashboardPage.jsx";
import DocumentDetailsPage from "./pages/DocumentDetailsPage.jsx";
import DocumentsPage from "./pages/DocumentsPage.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import ManagePermissionsPage from "./pages/ManagePermissionsPage.jsx";
import RegisterPage from "./pages/RegisterPage.jsx";
import ShareDocumentPage from "./pages/ShareDocumentPage.jsx";
import SharedDocumentsPage from "./pages/SharedDocumentsPage.jsx";
import UploadPage from "./pages/UploadPage.jsx";

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AuthLayout />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>
        <Route element={<AppShell />}>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/account" element={<Navigate to="/profile" replace />} />
          <Route path="/profile" element={<AccountPage />} />
          <Route path="/audit" element={<AuditPage />} />
          <Route path="/documents" element={<DocumentsPage />} />
          <Route path="/shared" element={<SharedDocumentsPage />} />
          <Route path="/documents/upload" element={<UploadPage />} />
          <Route path="/documents/:id" element={<DocumentDetailsPage />} />
          <Route path="/documents/:id/share" element={<ShareDocumentPage />} />
          <Route path="/documents/:id/permissions" element={<ManagePermissionsPage />} />
          <Route path="/admin" element={<AdminDashboardPage />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

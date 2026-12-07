import { PaymentGatewaysPage } from "./routes/PaymentGatewaysPage";
import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { LoginPage } from "./routes/LoginPage";
import { AppShell } from "./routes/AppShell";
import { MessagesPage } from "./routes/MessagesPage";
import { NotificationsPage } from "./routes/NotificationsPage";
import { ConductAdminPage } from "./routes/ConductAdminPage";
import { MyConductPage } from "./routes/MyConductPage";
import { HomePage } from "./routes/HomePage";
import { CoursesPage } from "./routes/CoursesPage";
import { CourseDetailPage } from "./routes/CourseDetailPage";
import { BooksPage } from "./routes/BooksPage";
import { BookDetailPage } from "./routes/BookDetailPage";
import { MyBooksPage } from "./routes/MyBooksPage";
import { MyProfilePage } from "./routes/MyProfilePage";
import { BooksAdminPage } from "./routes/BooksAdminPage";
import { AssignmentDetailPage } from "./routes/AssignmentDetailPage";
import { FamilyPaymentsPage, FamilyReceiptPage } from "./routes/FamilyPaymentsPage";
import { MyStudentsPage } from "./routes/MyStudentsPage";
import { StudentDetailPage } from "./routes/StudentDetailPage";
import { StudentSubmissionsPage } from "./routes/StudentSubmissionsPage";
import { AcademicsAdminPage } from "./routes/AcademicsAdminPage";
import { StudentsAdminPage } from "./routes/StudentsAdminPage";
import { GuardiansAdminPage } from "./routes/GuardiansAdminPage";
import { AdminLayout } from "./routes/AdminLayout";
import { AdminDashboardPage } from "./routes/AdminDashboardPage";
import { AdminUsersPage } from "./routes/AdminUsersPage";
import { AdminRolesPage } from "./routes/AdminRolesPage";
import { BillingAdminPage } from "./routes/BillingAdminPage";
import { EarlyFollowupPage } from "./routes/EarlyFollowupPage";
import { ReportChartsPage } from "./routes/ReportChartsPage";
import { ConsolidatedReportsPage } from "./routes/ConsolidatedReportsPage";
import { AccountingPage } from "./routes/AccountingPage";
import { AdmissionsAdminPage } from "./routes/AdmissionsAdminPage";
import { AdmissionDetailPage, AdmissionNewPage } from "./routes/AdmissionEditorPages";
import { AdmissionScanPage } from "./routes/AdmissionScanPage";
import { PublicAdmissionPage } from "./routes/PublicAdmissionPage";

// Carga perezosa a propósito: arrastra pdfjs-dist y epubjs (~800kB juntos), que
// no deben inflar el bundle principal para quien nunca abre un libro.
const BookReaderPage = lazy(() =>
  import("./routes/BookReaderPage").then((m) => ({ default: m.BookReaderPage })),
);

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            {/* Antiguo retorno del Hosted UI de Cognito; el login ahora es propio. */}
            <Route path="/callback" element={<Navigate to="/login" replace />} />
            {/* Pública, sin sesión: formulario de matrícula que el colegio envía
                a las familias (queda pendiente de revisión al enviarse). */}
            <Route path="/matricula/:token" element={<PublicAdmissionPage />} />
            {/* Fuera de <AppShell> a propósito: lector de libros a pantalla
                completa, sin el header/nav del sitio (ver BookReaderPage.tsx). */}
            <Route
              path="/books/:bookId/read"
              element={
                <Suspense
                  fallback={
                    <div className="flex h-dvh items-center justify-center bg-slate-900 text-sm text-slate-300">
                      Cargando…
                    </div>
                  }
                >
                  <BookReaderPage />
                </Suspense>
              }
            />
            <Route element={<AppShell />}>
              <Route path="/" element={<HomePage />} />
              <Route path="/courses" element={<CoursesPage />} />
              <Route path="/notificaciones" element={<NotificationsPage />} />
              <Route path="/conducta" element={<MyConductPage />} />
              <Route path="/reporteria" element={<ConsolidatedReportsPage />} />
              <Route path="/reporteria/seguimiento" element={<EarlyFollowupPage />} />
              <Route path="/reporteria/graficas" element={<ReportChartsPage />} />
              <Route path="/mensajes" element={<MessagesPage />} />
              <Route path="/courses/:courseId" element={<CourseDetailPage />} />
              <Route path="/assignments/:assignmentId" element={<AssignmentDetailPage />} />
              <Route path="/books" element={<BooksPage />} />
              <Route path="/books/:bookId" element={<BookDetailPage />} />
              <Route path="/mis-libros" element={<MyBooksPage />} />
              <Route path="/perfil" element={<MyProfilePage />} />
              <Route path="/my-students" element={<MyStudentsPage />} />
              <Route element={<AdminLayout />}>
                <Route path="/admin" element={<AdminDashboardPage />} />
                <Route path="/admin/academics" element={<AcademicsAdminPage />} />
                <Route path="/admin/students" element={<StudentsAdminPage />} />
                <Route path="/admin/matricula" element={<AdmissionsAdminPage />} />
                <Route path="/admin/matricula/nueva" element={<AdmissionNewPage />} />
                <Route path="/admin/matricula/escanear" element={<AdmissionScanPage />} />
                <Route path="/admin/matricula/:admissionId" element={<AdmissionDetailPage />} />
                <Route path="/admin/guardians" element={<GuardiansAdminPage />} />
                <Route path="/admin/conduct" element={<ConductAdminPage />} />
                <Route path="/admin/users" element={<AdminUsersPage />} />
                <Route path="/admin/roles" element={<AdminRolesPage />} />
                <Route path="/admin/billing" element={<BillingAdminPage />} />
                <Route path="/admin/accounting" element={<AccountingPage />} />
                <Route path="/admin/payment-gateways" element={<PaymentGatewaysPage />} />
                <Route path="/admin/books" element={<BooksAdminPage />} />
              </Route>
              <Route path="/students/:studentId" element={<StudentDetailPage />} />
              <Route path="/students/:studentId/payments" element={<FamilyPaymentsPage />} />
              <Route path="/students/:studentId/payments/receipts/:receiptId" element={<FamilyReceiptPage />} />
              <Route path="/students/:studentId/submissions" element={<StudentSubmissionsPage />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;

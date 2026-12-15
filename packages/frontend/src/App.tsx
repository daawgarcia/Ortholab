import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useAuthStore } from '@/store/auth'
import { useNovaVersao } from '@/hooks/use-nova-versao'
import { useTokenRefresh } from '@/hooks/use-token-refresh'
import { Toaster } from '@/components/ui/toaster'
import { PushModal } from '@/components/push-modal'
import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import api from '@/lib/api'

import LoginPage from '@/pages/auth/login'
import SsoPage from '@/pages/auth/sso'
import RegisterPage from '@/pages/auth/register'
import ForgotPasswordPage from '@/pages/auth/forgot-password'
import ResetPasswordPage from '@/pages/auth/reset-password'
import AppLayout from '@/components/layout/app-layout'
import DashboardPage from '@/pages/dashboard'
import CasesPage from '@/pages/cases'
import CaseDetailPage from '@/pages/cases/detail'
import NewCasePage from '@/pages/cases/new'
import FinancialPage from '@/pages/financial'
import SellerPage from '@/pages/seller'
import AdminUsersPage from '@/pages/admin/users'
import AdminServicesPage from '@/pages/admin/services'
import AdminPushPage from '@/pages/admin/push'
import AdminSellerClientsPage from '@/pages/admin/seller-clients'
import AdminModulesPage from '@/pages/admin/modules'
import AdminSettingsPage from '@/pages/admin/settings'
import ProfilePage from '@/pages/profile'
import PlanningCenterPage from '@/pages/workflow/planning-center'
import { PrintingPage, LaboratoryPage, ExpeditionPage } from '@/pages/workflow/workflow-stages'
import { EntriesPage } from '@/pages/workflow/entries'
import { CaseApprovalPage } from '@/pages/cases/approval'
import PatientsPage from '@/pages/patients'
import NewPatientPage from '@/pages/patients/new'
import PatientDetailPage from '@/pages/patients/detail'
import DentistsPage from '@/pages/dentists'
import DentistDetailPage from '@/pages/dentists/detail'
import CompletionFormPage from '@/pages/patients/forms/completion'
import PlanningFormPage from '@/pages/patients/forms/planning'
import OtherServicesFormPage from '@/pages/patients/forms/other-services'
import NewClinicalRecordPage from '@/pages/patients/forms/clinical-record'
import DentistFinancialPage from '@/pages/dentist-financial'
import PricesRulesPage from '@/pages/prices-rules'
import VideoAulasPage from '@/pages/videos'
import WebinarsPage from '@/pages/webinars'
import ChatPage from '@/pages/chat'
import AdminVideosPage from '@/pages/admin/videos'
import AdminContentPage from '@/pages/admin/content'
import AdminCouponsPage from '@/pages/admin/coupons'
import AdminPixPaymentsPage from '@/pages/admin/pix-payments'
import AdminWhatsAppPage from '@/pages/admin/whatsapp'
import AdminReportsPage from '@/pages/admin/reports'
import AdminLgpdPage from '@/pages/admin/lgpd'
import AdminFretePage from '@/pages/admin/frete'
import AdminCardPaymentsPage from '@/pages/admin/card-payments'
import ProjectsPage from '@/pages/projects'
import TrocarSenhaPage from '@/pages/auth/trocar-senha'

const WORKFLOW_ROLES = ['LAB_TECH', 'ADMIN', 'FINANCIAL', 'EXPEDITION', 'SELLER']
const PATIENT_ROLES = ['DENTIST', 'LAB_TECH', 'ADMIN', 'FINANCIAL', 'SELLER', 'EXPEDITION']

/** Recarrega a página na próxima troca de tela quando sai uma versão nova do sistema. */
function VigiaVersao() {
  useNovaVersao()
  return null
}

/** Guarda a última tela fora da ficha do paciente, para o botão Voltar da ficha retornar a ela
 *  (Planning Center, Financeiro, Dashboard…) em vez de sempre ir para a lista de pacientes. */
function LembrarOrigemPaciente() {
  const loc = useLocation()
  useEffect(() => {
    if (/^\/patients\/[^/]+/.test(loc.pathname)) return
    try { sessionStorage.setItem('voltarPaciente', loc.pathname + loc.search) } catch { /* sem storage */ }
  }, [loc.pathname, loc.search])
  return null
}

function ProtectedRoute({ children, roles }: { children: React.ReactNode; roles?: string[] }) {
  const { user } = useAuthStore()
  if (!user) return <Navigate to="/login" replace />
  // troca de senha obrigatória antes de qualquer tela
  if (user.mustChangePassword) return <Navigate to="/trocar-senha" replace />
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />
  return <>{children}</>
}

export default function App() {
  const { user, pendingPushes, clearPushes, setAuth, accessToken, refreshToken } = useAuthStore()
  useTokenRefresh()

  // Troca de usuário (login, "Acessar como", saída): descarta os dados em cache da sessão anterior,
  // senão a tela inicial da dentista mostrava os números do admin (Ortholab inteiro)
  const qc = useQueryClient()
  const usuarioAnterior = useRef(user?.id)
  useEffect(() => {
    if (usuarioAnterior.current !== user?.id) {
      usuarioAnterior.current = user?.id
      qc.resetQueries()
    }
  }, [user?.id, qc])

  // Poll for new pushes every 60s while logged in
  useEffect(() => {
    if (!user) return
    const poll = async () => {
      try {
        const res = await api.get('/push/pending')
        if (res.data.pendingPushes?.length > 0) {
          setAuth(user, accessToken!, refreshToken!, res.data.pendingPushes)
        }
      } catch { /* silent */ }
    }
    poll()
    const interval = setInterval(poll, 60000)
    return () => clearInterval(interval)
  }, [user?.id])

  return (
    <BrowserRouter>
      <LembrarOrigemPaciente />
      <VigiaVersao />
      {user && pendingPushes.length > 0 && (
        <PushModal pushes={pendingPushes} onClose={clearPushes} />
      )}
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/sso" element={<SsoPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/trocar-senha" element={user ? <TrocarSenhaPage /> : <Navigate to="/login" replace />} />

        <Route path="/" element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
          <Route index element={<DashboardPage />} />

          <Route path="projects" element={<ProtectedRoute roles={['ADMIN','DENTIST','FINANCIAL','SELLER','LAB_TECH']}><ProjectsPage /></ProtectedRoute>} />

          <Route path="patients" element={<ProtectedRoute roles={PATIENT_ROLES}><PatientsPage /></ProtectedRoute>} />
          <Route path="patients/new" element={<ProtectedRoute roles={PATIENT_ROLES}><NewPatientPage /></ProtectedRoute>} />
          <Route path="patients/:id" element={<ProtectedRoute roles={PATIENT_ROLES}><PatientDetailPage /></ProtectedRoute>} />
          <Route path="patients/:id/edit" element={<ProtectedRoute roles={PATIENT_ROLES}><NewPatientPage /></ProtectedRoute>} />
          <Route path="patients/:patientId/forms/planning/new" element={<ProtectedRoute roles={PATIENT_ROLES}><PlanningFormPage /></ProtectedRoute>} />
          <Route path="patients/:patientId/forms/completion/new" element={<ProtectedRoute roles={PATIENT_ROLES}><CompletionFormPage /></ProtectedRoute>} />
          <Route path="patients/:patientId/forms/other-services/new" element={<ProtectedRoute roles={PATIENT_ROLES}><OtherServicesFormPage /></ProtectedRoute>} />
          <Route path="patients/:patientId/clinical-records/new" element={<ProtectedRoute roles={PATIENT_ROLES}><NewClinicalRecordPage /></ProtectedRoute>} />

          <Route path="dentists" element={<ProtectedRoute roles={['ADMIN','LAB_TECH','FINANCIAL','EXPEDITION','SELLER']}><DentistsPage /></ProtectedRoute>} />
          <Route path="dentists/:id" element={<ProtectedRoute roles={['ADMIN','LAB_TECH','FINANCIAL','EXPEDITION','SELLER']}><DentistDetailPage /></ProtectedRoute>} />

          <Route path="cases" element={<Navigate to="/patients" replace />} />
          <Route path="cases/new" element={<Navigate to="/patients/new" replace />} />
          <Route path="cases/:id" element={<CaseDetailPage />} />
          <Route path="cases/:id/approval" element={<ProtectedRoute roles={['DENTIST','ADMIN','LAB_TECH']}><CaseApprovalPage /></ProtectedRoute>} />

          <Route path="workflow/planning-center" element={<ProtectedRoute roles={WORKFLOW_ROLES}><PlanningCenterPage /></ProtectedRoute>} />
          <Route path="workflow/entries" element={<ProtectedRoute roles={WORKFLOW_ROLES}><EntriesPage /></ProtectedRoute>} />
          <Route path="workflow/printing" element={<ProtectedRoute roles={WORKFLOW_ROLES}><PrintingPage /></ProtectedRoute>} />
          <Route path="workflow/laboratory" element={<ProtectedRoute roles={WORKFLOW_ROLES}><LaboratoryPage /></ProtectedRoute>} />
          <Route path="workflow/expedition" element={<ProtectedRoute roles={WORKFLOW_ROLES}><ExpeditionPage /></ProtectedRoute>} />

          <Route path="financial" element={<ProtectedRoute roles={['FINANCIAL','ADMIN']}><FinancialPage /></ProtectedRoute>} />
          <Route path="seller" element={<ProtectedRoute roles={['SELLER']}><SellerPage /></ProtectedRoute>} />
          <Route path="chat" element={<ProtectedRoute roles={['SELLER','DENTIST','ADMIN','FINANCIAL','EXPEDITION']}><ChatPage /></ProtectedRoute>} />

          <Route path="admin/users" element={<ProtectedRoute roles={['ADMIN']}><AdminUsersPage /></ProtectedRoute>} />
          <Route path="admin/seller-clients" element={<ProtectedRoute roles={['ADMIN']}><AdminSellerClientsPage /></ProtectedRoute>} />
          <Route path="admin/services" element={<ProtectedRoute roles={['ADMIN']}><AdminServicesPage /></ProtectedRoute>} />
          <Route path="admin/content" element={<ProtectedRoute roles={['ADMIN']}><AdminContentPage /></ProtectedRoute>} />
          <Route path="admin/videos" element={<ProtectedRoute roles={['ADMIN']}><AdminVideosPage /></ProtectedRoute>} />
          <Route path="admin/push" element={<ProtectedRoute roles={['ADMIN','SELLER']}><AdminPushPage /></ProtectedRoute>} />
          <Route path="admin/modules" element={<ProtectedRoute roles={['ADMIN']}><AdminModulesPage /></ProtectedRoute>} />
          <Route path="admin/settings" element={<ProtectedRoute roles={['ADMIN']}><AdminSettingsPage /></ProtectedRoute>} />
          <Route path="admin/coupons" element={<ProtectedRoute roles={['ADMIN']}><AdminCouponsPage /></ProtectedRoute>} />
          <Route path="admin/pix-payments" element={<ProtectedRoute roles={['ADMIN','FINANCIAL']}><AdminPixPaymentsPage /></ProtectedRoute>} />
          <Route path="admin/card-payments" element={<ProtectedRoute roles={['ADMIN','FINANCIAL']}><AdminCardPaymentsPage /></ProtectedRoute>} />
          <Route path="admin/whatsapp" element={<ProtectedRoute roles={['ADMIN']}><AdminWhatsAppPage /></ProtectedRoute>} />
          <Route path="admin/reports" element={<ProtectedRoute roles={['ADMIN']}><AdminReportsPage /></ProtectedRoute>} />
          <Route path="admin/frete" element={<ProtectedRoute roles={['ADMIN']}><AdminFretePage /></ProtectedRoute>} />
          <Route path="admin/lgpd" element={<ProtectedRoute roles={['ADMIN']}><AdminLgpdPage /></ProtectedRoute>} />

          <Route path="dentist-financial" element={<ProtectedRoute roles={['DENTIST']}><DentistFinancialPage /></ProtectedRoute>} />
          <Route path="prices-rules" element={<PricesRulesPage />} />
          <Route path="video-aulas" element={<VideoAulasPage />} />
          <Route path="webinars" element={<WebinarsPage />} />

          <Route path="profile" element={<ProfilePage />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster />
    </BrowserRouter>
  )
}

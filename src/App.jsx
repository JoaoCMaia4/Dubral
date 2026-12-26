import { useState } from "react";
import { Toaster } from "sonner"
import { QueryClientProvider } from '@tanstack/react-query'
import { createQueryClient } from '@/lib/query-client'
import { BrowserRouter as Router, Route, Routes, Navigate, useLocation } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import ProtectedRoute from '@/components/ProtectedRoute';
import RouteAccess from '@/components/RouteAccess';

// Auth pages
import Login from '@/pages/Login';
import ForgotPassword from '@/pages/ForgotPassword';
import ResetPassword from '@/pages/ResetPassword';
import AtivarConta from '@/pages/AtivarConta';

// Layout
import AppLayout from '@/components/layout/AppLayout';

// Pages
import Dashboard from '@/pages/Dashboard';
import Profile from '@/pages/Profile';
import Employees from '@/pages/Employees';
import Sectors from '@/pages/Sectors';
import ManualSurveyResponse from "@/pages/ManualSurveyResponse";
import Positions from '@/pages/Positions';
import Surveys from '@/pages/Surveys';
import SurveyBuilder from '@/pages/SurveyBuilder';
import SurveyRespond from '@/pages/SurveyRespond';
import SurveyResults from '@/pages/SurveyResults';
import Templates from '@/pages/Templates';
import Reports from '@/pages/Reports';
import Settings from '@/pages/Settings';

const AuthenticatedApp = () => {
  const { isLoadingAuth, isLoadingPublicSettings, recovery } = useAuth();
  const location = useLocation();

  if ((recovery === "pending" || recovery === "verified") && location.pathname !== "/reset-password") {
    return <Navigate to="/reset-password" replace />;
  }

  if (isLoadingPublicSettings || isLoadingAuth) {
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-primary/20 border-t-primary rounded-full animate-spin"></div>
          <p className="text-sm text-muted-foreground">A carregar...</p>
        </div>
      </div>
    );
  }

  return (
    <Routes>
      {/* Auth routes - public */}
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/ativar-conta" element={<AtivarConta />} />

      {/* Protected routes */}
      <Route element={<ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
        <Route element={<AppLayout />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/employees" element={<RouteAccess action="employees"><Employees /></RouteAccess>} />
          <Route path="/sectors" element={<RouteAccess action="sectors"><Sectors /></RouteAccess>} />
          <Route path="/positions" element={<RouteAccess action="positions"><Positions /></RouteAccess>} />
          <Route path="/surveys" element={<Surveys />} />
          <Route path="/surveys/new" element={<RouteAccess action="createSurvey"><SurveyBuilder /></RouteAccess>} />
          <Route path="/surveys/:id/edit" element={<RouteAccess action="editSurvey" resource><SurveyBuilder /></RouteAccess>} />
          <Route path="/surveys/:id/respond" element={<RouteAccess action="respondSurvey" resource><SurveyRespond /></RouteAccess>} />
          <Route path="/surveys/:id/results" element={<RouteAccess action="surveyResults" resource><SurveyResults /></RouteAccess>} />
          <Route path="/surveys/:id/manual-response" element={<RouteAccess action="manualResponse" resource><ManualSurveyResponse /></RouteAccess>} />
          <Route path="/surveys/:id/manual-response/:responseId" element={<RouteAccess action="manualResponse" resource><ManualSurveyResponse /></RouteAccess>}/>
          <Route path="/results" element={<RouteAccess action="reports"><Reports /></RouteAccess>} />
          <Route path="/templates" element={<RouteAccess action="templates"><Templates /></RouteAccess>} />
          <Route path="/reports" element={<RouteAccess action="reports"><Reports /></RouteAccess>} />
          <Route path="/settings" element={<RouteAccess action="settings"><Settings /></RouteAccess>} />
        </Route>
      </Route>

      <Route path="*" element={<PageNotFound />} />
    </Routes>
  );
};

// A separate query cache for each authenticated account prevents reuse of another
// employee's cached data on logout/login in the same browser session.
function AccountApp() {
  const [queryClient] = useState(createQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <AuthenticatedApp />
      <Toaster position="bottom-right" richColors closeButton duration={4000} />
    </QueryClientProvider>
  );
}

function SessionApp() {
  const { authUser, accountEpoch } = useAuth();
  return <AccountApp key={`${authUser?.id ?? 'anonymous'}:${accountEpoch}`} />;
}

function App() {
  return (
    <AuthProvider>
      <Router>
        <SessionApp />
      </Router>
    </AuthProvider>
  );
}

export default App;

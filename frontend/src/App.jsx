import { Routes, Route, Navigate } from 'react-router-dom';
import { RequireRole } from './auth.jsx';
import { ClientLayout, AdminLayout } from './components.jsx';
import { Login, Register } from './pages/client/Auth.jsx';
import Policies from './pages/client/Policies.jsx';
import PolicyDetail from './pages/client/PolicyDetail.jsx';
import Checkout from './pages/client/Checkout.jsx';
import MyPolicies from './pages/client/MyPolicies.jsx';
import { Claims, NewClaim, ClaimDetail } from './pages/client/Claims.jsx';
import Notifications from './pages/client/Notifications.jsx';
import Assistant from './pages/client/Assistant.jsx';
import KnowledgeBase from './pages/admin/KnowledgeBase.jsx';
import AdminLogin from './pages/admin/AdminLogin.jsx';
import Dashboard from './pages/admin/Dashboard.jsx';
import AdminPolicies from './pages/admin/AdminPolicies.jsx';
import Customers from './pages/admin/Customers.jsx';
import Payments from './pages/admin/Payments.jsx';
import AdminClaims from './pages/admin/AdminClaims.jsx';
import SendNotifications from './pages/admin/SendNotifications.jsx';

const C = ({ children }) => <RequireRole role="CUSTOMER">{children}</RequireRole>;

export default function App() {
  return (
    <Routes>
      <Route element={<ClientLayout />}>
        <Route index element={<Policies />} />
        <Route path="policies/:id" element={<PolicyDetail />} />
        <Route path="login" element={<Login />} />
        <Route path="register" element={<Register />} />
        <Route path="checkout/:purchaseId" element={<C><Checkout /></C>} />
        <Route path="my-policies" element={<C><MyPolicies /></C>} />
        <Route path="claims" element={<C><Claims /></C>} />
        <Route path="claims/new" element={<C><NewClaim /></C>} />
        <Route path="claims/:id" element={<C><ClaimDetail /></C>} />
        <Route path="notifications" element={<C><Notifications /></C>} />
        <Route path="assistant" element={<C><Assistant /></C>} />
      </Route>
      <Route path="admin/login" element={<AdminLogin />} />
      <Route path="admin" element={<RequireRole role="ADMIN"><AdminLayout /></RequireRole>}>
        <Route index element={<Dashboard />} />
        <Route path="policies" element={<AdminPolicies />} />
        <Route path="customers" element={<Customers />} />
        <Route path="payments" element={<Payments />} />
        <Route path="claims" element={<AdminClaims />} />
        <Route path="notifications" element={<SendNotifications />} />
        <Route path="knowledge" element={<KnowledgeBase />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

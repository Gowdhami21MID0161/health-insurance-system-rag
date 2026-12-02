import { createContext, useContext, useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api, getSession, setSession, onSessionChange } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setLocal] = useState(getSession());
  useEffect(() => onSessionChange(setLocal), []);
  const value = {
    user: session?.user || null,
    async login(email, password) {
      const s = await api('/auth/login', { method: 'POST', body: { email, password } });
      setSession(s);
      return s.user;
    },
    async register(body) {
      const s = await api('/auth/register', { method: 'POST', body });
      setSession(s);
      return s.user;
    },
    async logout() {
      try { await api('/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
      setSession(null);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

export function RequireRole({ role, children }) {
  const { user } = useAuth();
  const loc = useLocation();
  if (!user) return <Navigate to={role === 'ADMIN' ? '/admin/login' : '/login'} state={{ from: loc.pathname }} replace />;
  if (user.role !== role) return <Navigate to={user.role === 'ADMIN' ? '/admin' : '/'} replace />;
  return children;
}

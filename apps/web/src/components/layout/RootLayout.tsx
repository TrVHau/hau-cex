import { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useCurrentUser } from '../../hooks/useAuth';
import { useUserSocket } from '../../hooks/useWebSocket';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

const AUTH_ROUTES = new Set(['/login', '/register']);

export function RootLayout() {
  const location = useLocation();
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const { data: user } = useCurrentUser();
  useUserSocket(user?.userId || user?.id);

  if (AUTH_ROUTES.has(location.pathname)) {
    return (
      <div className="min-h-screen bg-[#0B0E11]">
        <Outlet />
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: '#0B0E11' }}>
      <Sidebar
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, overflow: 'hidden' }}>
        <TopBar onOpenMobileMenu={() => setMobileSidebarOpen((v) => !v)} />
        <main style={{ flex: 1, overflow: 'auto' }}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}

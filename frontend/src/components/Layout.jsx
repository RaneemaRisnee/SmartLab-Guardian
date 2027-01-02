import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import ErrorBoundary from './ErrorBoundary';
import {
  IconLayoutDashboard,
  IconDeviceDesktopAnalytics,
  IconClipboardCheck,
  IconSchool,
  IconCpu,
  IconAlertTriangle,
  IconUsers,
  IconBuilding,
  IconReportAnalytics,
  IconSettings,
  IconShieldCheck,
  IconLogout,
  IconBell,
  IconDownload,
  IconVolume,
  IconVolumeOff
} from '@tabler/icons-react';
import { useAuth } from '../context/AuthContext';
import { listAlerts } from '../api/alerts';
import { subscribe, onConnectionChange, disconnectSocket } from '../realtime/socket';
import { playAlertSound } from '../utils/sound';

const NAV = [
  { hue: '#35d0c0', to: '/', label: 'Dashboard', icon: IconLayoutDashboard, roles: ['admin', 'lecturer', 'examiner'] },
  { hue: '#5cb0ff', to: '/lab-map', label: 'Lab map', icon: IconBuilding, roles: ['admin', 'lecturer', 'examiner'] },
  { hue: '#a78bfa', to: '/sessions', label: 'Live & Sessions', icon: IconDeviceDesktopAnalytics, roles: ['admin', 'lecturer', 'examiner'] },
  { hue: '#f472b6', to: '/attendance', label: 'Attendance', icon: IconClipboardCheck, roles: ['admin', 'lecturer'] },
  { hue: '#fb923c', to: '/exams', label: 'Exam Sign-In', icon: IconSchool, roles: ['admin', 'examiner'] },
  { hue: '#22d3ee', to: '/hardware', label: 'Hardware', icon: IconCpu, roles: ['admin'] },
  { hue: '#ff7272', to: '/alerts', label: 'Removal Alerts', icon: IconAlertTriangle, roles: ['admin'] },
  { hue: '#818cf8', to: '/students', label: 'Students', icon: IconUsers, roles: ['admin'] },
  { hue: '#38bdf8', to: '/labs', label: 'Labs & Computers', icon: IconBuilding, roles: ['admin'] },
  { hue: '#c084fc', to: '/reports', label: 'Reports', icon: IconReportAnalytics, roles: ['admin', 'lecturer', 'examiner'] },
  { hue: '#94a3b8', to: '/policies', label: 'Monitoring Policy', icon: IconSettings, roles: ['admin', 'lecturer'] }
];

export default function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const supportsDesktopAlerts = typeof window !== 'undefined' && window.isSecureContext && 'Notification' in window;
  const [alertToast, setAlertToast] = useState(null);
  const [live, setLive] = useState(false);
  const [openAlerts, setOpenAlerts] = useState(0);
  const [soundOn, setSoundOn] = useState(() => {
    try { return localStorage.getItem('sg-sound') !== 'off'; } catch { return true; }
  });
  const [installEvent, setInstallEvent] = useState(null);
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;
  const knownAlerts = useRef(new Set());
  const initialAlertLoad = useRef(true);
  const [desktopAlerts, setDesktopAlerts] = useState(
    () => supportsDesktopAlerts && Notification.permission === 'granted'
  );

  const links = NAV.filter((item) => item.roles.includes(user?.role));

  const handleLogout = () => {
    disconnectSocket();
    logout();
    navigate('/login', { replace: true });
  };

  useEffect(() => {
    if (user?.role !== 'admin') return undefined;
    let active = true;
    const checkAlerts = async () => {
      try {
        const result = await listAlerts({ page: 1, limit: 20, status: 'open' });
        if (!active) return;
        const alerts = result?.items || [];
        setOpenAlerts(result?.pagination?.total ?? alerts.length);
        if (initialAlertLoad.current) {
          alerts.forEach((alert) => knownAlerts.current.add(alert._id));
          initialAlertLoad.current = false;
          return;
        }
        const fresh = alerts.filter((alert) => !knownAlerts.current.has(alert._id));
        alerts.forEach((alert) => knownAlerts.current.add(alert._id));
        if (!fresh.length) return;
        const alert = fresh[0];
        const isPendrive = alert.deviceType === 'storage';
        setAlertToast({
          id: alert._id,
          title: isPendrive ? 'Pendrive removed' : 'Hardware removed',
          detail: `${alert.computer?.pcNumber || 'Lab PC'} · ${alert.deviceLabel || alert.hardwareDevice?.hardwareId || alert.deviceType}`
        });
        if (soundRef.current) playAlertSound();
        if (supportsDesktopAlerts && Notification.permission === 'granted') {
          new Notification(isPendrive ? 'SmartLab Guardian · USB alert' : 'SmartLab Guardian · hardware alert', {
            body: `${alert.computer?.pcNumber || 'Lab PC'} · ${alert.deviceLabel || alert.deviceType}`
          });
        }
      } catch {
        // The protected dashboard remains usable when the monitoring API is temporarily unavailable.
      }
    };
    checkAlerts();
    // The server pushes an event the moment an alert is raised, so the pop-up
    // appears at once. The slower poll stays as a fallback if the socket drops.
    const unsubscribe = subscribe('hardware:alert', checkAlerts);
    const timer = window.setInterval(checkAlerts, 15000);
    return () => {
      active = false;
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [user?.role]);

  useEffect(() => onConnectionChange(setLive), []);

  // Chrome and Edge fire this when the site can be installed as an app.
  useEffect(() => {
    const onPrompt = (event) => {
      event.preventDefault();
      setInstallEvent(event);
    };
    const onInstalled = () => setInstallEvent(null);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const installApp = async () => {
    if (!installEvent) return;
    installEvent.prompt();
    await installEvent.userChoice;
    setInstallEvent(null);
  };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    try { localStorage.setItem('sg-sound', next ? 'on' : 'off'); } catch { /* storage unavailable */ }
    if (next) playAlertSound(true);
  };

  const enableDesktopAlerts = async () => {
    if (!supportsDesktopAlerts) return;
    try {
      const permission = await Notification.requestPermission();
      setDesktopAlerts(permission === 'granted');
    } catch {
      setDesktopAlerts(false);
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="sidebar-brand-mark">
            <IconShieldCheck size={18} stroke={2} />
          </div>
          <div className="sidebar-brand-text">
            <strong>SmartLab Guardian</strong>
            <span>Lab monitoring</span>
          </div>
        </div>

        <nav>
          {links.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}
              >
                <span className="sidebar-icon" style={{ '--hue': item.hue }}>
                  <Icon size={17} stroke={1.8} />
                </span>
                {item.label}
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <strong>{user?.name}</strong>
            {user?.role}
          </div>
          <button className="btn btn-sm" style={{ width: '100%' }} onClick={handleLogout}>
            <IconLogout size={15} stroke={1.8} />
            Sign out
          </button>
        </div>
      </aside>

      <div className="main-column">
        <header className="commandbar">
          <div className="commandbar-left">
            <span className="commandbar-mark"><IconShieldCheck size={15} /></span>
            <span>Laboratory operations</span>
            <span className="commandbar-divider" />
            <span className="commandbar-user">{user?.name}</span>
          </div>
          <div className="commandbar-right">
            <span className={`live-pill${live ? ' on' : ''}`} title={live ? 'Receiving live updates' : 'Live updates are offline; the page still refreshes on its own'}>
              <i /> {live ? 'Live' : 'Offline'}
            </span>
            {user?.role === 'admin' && (
              <>
                <Link to="/alerts" className="bell-btn" title="Open removal alerts" aria-label={`${openAlerts} open alerts`}>
                  <IconBell size={17} />
                  {openAlerts > 0 && <b>{openAlerts > 99 ? '99+' : openAlerts}</b>}
                </Link>
                <button className="bell-btn" onClick={toggleSound} title={soundOn ? 'Alert sound on' : 'Alert sound off'} aria-label="Toggle alert sound">
                  {soundOn ? <IconVolume size={17} /> : <IconVolumeOff size={17} />}
                </button>
              </>
            )}
            {installEvent && (
              <button className="notification-toggle enabled" onClick={installApp} title="Install SmartLab Guardian as an app">
                <IconDownload size={15} /> Install app
              </button>
            )}
            <button
              className={`notification-toggle${desktopAlerts ? ' enabled' : ''}`}
              onClick={enableDesktopAlerts}
              disabled={!supportsDesktopAlerts}
              title={supportsDesktopAlerts ? 'Request optional browser notifications' : 'Browser notifications require HTTPS or localhost; in-app alerts remain active'}
            >
              <IconAlertTriangle size={15} />
              {desktopAlerts ? 'Desktop alerts on' : supportsDesktopAlerts ? 'Enable desktop alerts' : 'In-app alerts active'}
            </button>
          </div>
        </header>
        {/* keyed by path so moving to another page clears a crashed one */}
        <ErrorBoundary key={location.pathname}>
          <Outlet />
        </ErrorBoundary>
      </div>
      {alertToast && (
        <aside className="usb-toast" role="alert">
          <span className="usb-toast-icon"><IconAlertTriangle size={19} /></span>
          <div className="usb-toast-copy">
            <strong>{alertToast.title}</strong>
            <span>{alertToast.detail}</span>
            <Link to="/alerts" onClick={() => setAlertToast(null)}>Review removal alert</Link>
          </div>
          <button type="button" className="toast-dismiss" onClick={() => setAlertToast(null)} aria-label="Dismiss alert">×</button>
        </aside>
      )}
    </div>
  );
}

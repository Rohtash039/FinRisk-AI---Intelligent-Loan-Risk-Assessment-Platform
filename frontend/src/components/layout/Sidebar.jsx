import { NavLink } from 'react-router-dom';
import {
  BarChart3,
  BookOpen,
  FileText,
  LayoutGrid,
  MessageSquareText,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import brandMark from '../../assets/brand-mark.svg';
import { useAuth } from '../../context/AuthContext';
import { useLayout } from '../../context/LayoutContext';

export const NAV_ITEMS = [
  { label: 'Dashboard', to: '/', icon: LayoutGrid, end: true },
  { label: 'Applications', to: '/applications', icon: FileText },
  { label: 'Risk Assessments', to: '/assessments', icon: ShieldCheck },
  { label: 'AI Assistant', to: '/assistant', icon: MessageSquareText },
  { label: 'Knowledge Base', to: '/knowledge-base', icon: BookOpen },
  { label: 'Reports', to: '/reports', icon: BarChart3 },
];

const SECONDARY_NAV_ITEMS = [{ label: 'Settings', to: '/settings', icon: Settings }];

function SidebarLink({ item, onClick }) {
  const Icon = item.icon;

  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onClick}
      className={({ isActive }) =>
        `group flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-[13.5px] font-medium transition-all ${
          isActive
            ? 'bg-accent text-white shadow-sm'
            : 'text-ink-secondary hover:bg-subtle hover:text-ink'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <Icon
            className={`h-[18px] w-[18px] shrink-0 transition-colors ${
              isActive ? 'text-white' : 'text-ink-muted group-hover:text-ink'
            }`}
            strokeWidth={1.8}
          />
          <span className="truncate">{item.label}</span>
        </>
      )}
    </NavLink>
  );
}

export function Sidebar() {
  const { sidebarOpen, closeSidebar } = useLayout();
  const { user, isAdmin } = useAuth();

  const systemNavItems = isAdmin
    ? [{ label: 'Users', to: '/admin/users', icon: Users }, ...SECONDARY_NAV_ITEMS]
    : SECONDARY_NAV_ITEMS;

  return (
    <>
      {sidebarOpen ? (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 backdrop-blur-[1px] lg:hidden"
          onClick={closeSidebar}
          aria-hidden="true"
        />
      ) : null}

      <aside
        aria-label="Primary navigation"
        className={`fixed inset-y-0 left-0 z-40 flex w-[236px] flex-col border-r border-line bg-surface text-ink transition-transform duration-200 ease-out lg:sticky lg:top-0 lg:h-screen lg:shrink-0 lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Header */}
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-line px-5">
          <div className="flex items-center gap-2.5">
            <img src={brandMark} alt="FinRisk AI" className="h-8 w-8 rounded-lg" />
            <div className="leading-tight">
              <p className="text-[16px] font-bold tracking-tight text-ink">FinRisk AI</p>
              <p className="text-[10.5px] font-medium text-ink-muted">Loan Intelligence</p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeSidebar}
            className="rounded-md p-1.5 text-ink-muted hover:bg-subtle hover:text-ink lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex flex-1 flex-col overflow-y-auto px-3 py-5">
          <div>
            <p className="mb-2.5 px-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
              Workspace
            </p>
            <div className="space-y-1">
              {NAV_ITEMS.map((item) => (
                <SidebarLink key={item.to} item={item} onClick={closeSidebar} />
              ))}
            </div>
          </div>

          <div className="mt-auto pt-6">
            <p className="mb-2.5 px-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-muted">
              System
            </p>
            <div className="space-y-1">
              {systemNavItems.map((item) => (
                <SidebarLink key={item.to} item={item} onClick={closeSidebar} />
              ))}
            </div>
          </div>
        </nav>

        {/* Bottom Workspace Pill */}
        <div className="shrink-0 border-t border-line p-3.5">
          <div className="rounded-xl bg-subtle px-3.5 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-semibold text-ink">
                {user?.fullName || 'Workspace User'}
              </span>
              <span className="shrink-0 rounded-full bg-accent-light px-2 py-0.5 text-[10px] font-semibold capitalize text-accent">
                {user?.role || 'analyst'}
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-ink-muted">{user?.email}</p>
          </div>
        </div>
      </aside>
    </>
  );
}

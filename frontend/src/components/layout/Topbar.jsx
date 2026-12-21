import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, LogOut, Menu, Search, Settings, User, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLayout } from '../../context/LayoutContext';

export function Topbar() {
  const { openSidebar } = useLayout();
  const { user, isAdmin, logout } = useAuth();
  const navigate = useNavigate();

  const [searchValue, setSearchValue] = useState('');
  const [openMenu, setOpenMenu] = useState(null);
  const [signingOut, setSigningOut] = useState(false);
  const menuContainerRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSearchSubmit = (event) => {
    event.preventDefault();
    const trimmed = searchValue.trim();
    if (trimmed) {
      navigate(`/applications?search=${encodeURIComponent(trimmed)}`);
    } else {
      navigate('/applications');
    }
  };

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } finally {
      setSigningOut(false);
    }
  };

  const initials = (user?.fullName || 'U')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');

  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-line bg-surface px-4 sm:px-6 lg:px-8">
      {/* Left: Mobile menu toggle */}
      <div className="flex items-center gap-3 lg:hidden">
        <button
          type="button"
          onClick={openSidebar}
          className="rounded-lg border border-line bg-surface p-2 text-ink-secondary hover:bg-subtle hover:text-ink"
          aria-label="Open navigation menu"
        >
          <Menu className="h-4 w-4" />
        </button>
        <span className="text-sm font-bold text-ink">FinRisk AI</span>
      </div>

      {/* Center: Workspace Search Bar matching reference image */}
      <form
        onSubmit={handleSearchSubmit}
        className="relative mx-auto hidden w-full max-w-xl md:block"
      >
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
          strokeWidth={1.75}
        />
        <input
          type="search"
          value={searchValue}
          onChange={(event) => setSearchValue(event.target.value)}
          placeholder="Search your workspace — borrowers, application IDs..."
          aria-label="Search loan applications"
          className="h-10 w-full rounded-xl border border-line bg-canvas pl-10 pr-4 text-[13.5px] text-ink placeholder:text-ink-muted transition-colors focus:border-accent focus:bg-surface focus:outline-none"
        />
      </form>

      {/* Right: Bell, Settings, User Avatar */}
      <div className="flex items-center gap-2" ref={menuContainerRef}>
        <div className="relative">
          <button
            type="button"
            onClick={() =>
              setOpenMenu((prev) => (prev === 'notifications' ? null : 'notifications'))
            }
            aria-expanded={openMenu === 'notifications'}
            aria-label="Notifications"
            className="flex h-9 w-9 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
          >
            <Bell className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </button>

          {openMenu === 'notifications' ? (
            <div className="absolute right-0 mt-2 w-72 rounded-xl border border-line bg-surface p-4 shadow-popover">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  Notifications
                </p>
                <span className="rounded-full bg-subtle px-2 py-0.5 text-[10.5px] font-medium text-ink-secondary">
                  0 unread
                </span>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-ink-secondary">
                No unread alerts. Review newly assessed high-risk applications and generated
                compliance reports inside their respective workspace tabs.
              </p>
            </div>
          ) : null}
        </div>

        <Link
          to="/settings"
          aria-label="Settings"
          className="flex h-9 w-9 items-center justify-center rounded-full text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
        >
          <Settings className="h-[18px] w-[18px]" strokeWidth={1.8} />
        </Link>

        {/* User Avatar Menu */}
        <div className="relative ml-1">
          <button
            type="button"
            onClick={() => setOpenMenu((prev) => (prev === 'profile' ? null : 'profile'))}
            aria-expanded={openMenu === 'profile'}
            aria-label="User profile menu"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-accent-light text-xs font-bold text-accent ring-1 ring-accent-border transition-all hover:ring-accent"
          >
            {initials}
          </button>

          {openMenu === 'profile' ? (
            <div className="absolute right-0 mt-2 w-64 rounded-xl border border-line bg-surface p-2 shadow-popover">
              <div className="border-b border-line px-2.5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-[13px] font-semibold text-ink">{user?.fullName}</p>
                  <span className="shrink-0 rounded-full bg-accent-light px-2 py-0.5 text-[10px] font-semibold capitalize text-accent">
                    {user?.role}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-ink-muted">{user?.email}</p>
              </div>
              <div className="space-y-0.5 pt-1.5">
                <Link
                  to="/profile"
                  onClick={() => setOpenMenu(null)}
                  className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
                >
                  <User className="h-4 w-4" strokeWidth={1.75} />
                  User Profile
                </Link>
                {isAdmin ? (
                  <Link
                    to="/admin/users"
                    onClick={() => setOpenMenu(null)}
                    className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
                  >
                    <Users className="h-4 w-4" strokeWidth={1.75} />
                    User Management
                  </Link>
                ) : null}
                <Link
                  to="/settings"
                  onClick={() => setOpenMenu(null)}
                  className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] text-ink-secondary transition-colors hover:bg-subtle hover:text-ink"
                >
                  <Settings className="h-4 w-4" strokeWidth={1.75} />
                  System Health &amp; Settings
                </Link>
              </div>
              <div className="mt-1.5 border-t border-line pt-1.5">
                <button
                  type="button"
                  onClick={handleLogout}
                  disabled={signingOut}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-risk-high transition-colors hover:bg-risk-high-bg/70 disabled:opacity-60"
                >
                  <LogOut className="h-4 w-4" strokeWidth={1.75} />
                  {signingOut ? 'Signing out...' : 'Sign Out'}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Building2,
  ChevronDown,
  Compass,
  Database,
  LayoutDashboard,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sprout,
  Target,
  Trees,
  Users,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from '@/lib/session-context';

type NavItem = { href: string; label: string };
type NavGroup = { id: string; label: string; icon: LucideIcon; items: NavItem[] };

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'overview',
    label: 'Overview',
    icon: LayoutDashboard,
    items: [
      { href: '/', label: 'Dashboard' },
      { href: '/executive', label: 'Executive intelligence' },
      { href: '/command-centre', label: 'Farm command centre' },
      { href: '/insights', label: 'Insights' },
      { href: '/management-intelligence', label: 'Management intelligence' },
      { href: '/operations-intelligence', label: 'Operations intelligence' },
    ],
  },
  {
    id: 'field',
    label: 'Plantations & field',
    icon: Sprout,
    items: [
      { href: '/plantations', label: 'Plantations' },
      { href: '/tree-inventory', label: 'Tree inventory' },
      { href: '/plantation-intelligence', label: 'Plantation intelligence' },
      { href: '/growth', label: 'Growth samples' },
      { href: '/harvest-planning', label: 'Harvest planning' },
      { href: '/biological-assets', label: 'Biological assets' },
      { href: '/harvest-intake', label: 'Harvest intake' },
      { href: '/regeneration', label: 'Replanting & regeneration' },
      { href: '/nursery', label: 'Nursery & seedlings' },
      { href: '/field-logs', label: 'Field logs' },
      { href: '/field-work', label: 'Field work' },
      { href: '/field-inspections', label: 'Field inspections' },
      { href: '/inspections', label: 'Inspections' },
      { href: '/farm-map', label: 'Farm map' },
      { href: '/field-navigation', label: 'Field navigation' },
      { href: '/field-verification', label: 'Field verification' },
      { href: '/photo-evidence', label: 'Photo evidence' },
    ],
  },
  {
    id: 'apiary',
    label: 'Apiary',
    icon: Compass,
    items: [{ href: '/apiary', label: 'Apiary' }],
  },
  {
    id: 'workforce',
    label: 'Workforce',
    icon: Users,
    items: [
      { href: '/workforce', label: 'Workforce & labour' },
      { href: '/worker-accountability', label: 'Worker accountability' },
      { href: '/tasks', label: 'Tasks' },
      { href: '/corrective-actions', label: 'Corrective actions' },
      { href: '/sops', label: 'SOPs & verification' },
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    icon: Wrench,
    items: [
      { href: '/inventory', label: 'Inventory' },
      { href: '/inventory-control', label: 'Central inventory' },
      { href: '/procurement', label: 'Procurement' },
      { href: '/maintenance', label: 'Maintenance & assets' },
      { href: '/sales', label: 'Sales' },
      { href: '/integration-workflows', label: 'Integration workflows' },
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    icon: Wallet,
    items: [
      { href: '/finance', label: 'Finance ledger' },
      { href: '/cashflow', label: 'Cash flow & capital' },
      { href: '/cost-intelligence', label: 'Cost intelligence' },
      { href: '/monthly-financial-report', label: 'Monthly financial report' },
      { href: '/monthly-financial-close', label: 'Monthly financial close' },
      { href: '/budget-execution', label: 'Budget execution' },
      { href: '/resource-planning', label: 'Resource planning' },
      { href: '/investment', label: 'Investment analysis' },
      { href: '/capital-allocation', label: 'Capital allocation' },
      { href: '/capital-spend-verification', label: 'Capital spend verification' },
      { href: '/reinvestment-intelligence', label: 'Reinvestment intelligence' },
      { href: '/reinvestment-decision-engine', label: 'Reinvestment decision engine' },
      { href: '/accounting/reports', label: 'Financial reports' },
      { href: '/accounting/trial-balance', label: 'Trial balance' },
      { href: '/accounting/periods', label: 'Accounting periods' },
      { href: '/accounting/journal-entries', label: 'Journal entries' },
    ],
  },
  {
    id: 'governance',
    label: 'Financial governance',
    icon: ShieldCheck,
    items: [
      { href: '/financial-governance', label: 'Governance scorecard' },
      { href: '/financial-exceptions', label: 'Financial exceptions' },
      { href: '/financial-discrepancies', label: 'Financial discrepancies' },
      { href: '/financial-investigations', label: 'Investigations' },
      { href: '/financial-investigation-cases', label: 'Investigation cases' },
      { href: '/financial-action-centre', label: 'Action centre' },
      { href: '/financial-evidence', label: 'Evidence register' },
      { href: '/case-evidence', label: 'Case evidence' },
      { href: '/financial-audit-trail', label: 'Audit trail' },
      { href: '/financial-escalations', label: 'Escalation centre' },
      { href: '/financial-control-report', label: 'Control management report' },
      { href: '/financial-control-performance', label: 'Control performance' },
      { href: '/financial-reconciliation', label: 'Reconciliation' },
      { href: '/statement-matching', label: 'Statement matching' },
    ],
  },
  {
    id: 'performance',
    label: 'Performance',
    icon: Target,
    items: [
      { href: '/performance-strategy', label: 'Performance strategy' },
      { href: '/performance-intelligence', label: 'Automated KPI integration' },
    ],
  },
  {
    id: 'risk',
    label: 'Risk & alerts',
    icon: ShieldAlert,
    items: [
      { href: '/risk-management', label: 'Risk management' },
      { href: '/alert-center', label: 'Alerts & escalation' },
    ],
  },
  {
    id: 'recovery',
    label: 'Recovery & governance',
    icon: RefreshCw,
    items: [
      { href: '/recovery-alerts', label: 'Recovery alerts' },
      { href: '/recovery-escalations', label: 'Reminders & escalation' },
      { href: '/recovery-scheduler', label: 'Scheduler status' },
      { href: '/recovery-delivery', label: 'Recovery delivery' },
      { href: '/recovery-provider-health', label: 'Provider health' },
      { href: '/recovery-governance', label: 'Recovery governance' },
      { href: '/evidence-recovery-governance', label: 'Evidence recovery governance' },
      { href: '/evidence-storage-operations', label: 'Evidence storage ops' },
      { href: '/notification-policies', label: 'Notification policies' },
    ],
  },
  {
    id: 'platform',
    label: 'Platform',
    icon: Database,
    items: [
      { href: '/audit', label: 'Audit trail' },
      { href: '/data-integrity', label: 'Data integrity' },
      { href: '/backup-continuity', label: 'Backup continuity' },
      { href: '/organizations', label: 'Organizations' },
    ],
  },
];

const DESKTOP_QUERY = '(min-width: 1025px)';
const STORAGE_KEY = 'forestos_nav_open_groups';
const INITIALIZED_KEY = 'forestos_nav_initialized';

function matchGroupForPath(pathname: string): string | undefined {
  let best: { id: string; len: number } | undefined;
  for (const g of NAV_GROUPS) {
    for (const item of g.items) {
      const matched =
        item.href === '/'
          ? pathname === '/'
          : pathname === item.href || pathname.startsWith(item.href + '/');
      if (matched && (!best || item.href.length > best.len)) {
        best = { id: g.id, len: item.href.length };
      }
    }
  }
  return best?.id;
}

export function NavSidebar() {
  const pathname = usePathname();
  const {
    status,
    user,
    logout,
    organizations,
    activeOrganizationId,
    organizationStatus,
    refreshOrganizations,
    switchOrganization,
  } = useSession();
  const authed = status === 'authenticated';
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<string[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [hasUserToggled, setHasUserToggled] = useState(false);
  const [organizationSwitching, setOrganizationSwitching] = useState(false);
  const [organizationError, setOrganizationError] = useState<string | null>(null);

  const drawerRef = useRef<HTMLElement | null>(null);
  const lastFocusedBeforeOpen = useRef<Element | null>(null);
  const pathnameRef = useRef(pathname);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  /* ---------- Hydrate: first visit = auto-open active; else restore saved ---------- */
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const onMqChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMobileOpen(false);
    };
    mq.addEventListener('change', onMqChange);

    let initial: string[] = [];
    const initialized = localStorage.getItem(INITIALIZED_KEY);

    if (!initialized) {
      // First-ever visit: open the group containing the current page.
      const activeId = matchGroupForPath(pathnameRef.current);
      initial = activeId ? [activeId] : [];
      try {
        localStorage.setItem(INITIALIZED_KEY, '1');
      } catch {
        /* quota */
      }
    } else {
      // Returning user: restore whatever they last had open.
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed: unknown = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const valid = parsed.filter(
              (id): id is string =>
                typeof id === 'string' && NAV_GROUPS.some(g => g.id === id),
            );
            initial = valid;
          }
        }
      } catch {
        /* ignore corrupt storage */
      }
    }

    setOpenGroups(initial);
    setHydrated(true);

    return () => mq.removeEventListener('change', onMqChange);
  }, []);

  useEffect(() => {
    if (!hasUserToggled || !hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(openGroups));
    } catch {
      /* quota */
    }
  }, [openGroups, hasUserToggled, hydrated]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  /* ---------- Scroll lock + focus trap ---------- */
  useEffect(() => {
    if (!mobileOpen) return;

    lastFocusedBeforeOpen.current = document.activeElement;
    const scrollY = window.scrollY;
    const html = document.documentElement;
    const body = document.body;

    html.style.overflow = 'hidden';
    body.style.position = 'fixed';
    body.style.top = `-${scrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';

    const raf = requestAnimationFrame(() => {
      const first = drawerRef.current?.querySelector<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      first?.focus();
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMobileOpen(false);
        return;
      }
      if (e.key !== 'Tab') return;
      const root = drawerRef.current;
      if (!root) return;
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(el => el.offsetParent !== null);
      if (!focusables.length) return;
      const firstEl = focusables[0];
      const lastEl = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };

    window.addEventListener('keydown', onKey);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      html.style.overflow = '';
      body.style.position = '';
      body.style.top = '';
      body.style.left = '';
      body.style.right = '';
      body.style.width = '';
      window.scrollTo(0, scrollY);
      if (lastFocusedBeforeOpen.current instanceof HTMLElement) {
        lastFocusedBeforeOpen.current.focus();
      }
    };
  }, [mobileOpen]);

  const isActive = useCallback(
    (href: string) =>
      href === '/'
        ? pathname === '/'
        : pathname === href || pathname.startsWith(href + '/'),
    [pathname],
  );

  const toggleGroup = useCallback((id: string) => {
    setHasUserToggled(true);
    const isMobile = !window.matchMedia(DESKTOP_QUERY).matches;
    setOpenGroups(prev => {
      const isOpen = prev.includes(id);
      if (isMobile) {
        return isOpen ? [] : [id];
      }
      return isOpen ? prev.filter(x => x !== id) : [...prev, id];
    });
  }, []);

  async function handleOrganizationChange(
    event: React.ChangeEvent<HTMLSelectElement>,
  ) {
    const nextOrganizationId = event.target.value;
    if (!nextOrganizationId || nextOrganizationId === activeOrganizationId) return;

    setOrganizationError(null);
    setOrganizationSwitching(true);
    try {
      await switchOrganization(nextOrganizationId);
      window.location.assign(window.location.href);
    } catch (error) {
      setOrganizationError(
        error instanceof Error ? error.message : 'Unable to switch organization. Please try again.',
      );
      setOrganizationSwitching(false);
    }
  }

  function signOut() {
    logout();
    window.location.href = '/login';
  }

  return (
    <>
      <a href="#main-content" className="skipLink">Skip to main content</a>

      <header className="mobileBar">
        <button
          type="button"
          className="hamburger"
          aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={mobileOpen}
          aria-controls="nav-drawer"
          onClick={() => setMobileOpen(v => !v)}
        >
          <span className={`hamburgerIcon ${mobileOpen ? 'open' : ''}`} />
        </button>
        <Link href="/" className="mobileBrand" onClick={() => setMobileOpen(false)}>
          <Trees className="brandMark" size={18} strokeWidth={2} aria-hidden />
          <span>ForestOS</span>
        </Link>
      </header>

      {mobileOpen && (
        <div className="navOverlay" onClick={() => setMobileOpen(false)} aria-hidden="true" />
      )}

      <aside
        id="nav-drawer"
        ref={drawerRef}
        className={`sidebar ${mobileOpen ? 'open' : ''}`}
        aria-label="Primary navigation"
      >
        <Link href="/" className="brand" onClick={() => setMobileOpen(false)}>
          <Trees className="brandMark" size={22} strokeWidth={2} aria-hidden />
          <span>ForestOS</span>
        </Link>
        <section className="orgSwitcher" aria-label="Organization workspace">
          <div className="orgSwitcherHeading">
            <Building2 size={14} strokeWidth={1.8} aria-hidden />
            <span>ORGANIZATION WORKSPACE</span>
          </div>
          {organizationStatus === "loading" ? (
            <div className="orgSwitcherStatus" role="status">Loading organizations?</div>
          ) : organizationStatus === "unavailable" ? (
            <div className="orgSwitcherMessage">
              <span role="status">Organization list unavailable.</span>
              <button
                type="button"
                className="orgSwitcherRetry"
                onClick={() => void refreshOrganizations()}
                disabled={organizationSwitching}
              >
                <RefreshCw size={13} aria-hidden /> Retry
              </button>
            </div>
          ) : organizations.length === 0 ? (
            <div className="orgSwitcherStatus" role="status">
              No active organization membership
            </div>
          ) : (
            <>
              <label className="orgSwitcherLabel" htmlFor="forestos-organization-select">
                Active organization
              </label>
              <select
                id="forestos-organization-select"
                className="orgSwitcherSelect"
                value={activeOrganizationId ?? ""}
                onChange={handleOrganizationChange}
                disabled={organizationSwitching || organizations.length < 2}
                aria-describedby="org-switcher-help"
              >
                <option value="" disabled>Select an organization</option>
                {organizations.map(organization => (
                  <option key={organization.organizationId} value={organization.organizationId}>
                    {organization.name}
                  </option>
                ))}
              </select>
              <div id="org-switcher-help" className="orgSwitcherStatus">
                {organizationSwitching
                  ? "Verifying organization?"
                  : organizations.length > 1
                    ? "Switch workspace to change data context."
                    : organizations[0].roles.join(", ")}
              </div>
            </>
          )}
          {organizationError && (
            <div className="orgSwitcherError" role="alert">{organizationError}</div>
          )}
        </section>

        <nav className="nav" aria-label="Main">
          {NAV_GROUPS.map(group => {
            const open = openGroups.includes(group.id);
            const hasActive = group.items.some(i => isActive(i.href));
            return (
              <div key={group.id} className={`navGroup ${open ? 'open' : ''}`}>
                <button
                  type="button"
                  className={`navGroupHeader ${hasActive ? 'hasActive' : ''}`}
                  onClick={() => toggleGroup(group.id)}
                  aria-expanded={open}
                  aria-controls={`navgroup-${group.id}`}
                >
                  <span className="navGroupLabel">
                    <group.icon className="navIcon" size={16} strokeWidth={1.75} aria-hidden />
                    <span className="navGroupText">{group.label}</span>
                  </span>
                  <span className="navGroupMeta">
                    {hasActive && !open && (
                      <span className="navActiveDot" aria-label="Contains current page" />
                    )}
                    <ChevronDown className="navChevron" size={14} strokeWidth={2} aria-hidden />
                  </span>
                </button>
                <div
                  id={`navgroup-${group.id}`}
                  className="navGroupBody"
                  role="group"
                  aria-label={group.label}
                >
                  {group.items.map(item => {
                    const active = isActive(item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={`navLink ${active ? 'active' : ''}`}
                        aria-current={active ? 'page' : undefined}
                        onClick={() => setMobileOpen(false)}
                      >
                        {item.label}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="navFooter">
          {authed && user && (
            <div className="navUser" title={user.email}>
              <span className="navUserEmail">{user.email}</span>
              {user.role && <span className="navUserRole">{user.role}</span>}
            </div>
          )}
          {authed ? (
            <button type="button" className="btn navSignOut" onClick={signOut}>
              Sign out
            </button>
          ) : status === 'checking' ? (
            <span className="muted">Checking session…</span>
          ) : status === 'unavailable' ? (
            <Link href="/login" className="btn navSignOut">Retry sign in</Link>
          ) : (
            <Link href="/login" className="btn navSignOut">Sign in</Link>
          )}
        </div>
      </aside>
    </>
  );
}
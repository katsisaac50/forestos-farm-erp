
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { getData } from '@/lib/api';

type Row = {
  _id?: string;
  id?: string;
  title?: string;
  name?: string;
  status?: string;
  priority?: string;
  severity?: string;
  dueAt?: string;
  dueDate?: string;
  overdue?: boolean;
  farmBlock?: string;
  blockCode?: string;
  locationLabel?: string;
  findings?: string;
  correctiveAction?: string;
  assignedTo?: string;
  description?: string;
};

type BlockSummary = {
  block: string;
  actions: number;
  overdue: number;
  critical: number;
  inspections: number;
  unassigned: number;
};

type SourceState = {
  name: string;
  ok: boolean;
};

type Filter = 'all' | 'overdue' | 'critical' | 'review' | 'unassigned';

const ENDPOINTS = [
  '/corrective-actions',
  '/field-inspections',
  '/alert-center',
  '/plantation-intelligence',
  '/cost-intelligence',
] as const;

const normalise = (v: unknown): string =>
  typeof v === 'string' ? v.trim().toLowerCase() : '';

function rows(v: any): Row[] {
  if (Array.isArray(v)) return v;
  if (Array.isArray(v?.items)) return v.items;
  if (Array.isArray(v?.data)) return v.data;
  if (Array.isArray(v?.results)) return v.results;
  return [];
}

function alertRows(v: any): any[] {
  if (Array.isArray(v?.alerts)) return v.alerts;
  if (Array.isArray(v?.data?.alerts)) return v.data.alerts;
  return rows(v);
}

function getDate(x: Row): number {
  const value = x.dueAt || x.dueDate;
  if (!value) return NaN;
  const result = new Date(value).getTime();
  return Number.isFinite(result) ? result : NaN;
}

function statusOf(x: Row): string {
  return normalise(x.status);
}

function priorityOf(x: Row): string {
  return normalise(x.priority || x.severity);
}

function isClosed(x: Row): boolean {
  return ['closed', 'verified', 'cancelled'].includes(statusOf(x));
}

function isOverdue(x: Row, now = Date.now()): boolean {
  if (isClosed(x)) return false;
  const due = getDate(x);
  return x.overdue === true || (Number.isFinite(due) && due < now);
}

function isCritical(x: Row): boolean {
  return priorityOf(x) === 'critical';
}

function blockOf(x: Row): string {
  return (
    x.farmBlock ||
    x.blockCode ||
    x.locationLabel ||
    'Block not recorded'
  );
}

function titleOf(x: Row): string {
  return x.title || x.name || 'Corrective action';
}

function ownerOf(x: Row): string {
  return x.assignedTo?.trim() || 'Unassigned';
}

function rank(x: Row, now: number): number {
  if (isOverdue(x, now)) return 100;
  const p = priorityOf(x);
  if (p === 'critical') return 90;
  if (p === 'high') return 70;
  if (statusOf(x) === 'submitted') return 60;
  if (p === 'medium') return 40;
  return 20;
}

function formatDate(value?: string): string {
  if (!value) return 'No deadline';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Invalid date';

  return new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

function Metric({
  label,
  value,
  detail,
  tone = 'default',
  active = false,
  onClick,
}: {
  label: string;
  value: number;
  detail: string;
  tone?: 'default' | 'danger' | 'warning' | 'success';
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={`oi-metric oi-${tone} ${active ? 'oi-metric-active' : ''}`}
      onClick={onClick}
      aria-pressed={active}
    >
      <span className="oi-metric-label">{label}</span>
      <strong>{value.toLocaleString()}</strong>
      <span className="oi-metric-detail">{detail}</span>
    </button>
  );
}

function StatusBadge({ value }: { value: string }) {
  const s = normalise(value) || 'unknown';

  const tone =
    ['critical', 'overdue'].includes(s)
      ? 'danger'
      : ['high', 'submitted', 'review'].includes(s)
        ? 'warning'
        : ['closed', 'verified', 'completed'].includes(s)
          ? 'success'
          : 'neutral';

  return <span className={`oi-badge oi-badge-${tone}`}>{s.replaceAll('_', ' ')}</span>;
}

export default function OperationsIntelligencePage() {
  const [actions, setActions] = useState<Row[]>([]);
  const [inspections, setInspections] = useState<Row[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [plants, setPlants] = useState<Row[]>([]);
  const [costs, setCosts] = useState<any>(null);

  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [errorCount, setErrorCount] = useState(0);
  const [sources, setSources] = useState<SourceState[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [sortBy, setSortBy] = useState('priority');
  const [limit, setLimit] = useState(30);

  const requestId = useRef(0);

  const load = useCallback(async () => {
    const currentRequest = ++requestId.current;
    setBusy(true);

    const results = await Promise.allSettled(
      ENDPOINTS.map(endpoint => getData<any>(endpoint))
    );

    if (currentRequest !== requestId.current) return;

    const names = [
      'Corrective actions',
      'Field inspections',
      'Alert centre',
      'Plantation intelligence',
      'Cost intelligence',
    ];

    const nextSources = results.map((result, index) => ({
      name: names[index],
      ok: result.status === 'fulfilled',
    }));

    setSources(nextSources);

    // Keep previously loaded data when an individual endpoint fails.
    if (results[0].status === 'fulfilled') {
      setActions(rows(results[0].value));
    }

    if (results[1].status === 'fulfilled') {
      setInspections(rows(results[1].value));
    }

    if (results[2].status === 'fulfilled') {
      setAlerts(alertRows(results[2].value));
    }

    if (results[3].status === 'fulfilled') {
      const value = results[3].value;
      setPlants(
        rows(value?.blocks ?? value?.samples ?? value)
      );
    }

    if (results[4].status === 'fulfilled') {
      setCosts(results[4].value);
    }

    setErrorCount(results.filter(x => x.status === 'rejected').length);
    setUpdatedAt(new Date().toISOString());
    setLoaded(true);
    setBusy(false);
  }, []);

  useEffect(() => {
    void load();
    return () => {
      requestId.current++;
    };
  }, [load]);

  const now = Date.now();

  const open = useMemo(
    () => actions.filter(x => !isClosed(x)),
    [actions]
  );

  const overdue = useMemo(
    () => open.filter(x => isOverdue(x, now)),
    [open]
  );

  const critical = useMemo(
    () => open.filter(isCritical),
    [open]
  );

  const review = useMemo(
    () => open.filter(x => statusOf(x) === 'submitted'),
    [open]
  );

  const pendingInspections = useMemo(
    () => inspections.filter(x => statusOf(x) === 'submitted'),
    [inspections]
  );

  const unassigned = useMemo(
    () => open.filter(x => !x.assignedTo?.trim()),
    [open]
  );

  const blockSummary = useMemo(() => {
    const map = new Map<string, BlockSummary>();

    const get = (block: string) => {
      if (!map.has(block)) {
        map.set(block, {
          block,
          actions: 0,
          overdue: 0,
          critical: 0,
          inspections: 0,
          unassigned: 0,
        });
      }
      return map.get(block)!;
    };

    open.forEach(action => {
      const item = get(blockOf(action));
      item.actions++;
      if (isOverdue(action, now)) item.overdue++;
      if (isCritical(action)) item.critical++;
      if (!action.assignedTo?.trim()) item.unassigned++;
    });

    inspections.forEach(inspection => {
      get(blockOf(inspection)).inspections++;
    });

    return Array.from(map.values()).sort(
      (a, b) =>
        b.critical - a.critical ||
        b.overdue - a.overdue ||
        b.actions - a.actions
    );
  }, [open, inspections]);

  const filteredActions = useMemo(() => {
    let result = [...open];

    if (filter === 'overdue') {
      result = result.filter(x => isOverdue(x, now));
    } else if (filter === 'critical') {
      result = result.filter(isCritical);
    } else if (filter === 'review') {
      result = result.filter(x => statusOf(x) === 'submitted');
    } else if (filter === 'unassigned') {
      result = result.filter(x => !x.assignedTo?.trim());
    }

    if (priorityFilter !== 'all') {
      result = result.filter(x => priorityOf(x) === priorityFilter);
    }

    if (search.trim()) {
      const q = search.toLowerCase();

      result = result.filter(x =>
        [
          titleOf(x),
          x.description,
          x.findings,
          x.correctiveAction,
          blockOf(x),
          ownerOf(x),
          x.status,
          x.priority,
          x.severity,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q)
      );
    }

    result.sort((a, b) => {
      if (sortBy === 'deadline') {
        return getDate(a) - getDate(b);
      }

      if (sortBy === 'priority') {
        return rank(b, now) - rank(a, now);
      }

      if (sortBy === 'block') {
        return blockOf(a).localeCompare(blockOf(b));
      }

      return titleOf(a).localeCompare(titleOf(b));
    });

    return result;
  }, [open, filter, priorityFilter, search, sortBy, now]);

  const displayedActions = filteredActions.slice(0, limit);

  const completionContext =
    costs !== null
      ? 'Cost intelligence available'
      : 'Cost intelligence unavailable';

  const resetFilters = () => {
    setSearch('');
    setFilter('all');
    setPriorityFilter('all');
    setSortBy('priority');
    setLimit(30);
  };

  return (
    <main className="operations-intelligence">

      {/* PAGE HEADER */}
      <header className="oi-header">
        <div>
          <div className="oi-eyebrow">
            FORESTOS / PHASE 39 / DECISION SUPPORT
          </div>

          <h1>Operations Intelligence</h1>

          <p>
            Operational oversight, corrective action prioritisation
            and plantation management intelligence.
          </p>

          <div className="oi-updated">
            <span className="oi-live-dot" />
            {updatedAt
              ? `Last synchronised ${new Date(updatedAt).toLocaleString()}`
              : 'Waiting for initial synchronisation'}
          </div>
        </div>

        <div className="oi-header-actions">
          <Link href="/command-centre" className="oi-button oi-secondary">
            Command centre
          </Link>

          <button
            className="oi-button oi-primary"
            type="button"
            onClick={() => void load()}
            disabled={busy}
          >
            {busy ? '↻ Refreshing...' : '↻ Refresh data'}
          </button>
        </div>
      </header>

      {/* API HEALTH */}
      <section className="oi-source-panel" aria-label="Data source health">
        <div className="oi-source-heading">
          <strong>Connected data sources</strong>
          <span>
            {sources.filter(x => x.ok).length}/{ENDPOINTS.length} responding
          </span>
        </div>

        <div className="oi-source-list">
          {sources.length === 0 ? (
            <span className="oi-muted">Checking connections...</span>
          ) : (
            sources.map(source => (
              <span className="oi-source" key={source.name}>
                <span className={`oi-source-dot ${source.ok ? 'is-ok' : 'is-error'}`} />
                {source.name}
              </span>
            ))
          )}
        </div>
      </section>

      {/* ERROR NOTICE */}
      {errorCount > 0 && (
        <div className="oi-alert oi-alert-warning" role="status">
          <strong>Partial data availability</strong>
          <p>
            {errorCount} endpoint(s) failed. Previously loaded records
            have been retained where available. Review source health
            before making management decisions.
          </p>
        </div>
      )}

      {/* KPI DASHBOARD */}
      <section className="oi-section">
        <div className="oi-section-heading">
          <div>
            <span className="oi-eyebrow">OPERATIONAL OVERVIEW</span>
            <h2>Management indicators</h2>
          </div>
          <span className="oi-muted">Live source records</span>
        </div>

        <div className="oi-metrics">
          <Metric
            label="Open actions"
            value={open.length}
            detail="All unresolved work"
            active={filter === 'all'}
            onClick={() => setFilter('all')}
          />

          <Metric
            label="Overdue actions"
            value={overdue.length}
            detail="Deadline exceeded"
            tone="danger"
            active={filter === 'overdue'}
            onClick={() => setFilter('overdue')}
          />

          <Metric
            label="Critical actions"
            value={critical.length}
            detail="Critical priority"
            tone="danger"
            active={filter === 'critical'}
            onClick={() => setFilter('critical')}
          />

          <Metric
            label="Awaiting review"
            value={review.length}
            detail="Submitted for verification"
            tone="warning"
            active={filter === 'review'}
            onClick={() => setFilter('review')}
          />

          <Metric
            label="Pending inspections"
            value={pendingInspections.length}
            detail="Awaiting inspection review"
            tone="warning"
          />

          <Metric
            label="Unassigned actions"
            value={unassigned.length}
            detail="Require an accountable owner"
            tone="warning"
            active={filter === 'unassigned'}
            onClick={() => setFilter('unassigned')}
          />
        </div>
      </section>

      {/* MANAGEMENT PRIORITIES */}
      <section className="oi-management">
        <div className="oi-management-main">
          <span className="oi-eyebrow">MANAGEMENT ATTENTION</span>
          <h2>What needs attention?</h2>

          <p>
            Focus management resources on unresolved risks,
            accountability and verification.
          </p>

          <div className="oi-priority-list">
            <div>
              <span className="oi-priority-number">01</span>
              <div>
                <strong>Resolve overdue work</strong>
                <p>{overdue.length} overdue corrective actions require review.</p>
              </div>
              <StatusBadge value={overdue.length ? 'overdue' : 'clear'} />
            </div>

            <div>
              <span className="oi-priority-number">02</span>
              <div>
                <strong>Address critical issues</strong>
                <p>{critical.length} critical-priority actions are unresolved.</p>
              </div>
              <StatusBadge value={critical.length ? 'critical' : 'clear'} />
            </div>

            <div>
              <span className="oi-priority-number">03</span>
              <div>
                <strong>Verify submitted work</strong>
                <p>
                  {review.length} corrective actions and
                  {` ${pendingInspections.length} `}inspections await review.
                </p>
              </div>
              <StatusBadge value={review.length + pendingInspections.length ? 'review' : 'clear'} />
            </div>

            <div>
              <span className="oi-priority-number">04</span>
              <div>
                <strong>Establish accountability</strong>
                <p>{unassigned.length} open actions have no recorded owner.</p>
              </div>
              <StatusBadge value={unassigned.length ? 'unassigned' : 'clear'} />
            </div>
          </div>
        </div>

        <aside className="oi-management-aside">
          <div className="oi-aside-icon">◎</div>
          <h3>Management principle</h3>
          <p>
            Verify the field condition, establish responsibility,
            confirm resources and record evidence before authorising
            corrective work.
          </p>
          <Link href="/corrective-actions" className="oi-text-link">
            Open action register →
          </Link>
        </aside>
      </section>

      {/* PRIORITY QUEUE */}
      <section className="oi-panel">
        <div className="oi-section-heading">
          <div>
            <span className="oi-eyebrow">WORK MANAGEMENT</span>
            <h2>Corrective action register</h2>
            <p className="oi-muted">
              Search, filter and prioritise unresolved field work.
            </p>
          </div>

          <Link href="/corrective-actions" className="oi-button oi-secondary">
            Manage actions →
          </Link>
        </div>

        <div className="oi-toolbar">
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search action, block, owner..."
            aria-label="Search corrective actions"
          />

          <select
            value={priorityFilter}
            onChange={e => setPriorityFilter(e.target.value)}
            aria-label="Filter by priority"
          >
            <option value="all">All priorities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            value={sortBy}
            onChange={e => setSortBy(e.target.value)}
            aria-label="Sort corrective actions"
          >
            <option value="priority">Priority order</option>
            <option value="deadline">Deadline</option>
            <option value="block">Block</option>
            <option value="title">Action name</option>
          </select>

          <button
            type="button"
            className="oi-button oi-secondary"
            onClick={resetFilters}
          >
            Reset
          </button>
        </div>

        <div className="oi-filter-tabs">
          {([
            ['all', 'All open'],
            ['overdue', 'Overdue'],
            ['critical', 'Critical'],
            ['review', 'Awaiting review'],
            ['unassigned', 'Unassigned'],
          ] as [Filter, string][]).map(([key, label]) => (
            <button
              type="button"
              key={key}
              className={filter === key ? 'is-active' : ''}
              onClick={() => setFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="oi-table-summary">
          Showing {displayedActions.length} of {filteredActions.length} matching actions
        </div>

        <div className="oi-table-wrap">
          <table className="oi-table">
            <thead>
              <tr>
                <th>Action / Finding</th>
                <th>Block</th>
                <th>Responsible person</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Deadline</th>
                <th>Signal</th>
              </tr>
            </thead>

            <tbody>
              {displayedActions.map((action, index) => {
                const overdueAction = isOverdue(action, now);
                const priority = priorityOf(action) || 'unclassified';
                const status = statusOf(action) || 'unknown';
                const due = action.dueAt || action.dueDate;

                return (
                  <tr key={action._id || action.id || index}>
                    <td>
                      <strong>{titleOf(action)}</strong>
                      <span className="oi-cell-description">
                        {action.description ||
                          action.findings ||
                          action.correctiveAction ||
                          'No additional description recorded'}
                      </span>
                    </td>

                    <td>{blockOf(action)}</td>
                    <td>{ownerOf(action)}</td>

                    <td><StatusBadge value={priority} /></td>
                    <td><StatusBadge value={status} /></td>

                    <td>
                      <span className={overdueAction ? 'oi-overdue-date' : ''}>
                        {due ? formatDate(due) : 'No deadline'}
                      </span>
                    </td>

                    <td>
                      {overdueAction ? (
                        <StatusBadge value="overdue" />
                      ) : isCritical(action) ? (
                        <StatusBadge value="critical" />
                      ) : status === 'submitted' ? (
                        <StatusBadge value="review" />
                      ) : (
                        <StatusBadge value="open" />
                      )}
                    </td>
                  </tr>
                );
              })}

              {!displayedActions.length && (
                <tr>
                  <td colSpan={7} className="oi-empty">
                    {loaded
                      ? 'No matching corrective actions found.'
                      : 'Loading operational records...'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {filteredActions.length > limit && (
          <button
            type="button"
            className="oi-button oi-secondary oi-load-more"
            onClick={() => setLimit(x => x + 30)}
          >
            Load more actions
          </button>
        )}

        <div className="oi-panel-footer">
          <Link href="/corrective-actions">Open full corrective action register →</Link>
          <Link href="/field-inspections">Review field inspections →</Link>
        </div>
      </section>

      {/* BLOCK INTELLIGENCE */}
      <section className="oi-panel">
        <div className="oi-section-heading">
          <div>
            <span className="oi-eyebrow">SPATIAL WORKLOAD</span>
            <h2>Block-level intelligence</h2>
            <p className="oi-muted">
              Distribution of unresolved work and inspection records.
            </p>
          </div>
          <Link href="/plantation-intelligence" className="oi-text-link">
            Plantation intelligence →
          </Link>
        </div>

        <div className="oi-table-wrap">
          <table className="oi-table">
            <thead>
              <tr>
                <th>Block / Location</th>
                <th>Open actions</th>
                <th>Overdue</th>
                <th>Critical</th>
                <th>Unassigned</th>
                <th>Inspections</th>
              </tr>
            </thead>

            <tbody>
              {blockSummary.map(item => (
                <tr key={item.block}>
                  <td><strong>{item.block}</strong></td>
                  <td>{item.actions}</td>
                  <td>
                    <StatusBadge value={String(item.overdue)} />
                  </td>
                  <td>
                    <StatusBadge value={String(item.critical)} />
                  </td>
                  <td>{item.unassigned}</td>
                  <td>{item.inspections}</td>
                </tr>
              ))}

              {!blockSummary.length && (
                <tr>
                  <td colSpan={6} className="oi-empty">
                    No block-level operational records available.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <p className="oi-footnote">
          Grouping uses recorded block/location labels. It does not
          establish geographic boundaries or identify duplicate blocks.
          Standardise block identifiers for more accurate reporting.
        </p>
      </section>

      {/* OPERATIONAL CONTEXT */}
      <section className="oi-context-grid">
        <article className="oi-panel">
          <span className="oi-eyebrow">FINANCIAL OVERSIGHT</span>
          <h2>Cost intelligence</h2>
          <p>
            {completionContext}. Review actual expenditure, committed
            costs and available budget before approving field work.
          </p>
          <Link href="/cost-intelligence" className="oi-button oi-secondary">
            Review budgets →
          </Link>
        </article>

        <article className="oi-panel">
          <span className="oi-eyebrow">ASSET PERFORMANCE</span>
          <h2>Plantation intelligence</h2>
          <div className="oi-context-number">{plants.length.toLocaleString()}</div>
          <p>Records returned in the supported plantation response shape.</p>
          <Link href="/plantation-intelligence" className="oi-button oi-secondary">
            Review plantation →
          </Link>
        </article>

        <article className="oi-panel">
          <span className="oi-eyebrow">OPERATIONAL ALERTS</span>
          <h2>Alert centre</h2>
          <div className="oi-context-number">{alerts.length.toLocaleString()}</div>
          <p>Alert records returned by the alert-centre endpoint.</p>
          <Link href="/alert-center" className="oi-button oi-secondary">
            Open alert centre →
          </Link>
        </article>
      </section>

      {/* MANAGEMENT CHECKLIST */}
      <section className="oi-panel oi-checklist">
        <span className="oi-eyebrow">GOVERNANCE & CONTROL</span>
        <h2>Management decision checklist</h2>

        <div className="oi-checklist-grid">
          {[
            ['Evidence', 'Is the reported issue supported by field evidence?'],
            ['Location', 'Is the correct block, asset or plantation identified?'],
            ['Risk', 'Have safety, tree survival and equipment risks been assessed?'],
            ['Accountability', 'Is an authorised owner responsible for the action?'],
            ['Resources', 'Are labour, materials and funding available?'],
            ['Verification', 'Who independently verifies completion?'],
          ].map(([title, description]) => (
            <div key={title}>
              <span className="oi-check-icon">✓</span>
              <div>
                <strong>{title}</strong>
                <p>{description}</p>
              </div>
            </div>
          ))}
        </div>

        <div className="oi-disclaimer">
          <strong>Data governance note</strong>
          <p>
            This dashboard provides rule-based operational signals,
            not independently validated biological risk scores,
            audited financial statements or automatic work approvals.
            Field verification and authorised management decisions
            remain mandatory.
          </p>
        </div>
      </section>

      <footer className="oi-footer">
        <span>FORESTOS · OPERATIONS INTELLIGENCE</span>
        <span>{busy ? 'Synchronising...' : 'Operational decision support'}</span>
      </footer>

    </main>
  );
}

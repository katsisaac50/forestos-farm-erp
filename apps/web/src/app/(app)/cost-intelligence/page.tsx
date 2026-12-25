'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { getData, postData } from '@/lib/api';

type Plan = {
  _id: string; budgetCode: string; name: string; periodStart: string; periodEnd: string;
  plantationBlockId?: string; activity: string; budgetUgx: number; plannedOutputQuantity?: number;
  plannedOutputUnit?: string; assumptions?: string; status: string; actualUgx: number;
  varianceUgx: number; variancePercent: number | null; allocationCount: number;
};
type Allocation = {
  _id: string; planId?: string; plantationBlockId?: string; activity: string; category: string;
  amountUgx: number; date: string; sourceModule: string; sourceReference?: string; note?: string;
};
type Block = { _id?: string; blockId: string; areaAcres?: number };
type Dashboard = {
  plans: Plan[]; allocations: Allocation[]; totalBudgetUgx: number; totalPlannedActualUgx: number;
  unassignedAllocationsUgx: number; totalAllocationsUgx: number;
};
type PlanForm = {
  budgetCode: string; name: string; periodStart: string; periodEnd: string; plantationBlockId: string;
  activity: string; budgetUgx: string; plannedOutputQuantity: string; plannedOutputUnit: string;
  assumptions: string; status: string;
};
type AllocationForm = {
  planId: string; plantationBlockId: string; activity: string; category: string; amountUgx: string;
  date: string; sourceModule: string; sourceReference: string; note: string;
};

const today = new Date().toISOString().slice(0, 10);
const money = (value: number | undefined | null) => value == null ? '—' : new Intl.NumberFormat('en-UG', {
  style: 'currency', currency: 'UGX', maximumFractionDigits: 0,
}).format(value);
const blankPlan = (): PlanForm => ({
  budgetCode: '', name: '', periodStart: `${today.slice(0, 8)}01`, periodEnd: today,
  plantationBlockId: '', activity: 'Plantation maintenance', budgetUgx: '',
  plannedOutputQuantity: '', plannedOutputUnit: 'trees', assumptions: '', status: 'draft',
});
const blankAllocation = (): AllocationForm => ({
  planId: '', plantationBlockId: '', activity: 'Plantation maintenance', category: 'maintenance',
  amountUgx: '', date: today, sourceModule: 'manual', sourceReference: '', note: '',
});
const categories = ['labour', 'seedlings', 'site_preparation', 'maintenance', 'harvest', 'transport', 'equipment', 'apiary', 'administration', 'other'];
const sourceModules = ['manual', 'finance', 'workforce', 'nursery', 'regeneration', 'harvest'];
const messageOf = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;
const validNonNegative = (value: string) => value.trim() !== '' && Number.isFinite(Number(value)) && Number(value) >= 0;

export default function CostIntelligence() {
  const [data, setData] = useState<Dashboard>({ plans: [], allocations: [], totalBudgetUgx: 0, totalPlannedActualUgx: 0, unassignedAllocationsUgx: 0, totalAllocationsUgx: 0 });
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [plan, setPlan] = useState<PlanForm>(blankPlan);
  const [allocation, setAllocation] = useState<AllocationForm>(blankAllocation);
  const [openForm, setOpenForm] = useState<'plan' | 'allocation' | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [allocationFilter, setAllocationFilter] = useState('all');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (showLoader = false) => {
    if (showLoader) setLoading(true);
    try {
      const [dashboard, plantationBlocks] = await Promise.all([
        getData<Dashboard>('/cost-intelligence/dashboard'), getData<Block[]>('/plantations'),
      ]);
      setData({
        plans: Array.isArray(dashboard?.plans) ? dashboard.plans : [],
        allocations: Array.isArray(dashboard?.allocations) ? dashboard.allocations : [],
        totalBudgetUgx: Number(dashboard?.totalBudgetUgx ?? 0),
        totalPlannedActualUgx: Number(dashboard?.totalPlannedActualUgx ?? 0),
        unassignedAllocationsUgx: Number(dashboard?.unassignedAllocationsUgx ?? 0),
        totalAllocationsUgx: Number(dashboard?.totalAllocationsUgx ?? 0),
      });
      setBlocks(Array.isArray(plantationBlocks) ? plantationBlocks : []);
      setError('');
    } catch (loadError) {
      setError(messageOf(loadError, 'Could not load cost intelligence. Check your access and connection.'));
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(true); }, [load]);

  const filteredPlans = useMemo(() => {
    const term = search.trim().toLowerCase();
    return data.plans.filter((item) => {
      const matchesText = !term || [item.budgetCode, item.name, item.activity, item.plantationBlockId ?? ''].some((v) => v.toLowerCase().includes(term));
      return matchesText && (statusFilter === 'all' || item.status === statusFilter);
    });
  }, [data.plans, search, statusFilter]);

  const filteredAllocations = useMemo(() => {
    const term = search.trim().toLowerCase();
    return data.allocations.filter((item) => {
      const matchesText = !term || [item.activity, item.category, item.plantationBlockId ?? '', item.sourceModule, item.sourceReference ?? '', item.note ?? ''].some((v) => v.toLowerCase().includes(term));
      const matchesLink = allocationFilter === 'all' || (allocationFilter === 'unassigned' ? !item.planId : Boolean(item.planId));
      return matchesText && matchesLink;
    }).slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50);
  }, [data.allocations, search, allocationFilter]);

  function open(which: 'plan' | 'allocation') { setError(''); setNotice(''); setOpenForm(which); }
  function closeForm() { if (!saving) { setOpenForm(null); setError(''); } }

  async function savePlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setNotice('');
    if (!plan.budgetCode.trim() || !plan.name.trim() || !plan.activity.trim()) return setError('Enter a budget code, plan name and activity.');
    if (!plan.periodStart || !plan.periodEnd || plan.periodEnd < plan.periodStart) return setError('The period end date must be on or after the start date.');
    if (!validNonNegative(plan.budgetUgx)) return setError('Enter a valid budget amount of zero or more.');
    if (plan.plannedOutputQuantity !== '' && !validNonNegative(plan.plannedOutputQuantity)) return setError('Planned output quantity must be zero or more.');
    setSaving(true);
    try {
      await postData('/cost-intelligence/plans', {
        ...plan, budgetCode: plan.budgetCode.trim(), name: plan.name.trim(), activity: plan.activity.trim(),
        budgetUgx: Number(plan.budgetUgx),
        plannedOutputQuantity: plan.plannedOutputQuantity === '' ? undefined : Number(plan.plannedOutputQuantity),
      });
      setPlan(blankPlan()); setOpenForm(null); setNotice('Budget plan saved successfully.'); await load();
    } catch (saveError) { setError(messageOf(saveError, 'Could not save budget plan.')); }
    finally { setSaving(false); }
  }

  async function saveAllocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setNotice('');
    if (!allocation.activity.trim() || !allocation.date) return setError('Enter the activity and transaction date.');
    if (!validNonNegative(allocation.amountUgx)) return setError('Enter a valid cost amount of zero or more.');
    if (allocation.sourceModule !== 'manual' && !allocation.sourceReference.trim()) return setError('A source reference is required when the source is not manual.');
    setSaving(true);
    try {
      await postData('/cost-intelligence/allocations', {
        ...allocation, activity: allocation.activity.trim(), planId: allocation.planId || undefined,
        plantationBlockId: allocation.plantationBlockId || undefined,
        sourceReference: allocation.sourceReference.trim() || undefined, amountUgx: Number(allocation.amountUgx),
      });
      setAllocation(blankAllocation()); setOpenForm(null); setNotice('Cost allocation saved successfully.'); await load();
    } catch (saveError) { setError(messageOf(saveError, 'Could not save cost allocation.')); }
    finally { setSaving(false); }
  }

  const linkedCount = data.allocations.filter((item) => Boolean(item.planId)).length;
  const activePlans = data.plans.filter((item) => item.status === 'active').length;

  return (
    <main className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-slate-500">Farm management / Finance operations</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Farm operations &amp; cost intelligence</h1>
          <p className="mt-1 text-sm text-slate-500">Budget plans, recorded cost allocations and management variance tracking · UGX</p>
        </div>
        <button type="button" className="btn" onClick={() => void load(true)} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh data'}</button>
      </header>

      {(error || notice) && <div role={error ? 'alert' : 'status'} className={`notice ${error ? 'error' : ''}`}>{error || notice}</div>}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Cost overview">
        <div className="card"><p className="text-sm text-slate-500">Total budgeted</p><p className="metric mt-1">{money(data.totalBudgetUgx)}</p><p className="mt-1 text-xs text-slate-500">{data.plans.length} budget plans</p></div>
        <div className="card"><p className="text-sm text-slate-500">Actuals linked to plans</p><p className="metric mt-1">{money(data.totalPlannedActualUgx)}</p><p className="mt-1 text-xs text-slate-500">{linkedCount} linked allocations</p></div>
        <div className="card"><p className="text-sm text-slate-500">All recorded allocations</p><p className="metric mt-1">{money(data.totalAllocationsUgx)}</p><p className="mt-1 text-xs text-slate-500">{data.allocations.length} recorded entries</p></div>
        <div className="card"><p className="text-sm text-slate-500">Unassigned allocations</p><p className="metric mt-1">{money(data.unassignedAllocationsUgx)}</p><p className="mt-1 text-xs text-slate-500">{activePlans} active plans</p></div>
      </section>

      <section className="panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-semibold">Cost management workspace</h2><p className="text-sm text-slate-500">Forms remain closed until you choose an action.</p></div>
          <div className="flex flex-wrap gap-2"><button type="button" className="btn" onClick={() => open('plan')}>+ New budget plan</button><button type="button" className="btn" onClick={() => open('allocation')}>+ Record cost</button></div>
        </div>

        {openForm === 'plan' && <form className="form-grid rounded-lg border p-4" onSubmit={savePlan}>
          <div className="wide flex items-center justify-between gap-3"><div><h3 className="font-semibold">Create budget plan</h3><p className="text-sm text-slate-500">Define the approved spending ceiling and scope.</p></div><button type="button" className="btn btn-secondary" onClick={closeForm} disabled={saving}>Cancel</button></div>
          <label>Budget code<input required value={plan.budgetCode} onChange={(e) => setPlan({ ...plan, budgetCode: e.target.value })} placeholder="BUD-2026-001" /></label>
          <label>Plan name<input required value={plan.name} onChange={(e) => setPlan({ ...plan, name: e.target.value })} placeholder="Quarterly eucalyptus maintenance" /></label>
          <label>Period start<input required type="date" value={plan.periodStart} onChange={(e) => setPlan({ ...plan, periodStart: e.target.value })} /></label>
          <label>Period end<input required type="date" min={plan.periodStart} value={plan.periodEnd} onChange={(e) => setPlan({ ...plan, periodEnd: e.target.value })} /></label>
          <label>Plantation block<select value={plan.plantationBlockId} onChange={(e) => setPlan({ ...plan, plantationBlockId: e.target.value })}><option value="">Whole farm / not assigned</option>{blocks.map((b) => <option key={b._id || b.blockId} value={b.blockId}>{b.blockId}</option>)}</select></label>
          <label>Activity<input required value={plan.activity} onChange={(e) => setPlan({ ...plan, activity: e.target.value })} placeholder="Weeding, pruning, firebreak…" /></label>
          <label>Budget (UGX)<input required min="0" step="1" type="number" value={plan.budgetUgx} onChange={(e) => setPlan({ ...plan, budgetUgx: e.target.value })} /></label>
          <label>Planned output quantity (optional)<input min="0" step="any" type="number" value={plan.plannedOutputQuantity} onChange={(e) => setPlan({ ...plan, plannedOutputQuantity: e.target.value })} /></label>
          <label>Output unit<input value={plan.plannedOutputUnit} onChange={(e) => setPlan({ ...plan, plannedOutputUnit: e.target.value })} placeholder="acres, trees, seedlings" /></label>
          <label>Status<select value={plan.status} onChange={(e) => setPlan({ ...plan, status: e.target.value })}><option value="draft">Draft</option><option value="active">Active</option><option value="closed">Closed</option></select></label>
          <label className="wide">Assumptions / exclusions<textarea value={plan.assumptions} onChange={(e) => setPlan({ ...plan, assumptions: e.target.value })} placeholder="Scope, price assumptions and exclusions…" /></label>
          <div className="wide flex flex-wrap gap-2"><button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save budget plan'}</button><button className="btn btn-secondary" type="button" onClick={closeForm} disabled={saving}>Cancel</button></div>
        </form>}

        {openForm === 'allocation' && <form className="form-grid rounded-lg border p-4" onSubmit={saveAllocation}>
          <div className="wide flex items-center justify-between gap-3"><div><h3 className="font-semibold">Record a cost allocation</h3><p className="text-sm text-slate-500">Record a real cost once and retain its source reference.</p></div><button type="button" className="btn btn-secondary" onClick={closeForm} disabled={saving}>Cancel</button></div>
          <label>Link to budget plan<select value={allocation.planId} onChange={(e) => { const selected = data.plans.find((item) => item._id === e.target.value); setAllocation({ ...allocation, planId: e.target.value, activity: selected?.activity || allocation.activity, plantationBlockId: selected?.plantationBlockId || allocation.plantationBlockId }); }}><option value="">Unassigned / general cost</option>{data.plans.map((item) => <option key={item._id} value={item._id}>{item.budgetCode} · {item.name}</option>)}</select></label>
          <label>Plantation block<select value={allocation.plantationBlockId} onChange={(e) => setAllocation({ ...allocation, plantationBlockId: e.target.value })}><option value="">Whole farm / not assigned</option>{blocks.map((b) => <option key={b._id || b.blockId} value={b.blockId}>{b.blockId}</option>)}</select></label>
          <label>Activity<input required value={allocation.activity} onChange={(e) => setAllocation({ ...allocation, activity: e.target.value })} /></label>
          <label>Category<select value={allocation.category} onChange={(e) => setAllocation({ ...allocation, category: e.target.value })}>{categories.map((item) => <option key={item} value={item}>{item.replaceAll('_', ' ')}</option>)}</select></label>
          <label>Amount (UGX)<input required min="0" step="1" type="number" value={allocation.amountUgx} onChange={(e) => setAllocation({ ...allocation, amountUgx: e.target.value })} /></label>
          <label>Date<input required type="date" value={allocation.date} onChange={(e) => setAllocation({ ...allocation, date: e.target.value })} /></label>
          <label>Source type<select value={allocation.sourceModule} onChange={(e) => setAllocation({ ...allocation, sourceModule: e.target.value })}>{sourceModules.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          <label>Source reference {allocation.sourceModule !== 'manual' ? '(required)' : '(optional)'}<input required={allocation.sourceModule !== 'manual'} value={allocation.sourceReference} onChange={(e) => setAllocation({ ...allocation, sourceReference: e.target.value })} placeholder="Receipt, transaction or record ID" /></label>
          <label className="wide">Notes / proof reference<textarea value={allocation.note} onChange={(e) => setAllocation({ ...allocation, note: e.target.value })} placeholder="Supplier, receipt number, work completed or evidence location…" /></label>
          <div className="wide flex flex-wrap gap-2"><button className="btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save cost allocation'}</button><button className="btn btn-secondary" type="button" onClick={closeForm} disabled={saving}>Cancel</button></div>
        </form>}
      </section>

      <section className="panel space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-semibold">Budget vs recorded cost</h2><p className="text-sm text-slate-500">Plan-level figures are supplied by the cost-intelligence dashboard.</p></div>
          <div className="flex flex-wrap gap-2"><input aria-label="Search cost records" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search code, activity, block…" /><select aria-label="Filter plans by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">All plan statuses</option><option value="draft">Draft</option><option value="active">Active</option><option value="closed">Closed</option></select></div>
        </div>
        <div className="table-wrap"><table><thead><tr><th>Plan</th><th>Period</th><th>Block</th><th>Budget</th><th>Recorded actual</th><th>Remaining / overrun</th><th>Variance %</th><th>Status</th></tr></thead><tbody>
          {filteredPlans.map((item) => <tr key={item._id}><td><strong>{item.budgetCode}</strong><br />{item.name}<br /><span className="muted">{item.activity}</span></td><td>{item.periodStart} – {item.periodEnd}</td><td>{item.plantationBlockId || 'Whole farm'}</td><td>{money(item.budgetUgx)}</td><td>{money(item.actualUgx)}</td><td>{money(item.varianceUgx)} {item.varianceUgx < 0 ? <span className="text-red-600">Over budget</span> : ''}</td><td>{item.variancePercent == null ? '—' : `${item.variancePercent.toFixed(1)}%`}</td><td>{item.status}</td></tr>)}
          {!loading && filteredPlans.length === 0 && <tr><td colSpan={8}>No matching budget plans.</td></tr>}{loading && <tr><td colSpan={8}>Loading budget plans…</td></tr>}
        </tbody></table></div>
      </section>

      <section className="panel space-y-4"><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-semibold">Latest cost allocations</h2><p className="text-sm text-slate-500">Most recent 50 matching entries, newest first.</p></div><select aria-label="Filter allocations by plan assignment" value={allocationFilter} onChange={(e) => setAllocationFilter(e.target.value)}><option value="all">All allocations</option><option value="linked">Linked to a plan</option><option value="unassigned">Unassigned</option></select></div>
        <div className="table-wrap"><table><thead><tr><th>Date</th><th>Activity / category</th><th>Block</th><th>Linked plan</th><th>Amount</th><th>Source</th><th>Notes</th></tr></thead><tbody>
          {filteredAllocations.map((item) => <tr key={item._id}><td>{item.date}</td><td>{item.activity}<br /><span className="muted">{item.category.replaceAll('_', ' ')}</span></td><td>{item.plantationBlockId || '—'}</td><td>{data.plans.find((p) => p._id === item.planId)?.budgetCode || 'Unassigned'}</td><td>{money(item.amountUgx)}</td><td>{item.sourceModule}{item.sourceReference ? ` · ${item.sourceReference}` : ''}</td><td>{item.note || '—'}</td></tr>)}
          {!loading && filteredAllocations.length === 0 && <tr><td colSpan={7}>No matching cost allocations.</td></tr>}{loading && <tr><td colSpan={7}>Loading cost allocations…</td></tr>}
        </tbody></table></div>
      </section>

      <section className="panel"><h2 className="text-lg font-semibold">Cost control and interpretation</h2><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600">
        <li>Remaining / overrun is presented as budget minus linked allocations; a negative figure indicates an overrun.</li>
        <li>Only allocations explicitly linked to a plan contribute to that plan’s recorded actual. Unassigned allocations remain separate.</li>
        <li>Selecting a source module does not import or verify another module’s records. The source reference is a manual traceability field.</li>
        <li>Avoid recording the same transaction in this register more than once. These management allocations do not post to the finance ledger.</li>
        <li>Labour, nursery, regeneration, harvest and finance records remain in their source modules unless explicitly allocated here. This page does not calculate audited profit or cash balance.</li>
      </ul></section>
    </main>
  );
}

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { getData, postData } from '@/lib/api';

type Block = { blockId: string; areaAcres?: number };
type Plan = {
  _id: string;
  planName: string;
  blockId: string;
  method: string;
  plannedStartDate: string;
  targetCompletionDate?: string;
  status: string;
  targetSeedlings?: number;
  nurseryStockAvailable?: number;
  targetAreaAcres?: number;
  speciesOrClone?: string;
  methodRationale?: string;
  fireProtectionPlan?: string;
  grazingProtectionPlan?: string;
  recordedCostsUgx?: number;
  seedlingsShortfall?: number | null;
  latestSurvivalCheck?: {
    checkDate: string;
    sampleSize: number;
    liveCount: number;
    deadOrMissingCount: number;
    survivalPercent: number | null;
    replacementAction?: string;
  } | null;
};
type Cost = {
  _id: string;
  planId: string;
  category: string;
  amountUgx: number;
  date: string;
  description?: string;
};
type Check = {
  _id: string;
  planId: string;
  checkDate: string;
  sampleSize: number;
  liveCount: number;
  deadOrMissingCount: number;
  sampleMethod?: string;
  replacementAction?: string;
  findings?: string;
};

const today = new Date().toISOString().slice(0, 10);
const emptyPlan = () => ({
  planName: '',
  blockId: '',
  method: 'replanting',
  plannedStartDate: today,
  targetCompletionDate: '',
  status: 'draft',
  targetSeedlings: '',
  nurseryStockAvailable: '',
  targetAreaAcres: '',
  spacingOrLayout: '',
  seedlingSource: '',
  speciesOrClone: '',
  methodRationale: '',
  sitePreparationPlan: '',
  fireProtectionPlan: '',
  grazingProtectionPlan: '',
  notes: '',
});
const emptyCost = () => ({
  planId: '',
  category: 'Seedlings',
  amountUgx: '',
  date: today,
  description: '',
  supplierOrReference: '',
});
const emptyCheck = () => ({
  planId: '',
  checkDate: today,
  sampleSize: '',
  liveCount: '',
  deadOrMissingCount: '',
  sampleMethod: '',
  replacementAction: '',
  findings: '',
});
const money = (n: number | undefined) =>
  n == null
    ? '—'
    : new Intl.NumberFormat('en-UG', {
        style: 'currency',
        currency: 'UGX',
        maximumFractionDigits: 0,
      }).format(n);

type OpenForm = 'plan' | 'cost' | 'check' | null;

export default function Regeneration() {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [costs, setCosts] = useState<Cost[]>([]);
  const [checks, setChecks] = useState<Check[]>([]);
  const [pf, setPf] = useState(emptyPlan());
  const [cf, setCf] = useState(emptyCost());
  const [sf, setSf] = useState(emptyCheck());
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<OpenForm>(null);
  const [openForm, setOpenForm] = useState<OpenForm>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [blockData, dashboard, costData, checkData] = await Promise.all([
        getData<Block[]>('/plantations'),
        getData<{ plans: Plan[] }>('/regeneration/dashboard'),
        getData<Cost[]>('/regeneration/costs'),
        getData<Check[]>('/regeneration/survival-checks'),
      ]);
      const nextPlans = dashboard.plans ?? [];
      setBlocks(blockData ?? []);
      setPlans(nextPlans);
      setCosts(costData ?? []);
      setChecks(checkData ?? []);
      setPf((current) => ({
        ...current,
        blockId: current.blockId || blockData?.[0]?.blockId || '',
      }));
      setCf((current) => ({
        ...current,
        planId: current.planId || nextPlans[0]?._id || '',
      }));
      setSf((current) => ({
        ...current,
        planId: current.planId || nextPlans[0]?._id || '',
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load regeneration records.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = useMemo(
    () => ({
      costs: costs.reduce((sum, item) => sum + Number(item.amountUgx || 0), 0),
      checks: checks.length,
      plans: plans.length,
      seedlings: plans.reduce((sum, item) => sum + Number(item.targetSeedlings || 0), 0),
    }),
    [costs, checks, plans],
  );

  const visiblePlans = useMemo(() => {
    const term = query.trim().toLowerCase();
    return plans.filter((plan) => {
      const matchesQuery =
        !term ||
        [plan.planName, plan.blockId, plan.method, plan.speciesOrClone]
          .some((value) => value?.toLowerCase().includes(term));
      const matchesStatus = statusFilter === 'all' || plan.status === statusFilter;
      return matchesQuery && matchesStatus;
    });
  }, [plans, query, statusFilter]);

  function open(which: Exclude<OpenForm, null>) {
    setError('');
    setNotice('');
    setOpenForm((current) => (current === which ? null : which));
  }

  async function savePlan(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setNotice('');
    const targetSeedlings = pf.targetSeedlings === '' ? undefined : Number(pf.targetSeedlings);
    const nurseryStockAvailable = pf.nurseryStockAvailable === '' ? undefined : Number(pf.nurseryStockAvailable);
    const targetAreaAcres = pf.targetAreaAcres === '' ? undefined : Number(pf.targetAreaAcres);
    if (!pf.planName.trim() || !pf.blockId || !pf.plannedStartDate) {
      setError('Enter a plan name, select a block and provide the planned start date.');
      return;
    }
    if (pf.targetCompletionDate && pf.targetCompletionDate < pf.plannedStartDate) {
      setError('Target completion date cannot be earlier than the planned start date.');
      return;
    }
    if ([targetSeedlings, nurseryStockAvailable, targetAreaAcres].some((value) =>
      value !== undefined && (!Number.isFinite(value) || value < 0),
    )) {
      setError('Seedling counts and target area must be valid non-negative numbers.');
      return;
    }
    setSaving('plan');
    try {
      await postData('/regeneration/plans', {
        ...pf,
        targetSeedlings,
        nurseryStockAvailable,
        targetAreaAcres,
      });
      setNotice('Regeneration plan saved successfully.');
      setPf(emptyPlan());
      setOpenForm(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save plan.');
    } finally {
      setSaving(null);
    }
  }

  async function saveCost(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setNotice('');
    const amount = Number(cf.amountUgx);
    if (!cf.planId || !cf.category || !cf.date || cf.amountUgx === '') {
      setError('Select a plan and complete the cost category, amount and date.');
      return;
    }
    if (!Number.isFinite(amount) || amount < 0) {
      setError('Cost amount must be a valid non-negative number.');
      return;
    }
    setSaving('cost');
    try {
      await postData('/regeneration/costs', { ...cf, amountUgx: amount });
      setNotice('Regeneration cost recorded successfully.');
      setCf({ ...emptyCost(), planId: cf.planId });
      setOpenForm(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save cost.');
    } finally {
      setSaving(null);
    }
  }

  async function saveCheck(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setNotice('');
    const sampleSize = Number(sf.sampleSize);
    const liveCount = Number(sf.liveCount);
    const deadOrMissingCount = Number(sf.deadOrMissingCount);
    if (!sf.planId || !sf.checkDate || [sf.sampleSize, sf.liveCount, sf.deadOrMissingCount].some((v) => v === '')) {
      setError('Select a plan and complete the date, sample size, live count and dead/missing count.');
      return;
    }
    if (![sampleSize, liveCount, deadOrMissingCount].every(Number.isFinite) ||
        ![sampleSize, liveCount, deadOrMissingCount].every(Number.isInteger) ||
        sampleSize <= 0 || liveCount < 0 || deadOrMissingCount < 0 ||
        liveCount + deadOrMissingCount !== sampleSize) {
      setError('Use whole-number counts. Sample size must be positive, and live + dead/missing must equal sample size.');
      return;
    }
    setSaving('check');
    try {
      await postData('/regeneration/survival-checks', {
        ...sf,
        sampleSize,
        liveCount,
        deadOrMissingCount,
      });
      setNotice('Survival check recorded successfully.');
      setSf({ ...emptyCheck(), planId: sf.planId });
      setOpenForm(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save survival check.');
    } finally {
      setSaving(null);
    }
  }

  const fieldClass = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100';
  const labelClass = 'block text-sm font-medium text-gray-700';
  const buttonClass = 'inline-flex items-center justify-center rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50';
  const secondaryClass = 'inline-flex items-center justify-center rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50';
  const panelClass = 'rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-5';

  return (
    <main className="mx-auto max-w-7xl space-y-5">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">Plantation operations</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-gray-900">Replanting &amp; forest regeneration</h1>
          <p className="mt-1 max-w-3xl text-sm text-gray-600">
            Connect each harvest cycle to the next establishment and survival-monitoring cycle.
          </p>
        </div>
        <button type="button" className={secondaryClass} onClick={() => void load()} disabled={loading || saving !== null}>
          {loading ? 'Refreshing…' : 'Refresh records'}
        </button>
      </header>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className={panelClass}><p className="text-xs font-medium text-gray-500">Regeneration plans</p><p className="mt-1 text-2xl font-bold text-gray-900">{loading ? '—' : totals.plans}</p></div>
        <div className={panelClass}><p className="text-xs font-medium text-gray-500">Target seedlings</p><p className="mt-1 text-2xl font-bold text-gray-900">{loading ? '—' : totals.seedlings.toLocaleString('en-UG')}</p></div>
        <div className={panelClass}><p className="text-xs font-medium text-gray-500">Recorded regeneration costs</p><p className="mt-1 text-xl font-bold text-gray-900">{loading ? '—' : money(totals.costs)}</p></div>
        <div className={panelClass}><p className="text-xs font-medium text-gray-500">Survival checks</p><p className="mt-1 text-2xl font-bold text-gray-900">{loading ? '—' : totals.checks}</p></div>
      </section>

      <section className={panelClass}>
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div><h2 className="text-base font-bold text-gray-900">Regeneration workspace</h2><p className="mt-1 text-sm text-gray-500">Forms stay closed until you choose an action.</p></div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={openForm === 'plan' ? secondaryClass : buttonClass} onClick={() => open('plan')} disabled={saving !== null || blocks.length === 0} aria-expanded={openForm === 'plan'}>
              {openForm === 'plan' ? 'Close plan form' : '+ New plan'}
            </button>
            <button type="button" className={openForm === 'cost' ? secondaryClass : buttonClass} onClick={() => open('cost')} disabled={saving !== null || plans.length === 0} aria-expanded={openForm === 'cost'}>
              {openForm === 'cost' ? 'Close cost form' : '+ Record cost'}
            </button>
            <button type="button" className={openForm === 'check' ? secondaryClass : buttonClass} onClick={() => open('check')} disabled={saving !== null || plans.length === 0} aria-expanded={openForm === 'check'}>
              {openForm === 'check' ? 'Close check form' : '+ Survival check'}
            </button>
          </div>
        </div>

        {openForm === 'plan' && (
          <form onSubmit={savePlan} className="mt-5 space-y-4 rounded-lg border border-emerald-100 bg-emerald-50/40 p-4">
            <div><h3 className="font-semibold text-gray-900">Create regeneration plan</h3><p className="text-xs text-gray-500">Define the block, method, establishment targets and protection activities.</p></div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className={labelClass}>Plan name<input className={fieldClass} value={pf.planName} onChange={(e) => setPf({ ...pf, planName: e.target.value })} required /></label>
              <label className={labelClass}>Plantation block<select className={fieldClass} value={pf.blockId} onChange={(e) => setPf({ ...pf, blockId: e.target.value })} required><option value="">Select block</option>{blocks.map((b) => <option key={b.blockId} value={b.blockId}>{b.blockId} ({b.areaAcres ?? '—'} acres)</option>)}</select></label>
              <label className={labelClass}>Regeneration method<select className={fieldClass} value={pf.method} onChange={(e) => setPf({ ...pf, method: e.target.value })}>{['replanting', 'coppice_regrowth', 'mixed_review', 'restoration', 'other'].map((v) => <option key={v} value={v}>{v.replaceAll('_', ' ')}</option>)}</select></label>
              <label className={labelClass}>Planned start date<input className={fieldClass} type="date" value={pf.plannedStartDate} onChange={(e) => setPf({ ...pf, plannedStartDate: e.target.value })} required /></label>
              <label className={labelClass}>Target completion date<input className={fieldClass} type="date" min={pf.plannedStartDate} value={pf.targetCompletionDate} onChange={(e) => setPf({ ...pf, targetCompletionDate: e.target.value })} /></label>
              <label className={labelClass}>Initial status<select className={fieldClass} value={pf.status} onChange={(e) => setPf({ ...pf, status: e.target.value })}>{['draft', 'approved_internally', 'in_progress', 'monitoring', 'completed', 'deferred', 'cancelled'].map((v) => <option key={v} value={v}>{v.replaceAll('_', ' ')}</option>)}</select></label>
              <label className={labelClass}>Target seedlings<input className={fieldClass} type="number" min="0" step="1" value={pf.targetSeedlings} onChange={(e) => setPf({ ...pf, targetSeedlings: e.target.value })} /></label>
              <label className={labelClass}>Nursery stock available<input className={fieldClass} type="number" min="0" step="1" value={pf.nurseryStockAvailable} onChange={(e) => setPf({ ...pf, nurseryStockAvailable: e.target.value })} /></label>
              <label className={labelClass}>Target area (acres)<input className={fieldClass} type="number" min="0" step="any" value={pf.targetAreaAcres} onChange={(e) => setPf({ ...pf, targetAreaAcres: e.target.value })} /></label>
              <label className={labelClass}>Spacing / layout<input className={fieldClass} value={pf.spacingOrLayout} onChange={(e) => setPf({ ...pf, spacingOrLayout: e.target.value })} placeholder="e.g. 2 m × 2 m" /></label>
              <label className={labelClass}>Seedling source<input className={fieldClass} value={pf.seedlingSource} onChange={(e) => setPf({ ...pf, seedlingSource: e.target.value })} /></label>
              <label className={labelClass}>Species / clone<input className={fieldClass} value={pf.speciesOrClone} onChange={(e) => setPf({ ...pf, speciesOrClone: e.target.value })} /></label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={labelClass}>Method rationale<textarea className={fieldClass} rows={2} value={pf.methodRationale} onChange={(e) => setPf({ ...pf, methodRationale: e.target.value })} /></label>
              <label className={labelClass}>Site preparation plan<textarea className={fieldClass} rows={2} value={pf.sitePreparationPlan} onChange={(e) => setPf({ ...pf, sitePreparationPlan: e.target.value })} /></label>
              <label className={labelClass}>Fire protection plan<textarea className={fieldClass} rows={2} value={pf.fireProtectionPlan} onChange={(e) => setPf({ ...pf, fireProtectionPlan: e.target.value })} /></label>
              <label className={labelClass}>Grazing protection plan<textarea className={fieldClass} rows={2} value={pf.grazingProtectionPlan} onChange={(e) => setPf({ ...pf, grazingProtectionPlan: e.target.value })} /></label>
              <label className={`${labelClass} sm:col-span-2`}>Additional notes<textarea className={fieldClass} rows={2} value={pf.notes} onChange={(e) => setPf({ ...pf, notes: e.target.value })} /></label>
            </div>
            <div className="flex justify-end gap-2"><button type="button" className={secondaryClass} onClick={() => setOpenForm(null)} disabled={saving !== null}>Cancel</button><button className={buttonClass} disabled={saving !== null}>{saving === 'plan' ? 'Saving…' : 'Save regeneration plan'}</button></div>
          </form>
        )}

        {openForm === 'cost' && (
          <form onSubmit={saveCost} className="mt-5 space-y-4 rounded-lg border border-emerald-100 bg-emerald-50/40 p-4">
            <div><h3 className="font-semibold text-gray-900">Record regeneration cost</h3><p className="text-xs text-gray-500">Capture a cost against an existing plan.</p></div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className={labelClass}>Regeneration plan<select className={fieldClass} value={cf.planId} onChange={(e) => setCf({ ...cf, planId: e.target.value })} required><option value="">Select plan</option>{plans.map((p) => <option key={p._id} value={p._id}>{p.planName} · {p.blockId}</option>)}</select></label>
              <label className={labelClass}>Cost category<select className={fieldClass} value={cf.category} onChange={(e) => setCf({ ...cf, category: e.target.value })}>{['Seedlings', 'Site preparation', 'Planting labour', 'Weeding', 'Firebreaks', 'Grazing protection', 'Replacement planting', 'Water', 'Transport', 'Other'].map((v) => <option key={v}>{v}</option>)}</select></label>
              <label className={labelClass}>Amount (UGX)<input className={fieldClass} type="number" min="0" step="any" value={cf.amountUgx} onChange={(e) => setCf({ ...cf, amountUgx: e.target.value })} required /></label>
              <label className={labelClass}>Cost date<input className={fieldClass} type="date" value={cf.date} onChange={(e) => setCf({ ...cf, date: e.target.value })} required /></label>
              <label className={labelClass}>Supplier / reference<input className={fieldClass} value={cf.supplierOrReference} onChange={(e) => setCf({ ...cf, supplierOrReference: e.target.value })} /></label>
              <label className={labelClass}>Description<input className={fieldClass} value={cf.description} onChange={(e) => setCf({ ...cf, description: e.target.value })} /></label>
            </div>
            <p className="text-xs text-gray-500">Planning costs are separate from finance ledger entries. Reconcile actual payments separately.</p>
            <div className="flex justify-end gap-2"><button type="button" className={secondaryClass} onClick={() => setOpenForm(null)} disabled={saving !== null}>Cancel</button><button className={buttonClass} disabled={saving !== null}>{saving === 'cost' ? 'Saving…' : 'Save cost'}</button></div>
          </form>
        )}

        {openForm === 'check' && (
          <form onSubmit={saveCheck} className="mt-5 space-y-4 rounded-lg border border-emerald-100 bg-emerald-50/40 p-4">
            <div><h3 className="font-semibold text-gray-900">Record a survival check</h3><p className="text-xs text-gray-500">Use a documented, repeatable sampling method. Counts must reconcile.</p></div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className={labelClass}>Regeneration plan<select className={fieldClass} value={sf.planId} onChange={(e) => setSf({ ...sf, planId: e.target.value })} required><option value="">Select plan</option>{plans.map((p) => <option key={p._id} value={p._id}>{p.planName} · {p.blockId}</option>)}</select></label>
              <label className={labelClass}>Check date<input className={fieldClass} type="date" value={sf.checkDate} onChange={(e) => setSf({ ...sf, checkDate: e.target.value })} required /></label>
              <label className={labelClass}>Sample size<input className={fieldClass} type="number" min="1" step="1" value={sf.sampleSize} onChange={(e) => setSf({ ...sf, sampleSize: e.target.value })} required /></label>
              <label className={labelClass}>Live count<input className={fieldClass} type="number" min="0" step="1" value={sf.liveCount} onChange={(e) => setSf({ ...sf, liveCount: e.target.value })} required /></label>
              <label className={labelClass}>Dead / missing count<input className={fieldClass} type="number" min="0" step="1" value={sf.deadOrMissingCount} onChange={(e) => setSf({ ...sf, deadOrMissingCount: e.target.value })} required /></label>
              <label className={labelClass}>Sampling method<input className={fieldClass} value={sf.sampleMethod} onChange={(e) => setSf({ ...sf, sampleMethod: e.target.value })} placeholder="e.g. fixed plots / systematic" /></label>
              <label className={`${labelClass} lg:col-span-3`}>Replacement action<textarea className={fieldClass} rows={2} value={sf.replacementAction} onChange={(e) => setSf({ ...sf, replacementAction: e.target.value })} /></label>
              <label className={`${labelClass} lg:col-span-3`}>Findings<textarea className={fieldClass} rows={2} value={sf.findings} onChange={(e) => setSf({ ...sf, findings: e.target.value })} /></label>
            </div>
            <div className="flex justify-end gap-2"><button type="button" className={secondaryClass} onClick={() => setOpenForm(null)} disabled={saving !== null}>Cancel</button><button className={buttonClass} disabled={saving !== null}>{saving === 'check' ? 'Saving…' : 'Save survival check'}</button></div>
          </form>
        )}
      </section>

      <section className={panelClass}>
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div><h2 className="text-base font-bold text-gray-900">Regeneration register</h2><p className="text-xs text-gray-500">{visiblePlans.length} of {plans.length} plans</p></div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input aria-label="Search regeneration plans" className={fieldClass} placeholder="Search plan, block, method…" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select aria-label="Filter by status" className={fieldClass} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">All statuses</option>{['draft', 'approved_internally', 'in_progress', 'monitoring', 'completed', 'deferred', 'cancelled'].map((v) => <option key={v} value={v}>{v.replaceAll('_', ' ')}</option>)}</select>
          </div>
        </div>
        {loading ? <p className="py-8 text-center text-sm text-gray-500">Loading regeneration records…</p> :
          visiblePlans.length === 0 ? <p className="py-8 text-center text-sm text-gray-500">{plans.length ? 'No plans match these filters.' : 'No regeneration plans recorded yet. Use “New plan” to create the first one.'}</p> :
          <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[980px] text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500"><tr><th className="p-3">Plan</th><th className="p-3">Block</th><th className="p-3">Method</th><th className="p-3">Start</th><th className="p-3">Status</th><th className="p-3 text-right">Target seedlings</th><th className="p-3 text-right">Stock gap</th><th className="p-3">Latest sampled survival</th><th className="p-3 text-right">Recorded costs</th></tr></thead>
            <tbody>{visiblePlans.map((plan) => <tr key={plan._id} className="border-t border-gray-100 hover:bg-gray-50/70">
              <td className="p-3 font-medium text-gray-900">{plan.planName}</td><td className="p-3">{plan.blockId}</td><td className="p-3">{plan.method.replaceAll('_', ' ')}</td><td className="p-3 whitespace-nowrap">{plan.plannedStartDate}</td><td className="p-3"><span className="rounded-full bg-gray-100 px-2 py-1 text-xs">{plan.status.replaceAll('_', ' ')}</span></td><td className="p-3 text-right">{plan.targetSeedlings?.toLocaleString('en-UG') ?? '—'}</td><td className="p-3 text-right">{plan.seedlingsShortfall?.toLocaleString('en-UG') ?? '—'}</td><td className="p-3">{plan.latestSurvivalCheck ? `${plan.latestSurvivalCheck.survivalPercent?.toFixed(1) ?? '—'}% (${plan.latestSurvivalCheck.liveCount}/${plan.latestSurvivalCheck.sampleSize})` : 'No check'}</td><td className="p-3 text-right whitespace-nowrap">{money(plan.recordedCostsUgx)}</td>
            </tr>)}</tbody>
          </table></div>}
      </section>

      <section className={panelClass}>
        <h2 className="text-base font-bold text-gray-900">Survival check history</h2>
        {loading ? <p className="py-6 text-center text-sm text-gray-500">Loading survival history…</p> :
          checks.length === 0 ? <p className="py-6 text-center text-sm text-gray-500">No survival checks recorded yet.</p> :
          <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500"><tr><th className="p-3">Date</th><th className="p-3">Plan</th><th className="p-3 text-right">Sample</th><th className="p-3 text-right">Live</th><th className="p-3 text-right">Dead / missing</th><th className="p-3 text-right">Sampled survival</th><th className="p-3">Replacement action</th><th className="p-3">Findings</th></tr></thead>
            <tbody>{checks.map((check) => <tr key={check._id} className="border-t border-gray-100"><td className="p-3 whitespace-nowrap">{check.checkDate}</td><td className="p-3">{plans.find((p) => p._id === check.planId)?.planName || check.planId}</td><td className="p-3 text-right">{check.sampleSize}</td><td className="p-3 text-right">{check.liveCount}</td><td className="p-3 text-right">{check.deadOrMissingCount}</td><td className="p-3 text-right">{check.sampleSize ? `${(check.liveCount / check.sampleSize * 100).toFixed(1)}%` : '—'}</td><td className="p-3">{check.replacementAction || '—'}</td><td className="p-3">{check.findings || '—'}</td></tr>)}</tbody>
          </table></div>}
      </section>

      <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
        <h2 className="text-sm font-bold text-amber-950">Field discipline</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-900">
          <li>Inspect site condition, drainage, soil, competing vegetation and fire exposure before selecting the regeneration method.</li>
          <li>Confirm seedling or coppice suitability with local forestry expertise; do not assume one method is right for every block.</li>
          <li>Record the sampling method and repeat checks at comparable intervals and locations.</li>
          <li>Plan firebreaks, access, grazing control, weeding and replacement planting as appropriate to the site.</li>
          <li>Sampled survival is not a whole-block census or a guarantee of future yield.</li>
        </ul>
      </section>
    </main>
  );
}

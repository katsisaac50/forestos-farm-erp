'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  CSSProperties,
  FormEvent,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { getData, postData } from '@/lib/api';

type Block = { blockId: string; areaAcres?: number };
type Plan = {
  _id: string;
  planName: string;
  blockId: string;
  proposedStartDate: string;
  proposedEndDate?: string;
  status: string;
  readinessStatus: string;
  readinessNotes?: string;
  expectedVolume?: number;
  volumeUnit?: string;
  volumeSource?: string;
  productSpecification?: string;
  replantingPlan?: string;
  notes?: string;
};
type Quote = {
  _id: string;
  buyerName: string;
  productSpecification: string;
  unit: string;
  pricePerUnit: number;
  quoteDate: string;
  expiryDate?: string;
  transportIncluded?: boolean;
  paymentTerms?: string;
  sourceNotes?: string;
};
type Cost = {
  _id: string;
  planId: string;
  category: string;
  amountUgx: number;
  date: string;
  description?: string;
};
type Scenario = {
  grossProceedsUgx: number | null;
  plannedCostsUgx: number;
  estimatedMarginUgx: number | null;
  compatibleUnits: boolean;
  assumptions: string[];
  plan: { planName: string; blockId: string };
  quote?: { buyerName: string; unit: string; pricePerUnit: number } | null;
};

const today = () => {
  const d = new Date();
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
};
const emptyPlan = () => ({
  planName: '',
  blockId: '',
  proposedStartDate: today(),
  proposedEndDate: '',
  status: 'draft',
  readinessStatus: 'not_assessed',
  readinessNotes: '',
  assessmentDate: today(),
  assessor: '',
  expectedVolume: '',
  volumeUnit: 'm3',
  volumeSource: '',
  productSpecification: '',
  replantingPlan: '',
  notes: '',
});
const emptyQuote = () => ({
  buyerName: '',
  contactName: '',
  contactDetails: '',
  productSpecification: '',
  unit: 'm3',
  pricePerUnit: '',
  quoteDate: today(),
  expiryDate: '',
  transportIncluded: false,
  paymentTerms: '',
  sourceNotes: '',
});
const emptyCost = () => ({
  planId: '',
  category: 'Labour',
  amountUgx: '',
  date: today(),
  description: '',
  quoteOrReceiptReference: '',
});
const money = (value: number | null | undefined) =>
  value == null || !Number.isFinite(Number(value))
    ? 'Not calculated'
    : new Intl.NumberFormat('en-UG', {
        style: 'currency',
        currency: 'UGX',
        maximumFractionDigits: 0,
      }).format(Number(value));

const inputStyle: CSSProperties = {
  display: 'block',
  width: '100%',
  minWidth: 0,
  marginTop: 6,
  padding: '10px 11px',
  border: '1px solid #d8e1da',
  borderRadius: 8,
  background: '#fff',
  color: '#20372a',
  font: 'inherit',
  fontSize: 13,
};
const labelStyle: CSSProperties = {
  display: 'block',
  minWidth: 0,
  color: '#52665a',
  fontSize: 12,
  fontWeight: 650,
};
const panelStyle: CSSProperties = {
  padding: 20,
  marginBottom: 18,
  border: '1px solid #e0e8e2',
  borderRadius: 13,
  background: '#fff',
  boxShadow: '0 3px 12px rgba(27, 55, 37, .035)',
};
const gridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
  gap: 14,
};
const buttonStyle: CSSProperties = {
  minHeight: 39,
  padding: '9px 15px',
  borderWidth: 1,
  borderStyle: 'solid',
  borderColor: '#245b3a',
  borderRadius: 8,
  background: '#245b3a',
  color: '#fff',
  fontSize: 12,
  fontWeight: 700,
  cursor: 'pointer',
};
const secondaryButtonStyle: CSSProperties = {
  minHeight: 39,
  padding: '9px 15px',
  borderWidth: 1,
  borderStyle: 'solid',
  borderColor: '#d4dfd6',
  borderRadius: 8,
  background: '#fff',
  color: '#345442',
  fontSize: 12,
  fontWeight: 700,
  cursor: 'pointer',
};

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label style={labelStyle}>
      {label}
      {children}
      {hint ? (
        <span style={{ display: 'block', marginTop: 5, color: '#829087', fontSize: 11, fontWeight: 400 }}>
          {hint}
        </span>
      ) : null}
    </label>
  );
}

function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} style={{ ...inputStyle, ...props.style }} />;
}
function SelectInput(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} style={{ ...inputStyle, ...props.style }} />;
}
function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      rows={3}
      style={{ ...inputStyle, resize: 'vertical', ...props.style }}
    />
  );
}

export default function HarvestPlanning() {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [costs, setCosts] = useState<Cost[]>([]);
  const [pf, setPf] = useState(emptyPlan);
  const [qf, setQf] = useState(emptyQuote);
  const [cf, setCf] = useState(emptyCost);
  const [openForm, setOpenForm] = useState<'plan' | 'quote' | 'cost' | null>(null);
  const [selectedPlan, setSelectedPlan] = useState('');
  const [selectedQuote, setSelectedQuote] = useState('');
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<'plan' | 'quote' | 'cost' | 'scenario' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const load = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    setError('');
    try {
      const [blockRows, planRows, quoteRows, costRows] = await Promise.all([
        getData<Block[]>('/plantations'),
        getData<Plan[]>('/harvest/plans'),
        getData<Quote[]>('/harvest/quotes'),
        getData<Cost[]>('/harvest/costs'),
      ]);
      setBlocks(Array.isArray(blockRows) ? blockRows : []);
      setPlans(Array.isArray(planRows) ? planRows : []);
      setQuotes(Array.isArray(quoteRows) ? quoteRows : []);
      setCosts(Array.isArray(costRows) ? costRows : []);
      setLastUpdated(new Date());
      setSelectedPlan((current) =>
        current && planRows.some((p) => p._id === current) ? current : planRows[0]?._id || '',
      );
      setCf((current) => ({
        ...current,
        planId:
          current.planId && planRows.some((p) => p._id === current.planId)
            ? current.planId
            : planRows[0]?._id || '',
      }));
      setPf((current) => ({
        ...current,
        blockId:
          current.blockId && blockRows.some((b) => b.blockId === current.blockId)
            ? current.blockId
            : blockRows[0]?.blockId || '',
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load harvest records. Check your access and try again.');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = plans.find((p) => p._id === selectedPlan);
  const planCosts = useMemo(
    () =>
      costs
        .filter((c) => c.planId === selectedPlan)
        .reduce((sum, item) => sum + Number(item.amountUgx || 0), 0),
    [costs, selectedPlan],
  );
  const totalPlanningCosts = useMemo(
    () => costs.reduce((sum, item) => sum + Number(item.amountUgx || 0), 0),
    [costs],
  );
  const activeQuotes = useMemo(
    () => quotes.filter((q) => !q.expiryDate || q.expiryDate >= today()),
    [quotes],
  );
  const filteredPlans = useMemo(() => {
    const term = search.trim().toLowerCase();
    return plans.filter((p) => {
      const matchesSearch =
        !term ||
        [p.planName, p.blockId, p.status, p.readinessStatus].some((v) =>
          String(v || '').toLowerCase().includes(term),
        );
      return matchesSearch && (statusFilter === 'all' || p.status === statusFilter);
    });
  }, [plans, search, statusFilter]);

  async function savePlan(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!pf.planName.trim() || !pf.blockId || !pf.proposedStartDate) {
      setError('Enter a plan name, select a plantation block and provide a proposed start date.');
      return;
    }
    if (pf.proposedEndDate && pf.proposedEndDate < pf.proposedStartDate) {
      setError('The proposed end date cannot be earlier than the start date.');
      return;
    }
    if (pf.expectedVolume !== '' && (!Number.isFinite(Number(pf.expectedVolume)) || Number(pf.expectedVolume) <= 0)) {
      setError('Expected volume must be a positive number. Leave it blank if it has not been measured.');
      return;
    }
    if (pf.expectedVolume !== '' && !pf.volumeSource.trim()) {
      setError('Enter the measurement/source method when providing an expected volume.');
      return;
    }
    setSaving('plan');
    try {
      const body: Record<string, unknown> = { ...pf };
      if (pf.expectedVolume === '') delete body.expectedVolume;
      else body.expectedVolume = Number(pf.expectedVolume);
      await postData('/harvest/plans', body);
      setNotice('Harvest plan saved successfully.');
      setOpenForm(null);
      setPf({ ...emptyPlan(), blockId: blocks[0]?.blockId || '' });
      await load(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the harvest plan.');
    } finally {
      setSaving(null);
    }
  }

  async function saveQuote(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!qf.buyerName.trim() || !qf.productSpecification.trim() || !qf.quoteDate) {
      setError('Enter the buyer, product specification and quote date.');
      return;
    }
    if (!Number.isFinite(Number(qf.pricePerUnit)) || Number(qf.pricePerUnit) <= 0) {
      setError('Price per unit must be greater than zero.');
      return;
    }
    if (qf.expiryDate && qf.expiryDate < qf.quoteDate) {
      setError('The quote expiry date cannot be earlier than its quote date.');
      return;
    }
    setSaving('quote');
    try {
      await postData('/harvest/quotes', { ...qf, pricePerUnit: Number(qf.pricePerUnit) });
      setNotice('Buyer quote saved successfully.');
      setOpenForm(null);
      setQf(emptyQuote());
      await load(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the buyer quote.');
    } finally {
      setSaving(null);
    }
  }

  async function saveCost(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!cf.planId || !cf.category || !cf.date) {
      setError('Select a harvest plan, cost category and date.');
      return;
    }
    if (!Number.isFinite(Number(cf.amountUgx)) || Number(cf.amountUgx) < 0 || cf.amountUgx === '') {
      setError('Enter a valid non-negative cost amount in UGX.');
      return;
    }
    setSaving('cost');
    try {
      await postData('/harvest/costs', { ...cf, amountUgx: Number(cf.amountUgx) });
      setNotice('Planning cost saved successfully.');
      setOpenForm(null);
      setCf({ ...emptyCost(), planId: selectedPlan || plans[0]?._id || '' });
      await load(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the planning cost.');
    } finally {
      setSaving(null);
    }
  }

  async function runScenario() {
    setError('');
    setNotice('');
    setScenario(null);
    if (!selectedPlan) {
      setError('Create or select a harvest plan before calculating a scenario.');
      return;
    }
    setSaving('scenario');
    try {
      const result = await getData<Scenario>(
        `/harvest/scenario/${encodeURIComponent(selectedPlan)}${
          selectedQuote ? `?quoteId=${encodeURIComponent(selectedQuote)}` : ''
        }`,
      );
      setScenario(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not calculate the scenario.');
    } finally {
      setSaving(null);
    }
  }

  const expiredQuoteCount = quotes.filter((q) => q.expiryDate && q.expiryDate < today()).length;
  const noBlocks = !loading && blocks.length === 0;
  const noPlans = !loading && plans.length === 0;
  const quoteIsExpired = (q: Quote) => Boolean(q.expiryDate && q.expiryDate < today());

  return (
    <main style={{ maxWidth: 1440, margin: '0 auto', padding: '8px 0 34px', color: '#20372a' }}>
      <style>{`
        .hp-table-wrap { width:100%; overflow-x:auto; }
        .hp-table { width:100%; border-collapse:collapse; min-width:760px; font-size:12px; }
        .hp-table th { padding:11px 12px; text-align:left; color:#718176; font-size:10px; text-transform:uppercase; letter-spacing:.55px; border-bottom:1px solid #e5ece6; white-space:nowrap; }
        .hp-table td { padding:12px; border-bottom:1px solid #edf1ed; color:#3e5145; vertical-align:top; }
        .hp-table tbody tr:hover { background:#f8fbf8; }
        .hp-pill { display:inline-flex; padding:4px 8px; border-radius:999px; background:#edf4ee; color:#3e684b; font-size:10px; font-weight:750; white-space:nowrap; }
        .hp-pill.warn { background:#fff4df; color:#8a611b; }
        .hp-pill.muted { background:#f0f2f0; color:#69766d; }
        .hp-metric { padding:16px; border:1px solid #e0e8e2; border-radius:12px; background:#fff; }
        .hp-metric span { display:block; color:#718176; font-size:11px; }
        .hp-metric strong { display:block; margin-top:7px; color:#244d34; font-size:23px; letter-spacing:-.6px; }
        .hp-section-title { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; margin-bottom:15px; }
        .hp-section-title h2 { margin:0; color:#203d2b; font-size:17px; }
        .hp-section-title p { margin:5px 0 0; color:#7a897f; font-size:11px; line-height:1.55; }
        .hp-alert { margin:0 0 15px; padding:12px 14px; border:1px solid #f0d7a4; border-radius:9px; background:#fffaf0; color:#79531b; font-size:12px; line-height:1.6; }
        .hp-alert.error { border-color:#f0caca; background:#fff6f6; color:#9b3434; }
        .hp-alert.success { border-color:#d6e8d9; background:#f4faf5; color:#315d3b; }
        .hp-muted { color:#7b8980; font-size:11px; line-height:1.6; }
        .hp-form-shell { margin-top:15px; padding:17px; border:1px solid #e3ebe4; border-radius:11px; background:#fbfdfb; }
        .hp-actions { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
        @media (max-width:640px) { .hp-header { flex-direction:column; } .hp-metrics { grid-template-columns:repeat(2,minmax(0,1fr)) !important; } }
      `}</style>

      <header className="hp-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 20, margin: '4px 0 22px' }}>
        <div>
          <span style={{ color: '#63846e', fontSize: 10, fontWeight: 800, letterSpacing: 1.4 }}>FORESTOS · OPERATIONS</span>
          <h1 style={{ margin: '7px 0 8px', color: '#203d2b', fontSize: 'clamp(25px, 3vw, 35px)', lineHeight: 1.15, letterSpacing: '-.8px' }}>
            Harvest planning & timber economics
          </h1>
          <p style={{ margin: 0, color: '#718176', fontSize: 13 }}>
            Review records first. Open a focused form only when you need to create a plan, quote or cost, then close it when finished.
          </p>
          <p className="hp-muted" style={{ margin: '11px 0 0' }}>
            {lastUpdated ? `Records refreshed ${lastUpdated.toLocaleTimeString()}` : 'Loading harvest records'}
          </p>
        </div>
        <button type="button" style={secondaryButtonStyle} onClick={() => void load()} disabled={loading || saving !== null}>
          {loading ? 'Refreshing…' : '↻ Refresh data'}
        </button>
      </header>

      {error ? <div className="hp-alert error" role="alert">{error}</div> : null}
      {notice ? <div className="hp-alert success" role="status">{notice}</div> : null}
      {noBlocks ? (
        <div className="hp-alert">
          No plantation blocks were returned. Register or synchronize plantation blocks before creating a harvest plan.
        </div>
      ) : null}

      <section className="hp-metrics" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 12, marginBottom: 20 }}>
        <div className="hp-metric"><span>Registered plans</span><strong>{loading ? '—' : plans.length}</strong></div>
        <div className="hp-metric"><span>Buyer quotes</span><strong>{loading ? '—' : quotes.length}</strong></div>
        <div className="hp-metric"><span>Current quotes</span><strong>{loading ? '—' : activeQuotes.length}</strong></div>
        <div className="hp-metric"><span>Planning costs recorded</span><strong style={{ fontSize: 19 }}>{loading ? '—' : money(totalPlanningCosts)}</strong></div>
      </section>

      <section style={panelStyle}>
        <div className="hp-section-title">
          <div>
            <h2>1. Create harvest plan</h2>
            <p>Define the block, intended dates, readiness assessment and measured volume where available.</p>
          </div>
          <div className="hp-actions">
            <span className="hp-pill">Planning</span>
            <button
              type="button"
              style={openForm === 'plan' ? secondaryButtonStyle : buttonStyle}
              onClick={() => { setError(''); setNotice(''); setOpenForm(openForm === 'plan' ? null : 'plan'); }}
              disabled={saving !== null || !blocks.length}
              aria-expanded={openForm === 'plan'}
            >
              {openForm === 'plan' ? 'Close form' : '+ New harvest plan'}
            </button>
          </div>
        </div>
        {openForm === 'plan' ? <div className="hp-form-shell"><form onSubmit={savePlan}>
          <div style={gridStyle}>
            <Field label="Plan name *"><TextInput value={pf.planName} onChange={(e) => setPf({ ...pf, planName: e.target.value })} required placeholder="e.g. Masulita Block A thinning" /></Field>
            <Field label="Plantation block *"><SelectInput value={pf.blockId} onChange={(e) => setPf({ ...pf, blockId: e.target.value })} required disabled={!blocks.length}><option value="">Select a block</option>{blocks.map((b) => <option key={b.blockId} value={b.blockId}>{b.blockId} · {b.areaAcres ?? 'Area n/a'} acres</option>)}</SelectInput></Field>
            <Field label="Proposed start date *"><TextInput type="date" value={pf.proposedStartDate} onChange={(e) => setPf({ ...pf, proposedStartDate: e.target.value })} required /></Field>
            <Field label="Proposed end date"><TextInput type="date" value={pf.proposedEndDate} min={pf.proposedStartDate} onChange={(e) => setPf({ ...pf, proposedEndDate: e.target.value })} /></Field>
            <Field label="Plan status"><SelectInput value={pf.status} onChange={(e) => setPf({ ...pf, status: e.target.value })}>{['draft','assessment','ready_for_review','approved','in_progress','completed','deferred','cancelled'].map((v) => <option key={v} value={v}>{v.replaceAll('_', ' ')}</option>)}</SelectInput></Field>
            <Field label="Internal readiness assessment"><SelectInput value={pf.readinessStatus} onChange={(e) => setPf({ ...pf, readinessStatus: e.target.value })}>{['not_assessed','not_ready','needs_review','ready_subject_to_approval'].map((v) => <option key={v} value={v}>{v.replaceAll('_', ' ')}</option>)}</SelectInput></Field>
            <Field label="Assessment date"><TextInput type="date" value={pf.assessmentDate} onChange={(e) => setPf({ ...pf, assessmentDate: e.target.value })} /></Field>
            <Field label="Assessor"><TextInput value={pf.assessor} onChange={(e) => setPf({ ...pf, assessor: e.target.value })} placeholder="Name / role" /></Field>
            <Field label="Expected measured volume" hint="Optional. Do not estimate from height or DBH alone."><TextInput type="number" min="0" step="any" value={pf.expectedVolume} onChange={(e) => setPf({ ...pf, expectedVolume: e.target.value })} placeholder="Leave blank if unknown" /></Field>
            <Field label="Volume unit"><SelectInput value={pf.volumeUnit} onChange={(e) => setPf({ ...pf, volumeUnit: e.target.value })}>{['m3','tonne','piece','cord','other'].map((v) => <option key={v}>{v}</option>)}</SelectInput></Field>
            <Field label="Product specification"><TextInput value={pf.productSpecification} onChange={(e) => setPf({ ...pf, productSpecification: e.target.value })} placeholder="Diameter / length / grade / product" /></Field>
            <Field label="Measurement / volume source" hint="Required if expected volume is entered."><TextInput value={pf.volumeSource} onChange={(e) => setPf({ ...pf, volumeSource: e.target.value })} placeholder="Cruise, tally, weighbridge, buyer measurement…" /></Field>
          </div>
          <div style={{ ...gridStyle, marginTop: 14 }}>
            <Field label="Readiness notes"><TextArea value={pf.readinessNotes} onChange={(e) => setPf({ ...pf, readinessNotes: e.target.value })} placeholder="Tree condition, access, risks, outstanding checks…" /></Field>
            <Field label="Replanting / regeneration plan"><TextArea value={pf.replantingPlan} onChange={(e) => setPf({ ...pf, replantingPlan: e.target.value })} placeholder="Seedlings, spacing, labour, protection and survival checks…" /></Field>
            <Field label="Additional notes"><TextArea value={pf.notes} onChange={(e) => setPf({ ...pf, notes: e.target.value })} /></Field>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button type="button" style={secondaryButtonStyle} onClick={() => setOpenForm(null)} disabled={saving !== null}>Cancel</button>
            <button type="submit" style={buttonStyle} disabled={saving !== null || !blocks.length}>{saving === 'plan' ? 'Saving plan…' : 'Save harvest plan'}</button>
          </div>
        </form></div> : null}
        <p className="hp-muted" style={{ marginBottom: 0 }}>“Ready” is an internal ForestOS assessment only. It is not a statutory permit, environmental clearance or legal authorization to harvest.</p>
      </section>

      <section style={panelStyle}>
        <div className="hp-section-title">
          <div><h2>2. Harvest plan register</h2><p>Search and review planned operations, readiness and recorded planning costs.</p></div>
          <span className="hp-pill">{filteredPlans.length} shown</span>
        </div>
        <div style={{ ...gridStyle, gridTemplateColumns: 'minmax(220px, 1fr) minmax(180px, 240px)', marginBottom: 14 }}>
          <Field label="Search plans"><TextInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search plan, block or status…" /></Field>
          <Field label="Filter by status"><SelectInput value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">All statuses</option>{['draft','assessment','ready_for_review','approved','in_progress','completed','deferred','cancelled'].map((v) => <option key={v} value={v}>{v.replaceAll('_', ' ')}</option>)}</SelectInput></Field>
        </div>
        {loading ? <p className="hp-muted">Loading harvest plans…</p> : noPlans ? <p className="hp-muted">No harvest plans have been recorded yet. Use “New harvest plan” to create the first record.</p> : filteredPlans.length === 0 ? <p className="hp-muted">No plans match the current search and filter.</p> : (
          <div className="hp-table-wrap"><table className="hp-table"><thead><tr><th>Plan / block</th><th>Proposed period</th><th>Status</th><th>Readiness</th><th>Entered volume</th><th>Planning costs</th></tr></thead><tbody>
            {filteredPlans.map((p) => {
              const amount = costs.filter((c) => c.planId === p._id).reduce((sum, c) => sum + Number(c.amountUgx || 0), 0);
              return <tr key={p._id}>
                <td><strong style={{ color: '#294c35' }}>{p.planName}</strong><div className="hp-muted">{p.blockId}</div></td>
                <td>{p.proposedStartDate || '—'}{p.proposedEndDate ? <div className="hp-muted">to {p.proposedEndDate}</div> : null}</td>
                <td><span className="hp-pill muted">{(p.status || 'unknown').replaceAll('_', ' ')}</span></td>
                <td><span className={`hp-pill ${p.readinessStatus === 'ready_subject_to_approval' ? 'warn' : 'muted'}`}>{(p.readinessStatus || 'not assessed').replaceAll('_', ' ')}</span></td>
                <td>{p.expectedVolume == null ? '—' : `${p.expectedVolume} ${p.volumeUnit || ''}`}</td>
                <td>{money(amount)}</td>
              </tr>;
            })}
          </tbody></table></div>
        )}
      </section>

      <section style={panelStyle}>
        <div className="hp-section-title">
          <div><h2>3. Buyer quote register</h2><p>Capture commercial offers with product specifications, unit, transport and payment terms.</p></div>
          <div className="hp-actions">
            <span className="hp-pill">{activeQuotes.length} current</span>
            <button type="button" style={openForm === 'quote' ? secondaryButtonStyle : buttonStyle}
              onClick={() => { setError(''); setNotice(''); setOpenForm(openForm === 'quote' ? null : 'quote'); }}
              disabled={saving !== null} aria-expanded={openForm === 'quote'}>
              {openForm === 'quote' ? 'Close form' : '+ Add buyer quote'}
            </button>
          </div>
        </div>
        {openForm === 'quote' ? <div className="hp-form-shell"><form onSubmit={saveQuote}>
          <div style={gridStyle}>
            <Field label="Buyer name *"><TextInput value={qf.buyerName} onChange={(e) => setQf({ ...qf, buyerName: e.target.value })} required /></Field>
            <Field label="Contact person"><TextInput value={qf.contactName} onChange={(e) => setQf({ ...qf, contactName: e.target.value })} /></Field>
            <Field label="Contact details"><TextInput value={qf.contactDetails} onChange={(e) => setQf({ ...qf, contactDetails: e.target.value })} placeholder="Phone / email" /></Field>
            <Field label="Product specification *"><TextInput value={qf.productSpecification} onChange={(e) => setQf({ ...qf, productSpecification: e.target.value })} required placeholder="Species, grade, diameter, length…" /></Field>
            <Field label="Unit"><SelectInput value={qf.unit} onChange={(e) => setQf({ ...qf, unit: e.target.value })}>{['m3','tonne','piece','cord','other'].map((v) => <option key={v}>{v}</option>)}</SelectInput></Field>
            <Field label="Price per unit (UGX) *"><TextInput type="number" min="0" step="any" value={qf.pricePerUnit} onChange={(e) => setQf({ ...qf, pricePerUnit: e.target.value })} required /></Field>
            <Field label="Quote date *"><TextInput type="date" value={qf.quoteDate} onChange={(e) => setQf({ ...qf, quoteDate: e.target.value })} required /></Field>
            <Field label="Expiry date"><TextInput type="date" min={qf.quoteDate} value={qf.expiryDate} onChange={(e) => setQf({ ...qf, expiryDate: e.target.value })} /></Field>
            <Field label="Payment terms"><TextInput value={qf.paymentTerms} onChange={(e) => setQf({ ...qf, paymentTerms: e.target.value })} placeholder="Deposit, settlement timing…" /></Field>
            <Field label="Source / quote reference"><TextInput value={qf.sourceNotes} onChange={(e) => setQf({ ...qf, sourceNotes: e.target.value })} placeholder="Written quote, call, reference…" /></Field>
          </div>
          <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: 9, marginTop: 15 }}>
            <input type="checkbox" checked={qf.transportIncluded} onChange={(e) => setQf({ ...qf, transportIncluded: e.target.checked })} />
            Transport included in quoted price
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button type="button" style={secondaryButtonStyle} onClick={() => setOpenForm(null)} disabled={saving !== null}>Cancel</button>
            <button type="submit" style={buttonStyle} disabled={saving !== null}>{saving === 'quote' ? 'Saving quote…' : 'Save buyer quote'}</button>
          </div>
        </form></div> : null}
        {expiredQuoteCount > 0 ? <p className="hp-alert" style={{ marginTop: 14, marginBottom: 0 }}>{expiredQuoteCount} quote(s) have passed their recorded expiry date. Confirm current pricing with the buyer before using them.</p> : null}
        <div className="hp-table-wrap" style={{ marginTop: 18 }}><table className="hp-table"><thead><tr><th>Buyer / validity</th><th>Product specification</th><th>Unit</th><th>Price / unit</th><th>Quote date</th><th>Expiry</th><th>Transport</th></tr></thead><tbody>
          {quotes.length === 0 ? <tr><td colSpan={7} className="hp-muted">No buyer quotes recorded yet.</td></tr> : quotes.map((q) => <tr key={q._id}>
            <td><strong>{q.buyerName}</strong><div style={{ marginTop: 5 }}><span className={`hp-pill ${quoteIsExpired(q) ? 'warn' : 'muted'}`}>{quoteIsExpired(q) ? 'Expired' : 'Recorded'}</span></div></td>
            <td>{q.productSpecification}</td><td>{q.unit}</td><td>{money(q.pricePerUnit)}</td><td>{q.quoteDate}</td><td>{q.expiryDate || 'Not specified'}</td><td>{q.transportIncluded ? 'Included' : 'Not included / unconfirmed'}</td>
          </tr>)}
        </tbody></table></div>
      </section>

      <section style={panelStyle}>
        <div className="hp-section-title">
          <div><h2>4. Planned harvest costs</h2><p>Record anticipated or known costs against a specific harvest plan. These records are not ledger postings.</p></div>
          <button type="button" style={openForm === 'cost' ? secondaryButtonStyle : buttonStyle}
            onClick={() => { setError(''); setNotice(''); setOpenForm(openForm === 'cost' ? null : 'cost'); }}
            disabled={saving !== null || plans.length === 0} aria-expanded={openForm === 'cost'}>
            {openForm === 'cost' ? 'Close form' : '+ Record cost'}
          </button>
        </div>
        {openForm === 'cost' ? <div className="hp-form-shell"><form onSubmit={saveCost}>
          <div style={gridStyle}>
            <Field label="Harvest plan *"><SelectInput value={cf.planId} onChange={(e) => setCf({ ...cf, planId: e.target.value })} required><option value="">Select a plan</option>{plans.map((p) => <option key={p._id} value={p._id}>{p.planName} · {p.blockId}</option>)}</SelectInput></Field>
            <Field label="Cost category *"><SelectInput value={cf.category} onChange={(e) => setCf({ ...cf, category: e.target.value })}>{['Labour','Felling / processing','Loading','Transport','Permits / fees','Equipment hire','Replanting','Other'].map((v) => <option key={v}>{v}</option>)}</SelectInput></Field>
            <Field label="Amount (UGX) *"><TextInput type="number" min="0" step="any" value={cf.amountUgx} onChange={(e) => setCf({ ...cf, amountUgx: e.target.value })} required /></Field>
            <Field label="Cost date *"><TextInput type="date" value={cf.date} onChange={(e) => setCf({ ...cf, date: e.target.value })} required /></Field>
            <Field label="Description"><TextInput value={cf.description} onChange={(e) => setCf({ ...cf, description: e.target.value })} placeholder="What does this cost cover?" /></Field>
            <Field label="Quote / receipt reference"><TextInput value={cf.quoteOrReceiptReference} onChange={(e) => setCf({ ...cf, quoteOrReceiptReference: e.target.value })} /></Field>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button type="button" style={secondaryButtonStyle} onClick={() => setOpenForm(null)} disabled={saving !== null}>Cancel</button>
            <button type="submit" style={buttonStyle} disabled={saving !== null || plans.length === 0}>{saving === 'cost' ? 'Saving cost…' : 'Save planning cost'}</button>
          </div>
        </form></div> : null}
      </section>

      <section style={panelStyle}>
        <div className="hp-section-title"><div><h2>5. Harvest scenario calculator</h2><p>Request the backend scenario calculation for a selected plan and optional buyer quote.</p></div><span className="hp-pill">Indicative only</span></div>
        <div style={gridStyle}>
          <Field label="Harvest plan"><SelectInput value={selectedPlan} onChange={(e) => { setSelectedPlan(e.target.value); setCf((v) => ({ ...v, planId: e.target.value })); setScenario(null); }}><option value="">Select a plan</option>{plans.map((p) => <option key={p._id} value={p._id}>{p.planName} · {p.blockId}</option>)}</SelectInput></Field>
          <Field label="Buyer quote (optional)"><SelectInput value={selectedQuote} onChange={(e) => { setSelectedQuote(e.target.value); setScenario(null); }}><option value="">No quote selected</option>{quotes.map((q) => <option key={q._id} value={q._id}>{q.buyerName} · {q.productSpecification} · {q.unit}{quoteIsExpired(q) ? ' · EXPIRED' : ''}</option>)}</SelectInput></Field>
        </div>
        {selected ? <div style={{ margin: '14px 0', padding: 13, borderRadius: 9, background: '#f6faf6', color: '#52665a', fontSize: 12 }}>
          <strong>{selected.planName}</strong> · {selected.blockId}<br />
          Entered volume: {selected.expectedVolume == null ? 'Not provided' : `${selected.expectedVolume} ${selected.volumeUnit || ''}`}<br />
          Recorded costs for this plan: <strong>{money(planCosts)}</strong>
          {selected.volumeSource ? <><br />Volume source: {selected.volumeSource}</> : null}
        </div> : null}
        <button type="button" style={buttonStyle} onClick={() => void runScenario()} disabled={saving !== null || !selectedPlan}>{saving === 'scenario' ? 'Calculating…' : 'Calculate scenario'}</button>
        {scenario ? <div style={{ marginTop: 17, padding: 17, border: '1px solid #dce8de', borderRadius: 11, background: '#f8fbf8' }}>
          <h3 style={{ margin: '0 0 12px', color: '#254d34', fontSize: 15 }}>{scenario.plan.planName} · {scenario.plan.blockId}</h3>
          <div style={{ ...gridStyle, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
            <div className="hp-metric"><span>Gross proceeds</span><strong style={{ fontSize: 18 }}>{money(scenario.grossProceedsUgx)}</strong></div>
            <div className="hp-metric"><span>Planned costs (scenario)</span><strong style={{ fontSize: 18 }}>{money(scenario.plannedCostsUgx)}</strong></div>
            <div className="hp-metric"><span>Estimated margin</span><strong style={{ fontSize: 18 }}>{money(scenario.estimatedMarginUgx)}</strong></div>
          </div>
          {!scenario.compatibleUnits ? <p className="hp-alert" style={{ marginTop: 12 }}>The selected volume and quote units are not compatible, or the required measured volume / quote data is missing. Gross proceeds may therefore not be calculated.</p> : null}
          {scenario.quote ? <p className="hp-muted">Quote used: {scenario.quote.buyerName} · {scenario.quote.pricePerUnit} UGX / {scenario.quote.unit}</p> : null}
          {scenario.assumptions?.length ? <><strong style={{ display: 'block', marginTop: 12, fontSize: 12 }}>Calculation assumptions</strong><ul style={{ margin: '7px 0 0', paddingLeft: 20, color: '#637268', fontSize: 12, lineHeight: 1.7 }}>{scenario.assumptions.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul></> : null}
          <p className="hp-muted" style={{ marginBottom: 0 }}>Estimated margin is not realized profit or a general-ledger result. Confirm which costs, taxes, fees and transport items are included before making a commercial decision.</p>
        </div> : null}
      </section>

      <section style={{ ...panelStyle, background: '#fbfcfa' }}>
        <div className="hp-section-title"><div><h2>Operational and compliance controls</h2><p>Required checks before any harvest commitment or dispatch.</p></div></div>
        <ul style={{ margin: 0, paddingLeft: 19, color: '#637268', fontSize: 12, lineHeight: 1.8 }}>
          <li>Internal readiness is not forestry, environmental or legal approval. Verify applicable Ugandan permits, land rights and regulatory requirements independently.</li>
          <li>Confirm buyer identity, product grade, dimensions, measurement method, quote validity, payment terms and transport responsibility in writing.</li>
          <li>Use comparable units and specifications. Do not infer saleable timber volume from tree height or DBH alone; use a documented measurement method.</li>
          <li>Retain purchase orders, weighbridge records, delivery notes, invoices and receipts. Reconcile actual costs separately in the finance module.</li>
          <li>Plan restocking or regeneration before harvesting, including seedlings, spacing, labour, fire protection and survival monitoring.</li>
          <li>Keep planning costs distinct from posted accounting transactions. This page does not automatically post costs to the general ledger.</li>
        </ul>
      </section>
    </main>
  );
}

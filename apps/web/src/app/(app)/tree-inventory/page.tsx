'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { getData, postData } from '@/lib/api';

type Block = { _id: string; blockId: string; location?: string; areaAcres?: number };
type PlantationRow = {
  _id: string; blockId: string; rowCode: string; status?: string; notes?: string;
  createdAt?: string;
};
type Campaign = {
  _id: string; campaignCode: string; campaignName: string; blockIds: string[];
  censusDate: string; methodology: 'full_census' | 'sample_survey' | 'verification';
  status: string; notes?: string;
};
type CensusRow = {
  _id: string; campaignId: string; blockId: string; rowCode: string;
  plantationRowId?: string; originalPositions: number; livingHealthy?: number;
  livingDamaged?: number; deadStanding?: number; deadFallen?: number;
  missingPositions?: number; harvestedPositions?: number; otherRemovedPositions?: number;
  surveyDate: string; verificationStatus?: string;
};
type Snapshot = {
  _id: string; campaignId?: string; blockId: string; censusDate?: string;
  totalTrees?: number; livingTrees?: number; survivalRatePercent?: number;
  sourceRowCount?: number; createdAt?: string;
};
type Tab = 'overview' | 'rows' | 'campaigns' | 'census' | 'snapshots';
type FormKey = 'row' | 'campaign' | 'census' | null;

const today = () => new Date().toISOString().slice(0, 10);
const number = (v: unknown) => Number.isFinite(Number(v)) ? Number(v).toLocaleString() : '—';
const date = (v?: string) => v ? new Date(v).toLocaleDateString() : '—';
const errorText = (e: unknown) => e instanceof Error ? e.message : 'The request could not be completed.';

const styles = {
  page: { display: 'grid', gap: 20, color: 'var(--foreground, #17231d)' } as const,
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' as const },
  eyebrow: { margin: '0 0 7px', color: '#548064', fontSize: 11, fontWeight: 800, letterSpacing: '.13em', textTransform: 'uppercase' as const },
  title: { margin: 0, fontSize: 'clamp(26px,3vw,35px)', lineHeight: 1.12, letterSpacing: '-.035em' },
  subtitle: { margin: '8px 0 0', color: 'var(--muted-foreground,#718078)', fontSize: 14, maxWidth: 760, lineHeight: 1.55 },
  panel: { background: 'var(--card,#fff)', border: '1px solid #e1e9e3', borderRadius: 14, padding: 18, boxShadow: '0 2px 8px rgba(22,45,31,.03)' },
  button: { border: '1px solid #d5dfd8', background: '#fff', color: '#26382d', borderRadius: 9, padding: '9px 13px', fontSize: 13, fontWeight: 700, cursor: 'pointer' } as const,
  primary: { background: '#246343', color: '#fff', borderColor: '#246343' },
  metricGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 12 },
  metric: { border: '1px solid #e1e9e3', borderRadius: 12, padding: 15, background: 'var(--card,#fff)' },
  metricLabel: { color: '#718078', fontSize: 12, fontWeight: 700 },
  metricValue: { color: '#20392b', fontSize: 27, fontWeight: 800, marginTop: 7, letterSpacing: '-.04em' },
  toolbar: { display: 'flex', gap: 8, flexWrap: 'wrap' as const, alignItems: 'center' },
  field: { display: 'grid', gap: 6, minWidth: 0 } as const,
  label: { color: '#56655c', fontSize: 12, fontWeight: 700 },
  input: { width: '100%', minWidth: 0, border: '1px solid #d9e2db', borderRadius: 8, background: '#fff', color: '#26382d', padding: '9px 10px', font: 'inherit', fontSize: 13 } as const,
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(190px,1fr))', gap: 13 },
  tableWrap: { overflowX: 'auto' as const, border: '1px solid #e7ece8', borderRadius: 10 },
  table: { width: '100%', borderCollapse: 'collapse' as const, minWidth: 720, fontSize: 12 },
  th: { background: '#f6f9f6', color: '#66756b', textAlign: 'left' as const, fontSize: 10, letterSpacing: '.07em', textTransform: 'uppercase' as const, padding: '12px 11px', whiteSpace: 'nowrap' as const, borderBottom: '1px solid #e5ebe6' },
  td: { padding: '12px 11px', borderBottom: '1px solid #edf1ed', color: '#34443a', verticalAlign: 'middle' as const },
  notice: { borderRadius: 9, padding: '11px 13px', fontSize: 13, lineHeight: 1.45 } as const,
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label style={styles.field}><span style={styles.label}>{label}</span>{children}</label>;
}
function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <div style={styles.metric}><div style={styles.metricLabel}>{label}</div><div style={styles.metricValue}>{value}</div><div style={{ color: '#849087', fontSize: 11, marginTop: 4 }}>{detail}</div></div>;
}
function Status({ value }: { value?: string }) {
  const v = (value || 'unknown').replaceAll('_', ' ');
  return <span style={{ display: 'inline-flex', padding: '4px 8px', borderRadius: 99, background: /approved|verified|active/.test(v) ? '#edf7ef' : /rejected/.test(v) ? '#fff1ef' : '#f2f5f2', color: /approved|verified|active/.test(v) ? '#28633d' : /rejected/.test(v) ? '#9a3530' : '#59675e', fontSize: 10, fontWeight: 800, textTransform: 'capitalize' }}>{v}</span>;
}

export default function TreeInventoryPage() {
  const [tab, setTab] = useState<Tab>('overview');
  const [openForm, setOpenForm] = useState<FormKey>(null);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [plantationRows, setPlantationRows] = useState<PlantationRow[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [censusRows, setCensusRows] = useState<CensusRow[]>([]);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [selectedCampaign, setSelectedCampaign] = useState('');
  const [blockFilter, setBlockFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [rowForm, setRowForm] = useState({ blockId: '', notes: '' });
  const [campaignForm, setCampaignForm] = useState({
    campaignCode: '', campaignName: '', blockIds: [] as string[], censusDate: today(),
    plannedStartDate: '', plannedEndDate: '', methodology: 'full_census' as Campaign['methodology'], notes: '',
  });
  const [censusForm, setCensusForm] = useState({
    campaignId: '', plantationRowId: '', blockId: '', originalPositions: '',
    livingHealthy: '', livingDamaged: '', deadStanding: '', deadFallen: '',
    missingPositions: '', harvestedPositions: '', otherRemovedPositions: '',
    surveyDate: today(), notes: '',
  });

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [b, r, c, s] = await Promise.all([
        getData<Block[]>('/plantations'),
        getData<PlantationRow[]>('/tree-inventory/plantation-rows'),
        getData<Campaign[]>('/tree-inventory/campaigns'),
        getData<Snapshot[]>('/tree-inventory/inventory-snapshots'),
      ]);
      setBlocks(Array.isArray(b) ? b : []);
      setPlantationRows(Array.isArray(r) ? r : []);
      setCampaigns(Array.isArray(c) ? c : []);
      setSnapshots(Array.isArray(s) ? s : []);
      if (!rowForm.blockId && Array.isArray(b) && b[0]) setRowForm(x => ({ ...x, blockId: b[0].blockId }));
      if (!campaignForm.blockIds.length && Array.isArray(b) && b[0]) setCampaignForm(x => ({ ...x, blockIds: [b[0].blockId] }));
      if (!selectedCampaign && Array.isArray(c) && c[0]) setSelectedCampaign(c[0]._id);
    } catch (e) { setError(errorText(e)); }
    finally { setLoading(false); }
  }, [rowForm.blockId, campaignForm.blockIds.length, selectedCampaign]);

  const loadCensus = useCallback(async (campaignId: string) => {
    if (!campaignId) { setCensusRows([]); return; }
    try {
      const result = await getData<CensusRow[]>(`/tree-inventory/census-rows?campaignId=${encodeURIComponent(campaignId)}`);
      setCensusRows(Array.isArray(result) ? result : []);
    } catch (e) { setError(errorText(e)); }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { void loadCensus(selectedCampaign); }, [selectedCampaign, loadCensus]);

  const filteredRows = useMemo(() => plantationRows.filter(r => (!blockFilter || r.blockId === blockFilter)), [plantationRows, blockFilter]);
  const activeCampaign = campaigns.find(c => c._id === selectedCampaign);
  const liveTrees = censusRows.reduce((n, r) => n + (r.livingHealthy || 0) + (r.livingDamaged || 0), 0);
  const positions = censusRows.reduce((n, r) => n + (r.originalPositions || 0), 0);
  const verified = censusRows.filter(r => r.verificationStatus === 'verified').length;

  function closeForm() { setOpenForm(null); setError(''); }
  async function submit(event: FormEvent, kind: Exclude<FormKey, null>) {
    event.preventDefault(); setSaving(true); setError(''); setSuccess('');
    try {
      if (kind === 'row') {
        await postData('/tree-inventory/plantation-rows', { blockId: rowForm.blockId, notes: rowForm.notes || undefined });
        setRowForm(x => ({ ...x, notes: '' })); setSuccess('Permanent plantation row registered.');
      } else if (kind === 'campaign') {
        if (!campaignForm.blockIds.length) throw new Error('Select at least one plantation block.');
        await postData('/tree-inventory/campaigns', {
          ...campaignForm,
          plannedStartDate: campaignForm.plannedStartDate || undefined,
          plannedEndDate: campaignForm.plannedEndDate || undefined,
          notes: campaignForm.notes || undefined,
        });
        setCampaignForm(x => ({ ...x, campaignCode: '', campaignName: '', notes: '' }));
        setSuccess('Census campaign created.');
      } else {
        const counts = ['originalPositions','livingHealthy','livingDamaged','deadStanding','deadFallen','missingPositions','harvestedPositions','otherRemovedPositions'] as const;
        const payload: Record<string, unknown> = {
          campaignId: censusForm.campaignId,
          blockId: censusForm.blockId,
          surveyDate: censusForm.surveyDate,
          notes: censusForm.notes || undefined,
        };
        for (const key of counts) {
          if (censusForm[key] !== '') payload[key] = Number(censusForm[key]);
        }
        if (censusForm.plantationRowId) payload.plantationRowId = censusForm.plantationRowId;
        await postData('/tree-inventory/census-rows', payload);
        setCensusForm(x => ({ ...x, plantationRowId: '', originalPositions: '', livingHealthy: '', livingDamaged: '', deadStanding: '', deadFallen: '', missingPositions: '', harvestedPositions: '', otherRemovedPositions: '', notes: '' }));
        setSuccess('Census observation saved.');
      }
      setOpenForm(null);
      await load();
      if (kind === 'census') await loadCensus(censusForm.campaignId);
    } catch (e) { setError(errorText(e)); }
    finally { setSaving(false); }
  }

  async function campaignAction(id: string, action: 'submit'|'start-review'|'approve') {
    setError(''); setSuccess('');
    try {
      await postData(`/tree-inventory/campaigns/${id}/${action}`, {});
      setSuccess(`Campaign ${action.replace('-', ' ')} action completed.`);
      await load();
    } catch (e) { setError(errorText(e)); }
  }
  async function rowAction(id: string, action: 'verify'|'reject') {
    setError(''); setSuccess('');
    try {
      if (action === 'reject') {
        const reason = window.prompt('Enter the reason for rejecting this census row:');
        if (!reason?.trim()) return;
        await postData(`/tree-inventory/census-rows/${id}/reject`, { reason });
      } else {
        await postData(`/tree-inventory/census-rows/${id}/verify`, {});
      }
      setSuccess(`Census row ${action} action completed.`);
      await loadCensus(selectedCampaign);
    } catch (e) { setError(errorText(e)); }
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: 'overview', label: 'Overview' }, { id: 'rows', label: 'Row register' },
    { id: 'campaigns', label: 'Census campaigns' }, { id: 'census', label: 'Field census' },
    { id: 'snapshots', label: 'Approved inventory' },
  ];

  return <main style={styles.page}>
    <header style={styles.header}>
      <div><p style={styles.eyebrow}>ForestOS · Plantation management</p><h1 style={styles.title}>Tree inventory</h1>
        <p style={styles.subtitle}>Permanent row identities, field census control and approved inventory history. Full-census records remain distinct from sample-survey observations.</p></div>
      <div style={styles.toolbar}><button style={styles.button} onClick={() => void load()} disabled={loading}>↻ Refresh</button></div>
    </header>

    {error && <div role="alert" style={{ ...styles.notice, background: '#fff3f1', border: '1px solid #f0d0cb', color: '#8d2929' }}>{error}</div>}
    {success && <div role="status" style={{ ...styles.notice, background: '#eff8f1', border: '1px solid #cfe5d4', color: '#245d3b' }}>{success}</div>}

    <nav aria-label="Tree inventory sections" style={{ ...styles.toolbar, borderBottom: '1px solid #e5ebe6', paddingBottom: 10 }}>
      {tabs.map(t => <button key={t.id} onClick={() => { setTab(t.id); setOpenForm(null); }} style={{ ...styles.button, ...(tab === t.id ? styles.primary : {}) }}>{t.label}</button>)}
    </nav>

    {tab === 'overview' && <>
      <section style={styles.metricGrid}>
        <Metric label="Registered blocks" value={number(blocks.length)} detail="Canonical plantation register" />
        <Metric label="Permanent rows" value={number(plantationRows.length)} detail="Stable physical row identities" />
        <Metric label="Census campaigns" value={number(campaigns.length)} detail="All campaign statuses" />
        <Metric label="Approved snapshots" value={number(snapshots.length)} detail="Immutable historical records" />
      </section>
      <section style={styles.panel}>
        <h2 style={{ margin: '0 0 8px', fontSize: 17 }}>Field data quality</h2>
        <p style={styles.subtitle}>Select a campaign in Field Census to review recorded positions and verification progress. Approved snapshots are generated only through the campaign approval workflow.</p>
        <div style={{ ...styles.grid, marginTop: 15 }}>
          <Metric label="Selected campaign" value={activeCampaign?.campaignCode || '—'} detail={activeCampaign?.campaignName || 'Choose a campaign'} />
          <Metric label="Observed positions" value={number(positions)} detail="Entered field positions only" />
          <Metric label="Living trees recorded" value={number(liveTrees)} detail="Healthy + damaged living" />
          <Metric label="Verified rows" value={number(verified)} detail={`${number(censusRows.length)} rows recorded in selected campaign`} />
        </div>
      </section>
      <section style={styles.panel}>
        <h2 style={{ marginTop: 0, fontSize: 17 }}>Operational sequence</h2>
        <ol style={{ color: '#56655c', lineHeight: 1.9, paddingLeft: 22 }}>
          <li>Register permanent physical rows for each plantation block.</li>
          <li>Create a census campaign and select its methodology.</li>
          <li>Record each observed row using its permanent registered identity.</li>
          <li>Verify field records before submitting the campaign for review.</li>
          <li>Approve only when the campaign is complete; approval creates immutable snapshots.</li>
        </ol>
      </section>
    </>}

    {tab === 'rows' && <section style={styles.panel}>
      <div style={{ ...styles.header, alignItems: 'center', marginBottom: 14 }}>
        <div><h2 style={{ margin: 0, fontSize: 17 }}>Permanent plantation row register</h2><p style={{ ...styles.subtitle, marginTop: 5 }}>Row codes are allocated by the server and must never be manually renumbered.</p></div>
        <button style={{ ...styles.button, ...styles.primary }} onClick={() => setOpenForm(openForm === 'row' ? null : 'row')}>{openForm === 'row' ? 'Close form' : '+ Register row'}</button>
      </div>
      {openForm === 'row' && <form onSubmit={e => void submit(e, 'row')} style={{ ...styles.panel, background: '#f8fbf8', marginBottom: 15 }}>
        <div style={styles.grid}>
          <Field label="Plantation block"><select style={styles.input} required value={rowForm.blockId} onChange={e => setRowForm(x => ({ ...x, blockId: e.target.value }))}><option value="">Select block</option>{blocks.map(b => <option key={b._id} value={b.blockId}>{b.blockId} · {b.location || 'Plantation block'}</option>)}</select></Field>
          <Field label="Field notes (optional)"><input style={styles.input} value={rowForm.notes} maxLength={1000} onChange={e => setRowForm(x => ({ ...x, notes: e.target.value }))} placeholder="e.g. North-to-south physical row" /></Field>
        </div>
        <div style={{ ...styles.toolbar, marginTop: 13 }}><button type="submit" disabled={saving} style={{ ...styles.button, ...styles.primary }}>{saving ? 'Saving…' : 'Create permanent row'}</button><button type="button" style={styles.button} onClick={closeForm} disabled={saving}>Cancel</button></div>
      </form>}
      <div style={{ ...styles.toolbar, marginBottom: 12 }}><select aria-label="Filter by block" style={{ ...styles.input, maxWidth: 220 }} value={blockFilter} onChange={e => setBlockFilter(e.target.value)}><option value="">All blocks</option>{blocks.map(b => <option key={b._id} value={b.blockId}>{b.blockId}</option>)}</select><span style={{ color: '#7b887f', fontSize: 12 }}>{filteredRows.length} registered rows</span></div>
      {loading ? <p>Loading row register…</p> : filteredRows.length === 0 ? <p style={{ color: '#77847b', textAlign: 'center', padding: 28 }}>No permanent rows found. Register physical rows to establish stable identities before entering census observations.</p> :
        <div style={styles.tableWrap}><table style={styles.table}><thead><tr>{['Row code','Block','Status','Registered','Notes'].map(h => <th style={styles.th} key={h}>{h}</th>)}</tr></thead><tbody>{filteredRows.map(r => <tr key={r._id}><td style={{ ...styles.td, fontWeight: 800, color: '#245b3b' }}>{r.rowCode}</td><td style={styles.td}>{r.blockId}</td><td style={styles.td}><Status value={r.status || 'active'} /></td><td style={styles.td}>{date(r.createdAt)}</td><td style={styles.td}>{r.notes || '—'}</td></tr>)}</tbody></table></div>}
    </section>}

    {tab === 'campaigns' && <section style={styles.panel}>
      <div style={{ ...styles.header, alignItems: 'center', marginBottom: 14 }}>
        <div><h2 style={{ margin: 0, fontSize: 17 }}>Census campaigns</h2><p style={{ ...styles.subtitle, marginTop: 5 }}>A campaign defines the scope and methodology of a controlled inventory exercise.</p></div>
        <button style={{ ...styles.button, ...styles.primary }} onClick={() => setOpenForm(openForm === 'campaign' ? null : 'campaign')}>{openForm === 'campaign' ? 'Close form' : '+ New campaign'}</button>
      </div>
      {openForm === 'campaign' && <form onSubmit={e => void submit(e, 'campaign')} style={{ ...styles.panel, background: '#f8fbf8', marginBottom: 15 }}>
        <div style={styles.grid}>
          <Field label="Campaign code"><input style={styles.input} required maxLength={80} value={campaignForm.campaignCode} onChange={e => setCampaignForm(x => ({ ...x, campaignCode: e.target.value }))} placeholder="e.g. CENSUS-2027-001" /></Field>
          <Field label="Campaign name"><input style={styles.input} required maxLength={150} value={campaignForm.campaignName} onChange={e => setCampaignForm(x => ({ ...x, campaignName: e.target.value }))} /></Field>
          <Field label="Census / survey date"><input style={styles.input} type="date" required value={campaignForm.censusDate} onChange={e => setCampaignForm(x => ({ ...x, censusDate: e.target.value }))} /></Field>
          <Field label="Methodology"><select style={styles.input} value={campaignForm.methodology} onChange={e => setCampaignForm(x => ({ ...x, methodology: e.target.value as Campaign['methodology'] }))}><option value="full_census">Full census</option><option value="sample_survey">Sample survey</option><option value="verification">Verification</option></select></Field>
          <Field label="Planned start"><input style={styles.input} type="date" value={campaignForm.plannedStartDate} onChange={e => setCampaignForm(x => ({ ...x, plannedStartDate: e.target.value }))} /></Field>
          <Field label="Planned end"><input style={styles.input} type="date" value={campaignForm.plannedEndDate} onChange={e => setCampaignForm(x => ({ ...x, plannedEndDate: e.target.value }))} /></Field>
          <Field label="Blocks included"><select multiple style={{ ...styles.input, minHeight: 92 }} value={campaignForm.blockIds} onChange={e => setCampaignForm(x => ({ ...x, blockIds: Array.from(e.target.selectedOptions, o => o.value) }))}>{blocks.map(b => <option key={b._id} value={b.blockId}>{b.blockId} · {b.location || ''}</option>)}</select></Field>
          <Field label="Notes"><textarea style={{ ...styles.input, minHeight: 92 }} value={campaignForm.notes} onChange={e => setCampaignForm(x => ({ ...x, notes: e.target.value }))} /></Field>
        </div>
        <p style={{ color: '#7b887f', fontSize: 11 }}>For a full census, record every physical row. Sample surveys do not create or replace whole-block inventory snapshots.</p>
        <div style={styles.toolbar}><button type="submit" disabled={saving} style={{ ...styles.button, ...styles.primary }}>{saving ? 'Saving…' : 'Create campaign'}</button><button type="button" style={styles.button} onClick={closeForm}>Cancel</button></div>
      </form>}
      {campaigns.length === 0 ? <p style={{ color: '#77847b', textAlign: 'center', padding: 25 }}>No campaigns have been created.</p> :
        <div style={styles.tableWrap}><table style={styles.table}><thead><tr>{['Campaign','Method','Blocks','Date','Status','Actions'].map(h => <th style={styles.th} key={h}>{h}</th>)}</tr></thead><tbody>{campaigns.map(c => <tr key={c._id}><td style={styles.td}><strong>{c.campaignCode}</strong><div style={{ color: '#7b887f', marginTop: 3 }}>{c.campaignName}</div></td><td style={styles.td}>{c.methodology.replaceAll('_',' ')}</td><td style={styles.td}>{c.blockIds?.join(', ')}</td><td style={styles.td}>{date(c.censusDate)}</td><td style={styles.td}><Status value={c.status} /></td><td style={styles.td}><div style={styles.toolbar}><button style={styles.button} onClick={() => { setSelectedCampaign(c._id); setTab('census'); }}>Open</button>{c.status === 'planned' && <button style={styles.button} onClick={() => void campaignAction(c._id,'submit')}>Submit</button>}{c.status === 'submitted' && <button style={styles.button} onClick={() => void campaignAction(c._id,'start-review')}>Start review</button>}{c.status === 'under_review' && <button style={{ ...styles.button, ...styles.primary }} onClick={() => void campaignAction(c._id,'approve')}>Approve</button>}</div></td></tr>)}</tbody></table></div>}
    </section>}

    {tab === 'census' && <section style={styles.panel}>
      <div style={{ ...styles.header, alignItems: 'center', marginBottom: 14 }}>
        <div><h2 style={{ margin: 0, fontSize: 17 }}>Field census observations</h2><p style={{ ...styles.subtitle, marginTop: 5 }}>Record one observation per permanent physical row. All counts are actual field observations.</p></div>
        <button style={{ ...styles.button, ...styles.primary }} disabled={!selectedCampaign} onClick={() => { setCensusForm(x => ({ ...x, campaignId: selectedCampaign })); setOpenForm(openForm === 'census' ? null : 'census'); }}>{openForm === 'census' ? 'Close form' : '+ Record row'}</button>
      </div>
      <div style={{ ...styles.toolbar, marginBottom: 13 }}><Field label="Campaign"><select style={{ ...styles.input, minWidth: 280 }} value={selectedCampaign} onChange={e => setSelectedCampaign(e.target.value)}><option value="">Select campaign</option>{campaigns.map(c => <option key={c._id} value={c._id}>{c.campaignCode} · {c.campaignName}</option>)}</select></Field><span style={{ color: '#7b887f', fontSize: 12 }}>{activeCampaign?.methodology === 'sample_survey' ? 'Sample survey: observations remain samples; no whole-block extrapolation.' : 'Enter all physical rows for a full census before review.'}</span></div>
      {openForm === 'census' && <form onSubmit={e => void submit(e, 'census')} style={{ ...styles.panel, background: '#f8fbf8', marginBottom: 15 }}>
        <div style={styles.grid}>
          <Field label="Block"><select style={styles.input} required value={censusForm.blockId} onChange={e => setCensusForm(x => ({ ...x, blockId: e.target.value, plantationRowId: '' }))}><option value="">Select block</option>{(activeCampaign?.blockIds || []).map(id => <option key={id} value={id}>{id}</option>)}</select></Field>
          <Field label="Permanent plantation row"><select style={styles.input} value={censusForm.plantationRowId} onChange={e => setCensusForm(x => ({ ...x, plantationRowId: e.target.value }))}><option value="">Select registered row</option>{plantationRows.filter(r => r.blockId === censusForm.blockId && r.status !== 'retired').map(r => <option key={r._id} value={r._id}>{r.rowCode}</option>)}</select></Field>
          <Field label="Survey date"><input style={styles.input} type="date" required value={censusForm.surveyDate} onChange={e => setCensusForm(x => ({ ...x, surveyDate: e.target.value }))} /></Field>
          {([
            ['originalPositions','Original planting positions *'],['livingHealthy','Healthy living'],['livingDamaged','Damaged living'],
            ['deadStanding','Dead standing'],['deadFallen','Dead fallen'],['missingPositions','Missing positions'],
            ['harvestedPositions','Harvested positions'],['otherRemovedPositions','Other removed'],
          ] as const).map(([key,label]) => <Field key={key} label={label}><input style={styles.input} type="number" min="0" step="1" required={key === 'originalPositions'} value={censusForm[key]} onChange={e => setCensusForm(x => ({ ...x, [key]: e.target.value }))} /></Field>)}
          <Field label="Notes"><textarea style={{ ...styles.input, minHeight: 72 }} value={censusForm.notes} onChange={e => setCensusForm(x => ({ ...x, notes: e.target.value }))} /></Field>
        </div>
        <div style={styles.toolbar}><button type="submit" disabled={saving} style={{ ...styles.button, ...styles.primary }}>{saving ? 'Saving…' : 'Save observation'}</button><button type="button" style={styles.button} onClick={closeForm}>Cancel</button></div>
      </form>}
      {!selectedCampaign ? <p style={{ color: '#77847b', textAlign: 'center', padding: 24 }}>Select a campaign to view its observations.</p> : censusRows.length === 0 ? <p style={{ color: '#77847b', textAlign: 'center', padding: 24 }}>No observations recorded for this campaign yet.</p> :
        <div style={styles.tableWrap}><table style={styles.table}><thead><tr>{['Row','Block','Positions','Living','Survey date','Verification','Actions'].map(h => <th style={styles.th} key={h}>{h}</th>)}</tr></thead><tbody>{censusRows.map(r => <tr key={r._id}><td style={styles.td}><strong>{r.rowCode}</strong></td><td style={styles.td}>{r.blockId}</td><td style={styles.td}>{number(r.originalPositions)}</td><td style={styles.td}>{number((r.livingHealthy || 0) + (r.livingDamaged || 0))}</td><td style={styles.td}>{date(r.surveyDate)}</td><td style={styles.td}><Status value={r.verificationStatus || 'pending'} /></td><td style={styles.td}>{r.verificationStatus !== 'verified' && <div style={styles.toolbar}><button style={styles.button} onClick={() => void rowAction(r._id,'verify')}>Verify</button><button style={styles.button} onClick={() => void rowAction(r._id,'reject')}>Reject</button></div>}</td></tr>)}</tbody></table></div>}
    </section>}

    {tab === 'snapshots' && <section style={styles.panel}>
      <h2 style={{ marginTop: 0, fontSize: 17 }}>Approved inventory snapshots</h2>
      <p style={styles.subtitle}>Read-only historical records generated by campaign approval. A later census creates a new snapshot; it does not overwrite prior approved inventory.</p>
      {snapshots.length === 0 ? <p style={{ color: '#77847b', textAlign: 'center', padding: 25 }}>No approved inventory snapshots are available yet.</p> :
        <div style={styles.tableWrap}><table style={styles.table}><thead><tr>{['Block','Census date','Total trees','Living trees','Survival','Source rows','Created'].map(h => <th style={styles.th} key={h}>{h}</th>)}</tr></thead><tbody>{snapshots.map(s => <tr key={s._id}><td style={styles.td}><strong>{s.blockId}</strong></td><td style={styles.td}>{date(s.censusDate)}</td><td style={styles.td}>{number(s.totalTrees)}</td><td style={styles.td}>{number(s.livingTrees)}</td><td style={styles.td}>{s.survivalRatePercent == null ? '—' : `${Number(s.survivalRatePercent).toFixed(1)}%`}</td><td style={styles.td}>{number(s.sourceRowCount)}</td><td style={styles.td}>{date(s.createdAt)}</td></tr>)}</tbody></table></div>}
    </section>}
  </main>;
}

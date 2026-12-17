'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { getData, postData, patchData } from '@/lib/api';

type Worker = {
  _id: string;
  workerCode: string;
  displayName: string;
  workerType: string;
  status: string;
  defaultDailyRateUgx?: number;
  contactDetails?: string;
  skillsOrNotes?: string;
};

type Task = {
  _id: string;
  taskCode: string;
  title: string;
  activity: string;
  plantationBlockId?: string;
  assignedWorkerCode?: string;
  plannedDate: string;
  priority: string;
  status: string;
  targetQuantity?: number;
  unit?: string;
  instructions?: string;
  recordedHours?: number;
  recordedOutput?: number;
  recordedLabourCostUgx?: number;
  costPerOutputUnit?: number;
  outputUnits?: string[];
};

type Entry = {
  _id: string;
  taskId: string;
  workerCode: string;
  workDate: string;
  hoursWorked: number;
  outputQuantity: number;
  outputUnit?: string;
  labourCostUgx: number;
  notes?: string;
};

type Block = { blockId: string };

type WorkerForm = {
  workerCode: string;
  displayName: string;
  contactDetails: string;
  workerType: string;
  status: string;
  defaultDailyRateUgx: string;
  skillsOrNotes: string;
};

type TaskForm = {
  taskCode: string;
  title: string;
  activity: string;
  plantationBlockId: string;
  assignedWorkerCode: string;
  plannedDate: string;
  priority: string;
  status: string;
  targetQuantity: string;
  unit: string;
  instructions: string;
};

type EntryForm = {
  taskId: string;
  workerCode: string;
  workDate: string;
  hoursWorked: string;
  outputQuantity: string;
  outputUnit: string;
  labourCostUgx: string;
  notes: string;
};

const localDate = () => {
  const now = new Date();
  const offset = now.getTimezoneOffset();
  return new Date(now.getTime() - offset * 60_000).toISOString().slice(0, 10);
};

const emptyWorker = (): WorkerForm => ({
  workerCode: '',
  displayName: '',
  contactDetails: '',
  workerType: 'field_worker',
  status: 'active',
  defaultDailyRateUgx: '',
  skillsOrNotes: '',
});

const emptyTask = (): TaskForm => ({
  taskCode: '',
  title: '',
  activity: 'Planting',
  plantationBlockId: '',
  assignedWorkerCode: '',
  plannedDate: localDate(),
  priority: 'normal',
  status: 'assigned',
  targetQuantity: '',
  unit: 'seedlings',
  instructions: '',
});

const emptyEntry = (): EntryForm => ({
  taskId: '',
  workerCode: '',
  workDate: localDate(),
  hoursWorked: '',
  outputQuantity: '',
  outputUnit: 'seedlings',
  labourCostUgx: '',
  notes: '',
});

const money = (value?: number | null) =>
  value == null
    ? '—'
    : new Intl.NumberFormat('en-UG', {
        style: 'currency',
        currency: 'UGX',
        maximumFractionDigits: 0,
      }).format(value);

const number = (value?: number | null, digits = 1) =>
  new Intl.NumberFormat('en-UG', { maximumFractionDigits: digits }).format(Number(value || 0));

const pretty = (value?: string) =>
  (value || 'unknown').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

const dateLabel = (value?: string) => {
  if (!value) return '—';
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
};

const statusTone = (status: string) => {
  if (['verified', 'completed', 'active'].includes(status)) return 'success';
  if (['rejected', 'cancelled', 'inactive'].includes(status)) return 'danger';
  if (['submitted', 'in_progress', 'on_leave'].includes(status)) return 'info';
  if (['urgent', 'high'].includes(status)) return 'warning';
  return 'neutral';
};

const activities = [
  'Planting',
  'Weeding',
  'Firebreak maintenance',
  'Pruning',
  'Tree counting',
  'Growth measurement',
  'Harvest preparation',
  'Nursery work',
  'Hive inspection',
  'Site maintenance',
  'Other',
];

const taskStatuses = ['assigned', 'in_progress', 'submitted', 'verified', 'rejected', 'cancelled'];

export default function Workforce() {
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [workerForm, setWorkerForm] = useState<WorkerForm>(emptyWorker);
  const [taskForm, setTaskForm] = useState<TaskForm>(emptyTask);
  const [entryForm, setEntryForm] = useState<EntryForm>(emptyEntry);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState('');
  const [search, setSearch] = useState('');
  const [taskStatusFilter, setTaskStatusFilter] = useState('all');
  const [workerStatusFilter, setWorkerStatusFilter] = useState('all');
  const [activeView, setActiveView] = useState<'tasks' | 'workers' | 'entries'>('tasks');

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [workerData, taskData, entryData, blockData] = await Promise.all([
        getData<Worker[]>('/workforce/workers'),
        getData<Task[]>('/workforce/tasks'),
        getData<Entry[]>('/workforce/entries'),
        getData<Block[]>('/plantations'),
      ]);

      const safeWorkers = Array.isArray(workerData) ? workerData : [];
      const safeTasks = Array.isArray(taskData) ? taskData : [];
      const safeEntries = Array.isArray(entryData) ? entryData : [];
      const safeBlocks = Array.isArray(blockData) ? blockData : [];

      setWorkers(safeWorkers);
      setTasks(safeTasks);
      setEntries(safeEntries);
      setBlocks(safeBlocks);
      setTaskForm((current) => ({
        ...current,
        plantationBlockId: current.plantationBlockId || safeBlocks[0]?.blockId || '',
        assignedWorkerCode: current.assignedWorkerCode || safeWorkers.find((worker) => worker.status === 'active')?.workerCode || '',
      }));
      setEntryForm((current) => ({
        ...current,
        taskId: current.taskId || safeTasks[0]?._id || '',
        workerCode: current.workerCode || safeWorkers.find((worker) => worker.status === 'active')?.workerCode || '',
      }));
      setError('');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load workforce records.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const totalHours = useMemo(
    () => entries.reduce((sum, entry) => sum + Number(entry.hoursWorked || 0), 0),
    [entries],
  );
  const totalCost = useMemo(
    () => entries.reduce((sum, entry) => sum + Number(entry.labourCostUgx || 0), 0),
    [entries],
  );
  const activeWorkers = workers.filter((worker) => worker.status === 'active').length;
  const openTasks = tasks.filter((task) => !['verified', 'cancelled'].includes(task.status)).length;
  const pendingVerification = tasks.filter((task) => task.status === 'submitted').length;
  const verifiedTasks = tasks.filter((task) => task.status === 'verified').length;

  const filteredTasks = useMemo(() => {
    const term = search.trim().toLowerCase();
    return tasks.filter((task) => {
      const workerName = workers.find((worker) => worker.workerCode === task.assignedWorkerCode)?.displayName || '';
      const matchesTerm = !term || [
        task.taskCode,
        task.title,
        task.activity,
        task.plantationBlockId,
        task.assignedWorkerCode,
        workerName,
      ].some((value) => value?.toLowerCase().includes(term));
      return matchesTerm && (taskStatusFilter === 'all' || task.status === taskStatusFilter);
    });
  }, [tasks, workers, search, taskStatusFilter]);

  const filteredWorkers = useMemo(() => {
    const term = search.trim().toLowerCase();
    return workers.filter((worker) => {
      const matchesTerm = !term || [worker.workerCode, worker.displayName, worker.workerType, worker.contactDetails]
        .some((value) => value?.toLowerCase().includes(term));
      return matchesTerm && (workerStatusFilter === 'all' || worker.status === workerStatusFilter);
    });
  }, [workers, search, workerStatusFilter]);

  const taskById = useMemo(() => new Map(tasks.map((task) => [task._id, task])), [tasks]);
  const workerByCode = useMemo(() => new Map(workers.map((worker) => [worker.workerCode, worker])), [workers]);

  async function saveWorker(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving('worker');
    setError('');
    setNotice('');
    try {
      const body: Record<string, unknown> = { ...workerForm };
      if (workerForm.defaultDailyRateUgx.trim() === '') delete body.defaultDailyRateUgx;
      else body.defaultDailyRateUgx = Number(workerForm.defaultDailyRateUgx);
      await postData('/workforce/workers', body);
      setNotice('Worker registered successfully.');
      setWorkerForm(emptyWorker());
      await load(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save worker.');
    } finally {
      setSaving('');
    }
  }

  async function saveTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving('task');
    setError('');
    setNotice('');
    try {
      const body: Record<string, unknown> = { ...taskForm };
      if (taskForm.targetQuantity.trim() === '') delete body.targetQuantity;
      else body.targetQuantity = Number(taskForm.targetQuantity);
      if (!taskForm.plantationBlockId) delete body.plantationBlockId;
      if (!taskForm.assignedWorkerCode) delete body.assignedWorkerCode;
      await postData('/workforce/tasks', body);
      setNotice('Work assignment created successfully.');
      setTaskForm(emptyTask());
      await load(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not create work assignment.');
    } finally {
      setSaving('');
    }
  }

  async function saveEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving('entry');
    setError('');
    setNotice('');
    try {
      await postData('/workforce/entries', {
        ...entryForm,
        hoursWorked: Number(entryForm.hoursWorked),
        outputQuantity: Number(entryForm.outputQuantity),
        labourCostUgx: Number(entryForm.labourCostUgx),
      });
      setNotice('Labour and output entry recorded successfully.');
      setEntryForm((current) => ({
        ...emptyEntry(),
        taskId: current.taskId,
        workerCode: current.workerCode,
      }));
      await load(true);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not record labour entry.');
    } finally {
      setSaving('');
    }
  }

  async function updateStatus(taskId: string, status: string) {
    setSaving(`status:${taskId}`);
    setError('');
    setNotice('');
    try {
      // The server remains the source of truth for verifier identity and audit metadata.
      await patchData(`/workforce/tasks/${taskId}`, { status });
      setNotice(`Task status changed to ${pretty(status)}.`);
      await load(true);
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Could not update task status.');
    } finally {
      setSaving('');
    }
  }

  return (
    <main className="workforcePage">
      <header className="wfHeader">
        <div>
          <div className="wfEyebrow">PEOPLE OPERATIONS · FIELD EXECUTION</div>
          <h1>Workforce management</h1>
          <p>Plan field assignments, capture labour activity, and monitor verified productivity across your plantation.</p>
        </div>
        <div className="wfHeaderActions">
          <button className="wfButton wfButtonSecondary" type="button" onClick={() => void load()} disabled={loading}>
            <span aria-hidden="true">↻</span> {loading ? 'Refreshing…' : 'Refresh data'}
          </button>
          <span className="wfDataStatus"><span /> Live records</span>
        </div>
      </header>

      {error && (
        <div className="wfAlert wfAlertError" role="alert">
          <strong>Action required</strong>
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} aria-label="Dismiss error">×</button>
        </div>
      )}
      {notice && (
        <div className="wfAlert wfAlertSuccess" role="status">
          <strong>Success</strong><span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="Dismiss message">×</button>
        </div>
      )}

      <section className="wfMetrics" aria-label="Workforce overview">
        <article className="wfMetricCard">
          <div className="wfMetricIcon wfIconGreen" aria-hidden="true">♙</div>
          <div className="wfMetricLabel">Active workforce</div>
          <div className="wfMetricValue">{loading ? '—' : number(activeWorkers, 0)}</div>
          <div className="wfMetricFoot">{workers.length} registered workers</div>
        </article>
        <article className="wfMetricCard">
          <div className="wfMetricIcon wfIconBlue" aria-hidden="true">▤</div>
          <div className="wfMetricLabel">Open assignments</div>
          <div className="wfMetricValue">{loading ? '—' : number(openTasks, 0)}</div>
          <div className="wfMetricFoot">{tasks.length} total tasks created</div>
        </article>
        <article className="wfMetricCard">
          <div className="wfMetricIcon wfIconAmber" aria-hidden="true">◷</div>
          <div className="wfMetricLabel">Labour hours logged</div>
          <div className="wfMetricValue">{loading ? '—' : number(totalHours)}</div>
          <div className="wfMetricFoot">{entries.length} submitted time entries</div>
        </article>
        <article className="wfMetricCard">
          <div className="wfMetricIcon wfIconViolet" aria-hidden="true">₵</div>
          <div className="wfMetricLabel">Recorded labour cost</div>
          <div className="wfMetricValue wfMetricMoney">{loading ? '—' : money(totalCost)}</div>
          <div className="wfMetricFoot">From recorded labour entries</div>
        </article>
      </section>

      <section className="wfPulse" aria-label="Work execution summary">
        <div className="wfPulseIntro">
          <span className="wfPulseDot" />
          <div><strong>Execution pulse</strong><small>Current task register</small></div>
        </div>
        <div className="wfPulseStat"><strong>{number(pendingVerification, 0)}</strong><span>Awaiting verification</span></div>
        <div className="wfPulseStat"><strong>{number(verifiedTasks, 0)}</strong><span>Verified tasks</span></div>
        <div className="wfPulseStat"><strong>{number(tasks.length ? (verifiedTasks / tasks.length) * 100 : 0, 0)}%</strong><span>Verified share</span></div>
        <div className="wfPulseBar" aria-label={`${tasks.length ? Math.round((verifiedTasks / tasks.length) * 100) : 0}% of tasks verified`}>
          <span style={{ width: `${tasks.length ? Math.min(100, (verifiedTasks / tasks.length) * 100) : 0}%` }} />
        </div>
      </section>

      <section className="wfWorkspace">
        <div className="wfWorkspaceMain">
          <div className="wfSectionHeading">
            <div><div className="wfEyebrow">OPERATIONS REGISTER</div><h2>Work activity</h2></div>
            <div className="wfViewTabs" role="tablist" aria-label="Workforce records">
              <button type="button" role="tab" aria-selected={activeView === 'tasks'} className={activeView === 'tasks' ? 'active' : ''} onClick={() => { setActiveView('tasks'); setSearch(''); }}>Assignments</button>
              <button type="button" role="tab" aria-selected={activeView === 'workers'} className={activeView === 'workers' ? 'active' : ''} onClick={() => { setActiveView('workers'); setSearch(''); }}>Workers</button>
              <button type="button" role="tab" aria-selected={activeView === 'entries'} className={activeView === 'entries' ? 'active' : ''} onClick={() => { setActiveView('entries'); setSearch(''); }}>Labour log</button>
            </div>
          </div>

          <div className="wfToolbar">
            <label className="wfSearch">
              <span aria-hidden="true">⌕</span>
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={activeView === 'workers' ? 'Search workers…' : 'Search by task, worker or block…'} />
            </label>
            {activeView === 'tasks' && (
              <select className="wfFilter" aria-label="Filter tasks by status" value={taskStatusFilter} onChange={(event) => setTaskStatusFilter(event.target.value)}>
                <option value="all">All statuses</option>
                {taskStatuses.map((status) => <option key={status} value={status}>{pretty(status)}</option>)}
              </select>
            )}
            {activeView === 'workers' && (
              <select className="wfFilter" aria-label="Filter workers by status" value={workerStatusFilter} onChange={(event) => setWorkerStatusFilter(event.target.value)}>
                <option value="all">All worker statuses</option>
                {['active', 'inactive', 'seasonal', 'on_leave'].map((status) => <option key={status} value={status}>{pretty(status)}</option>)}
              </select>
            )}
          </div>

          {activeView === 'tasks' && (
            <div className="wfTableWrap">
              <table className="wfTable">
                <thead><tr><th>Assignment</th><th>Block / worker</th><th>Planned date</th><th>Target / output</th><th>Labour</th><th>Status</th><th>Update</th></tr></thead>
                <tbody>
                  {filteredTasks.map((task) => {
                    const worker = task.assignedWorkerCode ? workerByCode.get(task.assignedWorkerCode) : undefined;
                    const isUpdating = saving === `status:${task._id}`;
                    return (
                      <tr key={task._id}>
                        <td><strong className="wfPrimaryCell">{task.title}</strong><small>{task.taskCode} · {task.activity}</small></td>
                        <td><strong>{task.plantationBlockId || 'Unallocated'}</strong><small>{worker?.displayName || task.assignedWorkerCode || 'Unassigned'}</small></td>
                        <td>{dateLabel(task.plannedDate)}</td>
                        <td><strong>{task.targetQuantity == null ? '—' : `${number(task.targetQuantity, 2)} ${task.unit || ''}`}</strong><small>Actual: {number(task.recordedOutput, 2)} {task.outputUnits?.join('/') || task.unit || ''}</small></td>
                        <td><strong>{number(task.recordedHours)} hrs</strong><small>{money(task.recordedLabourCostUgx)}</small></td>
                        <td><span className={`wfStatus wfStatus-${statusTone(task.status)}`}>{pretty(task.status)}</span></td>
                        <td>
                          {!['verified', 'cancelled'].includes(task.status) ? (
                            <select className="wfInlineSelect" aria-label={`Update status for ${task.taskCode}`} value="" disabled={Boolean(saving)} onChange={(event) => { if (event.target.value) void updateStatus(task._id, event.target.value); }}>
                              <option value="">{isUpdating ? 'Saving…' : 'Change'}</option>
                              {taskStatuses.filter((status) => status !== task.status).map((status) => <option key={status} value={status}>{pretty(status)}</option>)}
                            </select>
                          ) : <span className="wfMuted">No action</span>}
                        </td>
                      </tr>
                    );
                  })}
                  {!loading && filteredTasks.length === 0 && <tr><td colSpan={7}><div className="wfEmpty"><strong>No assignments found</strong><span>Try changing the search or status filter, or create a new assignment.</span></div></td></tr>}
                  {loading && <tr><td colSpan={7}><div className="wfEmpty">Loading workforce records…</div></td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {activeView === 'workers' && (
            <div className="wfTableWrap">
              <table className="wfTable">
                <thead><tr><th>Worker</th><th>Engagement</th><th>Contact</th><th>Daily rate</th><th>Status</th></tr></thead>
                <tbody>
                  {filteredWorkers.map((worker) => (
                    <tr key={worker._id}>
                      <td><strong className="wfPrimaryCell">{worker.displayName}</strong><small>{worker.workerCode}</small></td>
                      <td>{pretty(worker.workerType)}<small>{worker.skillsOrNotes || 'No skills or notes recorded'}</small></td>
                      <td>{worker.contactDetails || '—'}</td>
                      <td>{money(worker.defaultDailyRateUgx)}</td>
                      <td><span className={`wfStatus wfStatus-${statusTone(worker.status)}`}>{pretty(worker.status)}</span></td>
                    </tr>
                  ))}
                  {!loading && filteredWorkers.length === 0 && <tr><td colSpan={5}><div className="wfEmpty"><strong>No workers found</strong><span>Register a worker or adjust the filters.</span></div></td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {activeView === 'entries' && (
            <div className="wfTableWrap">
              <table className="wfTable">
                <thead><tr><th>Work date</th><th>Task</th><th>Worker</th><th>Time</th><th>Output</th><th>Labour cost</th><th>Notes</th></tr></thead>
                <tbody>
                  {[...entries].sort((a, b) => b.workDate.localeCompare(a.workDate)).map((entry) => {
                    const task = taskById.get(entry.taskId);
                    const worker = workerByCode.get(entry.workerCode);
                    return (
                      <tr key={entry._id}>
                        <td>{dateLabel(entry.workDate)}</td>
                        <td><strong>{task?.taskCode || entry.taskId}</strong><small>{task?.title || 'Task details unavailable'}</small></td>
                        <td>{worker?.displayName || entry.workerCode}</td>
                        <td>{number(entry.hoursWorked)} hrs</td>
                        <td>{number(entry.outputQuantity, 2)} {entry.outputUnit || 'units'}</td>
                        <td>{money(entry.labourCostUgx)}</td>
                        <td className="wfNotesCell">{entry.notes || '—'}</td>
                      </tr>
                    );
                  })}
                  {!loading && entries.length === 0 && <tr><td colSpan={7}><div className="wfEmpty"><strong>No labour entries yet</strong><span>Record completed work to build the labour history.</span></div></td></tr>}
                </tbody>
              </table>
            </div>
          )}
          <div className="wfTableFooter"><span>Showing {activeView === 'tasks' ? filteredTasks.length : activeView === 'workers' ? filteredWorkers.length : entries.length} records</span><span>Data is scoped to the selected organisation.</span></div>
        </div>

        <aside className="wfSidePanel">
          <div className="wfSidePanelHeading"><div className="wfEyebrow">QUICK ACTIONS</div><h2>Build your workforce</h2><p>Keep people, assignments and field records connected.</p></div>

          <details className="wfFormCard" open>
            <summary><span className="wfFormIcon">＋</span><span><strong>Register a worker</strong><small>Add a person to the workforce register</small></span><span className="wfSummaryChevron">⌄</span></summary>
            <form onSubmit={saveWorker} className="wfForm">
              <label>Worker code<input value={workerForm.workerCode} onChange={(event) => setWorkerForm({ ...workerForm, workerCode: event.target.value })} placeholder="e.g. WRK-001" required /></label>
              <label>Full name<input value={workerForm.displayName} onChange={(event) => setWorkerForm({ ...workerForm, displayName: event.target.value })} placeholder="Worker's full name" required /></label>
              <label>Contact details<input value={workerForm.contactDetails} onChange={(event) => setWorkerForm({ ...workerForm, contactDetails: event.target.value })} placeholder="Phone or other contact" /></label>
              <div className="wfFormGrid">
                <label>Worker type<select value={workerForm.workerType} onChange={(event) => setWorkerForm({ ...workerForm, workerType: event.target.value })}>{['field_worker', 'supervisor', 'contractor', 'seasonal', 'other'].map((type) => <option key={type} value={type}>{pretty(type)}</option>)}</select></label>
                <label>Status<select value={workerForm.status} onChange={(event) => setWorkerForm({ ...workerForm, status: event.target.value })}>{['active', 'inactive', 'seasonal', 'on_leave'].map((status) => <option key={status} value={status}>{pretty(status)}</option>)}</select></label>
              </div>
              <label>Default daily rate <span className="wfOptional">UGX · optional</span><input type="number" min="0" step="1" value={workerForm.defaultDailyRateUgx} onChange={(event) => setWorkerForm({ ...workerForm, defaultDailyRateUgx: event.target.value })} placeholder="0" /></label>
              <label>Skills and notes<textarea rows={2} value={workerForm.skillsOrNotes} onChange={(event) => setWorkerForm({ ...workerForm, skillsOrNotes: event.target.value })} placeholder="Experience, capabilities, certifications…" /></label>
              <button className="wfButton wfButtonPrimary" type="submit" disabled={Boolean(saving)}>{saving === 'worker' ? 'Saving worker…' : 'Save worker'}</button>
            </form>
          </details>

          <details className="wfFormCard">
            <summary><span className="wfFormIcon">▤</span><span><strong>Create assignment</strong><small>Set a measurable field task</small></span><span className="wfSummaryChevron">⌄</span></summary>
            <form onSubmit={saveTask} className="wfForm">
              <label>Task code<input value={taskForm.taskCode} onChange={(event) => setTaskForm({ ...taskForm, taskCode: event.target.value })} placeholder="e.g. TASK-001" required /></label>
              <label>Assignment title<input value={taskForm.title} onChange={(event) => setTaskForm({ ...taskForm, title: event.target.value })} placeholder="e.g. Weed Block A north section" required /></label>
              <label>Activity<select value={taskForm.activity} onChange={(event) => setTaskForm({ ...taskForm, activity: event.target.value })}>{activities.map((activity) => <option key={activity}>{activity}</option>)}</select></label>
              <div className="wfFormGrid">
                <label>Plantation block<select value={taskForm.plantationBlockId} onChange={(event) => setTaskForm({ ...taskForm, plantationBlockId: event.target.value })}><option value="">Not allocated</option>{blocks.map((block) => <option key={block.blockId} value={block.blockId}>{block.blockId}</option>)}</select></label>
                <label>Assigned worker<select value={taskForm.assignedWorkerCode} onChange={(event) => setTaskForm({ ...taskForm, assignedWorkerCode: event.target.value })}><option value="">Unassigned</option>{workers.filter((worker) => worker.status === 'active').map((worker) => <option key={worker.workerCode} value={worker.workerCode}>{worker.workerCode} · {worker.displayName}</option>)}</select></label>
              </div>
              <div className="wfFormGrid">
                <label>Planned date<input type="date" value={taskForm.plannedDate} onChange={(event) => setTaskForm({ ...taskForm, plannedDate: event.target.value })} required /></label>
                <label>Priority<select value={taskForm.priority} onChange={(event) => setTaskForm({ ...taskForm, priority: event.target.value })}>{['low', 'normal', 'high', 'urgent'].map((priority) => <option key={priority}>{pretty(priority)}</option>)}</select></label>
              </div>
              <div className="wfFormGrid">
                <label>Target quantity<input type="number" min="0" step="any" value={taskForm.targetQuantity} onChange={(event) => setTaskForm({ ...taskForm, targetQuantity: event.target.value })} placeholder="Optional" /></label>
                <label>Unit<input value={taskForm.unit} onChange={(event) => setTaskForm({ ...taskForm, unit: event.target.value })} placeholder="e.g. seedlings" /></label>
              </div>
              <label>Instructions<textarea rows={2} value={taskForm.instructions} onChange={(event) => setTaskForm({ ...taskForm, instructions: event.target.value })} placeholder="Expected quality, safety requirements and work area…" /></label>
              <button className="wfButton wfButtonPrimary" type="submit" disabled={Boolean(saving)}>{saving === 'task' ? 'Creating assignment…' : 'Create assignment'}</button>
            </form>
          </details>

          <details className="wfFormCard">
            <summary><span className="wfFormIcon">◷</span><span><strong>Record labour</strong><small>Log time, output and direct cost</small></span><span className="wfSummaryChevron">⌄</span></summary>
            {tasks.length === 0 || workers.length === 0 ? (
              <div className="wfFormHint">Register at least one worker and create an assignment before recording labour.</div>
            ) : (
              <form onSubmit={saveEntry} className="wfForm">
                <label>Assignment<select value={entryForm.taskId} onChange={(event) => setEntryForm({ ...entryForm, taskId: event.target.value })} required>{tasks.map((task) => <option key={task._id} value={task._id}>{task.taskCode} · {task.title}</option>)}</select></label>
                <label>Worker<select value={entryForm.workerCode} onChange={(event) => setEntryForm({ ...entryForm, workerCode: event.target.value })} required>{workers.map((worker) => <option key={worker.workerCode} value={worker.workerCode}>{worker.workerCode} · {worker.displayName}</option>)}</select></label>
                <label>Work date<input type="date" value={entryForm.workDate} onChange={(event) => setEntryForm({ ...entryForm, workDate: event.target.value })} required /></label>
                <div className="wfFormGrid">
                  <label>Hours worked<input type="number" min="0.01" max="24" step="0.25" value={entryForm.hoursWorked} onChange={(event) => setEntryForm({ ...entryForm, hoursWorked: event.target.value })} placeholder="e.g. 7.5" required /></label>
                  <label>Output quantity<input type="number" min="0" step="any" value={entryForm.outputQuantity} onChange={(event) => setEntryForm({ ...entryForm, outputQuantity: event.target.value })} placeholder="e.g. 450" required /></label>
                </div>
                <div className="wfFormGrid">
                  <label>Output unit<input value={entryForm.outputUnit} onChange={(event) => setEntryForm({ ...entryForm, outputUnit: event.target.value })} placeholder="e.g. seedlings" /></label>
                  <label>Labour cost <span className="wfOptional">UGX</span><input type="number" min="0" step="1" value={entryForm.labourCostUgx} onChange={(event) => setEntryForm({ ...entryForm, labourCostUgx: event.target.value })} placeholder="e.g. 25000" required /></label>
                </div>
                <label>Work notes<textarea rows={2} value={entryForm.notes} onChange={(event) => setEntryForm({ ...entryForm, notes: event.target.value })} placeholder="Conditions, quality observations, issues…" /></label>
                <button className="wfButton wfButtonPrimary" type="submit" disabled={Boolean(saving)}>{saving === 'entry' ? 'Recording entry…' : 'Record labour entry'}</button>
              </form>
            )}
          </details>

          <div className="wfGuidance">
            <strong><span aria-hidden="true">✓</span> Good field-control practice</strong>
            <ul>
              <li>Verify quality and safety, not output quantity alone.</li>
              <li>Compare like-for-like activities and working conditions.</li>
              <li>Labour cost excludes materials, transport, tools and overheads.</li>
              <li>Reconcile labour records before posting finance transactions.</li>
            </ul>
          </div>
        </aside>
      </section>
      <footer className="wfFooter">FORESTOS WORKFORCE · Labour records remain separate from finance transactions until reconciled.</footer>
    </main>
  );
}

import type { ReactNode } from 'react';

type Tone = 'neutral' | 'warn' | 'danger' | 'success' | 'info';

export function MetricCard({ label, value, detail, tone = 'neutral' }: { label: string; value: string; detail?: string; tone?: Tone }) {
  return <article className={`fm-metric-card fm-metric-card--${tone}`}><span className="fm-metric-label">{label}</span><strong className="fm-metric-value">{value}</strong>{detail ? <small className="fm-metric-detail">{detail}</small> : null}</article>;
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { key: T; label: string }[]; value: T; onChange: (value: T) => void }) {
  return <div className="fm-segmented" role="group" aria-label="Filter feature register">{options.map(option => <button key={option.key} type="button" className={option.key === value ? 'is-active' : ''} aria-pressed={option.key === value} onClick={() => onChange(option.key)}>{option.label}</button>)}</div>;
}

type BadgeTone = 'success' | 'warn' | 'danger' | 'neutral' | 'info';
export function Badge({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  return <span className={`fm-badge fm-badge--${tone}`}>{label}</span>;
}

export function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="fm-form-section"><h3>{title}</h3><div className="fm-form-section-grid">{children}</div></section>;
}

export function CollapsibleSection({ title, open, onToggle, actionLabel, children }: { title: string; open: boolean; onToggle: () => void; actionLabel?: string; children: ReactNode }) {
  return <section className="fm-panel fm-collapsible"><div className="fm-collapsible-heading"><h2>{title}</h2>{actionLabel ? <button className="fm-btn fm-btn--secondary fm-btn--small" type="button" onClick={onToggle}>{actionLabel}</button> : <button className="fm-btn fm-btn--quiet fm-btn--small" type="button" onClick={onToggle}>{open ? 'Collapse' : 'Expand'}</button>}</div>{open ? <div className="fm-collapsible-content">{children}</div> : null}</section>;
}

export function NoticeBanner({ message, tone = 'info' }: { message: string; tone?: 'success' | 'error' | 'info' }) {
  return <div className={`fm-message is-${tone}`} role={tone === 'error' ? 'alert' : 'status'} aria-live="polite">{message}</div>;
}

export function Callout({ title, tone = 'warn', children }: { title: string; tone?: 'warn' | 'info'; children: ReactNode }) {
  return <aside className={`fm-callout fm-callout--${tone}`}><strong>{title}</strong><div>{children}</div></aside>;
}

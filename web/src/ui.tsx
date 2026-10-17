import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, ApiError } from './api';

export const fmtN = (v: number | null | undefined, d = 2) => v == null || Number.isNaN(v) ? '—' : v.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: d });
export const fmtM = (v: number | null | undefined) => v == null ? '—' : v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtPct = (v: number | null | undefined, d = 1) => v == null ? 'non calculable' : `${(v * 100).toLocaleString('fr-FR', { maximumFractionDigits: d })} %`;
export const today = () => new Date().toISOString().slice(0, 10);

type Toast = { kind: 'good' | 'bad' | 'warn' | 'info'; text: string } | null;
const ToastCtx = createContext<(t: Toast) => void>(() => {});
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [t, setT] = useState<Toast>(null);
  useEffect(() => { if (t) { const h = setTimeout(() => setT(null), t.kind === 'bad' ? 9000 : 4500); return () => clearTimeout(h); } }, [t]);
  return <ToastCtx.Provider value={setT}>{children}{t && <div className="toast"><div className={`alert ${t.kind}`} role="status" onClick={() => setT(null)}>{t.text}</div></div>}</ToastCtx.Provider>;
}
export const useToast = () => useContext(ToastCtx);
export function useRun() {
  const toast = useToast();
  return useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    try {
      const r: any = await fn();
      const w = r?._warnings?.length ? ` — ${r._warnings.join(' ; ')}` : '';
      if (ok || w) toast({ kind: w ? 'warn' : 'good', text: `${ok ?? 'Enregistré'}${w}` });
      return r;
    } catch (e) {
      const err = e as ApiError;
      const det = err.details?.missing ? ` : ${err.details.missing.map((m: any) => m.label).join(' ; ')}` : '';
      toast({ kind: 'bad', text: `${err.message}${det}` });
      return undefined;
    }
  }, [toast]);
}

export function useApi<T = any>(url: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!url) return;
    let alive = true; setLoading(true);
    api.get<T>(url).then(d => { if (alive) { setData(d); setError(null); } }).catch(e => alive && setError(e.message)).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [url, n, ...deps]);
  return { data, error, loading, reload: () => setN(x => x + 1) };
}

export function Badge({ kind, children }: { kind?: string; children: React.ReactNode }) { return <span className={`badge ${kind ?? ''}`}>{children}</span>; }
const STATUS_KIND: Record<string, string> = {
  valide: 'good', accepte: 'good', acceptee: 'good', approuve: 'good', approuvee: 'good', conforme: 'good', cloturee: 'good', termine: 'good', levee_acceptee: 'good', contradictoire_valide: 'good', livree: 'good', clos: 'good', autorise: 'good', leve: 'good', recu: 'good', resolu: 'good', applique: 'good', realisee: 'good',
  accepte_avec_observations: 'warn', a_verifier: 'warn', soumis: 'info', en_examen: 'info', soumise: 'info', controlee: 'info', presente: 'info', en_cours: 'info', a_valider: 'warn', corrige: 'warn', extrait: 'warn', planifie: 'info', evalue: 'info',
  refuse: 'bad', refusee: 'bad', a_resoumettre: 'bad', non_conforme: 'bad', ouverte: 'bad', ouvert: 'bad', conteste: 'bad', suspendu: 'bad', critique: 'bad', majeure: 'warn',
};
export function Status({ v, labels }: { v: string | null | undefined; labels?: Record<string, string> }) {
  if (!v) return <span className="muted">—</span>;
  return <Badge kind={STATUS_KIND[v]}>{labels?.[v] ?? v.replace(/_/g, ' ')}</Badge>;
}
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return <div className="modal-bg" onMouseDown={e => e.target === e.currentTarget && onClose()}>
    <div className="modal" style={wide ? { width: 'min(1200px,100%)' } : undefined} role="dialog" aria-label={title}>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}><h2 style={{ margin: 0 }}>{title}</h2><button onClick={onClose} aria-label="Fermer">✕</button></div>
      {children}
    </div></div>;
}
export function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) {
  return <div className="tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
export function Empty({ children }: { children: React.ReactNode }) { return <div className="empty">{children}</div>; }
export function Loading({ error }: { error?: string | null }) { return error ? <div className="alert bad">{error}</div> : <div className="empty">Chargement…</div>; }
export function Kpi({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return <div className="card kpi"><div className="l">{label}</div><div className="v">{value}</div>{sub && <div className="s">{sub}</div>}</div>;
}
export function usePersisted<T>(key: string, init: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => { try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : init; } catch { return init; } });
  return [v, (x: T) => { setV(x); try { localStorage.setItem(key, JSON.stringify(x)); } catch { /* stockage indisponible */ } }];
}
export function download(url: string) { window.location.href = url; }

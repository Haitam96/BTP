import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { RESOURCE_MAP, type Field, type Resource } from '../../shared/resources';
import { api, R, P } from './api';
import { Modal, Status, useRun, fmtN, fmtM, Empty, usePersisted } from './ui';

export interface Perms { role: string; write: Record<string, boolean>; actions: Record<string, boolean> }
export const PermCtx = createContext<Perms>({ role: 'lecteur', write: {}, actions: {} });
export const usePerms = () => useContext(PermCtx);

// Cache des listes d'options (références)
const cache = new Map<string, Promise<{ id: number; label: string }[]>>();
export const invalidate = (res?: string) => { if (res) cache.delete(res); else cache.clear(); };
export function useOptions(res: string | undefined) {
  const [opts, setOpts] = useState<{ id: number; label: string }[]>([]);
  useEffect(() => {
    if (!res) return;
    if (!cache.has(res)) cache.set(res, api.get(R(res, '?mode=options')).catch(() => []));
    cache.get(res)!.then(setOpts);
  }, [res]);
  return opts;
}
export function RefLabel({ res, id }: { res: string; id: number | null }) {
  const o = useOptions(id == null ? undefined : res);
  if (id == null) return <span className="muted">—</span>;
  return <>{o.find(x => x.id === id)?.label ?? `#${id}`}</>;
}

export function FieldInput({ f, value, onChange, filter }: { f: Field; value: any; onChange: (v: any) => void; filter?: (o: { id: number; label: string }) => boolean }) {
  const opts = useOptions(f.type === 'ref' ? f.ref : undefined);
  const common = { id: `f-${f.name}`, 'aria-label': f.label };
  switch (f.type) {
    case 'textarea': return <textarea {...common} value={value ?? ''} onChange={e => onChange(e.target.value)} />;
    case 'bool': return <select {...common} value={value ? '1' : '0'} onChange={e => onChange(e.target.value === '1')}><option value="0">Non</option><option value="1">Oui</option></select>;
    case 'select': return <select {...common} value={value ?? ''} onChange={e => onChange(e.target.value || null)}><option value="">—</option>{Object.entries(f.options!).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
    case 'ref': return <select {...common} value={value ?? ''} onChange={e => onChange(e.target.value ? Number(e.target.value) : null)}><option value="">—</option>{opts.filter(filter ?? (() => true)).map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select>;
    case 'date': return <input {...common} type="date" value={value ?? ''} onChange={e => onChange(e.target.value || null)} />;
    case 'int': case 'num': case 'money': return <input {...common} inputMode="decimal" value={value ?? ''} placeholder="vide = non renseigné" onChange={e => onChange(e.target.value === '' ? null : e.target.value)} />;
    default: return <input {...common} value={value ?? ''} onChange={e => onChange(e.target.value)} />;
  }
}

export function ResourceForm({ res, initial, fixed, onSaved, onCancel }: { res: Resource; initial?: any; fixed?: Record<string, unknown>; onSaved: (row: any) => void; onCancel: () => void }) {
  const [v, setV] = useState<any>(() => ({ ...(initial ?? {}), ...(fixed ?? {}) }));
  const [reason, setReason] = useState('');
  const run = useRun();
  const fields = res.fields.filter(f => !(fixed && f.name in fixed));
  const save = async () => {
    const body: any = {};
    for (const f of res.fields) if (!f.readonly && f.name in v && (!initial || v[f.name] !== initial[f.name])) body[f.name] = v[f.name];
    if (initial && res.key === 'prices') body._reason = reason || undefined;
    const r = await run(() => initial?.id ? api.patch(R(res.key, `/${initial.id}`), body) : api.post(R(res.key), { ...body, ...(fixed ?? {}) }), initial ? 'Modification enregistrée' : 'Créé');
    if (r) { invalidate(res.key); onSaved(r); }
  };
  return <div>
    <div className="form">
      {fields.map(f => <label key={f.name} className={`f ${f.type === 'textarea' ? 'full' : ''}`} htmlFor={`f-${f.name}`}>
        <span>{f.label}{f.required ? ' *' : ''}{f.readonly ? ' (workflow)' : ''}</span>
        {f.readonly ? <span>{f.type === 'select' ? <Status v={v[f.name]} labels={f.options} /> : String(v[f.name] ?? '—')}</span> : <FieldInput f={f} value={v[f.name]} onChange={x => setV({ ...v, [f.name]: x })} />}
        {f.help && <span className="muted small">{f.help}</span>}
      </label>)}
      {initial && res.key === 'prices' && <label className="f full">Motif de la correction (historisé)<input value={reason} onChange={e => setReason(e.target.value)} /></label>}
    </div>
    <div className="row" style={{ marginTop: 12 }}><button className="primary" onClick={save}>Enregistrer</button><button onClick={onCancel}>Annuler</button></div>
  </div>;
}

export function Cell({ f, v }: { f: Field; v: any }) {
  if (v == null || v === '') return <span className="muted">—</span>;
  switch (f.type) {
    case 'bool': return <>{v ? 'Oui' : 'Non'}</>;
    case 'select': return <Status v={v} labels={f.options} />;
    case 'ref': return <RefLabel res={f.ref!} id={v} />;
    case 'money': return <>{fmtM(v)}</>;
    case 'num': return <>{fmtN(v, 3)}</>;
    case 'textarea': return <span title={v}>{String(v).length > 90 ? String(v).slice(0, 90) + '…' : v}</span>;
    default: return <>{String(v)}</>;
  }
}

export function ResourceTable({ resKey, filter, title, actions, onRow, columns, defaults, compact, reloadKey, noAdd }: {
  resKey: string; filter?: Record<string, unknown>; title?: string; actions?: (row: any, reload: () => void) => React.ReactNode;
  onRow?: (row: any) => void; columns?: string[]; defaults?: Record<string, unknown>; compact?: boolean; reloadKey?: unknown; noAdd?: boolean;
}) {
  const res = RESOURCE_MAP[resKey];
  const perms = usePerms(); const canWrite = !!perms.write[resKey];
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<any | null>(null);
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 } | null>(null);
  const [cols, setCols] = usePersisted<string[]>(`cols:${resKey}`, columns ?? res.fields.filter(f => f.list).map(f => f.name));
  const [group, setGroup] = useState('');
  const [chooser, setChooser] = useState(false);
  const [bulk, setBulk] = useState(false);
  const run = useRun();
  const qs = new URLSearchParams(Object.entries(filter ?? {}).map(([k, v]) => [k, String(v)])).toString();
  const load = () => api.get(R(resKey, `?${qs}`)).then(r => { setRows(r); setErr(null); }).catch(e => setErr(e.message));
  useEffect(() => { load(); }, [resKey, qs, reloadKey]);
  const fieldOf = (n: string) => res.fields.find(f => f.name === n)!;
  const visible = cols.map(fieldOf).filter(Boolean);
  const shown = useMemo(() => {
    let r = (rows ?? []).filter(x => !q || JSON.stringify(x).toLowerCase().includes(q.toLowerCase()));
    if (sort) r = [...r].sort((a, b) => (a[sort.k] ?? '') > (b[sort.k] ?? '') ? sort.dir : (a[sort.k] ?? '') < (b[sort.k] ?? '') ? -sort.dir : 0);
    if (group) r = [...r].sort((a, b) => String(a[group] ?? '').localeCompare(String(b[group] ?? '')));
    return r;
  }, [rows, q, sort, group]);
  const del = async (row: any) => { if (!confirm('Supprimer cet élément ? L\'opération est journalisée.')) return; if (await run(() => api.del(R(resKey, `/${row.id}`)), 'Supprimé')) { invalidate(resKey); load(); } };
  const exportCsv = () => {
    const lines = [visible.map(f => f.label), ...shown.map(r => visible.map(f => r[f.name] ?? ''))].map(l => l.map(x => `"${String(x).replace(/"/g, '""')}"`).join(';'));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${resKey}.csv`; a.click();
  };
  let lastGroup: unknown = Symbol();
  return <div className={compact ? '' : 'card'}>
    <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
      <h3 style={{ margin: 0 }}>{title ?? res.label} {rows && <span className="muted small">({shown.length})</span>}</h3>
      <div className="row">
        <input placeholder="Rechercher…" value={q} onChange={e => setQ(e.target.value)} style={{ width: 160 }} aria-label="Rechercher" />
        <select value={group} onChange={e => setGroup(e.target.value)} aria-label="Regrouper par"><option value="">Sans regroupement</option>{res.fields.filter(f => ['select', 'ref', 'bool'].includes(f.type)).map(f => <option key={f.name} value={f.name}>Par {f.label.toLowerCase()}</option>)}</select>
        {!compact && <SavedFilters view={`table:${resKey}`} current={{ q, group, cols, sort }} onApply={c => { setQ(c.q ?? ''); setGroup(c.group ?? ''); if (Array.isArray(c.cols)) setCols(c.cols); setSort(c.sort ?? null); }} />}
        <button className="small" onClick={() => setChooser(!chooser)}>Colonnes</button>
        <button className="small" onClick={exportCsv}>CSV</button>
        {canWrite && !noAdd && <button className="small" onClick={() => setBulk(true)}>Saisie en masse</button>}
        {canWrite && !noAdd && <button className="primary small" onClick={() => setEdit({})}>+ Ajouter</button>}
      </div>
    </div>
    {chooser && <div className="chips" style={{ marginBottom: 8 }}>{res.fields.map(f => <label key={f.name} className="badge"><input type="checkbox" checked={cols.includes(f.name)} onChange={e => setCols(e.target.checked ? [...cols, f.name] : cols.filter(c => c !== f.name))} /> {f.label}</label>)}</div>}
    {err && <div className="alert bad">{err}</div>}
    {!rows ? <div className="empty">Chargement…</div> : !rows.length ? <Empty>Aucun élément. {canWrite ? 'Utilisez « + Ajouter » ou la saisie en masse.' : ''}</Empty> :
      <div className="tbl-wrap"><table><thead><tr>{visible.map(f => <th key={f.name} className={['num', 'money', 'int'].includes(f.type) ? 'num' : ''} onClick={() => setSort({ k: f.name, dir: sort?.k === f.name && sort.dir === 1 ? -1 : 1 })}>{f.label}{sort?.k === f.name ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</th>)}<th /></tr></thead>
        <tbody>{shown.map(r => {
          const g = group ? r[group] : null; const head = group && g !== lastGroup; lastGroup = g;
          return <React.Fragment key={r.id}>
            {head && <tr className="group"><td colSpan={visible.length + 1}><Cell f={fieldOf(group)} v={g} /></td></tr>}
            <tr onClick={() => onRow?.(r)} style={onRow ? { cursor: 'pointer' } : undefined}>
              {visible.map(f => <td key={f.name} className={['num', 'money', 'int'].includes(f.type) ? 'num' : ''}><Cell f={f} v={r[f.name]} /></td>)}
              <td style={{ whiteSpace: 'nowrap' }} onClick={e => e.stopPropagation()}>
                {actions?.(r, load)}
                {canWrite && <button className="small" onClick={() => setEdit(r)}>Modifier</button>}
                {canWrite && !res.noDelete && <button className="small danger" onClick={() => del(r)} aria-label="Supprimer">✕</button>}
              </td></tr></React.Fragment>;
        })}</tbody></table></div>}
    {edit && <Modal title={`${edit.id ? 'Modifier' : 'Ajouter'} — ${res.label}`} onClose={() => setEdit(null)}>
      <ResourceForm res={res} initial={edit.id ? edit : { ...(defaults ?? {}) }} fixed={edit.id ? undefined : filter} onCancel={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />
    </Modal>}
    {bulk && <BulkEntry res={res} fixed={filter} onClose={() => { setBulk(false); load(); }} />}
  </div>;
}

/** Saisie en masse : collez des lignes copiées depuis Excel (tabulations) dans l'ordre des colonnes indiquées. */
function BulkEntry({ res, fixed, onClose }: { res: Resource; fixed?: Record<string, unknown>; onClose: () => void }) {
  const fields = res.fields.filter(f => !f.readonly && !(fixed && f.name in fixed) && (f.list || f.required));
  const [text, setText] = useState('');
  const [log, setLog] = useState<string[]>([]);
  const refs = Object.fromEntries(fields.filter(f => f.type === 'ref').map(f => [f.name, f.ref!]));
  const [optMaps, setOptMaps] = useState<Record<string, { id: number; label: string }[]>>({});
  useEffect(() => { Promise.all(Object.entries(refs).map(async ([k, r]) => [k, await api.get(R(r, '?mode=options'))] as const)).then(e => setOptMaps(Object.fromEntries(e))); }, []);
  const go = async () => {
    const out: string[] = [];
    for (const [i, line] of text.split(/\r?\n/).filter(l => l.trim()).entries()) {
      const cells = line.split('\t'); const body: any = { ...(fixed ?? {}) };
      fields.forEach((f, j) => {
        let v: any = cells[j]?.trim(); if (v === undefined || v === '') return;
        if (f.type === 'ref') { const o = optMaps[f.name]?.find(x => x.label === v || x.label.startsWith(v + ' ') || String(x.id) === v); v = o?.id ?? v; }
        if (f.type === 'bool') v = /^(1|oui|o|vrai|x)$/i.test(v);
        if (f.type === 'select') { const e = Object.entries(f.options!).find(([k, l]) => k === v || l.toLowerCase() === v.toLowerCase()); v = e?.[0] ?? v; }
        body[f.name] = v;
      });
      try { await api.post(R(res.key), body); out.push(`Ligne ${i + 1} : créée`); } catch (e: any) { out.push(`Ligne ${i + 1} : ERREUR — ${e.message}`); }
    }
    invalidate(res.key); setLog(out);
  };
  return <Modal title={`Saisie en masse — ${res.label}`} onClose={onClose} wide>
    <p className="small">Collez des lignes (copiées d'Excel, séparées par des tabulations) dans l'ordre : <b>{fields.map(f => f.label).join(' | ')}</b>. Les cellules vides restent « non renseignées ». Chaque ligne est contrôlée par le serveur.</p>
    <textarea style={{ minHeight: 160, fontFamily: 'monospace' }} value={text} onChange={e => setText(e.target.value)} aria-label="Lignes à importer" />
    <div className="row" style={{ marginTop: 8 }}><button className="primary" onClick={go} disabled={!text.trim()}>Créer les lignes</button><button onClick={onClose}>Fermer</button></div>
    {log.length > 0 && <pre>{log.join('\n')}</pre>}
  </Modal>;
}

export function Uploader({ entityType, entityId, onDone, label = 'Joindre un fichier', extra, accept }: { entityType?: string; entityId?: number; onDone?: (f: any) => void; label?: string; extra?: Record<string, string>; accept?: string }) {
  const run = useRun();
  const [busy, setBusy] = useState(false);
  return <label className="btn small" style={{ opacity: busy ? .6 : 1 }}>
    {busy ? 'Envoi…' : label}
    <input type="file" hidden accept={accept ?? '.pdf,.xlsx,.docx,.csv,.jpg,.jpeg,.png,.webp'} onChange={async e => {
      const file = e.target.files?.[0]; if (!file) return;
      const fd = new FormData();
      if (entityType) fd.append('entity_type', entityType); if (entityId) fd.append('entity_id', String(entityId));
      for (const [k, v] of Object.entries(extra ?? {})) fd.append(k, v);
      if (file.type.startsWith('image/') && file.lastModified) fd.append('taken_at', new Date(file.lastModified).toISOString());
      fd.append('file', file);
      setBusy(true); const r = await run(() => api.upload(P('/files'), fd), 'Fichier enregistré'); setBusy(false);
      e.target.value = ''; if (r) onDone?.(r);
    }} />
  </label>;
}

export function FileList({ entityType, entityId, reloadKey }: { entityType: string; entityId: number; reloadKey?: unknown }) {
  const [files, setFiles] = useState<any[]>([]);
  useEffect(() => { api.get(P(`/files?entity_type=${entityType}&entity_id=${entityId}`)).then(setFiles).catch(() => setFiles([])); }, [entityType, entityId, reloadKey]);
  if (!files.length) return <span className="muted small">Aucune pièce jointe</span>;
  return <ul className="small">{files.map(f => <li key={f.id}><a href={P(`/files/${f.id}/download`)}>{f.file_name}</a> <span className="muted">— {Math.round(f.size / 1024)} Ko, {f.uploader ?? ''} {f.taken_at ? `, prise le ${f.taken_at.slice(0, 16).replace('T', ' ')}` : ''}</span></li>)}</ul>;
}

/** Filtres enregistrés d'une vue : personnels, ou partagés avec les membres du projet. Liste chargée à la demande. */
export function SavedFilters({ view, current, onApply }: { view: string; current: unknown; onApply: (cfg: any) => void }) {
  const [list, setList] = useState<any[] | null>(null); const run = useRun(); const perms = usePerms();
  const load = () => api.get<any[]>(P(`/saved_filters?view=${encodeURIComponent(view)}`)).then(setList).catch(() => setList([]));
  const mine = (list ?? []).filter(f => f.mine);
  return <>
    <select aria-label="Filtres enregistrés" value="" onFocus={() => { if (!list) load(); }} onMouseDown={() => { if (!list) load(); }}
      onChange={e => { const f = list?.find(x => String(x.id) === e.target.value); if (f) onApply(f.config); }}>
      <option value="">Filtres enregistrés…</option>
      {(list ?? []).map(f => <option key={f.id} value={f.id}>{f.name}{f.shared ? ' [partagé]' : ''}{f.mine ? '' : ` — ${f.owner}`}</option>)}
    </select>
    <button className="small" onClick={async () => {
      const name = prompt('Nom du filtre (un nom existant est remplacé)'); if (!name) return;
      const shared = perms.role !== 'lecteur' && confirm('Partager ce filtre avec les membres du projet ?');
      if (await run(() => api.post(P('/saved_filters'), { view, name, config: current, shared }), 'Filtre enregistré')) load();
    }}>Enregistrer le filtre</button>
    {mine.length > 0 && <button className="small" onClick={async () => {
      const name = prompt(`Nom du filtre à supprimer : ${mine.map(f => f.name).join(', ')}`); const f = mine.find(x => x.name === name);
      if (f && await run(() => api.del(P(`/saved_filters/${f.id}`)), 'Filtre supprimé')) load();
    }}>Supprimer un filtre</button>}
  </>;
}

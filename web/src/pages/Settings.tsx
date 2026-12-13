import React, { useState } from 'react';
import { api, P } from '../api';
import { ResourceTable, usePerms, useOptions } from '../resource';
import { Tabs, useApi, Loading, useRun, Empty } from '../ui';
import { ROLES } from '../../../shared/resources';

export default function Settings({ project, reloadProject }: { project: any; reloadProject: () => void }) {
  const [tab, setTab] = useState('projet');
  const { data: me } = useApi<any>('/api/auth/me');
  return <div><h1>Paramètres</h1>
    <Tabs value={tab} onChange={setTab} tabs={[['projet', 'Projet'], ['calendriers', 'Calendriers'], ['membres', 'Utilisateurs et rôles'], ['compte', 'Mon compte'], ...(me?.is_superadmin ? [['plateforme', 'Comptes de la plateforme'] as [string, string]] : []), ['audit', 'Journal d\'audit'], ['sauvegarde', 'Sauvegarde']]} />
    {tab === 'compte' && <MyAccount me={me} />}
    {tab === 'plateforme' && me?.is_superadmin ? <PlatformUsers meId={me.id} /> : null}
    {tab === 'projet' && <ProjectForm project={project} onSaved={reloadProject} />}
    {tab === 'calendriers' && <><p className="small muted">Jours travaillés lundi → dimanche (1 = travaillé). Les jours fériés et exceptions (Ramadan, intempéries prévues…) se saisissent ci-dessous. Changer de calendrier recalcule le planning et les échéances.</p><ResourceTable resKey="calendars" /><ResourceTable resKey="calendar_exceptions" /></>}
    {tab === 'membres' && <Members />}
    {tab === 'audit' && <Audit />}
    {tab === 'sauvegarde' && <div className="card"><p>Sauvegarde et restauration se font côté serveur (voir docs/sauvegarde.md) :</p><pre>npm run backup            # copie cohérente de la base + pièces dans backups/AAAA-MM-JJ…
npm run restore -- backups/&lt;dossier&gt;   # serveur arrêté</pre></div>}
  </div>;
}

function ProjectForm({ project, onSaved }: { project: any; onSaved: () => void }) {
  const [v, setV] = useState<any>(project); const run = useRun(); const perms = usePerms();
  const cals = useOptions('calendars');
  const F = (k: string, l: string, type = 'text') => <label className="f" key={k}>{l}<input type={type} value={v[k] ?? ''} onChange={e => setV({ ...v, [k]: e.target.value })} /></label>;
  const can = perms.role === 'admin_projet' || perms.role === 'conducteur';
  return <div className="card">
    <div className="form">
      {F('name', 'Nom')}{F('nature', 'Nature des travaux')}{F('location', 'Localisation')}{F('client', 'Maître d\'ouvrage')}{F('contract_reference', 'Référence du marché')}{F('currency', 'Devise')}
      <label className="f">Régime des prix<select value={v.price_tax_regime ?? ''} onChange={e => setV({ ...v, price_tax_regime: e.target.value })}><option value="">À confirmer</option><option value="HT">HT</option><option value="TTC">TTC</option></select></label>
      {F('start_date', 'Date de démarrage (OS)', 'date')}{F('contract_duration_days', 'Délai contractuel (jours)', 'number')}
      <label className="f">Base du délai<select value={v.contract_duration_basis ?? ''} onChange={e => setV({ ...v, contract_duration_basis: e.target.value })}><option value="">À confirmer</option><option value="calendaires">Jours calendaires</option><option value="ouvres">Jours ouvrés</option></select></label>
      {F('contract_end_date', 'Date de fin contractuelle (si fixée)', 'date')}
      <label className="f">Calendrier par défaut<select value={v.default_calendar_id ?? ''} onChange={e => setV({ ...v, default_calendar_id: Number(e.target.value) || null })}><option value="">—</option>{cals.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
      <label className="f">Délais de préparation exprimés en<select value={v.prep_day_basis} onChange={e => setV({ ...v, prep_day_basis: e.target.value })}><option value="ouvres">Jours ouvrés</option><option value="calendaires">Jours calendaires</option></select></label>
      <label className="f">Commande possible avant approbation ?<select value={v.order_before_approval_allowed ? '1' : '0'} onChange={e => setV({ ...v, order_before_approval_allowed: e.target.value === '1' ? 1 : 0 })}><option value="0">Non (par défaut)</option><option value="1">Oui, si la procédure du marché l'autorise</option></select></label>
      <label className="f full">Notes<textarea value={v.notes ?? ''} onChange={e => setV({ ...v, notes: e.target.value })} /></label>
    </div>
    {can && <button className="primary" style={{ marginTop: 10 }} onClick={async () => { const body: any = {}; for (const k of ['name', 'nature', 'location', 'client', 'contract_reference', 'currency', 'price_tax_regime', 'start_date', 'contract_duration_days', 'contract_duration_basis', 'contract_end_date', 'default_calendar_id', 'prep_day_basis', 'order_before_approval_allowed', 'notes']) body[k] = v[k]; if (body.contract_duration_days) body.contract_duration_days = Number(body.contract_duration_days); if (await run(() => api.patch(P(''), body), 'Projet mis à jour')) onSaved(); }}>Enregistrer</button>}
  </div>;
}

function Members() {
  const { data, reload } = useApi<any[]>(P('/members')); const perms = usePerms(); const run = useRun();
  const [v, setV] = useState<any>({ role: 'lecteur' });
  if (!data) return <Loading />;
  return <div className="card">
    <table><thead><tr><th>Nom</th><th>Courriel</th><th>Rôle</th><th /></tr></thead><tbody>{data.map(m => <tr key={m.id}><td>{m.name}</td><td>{m.email}</td><td>{ROLES[m.role as keyof typeof ROLES]}</td>
      <td>{perms.actions.manage_members && <button className="small danger" onClick={async () => { if (confirm('Retirer ce membre du projet ?') && await run(() => api.del(P(`/members/${m.id}`)), 'Retiré')) reload(); }}>Retirer</button>}</td></tr>)}</tbody></table>
    {perms.actions.manage_members && <><h3>Ajouter / modifier un membre</h3><div className="form">
      <label className="f">Courriel<input value={v.email ?? ''} onChange={e => setV({ ...v, email: e.target.value })} /></label>
      <label className="f">Nom<input value={v.name ?? ''} onChange={e => setV({ ...v, name: e.target.value })} /></label>
      <label className="f">Rôle<select value={v.role} onChange={e => setV({ ...v, role: e.target.value })}>{Object.entries(ROLES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label className="f">Mot de passe initial (nouvel utilisateur)<input type="password" value={v.password ?? ''} onChange={e => setV({ ...v, password: e.target.value })} /></label>
    </div><button className="primary" style={{ marginTop: 8 }} onClick={async () => { if (await run(() => api.post(P('/members'), v), 'Membre enregistré')) { setV({ role: 'lecteur' }); reload(); } }}>Enregistrer</button></>}
    <p className="small muted">Les droits sont contrôlés côté serveur pour chaque requête ; un utilisateur ne voit que les projets dont il est membre.</p>
  </div>;
}

function Audit() {
  const { data } = useApi<any[]>(P('/audit'));
  if (!data) return <Loading />;
  if (!data.length) return <Empty>Aucun événement</Empty>;
  return <div className="tbl-wrap" style={{ maxHeight: '70vh' }}><table><thead><tr><th>Date</th><th>Utilisateur</th><th>Action</th><th>Objet</th><th>Motif</th></tr></thead>
    <tbody>{data.map(a => <tr key={a.id}><td>{a.at}</td><td>{a.user_name ?? '—'}</td><td>{a.action}</td><td>{a.entity_type ?? ''} {a.entity_id ?? ''}</td><td className="small">{a.reason ?? ''}</td></tr>)}</tbody></table></div>;
}

function MyAccount({ me }: { me: any }) {
  const [v, setV] = useState({ current: '', next: '', confirm: '' }); const run = useRun();
  if (!me) return <Loading />;
  return <div className="card">
    <p>{me.name} — {me.email}{me.is_superadmin ? ' — administrateur de la plateforme' : ''}</p>
    <h3>Changer de mot de passe</h3>
    <div className="form">
      <label className="f">Mot de passe actuel<input type="password" autoComplete="current-password" value={v.current} onChange={e => setV({ ...v, current: e.target.value })} /></label>
      <label className="f">Nouveau mot de passe (10 caractères minimum)<input type="password" autoComplete="new-password" value={v.next} onChange={e => setV({ ...v, next: e.target.value })} /></label>
      <label className="f">Confirmation<input type="password" autoComplete="new-password" value={v.confirm} onChange={e => setV({ ...v, confirm: e.target.value })} /></label>
    </div>
    <button className="primary" style={{ marginTop: 8 }} disabled={!v.current || v.next.length < 10 || v.next !== v.confirm}
      onClick={async () => { if (await run(() => api.post('/api/auth/password', { current: v.current, next: v.next }), 'Mot de passe modifié')) setV({ current: '', next: '', confirm: '' }); }}>Enregistrer</button>
    {v.confirm && v.next !== v.confirm && <span className="small" style={{ marginLeft: 8, color: 'var(--bad)' }}>Les deux saisies diffèrent.</span>}
  </div>;
}

function PlatformUsers({ meId }: { meId: number }) {
  const { data, reload } = useApi<any[]>('/api/admin/users'); const run = useRun(); const [pw, setPw] = useState<{ email: string; pw: string } | null>(null);
  if (!data) return <Loading />;
  return <div className="card">
    <p className="small muted">Comptes de toute la plateforme (réservé à l'administrateur de la plateforme). Désactiver un compte ferme ses sessions ; l'historique et l'audit sont conservés. Les rôles se donnent projet par projet (onglet « Utilisateurs et rôles »).</p>
    {pw && <div className="alert warn">Mot de passe provisoire de {pw.email} : <code>{pw.pw}</code> — à transmettre par un canal sûr ; il ne sera plus affiché. L'utilisateur le change ensuite dans « Mon compte ».</div>}
    <div className="tbl-wrap"><table><thead><tr><th>Nom</th><th>Courriel</th><th>Projets et rôles</th><th>Dernière connexion</th><th>État</th><th /></tr></thead>
      <tbody>{data.map(u => <tr key={u.id}><td>{u.name}{u.is_superadmin ? ' (admin plateforme)' : ''}</td><td>{u.email}</td><td className="small">{u.projects ?? '—'}</td><td className="small">{u.last_login ?? '—'}</td>
        <td>{u.active ? 'Actif' : <span className="muted">Désactivé</span>}</td>
        <td style={{ whiteSpace: 'nowrap' }}>
          <button className="small" onClick={async () => { if (!confirm(`Générer un mot de passe provisoire pour ${u.email} ? Ses sessions seront fermées.`)) return; const r: any = await run(() => api.post(`/api/admin/users/${u.id}`, { reset_password: true }), 'Mot de passe réinitialisé'); if (r) setPw({ email: u.email, pw: r.temporary_password }); }}>Réinitialiser le mot de passe</button>
          {u.id !== meId && <button className={`small ${u.active ? 'danger' : ''}`} onClick={async () => { if (await run(() => api.post(`/api/admin/users/${u.id}`, { active: !u.active }), u.active ? 'Compte désactivé' : 'Compte réactivé')) reload(); }}>{u.active ? 'Désactiver' : 'Réactiver'}</button>}
        </td></tr>)}</tbody></table></div>
  </div>;
}

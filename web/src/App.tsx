import React, { useEffect, useState } from 'react';
import { api, setPid, P } from './api';
import { PermCtx, invalidate, type Perms } from './resource';
import { Badge, Loading, Modal, useRun, Empty } from './ui';
import Dashboard from './pages/Dashboard';
import Documents from './pages/Documents';
import Structure from './pages/Structure';
import Preparation from './pages/Preparation';
import Planning from './pages/Planning';
import Journal from './pages/Journal';
import Production from './pages/Production';
import Finance from './pages/Finance';
import Settings from './pages/Settings';
import { Workforce, Purchasing, Quality, Optimisation, Reports } from './pages/Misc';

export const NAV: [string, string, React.FC<any>][] = [
  ['synthese', 'Synthèse', Dashboard], ['documents', 'Documents et prix', Documents], ['structure', 'Structure et tâches', Structure],
  ['preparation', 'Préparation', Preparation], ['planning', 'Planning', Planning], ['journal', 'Journal de chantier', Journal],
  ['effectifs', 'Effectifs', Workforce], ['production', 'Production', Production], ['achats', 'Achats et stocks', Purchasing],
  ['qualite', 'Qualité, sécurité, réception', Quality], ['finances', 'Finances', Finance], ['optimisation', 'Optimisation', Optimisation],
  ['rapports', 'Rapports et exports', Reports], ['parametres', 'Paramètres', Settings],
];

function useHash() {
  const [h, setH] = useState(window.location.hash);
  useEffect(() => { const f = () => setH(window.location.hash); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  return h;
}
export const go = (path: string) => { window.location.hash = path; };

function Login({ onLogged }: { onLogged: (u: any) => void }) {
  const [email, setEmail] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState('');
  return <div className="login card">
    <h1>Pilotage de chantier</h1>
    <form onSubmit={async e => { e.preventDefault(); try { onLogged(await api.post('/api/auth/login', { email, password: pw })); } catch (x: any) { setErr(x.message); } }}>
      <div className="form" style={{ gridTemplateColumns: '1fr' }}>
        <label className="f">Courriel<input value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" /></label>
        <label className="f">Mot de passe<input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password" /></label>
        {err && <div className="alert bad">{err}</div>}
        <button className="primary" type="submit">Se connecter</button>
      </div>
    </form>
    <p className="muted small">Mode démonstration : après « npm run seed:demo », connectez-vous avec un compte « …@demo.invalid » (voir README). Ces comptes ne donnent accès qu'au projet fictif.</p>
  </div>;
}

function Projects({ user, onPick }: { user: any; onPick: (id: number) => void }) {
  const [list, setList] = useState<any[] | null>(null); const [create, setCreate] = useState(false); const [v, setV] = useState<any>({ currency: 'MAD' });
  const run = useRun();
  const load = () => api.get('/api/projects').then(setList);
  useEffect(() => { load(); }, []);
  if (!list) return <Loading />;
  return <div style={{ maxWidth: 860, margin: '30px auto', padding: '0 16px' }}>
    <div className="row" style={{ justifyContent: 'space-between' }}><h1>Projets</h1><span className="muted">{user.name}</span></div>
    {!list.length && <Empty>Aucun projet accessible. {user.is_superadmin ? 'Créez un projet.' : 'Demandez à un administrateur de vous ajouter.'}</Empty>}
    <div className="grid">{list.map(p => <div key={p.id} className="card" style={{ cursor: 'pointer' }} onClick={() => onPick(p.id)}>
      {p.is_demo ? <Badge kind="demo">DÉMONSTRATION — données fictives</Badge> : <Badge kind="info">Projet réel</Badge>}
      <h3>{p.name}</h3><div className="muted small">{p.code} — {p.location ?? 'localisation à renseigner'} — rôle : {p.role}</div>
    </div>)}</div>
    {user.is_superadmin && <button className="primary" onClick={() => setCreate(true)}>+ Nouveau projet</button>}
    {create && <Modal title="Nouveau projet" onClose={() => setCreate(false)}>
      <div className="form">
        {[['code', 'Code *'], ['name', 'Nom *'], ['nature', 'Nature des travaux'], ['location', 'Localisation'], ['client', 'Maître d\'ouvrage'], ['currency', 'Devise']].map(([k, l]) => <label key={k} className="f">{l}<input value={v[k] ?? ''} onChange={e => setV({ ...v, [k]: e.target.value })} /></label>)}
      </div>
      <p className="small muted">Un calendrier lundi–samedi « à confirmer » et les points à valider (OS, délai, régime HT/TTC) sont créés automatiquement.</p>
      <button className="primary" onClick={async () => { const r = await run(() => api.post('/api/projects', v), 'Projet créé'); if (r) { setCreate(false); load(); } }}>Créer</button>
    </Modal>}
  </div>;
}

export default function App() {
  const [user, setUser] = useState<any | undefined>(undefined);
  const hash = useHash();
  const [project, setProject] = useState<any | null>(null);
  const [perms, setPerms] = useState<Perms | null>(null);
  const [menu, setMenu] = useState(false);
  useEffect(() => { api.get('/api/auth/me').then(setUser).catch(() => setUser(null)); }, []);
  const m = /^#\/p\/(\d+)\/?([\w-]*)/.exec(hash);
  const pid = m ? Number(m[1]) : null; const page = m?.[2] || 'synthese';
  useEffect(() => {
    if (!pid || !user) return;
    setPid(pid); invalidate(); setProject(null); setPerms(null);
    api.get(P('')).then(setProject).catch(() => go('#/'));
    api.get(P('/meta/permissions')).then(setPerms);
  }, [pid, user]);
  useEffect(() => setMenu(false), [hash]);
  if (user === undefined) return <Loading />;
  if (!user) return <Login onLogged={setUser} />;
  if (!pid) return <Projects user={user} onPick={id => go(`#/p/${id}/synthese`)} />;
  if (!project || !perms) return <Loading />;
  const Page = (NAV.find(n => n[0] === page) ?? NAV[0])[2];
  return <PermCtx.Provider value={perms}>
    <div className="layout">
      <nav className={`side ${menu ? 'open' : ''}`} aria-label="Navigation">
        <div className="brand">Pilotage chantier</div>
        {NAV.map(([k, l]) => <a key={k} href={`#/p/${pid}/${k}`} className={k === page ? 'active' : ''}>{l}</a>)}
        <hr style={{ borderColor: 'var(--border)' }} />
        <a href="#/">Changer de projet</a>
        <a href="#/" onClick={async () => { await api.post('/api/auth/logout'); setUser(null); }}>Se déconnecter</a>
      </nav>
      <main className="main">
        <div className="topbar">
          <button className="menu-btn" onClick={() => setMenu(!menu)} aria-label="Menu">☰</button>
          <strong className="grow">{project.name}</strong>
          {project.is_demo ? <Badge kind="demo">DÉMONSTRATION</Badge> : null}
          <span className="muted small">{user.name} — {perms.role}</span>
        </div>
        {project.is_demo ? <div className="demo-banner">Mode démonstration : projet et données entièrement fictifs (numéros « FICTIF-… »). Rien ici ne provient d'un marché réel.</div> : null}
        <Page project={project} reloadProject={() => api.get(P('')).then(setProject)} />
      </main>
    </div>
  </PermCtx.Provider>;
}

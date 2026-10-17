import React, { useState } from 'react';
import { ResourceTable } from '../resource';
import { Tabs } from '../ui';
import { TaskDrawer } from './Preparation';

export default function Structure() {
  const [tab, setTab] = useState('taches');
  const [sel, setSel] = useState<any | null>(null);
  const [k, setK] = useState(0);
  return <div>
    <h1>Structure du chantier et tâches</h1>
    <Tabs value={tab} onChange={setTab} tabs={[['taches', 'Tâches'], ['liens', 'Liens tâche ↔ prix'], ['deps', 'Dépendances'], ['zones', 'Bâtiments, zones, niveaux'], ['ressources', 'Affectations de ressources']]} />
    {tab === 'taches' && <>
      <p className="small muted">Une tâche « préparation » ou « contrôle » est non valorisable : elle se relie aux prix concernés comme simple référence, sans facturation. Les interfaces avec les lots hors périmètre (réseaux, réservations, essais avant fermeture) sont des tâches « interface ».</p>
      <ResourceTable resKey="tasks" onRow={setSel} reloadKey={k} />
    </>}
    {tab === 'liens' && <>
      <p className="small muted">Un prix peut concerner plusieurs tâches/zones et une tâche plusieurs prix. La production est saisie une seule fois (par prix et zone) dans le journal : les liens portent des allocations prévisionnelles, jamais de quantité réalisée — pas de double comptage.</p>
      <ResourceTable resKey="task_prices" />
    </>}
    {tab === 'deps' && <><p className="small muted">Types : fin→début, début→début, fin→fin, début→fin ; décalage en jours ouvrés (négatif = chevauchement). Les cycles sont refusés à l'enregistrement.</p><ResourceTable resKey="dependencies" /></>}
    {tab === 'zones' && <ResourceTable resKey="locations" />}
    {tab === 'ressources' && <><p className="small muted">Id ressource = id de l'équipe ou du matériel (onglet Effectifs / Achats). Les surcharges sont signalées dans le planning, sans nivellement automatique.</p><ResourceTable resKey="resource_assignments" /></>}
    {sel && <TaskDrawer task={sel} onClose={() => { setSel(null); setK(k + 1); }} />}
  </div>;
}

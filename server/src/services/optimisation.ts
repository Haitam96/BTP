// Propositions d'actions générées à partir des données persistées. Elles distinguent l'observation
// mesurée de l'estimation, et ne sont jamais appliquées automatiquement.
import type { DB } from '../lib/db.js';
import { runSchedule, overloads, preparationPlan, readiness } from './planning.js';
import { productionTable } from './production.js';
import { stockStatus } from './analytics.js';
import { round2 } from '../domain/numbers.js';

export interface Suggestion {
  priority: number; category: string; problem: string; evidence: string; evidence_type: 'observation' | 'estimation';
  price_refs: string; task_refs: string; options: string; prerequisites: string; risks: string; estimated_gain: string; responsible: string | null;
}

export function suggestions(db: DB, pid: number, today: string): Suggestion[] {
  const out: Suggestion[] = [];
  const sched = runSchedule(db, pid);
  const tasks = new Map((db.prepare('SELECT * FROM tasks WHERE project_id=?').all(pid) as any[]).map(t => [t.id, t]));
  const critical = new Set(sched.critical_ids);
  const NOTE = 'Ne pas supprimer de contrôle ni réduire une exigence technique ; toute variante exige validation technique et contractuelle.';

  // 1. Blocages sur le chemin critique
  for (const id of sched.critical_ids) {
    const t = tasks.get(id); if (!t || t.actual_start) continue;
    const r = readiness(db, id);
    const blocking = r.missing.filter(m => m.kind !== 'predecesseur');
    if (!blocking.length) continue;
    const es = sched.tasks[id]?.es;
    out.push({ priority: 1, category: 'blocage_critique', problem: `Tâche critique « ${t.name} » non prête (début prévu ${es ?? '—'})`,
      evidence: blocking.map(m => m.label).join(' ; '), evidence_type: 'observation', price_refs: priceRefs(db, id), task_refs: t.name,
      options: 'Traiter en priorité les prérequis listés ; relancer les approbateurs ; préparer la soumission complète pour éviter une resoumission.',
      prerequisites: 'Responsables des prérequis identifiés', risks: 'Tout jour de retard sur ce démarrage décale la fin du chantier (marge nulle).',
      estimated_gain: 'Évite un glissement de la date de fin', responsible: t.responsible });
  }
  // 2. Préparation en retard / à anticiper
  const plan = preparationPlan(db, pid, today) as any;
  for (const p of plan.prereqs ?? []) {
    if (!p.plan) continue;
    if (p.plan.overdue.length) out.push({ priority: critical.has(p.task_id) ? 1 : 2, category: 'anticipation', problem: `${p.title} : ${p.plan.overdue.join(', ')}`,
      evidence: `Date au plus tard de lancement ${p.plan.latest.study_start ?? '—'}, soumission ${p.plan.latest.submission ?? '—'}, commande ${p.plan.latest.order ?? '—'}`, evidence_type: 'observation',
      price_refs: p.price_id ? priceNumber(db, p.price_id) : '', task_refs: p.task_name, options: 'Lancer immédiatement ; demander un délai de revue réduit ; vérifier les solutions de fournisseurs à délai plus court (avec validation technique).',
      prerequisites: 'Données d\'entrée (plans, notes de calcul) disponibles', risks: NOTE, estimated_gain: critical.has(p.task_id) ? 'Protège la date de fin' : 'Consomme de la marge sinon', responsible: p.responsible });
    if (!p.plan.calculable) out.push({ priority: 3, category: 'donnee_manquante', problem: `${p.title} : date non calculable`, evidence: `Manque : ${p.plan.missing.join(', ')}`, evidence_type: 'observation', price_refs: '', task_refs: p.task_name,
      options: 'Renseigner les délais à partir des pièces / fabricants', prerequisites: '', risks: 'Échéances invisibles', estimated_gain: '—', responsible: p.responsible });
  }
  // 3. Surcharges de ressources
  const ov = overloads(db, pid, sched);
  const byRes = new Map<string, typeof ov>();
  for (const o of ov) byRes.set(o.resource, [...(byRes.get(o.resource) ?? []), o]);
  for (const [, list] of byRes) {
    const ids = [...new Set(list.flatMap(l => l.task_ids))];
    const floats = ids.map(i => ({ name: tasks.get(i)?.name, tf: sched.tasks[i]?.total_float }));
    out.push({ priority: 2, category: 'lissage', problem: `Surcharge de ${list[0].name} : ${list.length} jour(s) (${list[0].date} → ${list[list.length - 1].date})`,
      evidence: `Charge max ${Math.max(...list.map(l => l.load))} pour capacité ${list[0].capacity} ; tâches : ${floats.map(f => `${f.name} (marge ${f.tf ?? '?'} j)`).join(', ')}`, evidence_type: 'observation',
      price_refs: '', task_refs: floats.map(f => f.name).join(', '), options: 'Décaler la tâche ayant le plus de marge (scénario à simuler) ; réaffecter une équipe disponible ; renfort temporaire.',
      prerequisites: 'Disponibilité d\'une équipe qualifiée', risks: 'Décaler une tâche peut la rendre critique', estimated_gain: 'Rend le planning réalisable (pas de gain de délai automatique)', responsible: null });
  }
  // 4. Rendement observé insuffisant
  const prod = productionTable(db, pid, { date: today, basis: 'declaree' });
  for (const r of prod.rows) {
    if (r.remaining_qty == null || r.remaining_qty <= 0 || !r.daily_rate_observed || !r.planned_finish) continue;
    const t = r.task_ids.map((i: number) => tasks.get(i)).filter(Boolean);
    const remainingPlanDays = t.length ? Math.max(0, Math.ceil((Date.parse(r.planned_finish) - Date.parse(today)) / 86400000)) : null;
    if (remainingPlanDays != null && r.est_remaining_days != null && r.est_remaining_days > remainingPlanDays * 1.15 + 1)
      out.push({ priority: r.task_ids.some((i: number) => critical.has(i)) ? 1 : 3, category: 'reaffectation', problem: `Prix ${r.number} : cadence observée insuffisante`,
        evidence: `Cadence observée ${round2(r.daily_rate_observed)} ${r.unit}/jour travaillé ; reste ${r.remaining_qty} ${r.unit} ; ≈ ${r.est_remaining_days} jours de production nécessaires contre ${remainingPlanDays} jours calendaires avant la fin prévue`, evidence_type: 'estimation',
        price_refs: r.number, task_refs: t.map((x: any) => x.name).join(', '), options: 'Analyser les heures improductives ; réaffecter une équipe au rendement observé supérieur ; vérifier l\'approvisionnement.',
        prerequisites: 'Équipe disponible et zone libérée', risks: 'Estimation fondée sur la cadence passée, sans garantie', estimated_gain: 'À évaluer par scénario', responsible: r.responsible || null });
  }
  // 5. Attentes et heures improductives
  const unp = db.prepare(`SELECT coalesce(a.unproductive_reason,'Non précisé') reason, sum(a.unproductive_hours*a.headcount) h FROM attendance a JOIN daily_reports r ON r.id=a.report_id WHERE r.project_id=? AND a.unproductive_hours>0 GROUP BY 1 ORDER BY h DESC LIMIT 3`).all(pid) as any[];
  for (const u of unp) out.push({ priority: 3, category: 'attentes', problem: `Heures improductives : ${u.reason}`, evidence: `${round2(u.h)} h cumulées`, evidence_type: 'observation', price_refs: '', task_refs: '',
    options: 'Anticiper livraisons et libérations de zone ; planification à 3 semaines partagée avec les équipes.', prerequisites: '', risks: '', estimated_gain: `Jusqu'à ${round2(u.h)} h si la cause est supprimée (borne haute)`, responsible: null });
  // 6. Reprises et pertes
  const rw = db.prepare(`SELECT p.number, sum(q.quantity) q, p.unit FROM quantity_entries q JOIN prices p ON p.id=q.price_id WHERE q.project_id=? AND q.is_rework=1 GROUP BY p.id`).all(pid) as any[];
  for (const r of rw) out.push({ priority: 3, category: 'reprises', problem: `Reprises sur le prix ${r.number}`, evidence: `${round2(r.q)} ${r.unit} repris (non rémunérables)`, evidence_type: 'observation', price_refs: r.number, task_refs: '',
    options: 'Analyse de cause avec la qualité ; autocontrôle avant point d\'arrêt ; protection des ouvrages finis.', prerequisites: '', risks: NOTE, estimated_gain: 'Réduction des coûts de reprise', responsible: null });
  for (const s of stockStatus(db, pid, today)) {
    if (s.alerts.some(a => a.startsWith('Rupture'))) out.push({ priority: 2, category: 'approvisionnement', problem: `Risque de rupture : ${s.name}`, evidence: s.alerts.join(' ; '), evidence_type: 'estimation', price_refs: '', task_refs: '',
      options: 'Commande complémentaire ; comparer commande groupée (prix, transport) aux contraintes de stockage et de trésorerie.', prerequisites: 'Capacité de stockage disponible', risks: 'Sur-stock, détérioration, immobilisation de trésorerie', estimated_gain: 'Évite un arrêt de production', responsible: null });
    const lossRate = s.consumed > 0 ? s.lost / s.consumed : null;
    const m = db.prepare('SELECT waste_rate_pct FROM materials WHERE id=?').get(s.material_id) as any;
    if (lossRate != null && m.waste_rate_pct != null && lossRate * 100 > m.waste_rate_pct * 1.2) out.push({ priority: 3, category: 'pertes', problem: `Pertes de ${s.name} supérieures au taux retenu`, evidence: `Pertes ${round2(lossRate * 100)} % des consommations contre ${m.waste_rate_pct} % retenu`, evidence_type: 'observation', price_refs: '', task_refs: '',
      options: 'Réduire manutentions et stockages intermédiaires ; calepinage ; contrôle des découpes.', prerequisites: '', risks: '', estimated_gain: 'Économie matière', responsible: null });
  }
  for (const n of db.prepare(`SELECT * FROM nonconformities WHERE project_id=? AND status<>'cloturee' AND severity IN ('majeure','critique')`).all(pid) as any[])
    out.push({ priority: n.severity === 'critique' ? 1 : 2, category: 'qualite', problem: `NC ${n.severity} ouverte : ${n.title}`, evidence: `Échéance ${n.due_date ?? '—'}, action : ${n.corrective_action ?? 'non définie'}`, evidence_type: 'observation', price_refs: n.price_id ? priceNumber(db, n.price_id) : '', task_refs: n.task_id ? tasks.get(n.task_id)?.name ?? '' : '',
      options: 'Définir et valider l\'action corrective avec le BET / bureau de contrôle si requis', prerequisites: '', risks: NOTE, estimated_gain: '—', responsible: n.responsible });
  return out.sort((a, b) => a.priority - b.priority);
}

const priceNumber = (db: DB, id: number) => (db.prepare('SELECT number FROM prices WHERE id=?').get(id) as any)?.number ?? '';
const priceRefs = (db: DB, taskId: number) => (db.prepare('SELECT p.number FROM task_prices tp JOIN prices p ON p.id=tp.price_id WHERE tp.task_id=?').all(taskId) as any[]).map(x => x.number).join(', ');

# Modèle de données

Base relationnelle SQLite. Le schéma est défini par `server/src/migrations/001_initial.sql` et appliqué au démarrage par `migrate()` (table `schema_migrations`). Chaque table métier porte `project_id`, ou se rattache à un parent qui le porte : c'est le fondement de l'isolation entre projets. Le détail des champs se trouve dans [dictionnaire-des-champs.md](dictionnaire-des-champs.md).

## Vue d'ensemble

```
projects ─┬─ project_members ── users            (rôles par projet)
          ├─ calendars ── calendar_exceptions
          ├─ documents ── document_versions ── files     (pièces versionnées, jamais écrasées)
          │      └─ import_batches ── import_rows        (prévisualisation, corrections, décisions)
          ├─ document_hierarchy (si établie par une clause) ; clauses ── finance_params
          ├─ issues (hypothèses, ambiguïtés, contradictions, décisions)
          ├─ lots ── prices ─┬─ price_history ; price_milestones (forfaits)
          │                  └─ change_lines ── changes (avenants, OS, TS)
          ├─ locations (bâtiment > zone > niveau > local, arborescence)
          ├─ tasks (arborescence) ─┬─ task_prices (N–N avec prix + zone + allocation)
          │                         ├─ dependencies (FD/DD/FF/DF ± décalage)
          │                         ├─ prerequisites ─┬─ submissions (circuit)
          │                         │                 ├─ prerequisite_conditions (observations)
          │                         │                 └─ prerequisite_links (enchaînements)
          │                         ├─ start_authorizations (dont dérogations)
          │                         └─ resource_assignments → teams / equipment
          ├─ baselines ── baseline_tasks ; schedule_revisions
          ├─ companies ── teams ── workers ; equipment ; storage_areas
          ├─ daily_reports ─┬─ attendance ── hour_allocations (→ tâche / prix)
          │                 ├─ report_equipment ; report_events
          │                 └─ quantity_entries (→ prix, tâche, zone, attachement ; corrects_entry_id = régularisation)
          ├─ materials ── material_prices (ratios) ; purchase_requests ; purchase_orders ── po_lines ── deliveries ; stock_moves
          ├─ control_points ; nonconformities ; safety_incidents ; handovers ; punch_items ; doe_items
          ├─ attachments ; situations ── situation_lines ; payments ; penalties (constat → décision → situation)
          ├─ revision_formulas (K = a + Σ bᵢ·Iᵢ/Iᵢ₀, par lot) ; revision_indices (valeur d'index par mois, avec source)
          ├─ cost_budget ; cost_actuals ; cost_forecasts
          └─ actions ; scenarios ; saved_filters (personnels ou partagés) ; audit_log
```

## Traçabilité de bout en bout

`document_versions` (pièce, version, fichier, empreinte) → `import_rows` (valeur brute, emplacement, extrait, anomalies, correction) → `prices` (source, emplacement, extrait, confiance, validation) et `price_history` → `task_prices` → `tasks` → `prerequisites` / `submissions` (preuves) → `start_authorizations` → `daily_reports` / `quantity_entries` (statuts, auteurs, références d'acceptation) → `attachments` (contradictoire) → `situations` / `situation_lines` (copie figée du PU et des quantités) → `payments`. Le tout est complété par `audit_log` (avant / après de chaque écriture).

## Choix structurants

- **La production n'existe qu'à un seul endroit** (`quantity_entries`, une ligne par prix, date et zone). Les liens tâche ↔ prix ne portent que des allocations prévisionnelles. Le double comptage est donc impossible par construction.
- **Les heures** sont pointées une fois par ouvrier et par jour (`attendance`, index unique), puis réparties (`hour_allocations`) avec un contrôle de plafond.
- **Référence et planning courant sont séparés.** `baselines` / `baseline_tasks` sont des instantanés. `tasks.planned_*` porte le planning courant ; `schedule_revisions` garde la trace des changements.
- **Situations figées** : `situation_lines` copie numéro, désignation, PU et quantités. Une nouvelle version du bordereau ne modifie donc pas les situations approuvées.
- **NULL ≠ 0** partout (quantité, PU, délais) ; les calculs en tiennent compte.
- **Correction d'une quantité attachée** : jamais de modification de la ligne attachée. Une nouvelle ligne signée (`corrects_entry_id`) suit le circuit et entre dans l'attachement suivant.
- **Situation : instantané complet** — `params_snapshot` conserve les paramètres validés, la révision (K, index, mois, montants), la TVA, les éléments non calculés et l'ordre de calcul ; `deductions` conserve les retenues et pénalités déduites.
- **Montants** stockés en REAL (double précision) et arrondis à 2 décimales dans les calculs de situation. À une échelle de chantier, l'erreur d'arrondi reste inférieure au centime.

## Migrations

Les fichiers `server/src/migrations/NNN_nom.sql` sont appliqués dans l'ordre, chacun dans une transaction ; ceux déjà appliqués sont ignorés. Pour faire évoluer le schéma, ajoutez un nouveau fichier `004_…sql` sans jamais modifier un fichier déjà appliqué. Commande : `npm run migrate` (également exécutée au démarrage).

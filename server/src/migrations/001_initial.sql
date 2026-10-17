-- Migration 001 : schéma initial de l'application de pilotage de chantier
-- Conventions : dates ISO 'AAAA-MM-JJ' (TEXT), horodatages ISO complets, montants en devise du projet.
-- Une valeur NULL signifie « non renseigné » et n'est jamais assimilée à zéro.

PRAGMA foreign_keys = ON;

-- ───────────── Utilisateurs, projets, droits ─────────────
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_superadmin INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE projects (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  nature TEXT,
  location TEXT,
  client TEXT,
  contract_reference TEXT,
  currency TEXT NOT NULL DEFAULT 'MAD',
  price_tax_regime TEXT CHECK (price_tax_regime IN ('HT','TTC')),
  start_date TEXT,
  contract_duration_days INTEGER,
  contract_duration_basis TEXT CHECK (contract_duration_basis IN ('calendaires','ouvres')),
  contract_end_date TEXT,
  default_calendar_id INTEGER,
  prep_day_basis TEXT NOT NULL DEFAULT 'ouvres' CHECK (prep_day_basis IN ('ouvres','calendaires')),
  order_before_approval_allowed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'actif',
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE project_members (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin_projet','conducteur','chef_chantier','metreur','qualite','acheteur','finance','lecteur')),
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE calendars (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  workdays TEXT NOT NULL DEFAULT '1111110', -- lundi→dimanche, 1 = jour travaillé
  hours_per_day REAL,
  status TEXT NOT NULL DEFAULT 'a_confirmer' CHECK (status IN ('a_confirmer','valide')),
  notes TEXT
);

CREATE TABLE calendar_exceptions (
  id INTEGER PRIMARY KEY,
  calendar_id INTEGER NOT NULL REFERENCES calendars(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  is_working INTEGER NOT NULL DEFAULT 0,
  label TEXT,
  UNIQUE (calendar_id, date)
);

-- ───────────── Documents et versions ─────────────
CREATE TABLE files (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  entity_type TEXT,
  entity_id INTEGER,
  file_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  taken_at TEXT,
  caption TEXT,
  uploaded_by INTEGER REFERENCES users(id),
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_files_entity ON files(project_id, entity_type, entity_id);

CREATE TABLE documents (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('BPU','DQE','BPDE','CPS','CCTP','PLAN','PLANNING','OS','AVENANT','FICHE_TECHNIQUE','PV','AUTRE')),
  title TEXT NOT NULL,
  reference TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE document_versions (
  id INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version_label TEXT NOT NULL,
  index_label TEXT,
  file_id INTEGER REFERENCES files(id),
  issued_at TEXT,
  status TEXT NOT NULL DEFAULT 'courante' CHECK (status IN ('courante','remplacee','projet')),
  uploaded_by INTEGER REFERENCES users(id),
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  notes TEXT,
  UNIQUE (document_id, version_label)
);

-- Hiérarchie des pièces : uniquement si elle est établie par le marché (référence de clause obligatoire)
CREATE TABLE document_hierarchy (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  rank INTEGER NOT NULL,
  source_reference TEXT NOT NULL,
  validated_by INTEGER REFERENCES users(id),
  validated_at TEXT,
  UNIQUE (project_id, kind)
);

-- ───────────── Points à arbitrer, hypothèses, décisions ─────────────
CREATE TABLE issues (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('hypothese','ambiguite','contradiction','decision','donnee_manquante')),
  title TEXT NOT NULL,
  detail TEXT,
  entity_type TEXT,
  entity_id INTEGER,
  owner TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'ouvert' CHECK (status IN ('ouvert','resolu','abandonne')),
  resolution TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);

-- ───────────── Référentiel contractuel ─────────────
CREATE TABLE lots (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  in_scope INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (project_id, code)
);

CREATE TABLE changes (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('avenant','ordre_service','demande_modification','travaux_supplementaires')),
  reference TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'en_attente' CHECK (status IN ('brouillon','en_attente','approuve','refuse')),
  proposed_cost_impact REAL,
  proposed_delay_days INTEGER,
  approved_cost_impact REAL,
  approved_delay_days INTEGER,
  document_version_id INTEGER REFERENCES document_versions(id),
  submitted_at TEXT,
  approved_at TEXT,
  approved_by INTEGER REFERENCES users(id),
  approval_reference TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE prices (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  lot_id INTEGER REFERENCES lots(id),
  number TEXT NOT NULL,              -- numéro original, conservé en texte (zéros, lettres, sous-numéros)
  designation TEXT NOT NULL,         -- désignation exacte
  description_norm TEXT,             -- description normalisée (distincte)
  unit TEXT,                         -- unité telle qu'écrite
  unit_norm TEXT,                    -- unité normalisée
  price_kind TEXT NOT NULL DEFAULT 'unitaire' CHECK (price_kind IN ('unitaire','forfait')),
  measurement_rules TEXT,
  contract_qty REAL,                 -- NULL = pas de quantité contractuelle connue
  contract_qty_source TEXT,          -- pièce d'où provient la quantité (DQE…)
  unit_price REAL,                   -- NULL = prix absent (≠ gratuit)
  amount REAL,
  currency TEXT NOT NULL DEFAULT 'MAD',
  tax_regime TEXT CHECK (tax_regime IN ('HT','TTC')),
  included TEXT,
  excluded TEXT,
  materials TEXT,
  tests_required TEXT,
  documents_required TEXT,
  payment_conditions TEXT,
  origin TEXT NOT NULL DEFAULT 'marche' CHECK (origin IN ('marche','avenant','supplementaire_non_approuve','supplementaire_approuve')),
  change_id INTEGER REFERENCES changes(id),
  source_doc_version_id INTEGER REFERENCES document_versions(id),
  source_location TEXT,              -- page / feuille!cellule
  source_excerpt TEXT,
  extraction_status TEXT NOT NULL DEFAULT 'saisie_manuelle' CHECK (extraction_status IN ('saisie_manuelle','extrait','corrige','valide','a_verifier')),
  confidence REAL,
  validated_by INTEGER REFERENCES users(id),
  validated_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX ux_prices_number ON prices(project_id, number) WHERE active = 1;

CREATE TABLE price_history (
  id INTEGER PRIMARY KEY,
  price_id INTEGER NOT NULL REFERENCES prices(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  source TEXT,
  reason TEXT,
  changed_by INTEGER REFERENCES users(id),
  changed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Jalons de paiement des prix forfaitaires (pas de faux métré)
CREATE TABLE price_milestones (
  id INTEGER PRIMARY KEY,
  price_id INTEGER NOT NULL REFERENCES prices(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  pct REAL NOT NULL CHECK (pct > 0 AND pct <= 100),
  rule_source TEXT,
  status TEXT NOT NULL DEFAULT 'a_faire' CHECK (status IN ('a_faire','declare','accepte')),
  achieved_at TEXT,
  accepted_by INTEGER REFERENCES users(id),
  accepted_at TEXT,
  situation_id INTEGER
);

CREATE TABLE change_lines (
  id INTEGER PRIMARY KEY,
  change_id INTEGER NOT NULL REFERENCES changes(id) ON DELETE CASCADE,
  price_id INTEGER NOT NULL REFERENCES prices(id),
  qty_variation REAL NOT NULL,
  notes TEXT
);

CREATE TABLE clauses (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  doc_version_id INTEGER REFERENCES document_versions(id),
  article TEXT,
  title TEXT,
  text TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'autre' CHECK (category IN ('hierarchie_pieces','delai','penalites','retenue_garantie','avance','revision_prix','tva','paiement','attachements','reception','qualite','securite','autre')),
  param_key TEXT,
  param_value TEXT,
  source_location TEXT,
  confidence REAL,
  status TEXT NOT NULL DEFAULT 'a_valider' CHECK (status IN ('a_valider','valide','rejete')),
  validated_by INTEGER REFERENCES users(id),
  validated_at TEXT
);

-- Paramètres financiers : actifs seulement si status = 'valide' et clause source renseignée
CREATE TABLE finance_params (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK (key IN ('tva_pct','retenue_garantie_pct','retenue_garantie_plafond_pct','avance_pct','avance_recuperation_pct','penalite_par_jour','penalite_plafond_pct','delai_paiement_jours')),
  value REAL NOT NULL,
  clause_id INTEGER REFERENCES clauses(id),
  source_reference TEXT,
  status TEXT NOT NULL DEFAULT 'a_valider' CHECK (status IN ('a_valider','valide')),
  validated_by INTEGER REFERENCES users(id),
  validated_at TEXT,
  UNIQUE (project_id, key)
);

-- ───────────── Import contrôlé ─────────────
CREATE TABLE import_batches (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  doc_version_id INTEGER REFERENCES document_versions(id),
  target TEXT NOT NULL CHECK (target IN ('prix','quantites','clauses')),
  parser TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'previsualisation' CHECK (status IN ('previsualisation','valide','rejete')),
  column_map TEXT,
  stats TEXT,
  messages TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  validated_by INTEGER REFERENCES users(id),
  validated_at TEXT
);

CREATE TABLE import_rows (
  id INTEGER PRIMARY KEY,
  batch_id INTEGER NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
  row_index INTEGER NOT NULL,
  source_location TEXT,
  excerpt TEXT,
  raw TEXT,
  lot_code TEXT,
  number TEXT,
  designation TEXT,
  unit TEXT,
  quantity_text TEXT,
  quantity REAL,
  unit_price_text TEXT,
  unit_price REAL,
  amount_text TEXT,
  amount REAL,
  price_kind TEXT,
  confidence REAL NOT NULL DEFAULT 0,
  issues TEXT,              -- JSON : liste d'anomalies détectées
  decision TEXT NOT NULL DEFAULT 'a_verifier' CHECK (decision IN ('a_verifier','accepter','ignorer')),
  corrected INTEGER NOT NULL DEFAULT 0,
  target_price_id INTEGER REFERENCES prices(id)
);

-- ───────────── Structure du chantier ─────────────
CREATE TABLE locations (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES locations(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('batiment','zone','niveau','local','exterieur')),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
  wbs TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'travaux' CHECK (kind IN ('travaux','preparation','controle','jalon','interface','resume')),
  valued INTEGER NOT NULL DEFAULT 1,       -- 0 = tâche sans valorisation propre (soumission, inspection…)
  out_of_scope INTEGER NOT NULL DEFAULT 0, -- interface avec un lot hors périmètre suivi
  lot_id INTEGER REFERENCES lots(id),
  location_id INTEGER REFERENCES locations(id),
  responsible TEXT,
  calendar_id INTEGER REFERENCES calendars(id),
  duration_days INTEGER,                   -- jours ouvrés du calendrier de la tâche
  duration_source TEXT,                    -- justification (pièce, fabricant, hypothèse à confirmer)
  planned_start TEXT,                      -- planning courant (calculé ou imposé)
  planned_finish TEXT,
  constraint_type TEXT CHECK (constraint_type IN ('debut_au_plus_tot','fin_au_plus_tard','debut_impose')),
  constraint_date TEXT,
  actual_start TEXT,
  actual_finish TEXT,
  status TEXT NOT NULL DEFAULT 'a_planifier' CHECK (status IN ('a_planifier','planifie','pret','autorise','en_cours','suspendu','termine')),
  notes TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- Relation N–N tâche ↔ prix avec allocation de quantité (aucune production n'est portée ici)
CREATE TABLE task_prices (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  price_id INTEGER NOT NULL REFERENCES prices(id),
  location_id INTEGER REFERENCES locations(id),
  allocated_qty REAL,
  role TEXT NOT NULL DEFAULT 'production' CHECK (role IN ('production','reference')), -- 'reference' = lien non valorisé
  notes TEXT,
  UNIQUE (task_id, price_id, location_id)
);

CREATE TABLE dependencies (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  pred_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  succ_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'FD' CHECK (type IN ('FD','DD','FF','DF')), -- fin-début, début-début, fin-fin, début-fin
  lag_days INTEGER NOT NULL DEFAULT 0,
  justification TEXT,
  UNIQUE (pred_id, succ_id, type)
);

CREATE TABLE baselines (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'brouillon' CHECK (status IN ('brouillon','approuvee','archivee')),
  reason TEXT,
  approval_reference TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT
);
CREATE TABLE baseline_tasks (
  baseline_id INTEGER NOT NULL REFERENCES baselines(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  start TEXT,
  finish TEXT,
  duration_days INTEGER,
  PRIMARY KEY (baseline_id, task_id)
);

CREATE TABLE schedule_revisions (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  changes TEXT NOT NULL,       -- JSON : modifications appliquées
  impact TEXT,                 -- JSON : impact calculé avant enregistrement
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ───────────── Préparation ─────────────
CREATE TABLE prerequisites (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  price_id INTEGER REFERENCES prices(id),
  type TEXT NOT NULL CHECK (type IN ('plan','fiche_technique','echantillon','prototype','methode','essai','demande_renseignement','avis_bet','avis_bureau_controle','inspection','approvisionnement','acces','moyens_humains','moyens_materiels','travaux_prealables','autre')),
  title TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 1,
  needs_submission INTEGER NOT NULL DEFAULT 1,
  responsible TEXT,
  recipient TEXT,
  plan_index TEXT,
  status TEXT NOT NULL DEFAULT 'brouillon' CHECK (status IN ('brouillon','soumis','en_examen','accepte','accepte_avec_observations','refuse','a_resoumettre','sans_objet')),
  revision INTEGER NOT NULL DEFAULT 0,
  -- délais (jours, base définie au niveau projet). NULL = inconnu → date non calculable
  prep_days INTEGER,
  review_days INTEGER,
  expected_resubmissions INTEGER NOT NULL DEFAULT 0,
  resubmission_days INTEGER,
  procurement INTEGER NOT NULL DEFAULT 0,
  order_requires_approval INTEGER NOT NULL DEFAULT 1,
  order_processing_days INTEGER,
  manufacturing_days INTEGER,
  transport_days INTEGER,
  reception_control_days INTEGER,
  margin_days INTEGER,
  duration_source TEXT,
  planned_submission TEXT,
  actual_submission TEXT,
  due_response TEXT,
  actual_response TEXT,
  order_date TEXT,
  delivery_date TEXT,
  proof_file_id INTEGER REFERENCES files(id),
  proof_reference TEXT,
  blocking_reason TEXT,
  next_action TEXT,
  comments TEXT
);

CREATE TABLE prerequisite_links (
  prerequisite_id INTEGER NOT NULL REFERENCES prerequisites(id) ON DELETE CASCADE,
  depends_on_id INTEGER NOT NULL REFERENCES prerequisites(id) ON DELETE CASCADE,
  PRIMARY KEY (prerequisite_id, depends_on_id)
);

CREATE TABLE submissions (
  id INTEGER PRIMARY KEY,
  prerequisite_id INTEGER NOT NULL REFERENCES prerequisites(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('soumission','mise_en_examen','acceptation','acceptation_avec_observations','refus','demande_resoumission')),
  date TEXT NOT NULL,
  by_user INTEGER REFERENCES users(id),
  recipient TEXT,
  reviewer_name TEXT,
  comments TEXT,
  file_id INTEGER REFERENCES files(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE prerequisite_conditions (
  id INTEGER PRIMARY KEY,
  prerequisite_id INTEGER NOT NULL REFERENCES prerequisites(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ouverte' CHECK (status IN ('ouverte','levee')),
  closed_by INTEGER REFERENCES users(id),
  closed_at TEXT,
  proof_reference TEXT
);

CREATE TABLE start_authorizations (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  authorized_by INTEGER NOT NULL REFERENCES users(id),
  authorized_at TEXT NOT NULL DEFAULT (datetime('now')),
  derogation INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  missing TEXT,          -- JSON : prérequis manquants au moment de l'autorisation
  revoked_at TEXT
);

-- ───────────── Entreprises, équipes, ressources ─────────────
CREATE TABLE companies (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'titulaire' CHECK (role IN ('titulaire','sous_traitant','cotraitant','fournisseur','autre'))
);
CREATE TABLE teams (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  company_id INTEGER REFERENCES companies(id),
  name TEXT NOT NULL,
  trade TEXT,
  foreman TEXT,
  capacity INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE workers (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  company_id INTEGER REFERENCES companies(id),
  team_id INTEGER REFERENCES teams(id),
  matricule TEXT,
  name TEXT NOT NULL,
  trade TEXT,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE equipment (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT,
  capacity INTEGER NOT NULL DEFAULT 1,
  company_id INTEGER REFERENCES companies(id)
);
CREATE TABLE storage_areas (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  capacity REAL,
  capacity_unit TEXT
);
CREATE TABLE resource_assignments (
  id INTEGER PRIMARY KEY,
  task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('equipe','materiel')),
  resource_id INTEGER NOT NULL,
  units REAL NOT NULL DEFAULT 1
);

-- ───────────── Journal de chantier ─────────────
CREATE TABLE daily_reports (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  weather TEXT,
  temperature TEXT,
  weather_effect TEXT,
  author_id INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'brouillon' CHECK (status IN ('brouillon','soumis','valide')),
  validated_by INTEGER REFERENCES users(id),
  validated_at TEXT,
  notes TEXT,
  UNIQUE (project_id, date)
);

CREATE TABLE attendance (
  id INTEGER PRIMARY KEY,
  report_id INTEGER NOT NULL REFERENCES daily_reports(id) ON DELETE CASCADE,
  worker_id INTEGER REFERENCES workers(id),
  company_id INTEGER REFERENCES companies(id),
  team_id INTEGER REFERENCES teams(id),
  trade TEXT,
  headcount INTEGER NOT NULL DEFAULT 1,  -- >1 seulement pour une ligne anonyme (effectif global sous-traitant)
  present INTEGER NOT NULL DEFAULT 1,
  absence_reason TEXT,
  hours_normal REAL NOT NULL DEFAULT 0,
  hours_overtime REAL NOT NULL DEFAULT 0,
  unproductive_hours REAL NOT NULL DEFAULT 0,
  unproductive_reason TEXT,
  location_id INTEGER REFERENCES locations(id),
  notes TEXT
);
CREATE UNIQUE INDEX ux_attendance_worker ON attendance(report_id, worker_id) WHERE worker_id IS NOT NULL;

CREATE TABLE hour_allocations (
  id INTEGER PRIMARY KEY,
  attendance_id INTEGER NOT NULL REFERENCES attendance(id) ON DELETE CASCADE,
  task_id INTEGER REFERENCES tasks(id),
  price_id INTEGER REFERENCES prices(id),
  hours REAL NOT NULL CHECK (hours >= 0)
);

CREATE TABLE quantity_entries (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  report_id INTEGER REFERENCES daily_reports(id),
  date TEXT NOT NULL,
  price_id INTEGER NOT NULL REFERENCES prices(id),
  task_id INTEGER REFERENCES tasks(id),
  location_id INTEGER REFERENCES locations(id),
  quantity REAL NOT NULL,
  unit TEXT,
  is_rework INTEGER NOT NULL DEFAULT 0,   -- une reprise ne crée pas de quantité rémunérable
  status TEXT NOT NULL DEFAULT 'declaree' CHECK (status IN ('declaree','controlee','acceptee','refusee')),
  measurement_detail TEXT,
  declared_by INTEGER REFERENCES users(id),
  controlled_by INTEGER REFERENCES users(id),
  controlled_at TEXT,
  accepted_by INTEGER REFERENCES users(id),
  accepted_at TEXT,
  acceptance_reference TEXT,
  refusal_reason TEXT,
  attachment_id INTEGER REFERENCES attachments(id),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE report_equipment (
  id INTEGER PRIMARY KEY,
  report_id INTEGER NOT NULL REFERENCES daily_reports(id) ON DELETE CASCADE,
  equipment_id INTEGER REFERENCES equipment(id),
  label TEXT,
  hours_worked REAL,
  hours_idle REAL,
  idle_reason TEXT
);

CREATE TABLE report_events (
  id INTEGER PRIMARY KEY,
  report_id INTEGER NOT NULL REFERENCES daily_reports(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('incident','blocage','controle','livraison','consommation','visite','observation')),
  description TEXT NOT NULL,
  task_id INTEGER REFERENCES tasks(id),
  price_id INTEGER REFERENCES prices(id),
  location_id INTEGER REFERENCES locations(id),
  responsible TEXT,
  resolved INTEGER NOT NULL DEFAULT 0
);

-- ───────────── Achats et stocks ─────────────
CREATE TABLE materials (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  waste_rate_pct REAL,
  waste_justification TEXT,
  lead_days INTEGER,
  min_stock REAL,
  storage_area_id INTEGER REFERENCES storage_areas(id),
  UNIQUE (project_id, code)
);
CREATE TABLE material_prices (
  id INTEGER PRIMARY KEY,
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  price_id INTEGER NOT NULL REFERENCES prices(id),
  ratio REAL NOT NULL,        -- quantité de matériau par unité du prix
  ratio_source TEXT,
  UNIQUE (material_id, price_id)
);
CREATE TABLE purchase_requests (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  task_id INTEGER REFERENCES tasks(id),
  quantity REAL NOT NULL,
  needed_by TEXT,
  status TEXT NOT NULL DEFAULT 'brouillon' CHECK (status IN ('brouillon','soumise','en_consultation','approuvee','commandee','annulee')),
  requested_by INTEGER REFERENCES users(id),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE purchase_orders (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  supplier TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'brouillon' CHECK (status IN ('brouillon','a_valider','validee','envoyee','livree_partiellement','livree','annulee')),
  order_date TEXT,
  expected_date TEXT,
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT,
  request_id INTEGER REFERENCES purchase_requests(id),
  notes TEXT,
  UNIQUE (project_id, number)
);
CREATE TABLE po_lines (
  id INTEGER PRIMARY KEY,
  po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  quantity REAL NOT NULL,
  unit_price REAL,
  task_id INTEGER REFERENCES tasks(id),
  price_id INTEGER REFERENCES prices(id)
);
CREATE TABLE deliveries (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  po_line_id INTEGER NOT NULL REFERENCES po_lines(id),
  date TEXT NOT NULL,
  qty_delivered REAL NOT NULL,
  qty_conform REAL,             -- NULL = contrôle à réception non encore fait
  qty_rejected REAL,
  delivery_note TEXT,
  control_notes TEXT,
  report_id INTEGER REFERENCES daily_reports(id)
);
CREATE TABLE stock_moves (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL REFERENCES materials(id),
  type TEXT NOT NULL CHECK (type IN ('reservation','liberation','consommation','perte','retour_fournisseur','retour_stock','ajustement')),
  quantity REAL NOT NULL,
  date TEXT NOT NULL,
  task_id INTEGER REFERENCES tasks(id),
  price_id INTEGER REFERENCES prices(id),
  report_id INTEGER REFERENCES daily_reports(id),
  reason TEXT
);

-- ───────────── Qualité, sécurité, réception ─────────────
CREATE TABLE control_points (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  task_id INTEGER REFERENCES tasks(id),
  price_id INTEGER REFERENCES prices(id),
  location_id INTEGER REFERENCES locations(id),
  type TEXT NOT NULL CHECK (type IN ('point_arret','point_critique','inspection_avant_recouvrement','essai','autocontrole')),
  title TEXT NOT NULL,
  reference_doc TEXT,
  acceptance_criteria TEXT,
  blocks_task_start INTEGER NOT NULL DEFAULT 0,
  blocks_task_id INTEGER REFERENCES tasks(id), -- tâche suivante bloquée (ex : coulage après inspection ferraillage)
  status TEXT NOT NULL DEFAULT 'a_faire' CHECK (status IN ('a_faire','planifie','conforme','non_conforme','leve')),
  planned_date TEXT,
  done_date TEXT,
  inspector TEXT,
  result TEXT,
  proof_reference TEXT
);
CREATE TABLE nonconformities (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  reference TEXT,
  title TEXT NOT NULL,
  description TEXT,
  task_id INTEGER REFERENCES tasks(id),
  price_id INTEGER REFERENCES prices(id),
  location_id INTEGER REFERENCES locations(id),
  control_point_id INTEGER REFERENCES control_points(id),
  severity TEXT CHECK (severity IN ('mineure','majeure','critique')),
  corrective_action TEXT,
  responsible TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'ouverte' CHECK (status IN ('ouverte','action_en_cours','a_verifier','cloturee')),
  opened_at TEXT NOT NULL DEFAULT (date('now')),
  closed_at TEXT,
  closure_proof TEXT
);
CREATE TABLE safety_incidents (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('presque_accident','accident_sans_arret','accident_avec_arret','situation_dangereuse','observation')),
  description TEXT NOT NULL,
  location_id INTEGER REFERENCES locations(id),
  company_id INTEGER REFERENCES companies(id),
  action TEXT,
  responsible TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'ouvert' CHECK (status IN ('ouvert','action_en_cours','clos')),
  closed_at TEXT
);
CREATE TABLE handovers (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  location_id INTEGER REFERENCES locations(id),
  from_lot_id INTEGER REFERENCES lots(id),
  to_lot_id INTEGER REFERENCES lots(id),
  support_description TEXT NOT NULL,
  date TEXT,
  status TEXT NOT NULL DEFAULT 'a_faire' CHECK (status IN ('a_faire','accepte','accepte_avec_reserves','refuse')),
  observations TEXT,
  protection_measures TEXT
);
CREATE TABLE punch_items (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  reception_stage TEXT CHECK (reception_stage IN ('pre_reception','reception_provisoire','reception_definitive','autre')),
  location_id INTEGER REFERENCES locations(id),
  lot_id INTEGER REFERENCES lots(id),
  task_id INTEGER REFERENCES tasks(id),
  description TEXT NOT NULL,
  responsible TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'ouverte' CHECK (status IN ('ouverte','levee_declaree','levee_acceptee')),
  raised_at TEXT,
  lifted_at TEXT
);
CREATE TABLE doe_items (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  lot_id INTEGER REFERENCES lots(id),
  title TEXT NOT NULL,
  requirement_source TEXT,
  status TEXT NOT NULL DEFAULT 'a_produire' CHECK (status IN ('a_produire','en_cours','remis','accepte')),
  responsible TEXT,
  due_date TEXT
);

-- ───────────── Finances ─────────────
CREATE TABLE attachments (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'brouillon' CHECK (status IN ('brouillon','presente','contradictoire_valide','conteste')),
  validated_by INTEGER REFERENCES users(id),
  validated_at TEXT,
  counterpart_signatory TEXT,
  notes TEXT,
  UNIQUE (project_id, number)
);

CREATE TABLE situations (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  period_end TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'brouillon' CHECK (status IN ('brouillon','soumise','approuvee','annulee')),
  version INTEGER NOT NULL DEFAULT 1,
  gross_cumulative REAL,
  gross_previous REAL,
  gross_period REAL,
  deductions TEXT,        -- JSON : retenues calculées uniquement avec paramètres validés
  net_period REAL,
  params_snapshot TEXT,
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (project_id, number, version)
);
CREATE TABLE situation_lines (
  id INTEGER PRIMARY KEY,
  situation_id INTEGER NOT NULL REFERENCES situations(id) ON DELETE CASCADE,
  price_id INTEGER NOT NULL REFERENCES prices(id),
  price_number TEXT NOT NULL,
  designation TEXT NOT NULL,
  unit TEXT,
  unit_price REAL,
  cumulative_qty REAL,
  previous_qty REAL,
  period_qty REAL,
  cumulative_pct REAL,       -- forfaits
  amount_cumulative REAL,
  amount_previous REAL,
  amount_period REAL,
  origin TEXT
);
CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  situation_id INTEGER REFERENCES situations(id),
  date TEXT NOT NULL,
  amount REAL NOT NULL,
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'recu' CHECK (status IN ('prevu','recu'))
);

CREATE TABLE cost_budget (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  price_id INTEGER REFERENCES prices(id),
  lot_id INTEGER REFERENCES lots(id),
  category TEXT NOT NULL CHECK (category IN ('main_oeuvre','materiaux','materiel','sous_traitance','frais_chantier','autre')),
  amount REAL NOT NULL,
  basis TEXT,
  notes TEXT
);
CREATE TABLE cost_actuals (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  price_id INTEGER REFERENCES prices(id),
  lot_id INTEGER REFERENCES lots(id),
  category TEXT NOT NULL CHECK (category IN ('main_oeuvre','materiaux','materiel','sous_traitance','frais_chantier','autre')),
  amount REAL NOT NULL,
  source TEXT,
  reference TEXT
);
CREATE TABLE cost_forecasts (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  price_id INTEGER REFERENCES prices(id),
  lot_id INTEGER REFERENCES lots(id),
  category TEXT NOT NULL,
  remaining_cost REAL NOT NULL,
  basis TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (date('now'))
);

-- ───────────── Aide à la décision ─────────────
CREATE TABLE actions (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  priority INTEGER NOT NULL DEFAULT 3,
  problem TEXT NOT NULL,
  evidence TEXT,
  evidence_type TEXT NOT NULL DEFAULT 'observation' CHECK (evidence_type IN ('observation','estimation')),
  price_refs TEXT,
  task_refs TEXT,
  options TEXT,
  prerequisites TEXT,
  extra_cost REAL,
  estimated_gain TEXT,
  risks TEXT,
  responsible TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'proposee' CHECK (status IN ('proposee','decidee','en_cours','realisee','rejetee')),
  decision TEXT,
  source TEXT NOT NULL DEFAULT 'manuel'
);
CREATE TABLE scenarios (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT,
  description TEXT,
  assumptions TEXT,
  modifications TEXT NOT NULL DEFAULT '[]', -- JSON : [{task_id, duration_days?, lag changes…}]
  extra_cost REAL,
  result TEXT,                              -- JSON : comparaison calculée
  status TEXT NOT NULL DEFAULT 'propose' CHECK (status IN ('propose','evalue','applique','rejete')),
  applied_by INTEGER REFERENCES users(id),
  applied_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ───────────── Transverse ─────────────
CREATE TABLE saved_filters (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  view TEXT NOT NULL,
  name TEXT NOT NULL,
  config TEXT NOT NULL
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  project_id INTEGER,
  user_id INTEGER,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id INTEGER,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_audit_project ON audit_log(project_id, at);

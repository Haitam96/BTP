-- Compléments : régularisation des quantités attachées, pénalités, révision des prix,
-- filtres partagés.

-- Une quantité déjà attachée et validée ne se modifie pas : on saisit une régularisation (±),
-- liée à la saisie corrigée, qui suit le circuit normal et entre dans l'attachement suivant.
ALTER TABLE quantity_entries ADD COLUMN corrects_entry_id INTEGER REFERENCES quantity_entries(id);
CREATE INDEX ix_qty_corrects ON quantity_entries(corrects_entry_id);

-- Paramètres financiers : ajout de la pénalité exprimée en ‰ du montant du marché par jour.
-- (SQLite ne modifie pas une contrainte CHECK : la table est reconstruite.)
CREATE TABLE finance_params_v3 (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK (key IN ('tva_pct','retenue_garantie_pct','retenue_garantie_plafond_pct','avance_pct','avance_recuperation_pct','penalite_par_jour','penalite_pour_mille_par_jour','penalite_plafond_pct','delai_paiement_jours')),
  value REAL NOT NULL,
  clause_id INTEGER REFERENCES clauses(id),
  source_reference TEXT,
  status TEXT NOT NULL DEFAULT 'a_valider' CHECK (status IN ('a_valider','valide')),
  validated_by INTEGER REFERENCES users(id),
  validated_at TEXT,
  UNIQUE (project_id, key)
);
INSERT INTO finance_params_v3(id,project_id,key,value,clause_id,source_reference,status,validated_by,validated_at)
  SELECT id,project_id,key,value,clause_id,source_reference,status,validated_by,validated_at FROM finance_params;
DROP TABLE finance_params;
ALTER TABLE finance_params_v3 RENAME TO finance_params;

-- Pénalités : le logiciel propose un calcul, mais seule une décision référencée est déduite.
CREATE TABLE penalties (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  reference TEXT NOT NULL,                 -- constat, mise en demeure, courrier…
  kind TEXT NOT NULL DEFAULT 'retard' CHECK (kind IN ('retard','autre')),
  label TEXT,
  late_from TEXT,
  late_to TEXT,
  days_late INTEGER,
  computed_amount REAL,                    -- proposition calculée avec les paramètres validés
  calc_detail TEXT,
  amount REAL,                             -- montant arrêté par la décision
  status TEXT NOT NULL DEFAULT 'constatee' CHECK (status IN ('constatee','decidee','annulee')),
  decision_reference TEXT,
  decision_date TEXT,
  decided_by INTEGER REFERENCES users(id),
  decided_at TEXT,
  situation_id INTEGER REFERENCES situations(id),   -- situation approuvée où elle a été déduite
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Révision des prix : K = a + Σ bi × Ii(m) / Ii(m0), formule et indices saisis avec leur source.
CREATE TABLE revision_formulas (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  lot_id INTEGER REFERENCES lots(id),       -- NULL = prix sans formule propre à leur lot
  fixed_part REAL NOT NULL,                 -- a : partie fixe
  terms TEXT NOT NULL,                      -- JSON [{"index":"CODE","weight":0.3}, …]
  base_month TEXT NOT NULL,                 -- mois zéro (AAAA-MM)
  month_rule TEXT NOT NULL DEFAULT 'mois_arrete' CHECK (month_rule IN ('mois_arrete','mois_precedent')),
  k_decimals INTEGER,                       -- arrondi de K ; NULL = non arrondi
  clause_id INTEGER REFERENCES clauses(id),
  source_reference TEXT,
  status TEXT NOT NULL DEFAULT 'a_valider' CHECK (status IN ('a_valider','valide')),
  validated_by INTEGER REFERENCES users(id),
  validated_at TEXT,
  notes TEXT
);
CREATE TABLE revision_indices (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  month TEXT NOT NULL,                      -- AAAA-MM
  value REAL NOT NULL CHECK (value > 0),
  source TEXT NOT NULL,                     -- publication officielle consultée
  UNIQUE (project_id, code, month)
);

-- Filtres enregistrés : personnels ou partagés avec les membres du projet.
ALTER TABLE saved_filters ADD COLUMN shared INTEGER NOT NULL DEFAULT 0;
ALTER TABLE saved_filters ADD COLUMN created_at TEXT;

-- Sécurité : les comptes de démonstration (mot de passe public) ne sont jamais administrateurs
-- de la plateforme ; l'administrateur démo n'administre que le projet de démonstration.
UPDATE users SET is_superadmin = 0 WHERE email LIKE '%@demo.invalid';
INSERT OR IGNORE INTO project_members(project_id, user_id, role)
  SELECT p.id, u.id, 'admin_projet' FROM users u JOIN projects p ON p.is_demo = 1 WHERE u.email = 'admin@demo.invalid';

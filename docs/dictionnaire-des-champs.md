# Dictionnaire des champs

> Généré par `npm run docs:dictionnaire` depuis `shared/resources.ts`. Ne pas modifier à la main.

Convention : un champ vide signifie « non renseigné » et n'est jamais assimilé à zéro. Les champs « workflow » ne se modifient que par une action tracée (validation, approbation…).

## Rôles

| Code | Rôle |
|---|---|
| `admin_projet` | Administrateur du projet |
| `conducteur` | Conducteur de travaux |
| `chef_chantier` | Chef de chantier |
| `metreur` | Métreur |
| `qualite` | Responsable qualité / sécurité |
| `acheteur` | Acheteur / logistique |
| `finance` | Contrôle de gestion / finance |
| `lecteur` | Lecture seule |

## Actions contrôlées côté serveur

| Action | Rôles autorisés |
|---|---|
| `validate_import` | admin_projet, conducteur, metreur |
| `validate_price` | admin_projet, conducteur, metreur |
| `approve_baseline` | admin_projet, conducteur |
| `revise_schedule` | admin_projet, conducteur |
| `review_submission` | admin_projet, conducteur, qualite |
| `authorize_start` | admin_projet, conducteur |
| `derogation` | admin_projet, conducteur |
| `validate_report` | admin_projet, conducteur |
| `control_quantity` | admin_projet, conducteur, metreur, qualite |
| `accept_quantity` | admin_projet, conducteur, metreur |
| `validate_attachment` | admin_projet, conducteur, metreur |
| `approve_situation` | admin_projet, finance |
| `approve_change` | admin_projet, conducteur |
| `validate_params` | admin_projet, finance |
| `approve_po` | admin_projet, conducteur, acheteur |
| `apply_scenario` | admin_projet, conducteur |
| `manage_members` | admin_projet |
| `decide_penalty` | admin_projet, finance |

## Calendriers — table `calendars`

Écriture : admin_projet, conducteur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `name` | Nom | texte | oui |  |
| `workdays` | Jours travaillés (lun→dim, 1=travaillé) | texte | oui | Ex. 1111110 = lundi à samedi |
| `hours_per_day` | Heures par jour | nombre |  |  |
| `status` | Statut | liste |  | `a_confirmer` À confirmer ; `valide` Validé |
| `notes` | Notes | texte long |  |  |

## Exceptions de calendrier — table `calendar_exceptions`

Écriture : admin_projet, conducteur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `calendar_id` | Calendrier | référence | oui | → calendars |
| `date` | Date | date AAAA-MM-JJ | oui |  |
| `is_working` | Jour travaillé | oui/non |  |  |
| `label` | Libellé | texte |  |  |

## Documents — table `documents`

Écriture : admin_projet, conducteur, metreur, qualite

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `kind` | Type de pièce | liste | oui | `BPU` Bordereau des prix (BPU) ; `DQE` Détail quantitatif estimatif (DQE) ; `BPDE` BPDE ; `CPS` CPS ; `CCTP` CCTP / prescriptions techniques ; `PLAN` Plan ; `PLANNING` Planning contractuel ; `OS` Ordre de service ; `AVENANT` Avenant ; `FICHE_TECHNIQUE` Fiche technique ; `PV` Procès-verbal ; `AUTRE` Autre |
| `title` | Titre | texte | oui |  |
| `reference` | Référence | texte |  |  |
| `notes` | Notes | texte long |  |  |

## Versions de documents — table `document_versions`

Écriture : admin_projet, conducteur, metreur, qualite — suppression interdite (historique conservé)

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `document_id` | Document | référence | oui | → documents |
| `version_label` | Version | texte | oui |  |
| `index_label` | Indice | texte |  |  |
| `issued_at` | Date d'émission | date AAAA-MM-JJ |  |  |
| `status` | Statut | liste |  | `courante` Courante ; `remplacee` Remplacée ; `projet` Projet |
| `notes` | Notes | texte long |  |  |

## Hiérarchie des pièces — table `document_hierarchy`

Écriture : admin_projet, conducteur, metreur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `kind` | Pièce | liste | oui | `BPU` Bordereau des prix (BPU) ; `DQE` Détail quantitatif estimatif (DQE) ; `BPDE` BPDE ; `CPS` CPS ; `CCTP` CCTP / prescriptions techniques ; `PLAN` Plan ; `PLANNING` Planning contractuel ; `OS` Ordre de service ; `AVENANT` Avenant ; `FICHE_TECHNIQUE` Fiche technique ; `PV` Procès-verbal ; `AUTRE` Autre |
| `rank` | Rang (1 = prévaut) | entier | oui |  |
| `source_reference` | Clause du marché qui l'établit | texte | oui | Obligatoire : la hiérarchie n'est jamais supposée. |

## Hypothèses et points à arbitrer — table `issues`

Écriture : admin_projet, conducteur, chef_chantier, metreur, qualite, acheteur, finance

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `kind` | Nature | liste | oui | `hypothese` Hypothèse ; `ambiguite` Ambiguïté ; `contradiction` Contradiction entre pièces ; `decision` Décision à valider ; `donnee_manquante` Donnée manquante |
| `title` | Intitulé | texte | oui |  |
| `detail` | Détail | texte long |  |  |
| `entity_type` | Objet concerné | texte |  |  |
| `entity_id` | Id objet | entier |  |  |
| `owner` | Responsable | texte |  |  |
| `due_date` | Échéance | date AAAA-MM-JJ |  |  |
| `status` | Statut | liste |  | `ouvert` Ouvert ; `resolu` Résolu ; `abandonne` Abandonné |
| `resolution` | Résolution / décision | texte long |  |  |

## Lots — table `lots`

Écriture : admin_projet, conducteur, metreur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `code` | Code | texte | oui |  |
| `name` | Intitulé | texte | oui |  |
| `in_scope` | Dans le périmètre suivi | oui/non |  |  |
| `sort_order` | Ordre | entier |  |  |

## Prix du marché — table `prices`

Écriture : admin_projet, conducteur, metreur — suppression interdite (historique conservé)

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `lot_id` | Lot | référence |  | → lots |
| `number` | N° de prix (texte original) | texte | oui |  |
| `designation` | Désignation exacte | texte long | oui |  |
| `description_norm` | Description normalisée | texte long |  |  |
| `unit` | Unité | texte |  |  |
| `price_kind` | Nature du prix | liste |  | `unitaire` Prix unitaire ; `forfait` Forfait / ensemble |
| `measurement_rules` | Règles de mesurage | texte long |  |  |
| `contract_qty` | Quantité contractuelle | nombre |  | Vide = non connue (jamais zéro par défaut) |
| `contract_qty_source` | Source de la quantité | texte |  |  |
| `unit_price` | Prix unitaire | montant |  | Vide = prix absent |
| `amount` | Montant (pièce) | montant |  |  |
| `currency` | Devise | texte |  |  |
| `tax_regime` | Régime | liste |  | `HT` HT ; `TTC` TTC |
| `included` | Prestations incluses | texte long |  |  |
| `excluded` | Prestations exclues | texte long |  |  |
| `materials` | Matériaux | texte long |  |  |
| `tests_required` | Essais | texte long |  |  |
| `documents_required` | Documents exigés | texte long |  |  |
| `payment_conditions` | Conditions de paiement | texte long |  |  |
| `origin` | Origine | liste |  | workflow — `marche` Marché initial ; `avenant` Avenant approuvé ; `supplementaire_non_approuve` Travaux supplémentaires NON approuvés ; `supplementaire_approuve` Travaux supplémentaires approuvés |
| `change_id` | Avenant / modification | référence |  | → changes |
| `source_doc_version_id` | Pièce source (version) | référence |  | → document_versions |
| `source_location` | Emplacement source (page, feuille!cellule) | texte |  |  |
| `source_excerpt` | Extrait justificatif | texte long |  |  |
| `extraction_status` | Statut d'extraction | liste |  | workflow — `saisie_manuelle` Saisie manuelle ; `extrait` Extrait (non validé) ; `corrige` Corrigé ; `a_verifier` À vérifier ; `valide` Validé |
| `confidence` | Indice de confiance | nombre |  | workflow |

## Jalons de forfait — table `price_milestones`

Écriture : admin_projet, conducteur, metreur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `price_id` | Prix | référence | oui | → prices |
| `label` | Jalon | texte | oui |  |
| `pct` | % du forfait | nombre | oui |  |
| `rule_source` | Règle / source validée | texte |  |  |
| `status` | Statut | liste |  | workflow — `a_faire` À faire ; `declare` Déclaré ; `accepte` Accepté |
| `achieved_at` | Atteint le | date AAAA-MM-JJ |  |  |

## Avenants et modifications — table `changes`

Écriture : admin_projet, conducteur, finance, metreur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `type` | Type | liste | oui | `avenant` Avenant ; `ordre_service` Ordre de service ; `demande_modification` Demande de modification ; `travaux_supplementaires` Travaux supplémentaires |
| `reference` | Référence | texte | oui |  |
| `title` | Objet | texte | oui |  |
| `description` | Description | texte long |  |  |
| `status` | Statut | liste |  | workflow — `brouillon` Brouillon ; `en_attente` En attente ; `approuve` Approuvé ; `refuse` Refusé |
| `proposed_cost_impact` | Impact coût proposé | montant |  |  |
| `proposed_delay_days` | Impact délai proposé (j) | entier |  |  |
| `approved_cost_impact` | Impact coût approuvé | montant |  | workflow |
| `approved_delay_days` | Impact délai approuvé (j) | entier |  | workflow |
| `document_version_id` | Pièce | référence |  | → document_versions |
| `submitted_at` | Soumis le | date AAAA-MM-JJ |  |  |
| `approval_reference` | Référence d'approbation | texte |  | workflow |

## Variations de quantités — table `change_lines`

Écriture : admin_projet, conducteur, finance, metreur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `change_id` | Modification | référence | oui | → changes |
| `price_id` | Prix | référence | oui | → prices |
| `qty_variation` | Variation de quantité (+/−) | nombre | oui |  |
| `notes` | Notes | texte |  |  |

## Clauses du CPS — table `clauses`

Écriture : admin_projet, conducteur, metreur, finance

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `doc_version_id` | Pièce (version) | référence |  | → document_versions |
| `article` | Article | texte |  |  |
| `title` | Titre | texte |  |  |
| `category` | Catégorie | liste |  | `hierarchie_pieces` Hiérarchie des pièces ; `delai` Délai ; `penalites` Pénalités ; `retenue_garantie` Retenue de garantie ; `avance` Avance ; `revision_prix` Révision des prix ; `tva` TVA ; `paiement` Paiement ; `attachements` Attachements ; `reception` Réception ; `qualite` Qualité ; `securite` Sécurité ; `autre` Autre |
| `text` | Texte de la clause | texte long | oui |  |
| `param_key` | Paramètre suggéré | texte |  |  |
| `param_value` | Valeur suggérée | texte |  |  |
| `source_location` | Emplacement | texte |  |  |
| `status` | Statut | liste |  | workflow — `a_valider` À valider ; `valide` Validée ; `rejete` Rejetée |

## Paramètres financiers — table `finance_params`

Écriture : admin_projet, conducteur, finance

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `key` | Paramètre | liste | oui | `tva_pct` TVA (%) ; `retenue_garantie_pct` Retenue de garantie (%) ; `retenue_garantie_plafond_pct` Plafond retenue de garantie (% du marché) ; `avance_pct` Avance (% du marché) ; `avance_recuperation_pct` Récupération avance (% par situation) ; `penalite_par_jour` Pénalité par jour de retard (montant) ; `penalite_pour_mille_par_jour` Pénalité par jour de retard (‰ du montant du marché) ; `penalite_plafond_pct` Plafond pénalités (% du marché) ; `delai_paiement_jours` Délai de paiement (jours) |
| `value` | Valeur | nombre | oui |  |
| `clause_id` | Clause source | référence |  | → clauses |
| `source_reference` | Référence source | texte |  |  |
| `status` | Statut | liste |  | workflow — `a_valider` À valider ; `valide` Validée ; `rejete` Rejetée |

## Localisations — table `locations`

Écriture : admin_projet, conducteur, metreur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `parent_id` | Parent | référence |  | → locations |
| `type` | Type | liste | oui | `batiment` Bâtiment ; `zone` Zone ; `niveau` Niveau ; `local` Local ; `exterieur` Extérieur / VRD |
| `code` | Code | texte | oui |  |
| `name` | Nom | texte | oui |  |
| `sort_order` | Ordre | entier |  |  |

## Tâches — table `tasks`

Écriture : admin_projet, conducteur, metreur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `parent_id` | Tâche parente | référence |  | → tasks |
| `wbs` | WBS | texte |  |  |
| `name` | Intitulé | texte | oui |  |
| `kind` | Nature | liste |  | `travaux` Travaux ; `preparation` Préparation (non valorisée) ; `controle` Contrôle / inspection (non valorisée) ; `jalon` Jalon ; `interface` Interface (hors périmètre) ; `resume` Tâche récapitulative |
| `valued` | Valorisable | oui/non |  |  |
| `out_of_scope` | Hors périmètre suivi | oui/non |  |  |
| `lot_id` | Lot | référence |  | → lots |
| `location_id` | Localisation | référence |  | → locations |
| `responsible` | Responsable | texte |  |  |
| `calendar_id` | Calendrier | référence |  | → calendars |
| `duration_days` | Durée (j ouvrés) | entier |  |  |
| `duration_source` | Justification de la durée | texte |  |  |
| `planned_start` | Début prévu (courant) | date AAAA-MM-JJ |  | workflow |
| `planned_finish` | Fin prévue (courant) | date AAAA-MM-JJ |  | workflow |
| `constraint_type` | Contrainte | liste |  | `debut_au_plus_tot` Début au plus tôt le ; `fin_au_plus_tard` Fin au plus tard le ; `debut_impose` Début imposé |
| `constraint_date` | Date de contrainte | date AAAA-MM-JJ |  |  |
| `actual_start` | Début réel | date AAAA-MM-JJ |  |  |
| `actual_finish` | Fin réelle | date AAAA-MM-JJ |  |  |
| `status` | Statut | liste |  | workflow — `a_planifier` À planifier ; `planifie` Planifiée ; `pret` Prête ; `autorise` Démarrage autorisé ; `en_cours` En cours ; `suspendu` Suspendue ; `termine` Terminée |
| `notes` | Notes | texte long |  |  |
| `sort_order` | Ordre | entier |  |  |

## Liens tâche ↔ prix — table `task_prices`

Écriture : admin_projet, conducteur, metreur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `task_id` | Tâche | référence | oui | → tasks |
| `price_id` | Prix | référence | oui | → prices |
| `location_id` | Localisation | référence |  | → locations |
| `allocated_qty` | Quantité allouée | nombre |  |  |
| `role` | Rôle du lien | liste |  | `production` Production valorisable ; `reference` Référence (sans facturation) |
| `notes` | Notes | texte |  |  |

## Dépendances — table `dependencies`

Écriture : admin_projet, conducteur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `pred_id` | Prédécesseur | référence | oui | → tasks |
| `succ_id` | Successeur | référence | oui | → tasks |
| `type` | Type | liste |  | `FD` Fin → Début ; `DD` Début → Début ; `FF` Fin → Fin ; `DF` Début → Fin |
| `lag_days` | Décalage (j ouvrés, ±) | entier |  |  |
| `justification` | Justification | texte |  |  |

## Références de planning — table `baselines`

Écriture : admin_projet, conducteur — suppression interdite (historique conservé)

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `name` | Nom | texte | oui |  |
| `status` | Statut | liste |  | workflow — `brouillon` Brouillon ; `approuvee` Approuvée ; `archivee` Archivée |
| `reason` | Motif | texte long |  |  |
| `approval_reference` | Référence d'approbation | texte |  | workflow |
| `approved_at` | Approuvée le | date AAAA-MM-JJ |  | workflow |

## Prérequis — table `prerequisites`

Écriture : admin_projet, conducteur, qualite, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `task_id` | Tâche | référence | oui | → tasks |
| `price_id` | Prix concerné | référence |  | → prices |
| `type` | Type | liste | oui | `plan` Plan d'exécution ; `fiche_technique` Fiche technique ; `echantillon` Échantillon ; `prototype` Prototype / zone témoin ; `methode` Méthode d'exécution ; `essai` Essai ; `demande_renseignement` Demande de renseignement ; `avis_bet` Avis BET ; `avis_bureau_controle` Avis bureau de contrôle ; `inspection` Inspection ; `approvisionnement` Approvisionnement ; `acces` Accès / libération zone ; `moyens_humains` Moyens humains ; `moyens_materiels` Moyens matériels ; `travaux_prealables` Travaux préalables ; `autre` Autre |
| `title` | Intitulé | texte | oui |  |
| `required` | Requis pour démarrer | oui/non |  |  |
| `needs_submission` | Soumis à approbation | oui/non |  |  |
| `responsible` | Responsable | texte |  |  |
| `recipient` | Destinataire / approbateur | texte |  |  |
| `plan_index` | Plan / indice applicable | texte |  |  |
| `status` | Statut | liste |  | workflow — `brouillon` Brouillon ; `soumis` Soumis ; `en_examen` En cours d'examen ; `accepte` Accepté ; `accepte_avec_observations` Accepté avec observations ; `refuse` Refusé ; `a_resoumettre` À resoumettre ; `sans_objet` Sans objet |
| `revision` | Révision | entier |  | workflow |
| `prep_days` | Délai d'études / préparation (j) | entier |  |  |
| `review_days` | Délai de revue (j) | entier |  |  |
| `expected_resubmissions` | Resoumissions prévues | entier |  |  |
| `resubmission_days` | Délai de reprise avant resoumission (j) | entier |  |  |
| `procurement` | Implique un approvisionnement | oui/non |  |  |
| `order_requires_approval` | Commande seulement après approbation | oui/non |  |  |
| `order_processing_days` | Délai de passation commande (j) | entier |  |  |
| `manufacturing_days` | Délai de fabrication (j) | entier |  |  |
| `transport_days` | Délai de transport (j) | entier |  |  |
| `reception_control_days` | Contrôle à réception (j) | entier |  |  |
| `margin_days` | Marge de sécurité (j) | entier |  |  |
| `duration_source` | Source des délais | texte |  | Pièce, fabricant ou « hypothèse à confirmer » |
| `planned_submission` | Soumission prévue | date AAAA-MM-JJ |  |  |
| `due_response` | Réponse attendue le | date AAAA-MM-JJ |  |  |
| `order_date` | Date de commande | date AAAA-MM-JJ |  |  |
| `delivery_date` | Livraison prévue / réelle | date AAAA-MM-JJ |  |  |
| `proof_reference` | Référence du justificatif | texte |  |  |
| `blocking_reason` | Blocage | texte |  |  |
| `next_action` | Prochaine action | texte |  |  |
| `comments` | Commentaires | texte long |  |  |

## Enchaînements de prérequis — table `prerequisite_links`

Écriture : admin_projet, conducteur, qualite, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `prerequisite_id` | Prérequis | référence | oui | → prerequisites |
| `depends_on_id` | Après le prérequis | référence | oui | → prerequisites |

## Observations à lever — table `prerequisite_conditions`

Écriture : admin_projet, conducteur, qualite, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `prerequisite_id` | Prérequis | référence | oui | → prerequisites |
| `text` | Observation / condition | texte long | oui |  |
| `status` | Statut | liste |  | workflow — `ouverte` Ouverte ; `levee` Levée |
| `proof_reference` | Justificatif de levée | texte |  |  |

## Entreprises — table `companies`

Écriture : admin_projet, conducteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `name` | Raison sociale | texte | oui |  |
| `role` | Rôle | liste |  | `titulaire` Titulaire ; `sous_traitant` Sous-traitant ; `cotraitant` Cotraitant ; `fournisseur` Fournisseur ; `autre` Autre |

## Équipes — table `teams`

Écriture : admin_projet, conducteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `company_id` | Entreprise | référence |  | → companies |
| `name` | Nom | texte | oui |  |
| `trade` | Métier | texte |  |  |
| `foreman` | Chef d'équipe | texte |  |  |
| `capacity` | Capacité simultanée (tâches) | entier |  |  |

## Ouvriers — table `workers`

Écriture : admin_projet, conducteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `company_id` | Entreprise | référence |  | → companies |
| `team_id` | Équipe | référence |  | → teams |
| `matricule` | Matricule | texte |  |  |
| `name` | Nom | texte | oui |  |
| `trade` | Métier | texte |  |  |
| `active` | Actif | oui/non |  |  |

## Matériels — table `equipment`

Écriture : admin_projet, conducteur, acheteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `name` | Désignation | texte | oui |  |
| `type` | Type | texte |  |  |
| `capacity` | Capacité simultanée | entier |  |  |
| `company_id` | Propriétaire / loueur | référence |  | → companies |

## Zones de stockage — table `storage_areas`

Écriture : admin_projet, conducteur, acheteur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `name` | Nom | texte | oui |  |
| `capacity` | Capacité | nombre |  |  |
| `capacity_unit` | Unité de capacité | texte |  |  |

## Affectations de ressources — table `resource_assignments`

Écriture : admin_projet, conducteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `task_id` | Tâche | référence | oui | → tasks |
| `resource_type` | Type | liste | oui | `equipe` Équipe ; `materiel` Matériel |
| `resource_id` | Id ressource (équipe ou matériel) | entier | oui |  |
| `units` | Unités | nombre |  |  |

## Journaux de chantier — table `daily_reports`

Écriture : admin_projet, conducteur, chef_chantier — suppression interdite (historique conservé)

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `date` | Date | date AAAA-MM-JJ | oui |  |
| `weather` | Météo | texte |  |  |
| `temperature` | Température | texte |  |  |
| `weather_effect` | Effets constatés | texte |  |  |
| `status` | Statut | liste |  | workflow — `brouillon` Brouillon ; `soumis` Soumis ; `valide` Validé |
| `notes` | Observations générales | texte long |  |  |

## Pointage — table `attendance`

Écriture : admin_projet, conducteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `report_id` | Journal | référence | oui | → daily_reports |
| `worker_id` | Ouvrier | référence |  | → workers |
| `company_id` | Entreprise | référence |  | → companies |
| `team_id` | Équipe | référence |  | → teams |
| `trade` | Métier | texte |  |  |
| `headcount` | Effectif (ligne anonyme) | entier |  |  |
| `present` | Présent | oui/non |  |  |
| `absence_reason` | Motif d'absence | texte |  |  |
| `hours_normal` | Heures normales | nombre |  |  |
| `hours_overtime` | Heures supplémentaires | nombre |  |  |
| `unproductive_hours` | Heures improductives | nombre |  |  |
| `unproductive_reason` | Motif improductivité | texte |  |  |
| `location_id` | Zone | référence |  | → locations |
| `notes` | Notes | texte |  |  |

## Allocation des heures — table `hour_allocations`

Écriture : admin_projet, conducteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `attendance_id` | Pointage | référence | oui | → attendance |
| `task_id` | Tâche | référence |  | → tasks |
| `price_id` | Prix | référence |  | → prices |
| `hours` | Heures | nombre | oui |  |

## Quantités exécutées — table `quantity_entries`

Écriture : admin_projet, conducteur, chef_chantier, metreur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `report_id` | Journal | référence |  | → daily_reports |
| `date` | Date | date AAAA-MM-JJ | oui |  |
| `price_id` | Prix | référence | oui | → prices |
| `task_id` | Tâche | référence |  | → tasks |
| `location_id` | Localisation | référence |  | → locations |
| `quantity` | Quantité | nombre | oui |  |
| `unit` | Unité saisie | texte |  |  |
| `is_rework` | Reprise (non rémunérable) | oui/non |  |  |
| `status` | Statut | liste |  | workflow — `declaree` Déclarée ; `controlee` Contrôlée ; `acceptee` Acceptée ; `refusee` Refusée |
| `measurement_detail` | Détail du métré | texte long |  |  |
| `acceptance_reference` | Référence d'acceptation | texte |  | workflow |
| `refusal_reason` | Motif de refus | texte |  | workflow |
| `notes` | Observations | texte |  |  |
| `corrects_entry_id` | Régularise la saisie | référence |  | workflow — → quantity_entries — Régularisation (±) d'une quantité déjà attachée |

## Matériel du jour — table `report_equipment`

Écriture : admin_projet, conducteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `report_id` | Journal | référence | oui | → daily_reports |
| `equipment_id` | Matériel | référence |  | → equipment |
| `label` | Libellé libre | texte |  |  |
| `hours_worked` | Heures de marche | nombre |  |  |
| `hours_idle` | Heures d'arrêt | nombre |  |  |
| `idle_reason` | Motif d'arrêt | texte |  |  |

## Événements du jour — table `report_events`

Écriture : admin_projet, conducteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `report_id` | Journal | référence | oui | → daily_reports |
| `type` | Type | liste | oui | `incident` Incident ; `blocage` Blocage ; `controle` Contrôle ; `livraison` Livraison ; `consommation` Consommation ; `visite` Visite ; `observation` Observation |
| `description` | Description | texte long | oui |  |
| `task_id` | Tâche | référence |  | → tasks |
| `price_id` | Prix | référence |  | → prices |
| `location_id` | Zone | référence |  | → locations |
| `responsible` | Responsable | texte |  |  |
| `resolved` | Résolu | oui/non |  |  |

## Matériaux — table `materials`

Écriture : admin_projet, conducteur, acheteur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `code` | Code | texte | oui |  |
| `name` | Désignation | texte | oui |  |
| `unit` | Unité | texte | oui |  |
| `waste_rate_pct` | Taux de perte (%) | nombre |  |  |
| `waste_justification` | Justification du taux de perte | texte |  |  |
| `lead_days` | Délai d'approvisionnement (j) | entier |  |  |
| `min_stock` | Stock minimum | nombre |  |  |
| `storage_area_id` | Zone de stockage | référence |  | → storage_areas |

## Ratios matériau / prix — table `material_prices`

Écriture : admin_projet, conducteur, acheteur, metreur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `material_id` | Matériau | référence | oui | → materials |
| `price_id` | Prix | référence | oui | → prices |
| `ratio` | Quantité de matériau par unité de prix | nombre | oui |  |
| `ratio_source` | Source du ratio | texte |  |  |

## Demandes d'achat — table `purchase_requests`

Écriture : admin_projet, conducteur, acheteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `material_id` | Matériau | référence | oui | → materials |
| `task_id` | Tâche | référence |  | → tasks |
| `quantity` | Quantité | nombre | oui |  |
| `needed_by` | Besoin pour le | date AAAA-MM-JJ |  |  |
| `status` | Statut | liste |  | `brouillon` Brouillon ; `soumise` Soumise ; `en_consultation` En consultation ; `approuvee` Approuvée ; `commandee` Commandée ; `annulee` Annulée |
| `notes` | Notes | texte |  |  |

## Commandes — table `purchase_orders`

Écriture : admin_projet, conducteur, acheteur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `number` | N° commande | texte | oui |  |
| `supplier` | Fournisseur | texte | oui |  |
| `status` | Statut | liste |  | workflow — `brouillon` Brouillon ; `a_valider` À valider ; `validee` Validée ; `envoyee` Envoyée ; `livree_partiellement` Livrée partiellement ; `livree` Livrée ; `annulee` Annulée |
| `order_date` | Date de commande | date AAAA-MM-JJ |  |  |
| `expected_date` | Livraison attendue | date AAAA-MM-JJ |  |  |
| `request_id` | Demande d'achat | référence |  | → purchase_requests |
| `notes` | Notes | texte |  |  |

## Lignes de commande — table `po_lines`

Écriture : admin_projet, conducteur, acheteur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `po_id` | Commande | référence | oui | → purchase_orders |
| `material_id` | Matériau | référence | oui | → materials |
| `quantity` | Quantité commandée | nombre | oui |  |
| `unit_price` | Prix unitaire d'achat | montant |  |  |
| `task_id` | Tâche | référence |  | → tasks |
| `price_id` | Prix du marché | référence |  | → prices |

## Livraisons — table `deliveries`

Écriture : admin_projet, conducteur, acheteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `po_line_id` | Ligne de commande | référence | oui | → po_lines |
| `date` | Date | date AAAA-MM-JJ | oui |  |
| `qty_delivered` | Quantité livrée | nombre | oui |  |
| `qty_conform` | Quantité conforme | nombre |  | Vide = contrôle non fait |
| `qty_rejected` | Quantité refusée | nombre |  |  |
| `delivery_note` | Bon de livraison | texte |  |  |
| `control_notes` | Contrôle à réception | texte |  |  |
| `report_id` | Journal | référence |  | → daily_reports |

## Mouvements de stock — table `stock_moves`

Écriture : admin_projet, conducteur, acheteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `material_id` | Matériau | référence | oui | → materials |
| `type` | Mouvement | liste | oui | `reservation` Réservation ; `liberation` Libération de réservation ; `consommation` Consommation ; `perte` Perte ; `retour_fournisseur` Retour fournisseur ; `retour_stock` Retour en stock ; `ajustement` Ajustement inventaire |
| `quantity` | Quantité (positive) | nombre | oui |  |
| `date` | Date | date AAAA-MM-JJ | oui |  |
| `task_id` | Tâche | référence |  | → tasks |
| `price_id` | Prix | référence |  | → prices |
| `reason` | Motif | texte |  |  |

## Points de contrôle — table `control_points`

Écriture : admin_projet, conducteur, qualite, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `type` | Type | liste | oui | `point_arret` Point d'arrêt ; `point_critique` Point critique ; `inspection_avant_recouvrement` Inspection avant recouvrement ; `essai` Essai ; `autocontrole` Autocontrôle |
| `title` | Intitulé | texte | oui |  |
| `task_id` | Tâche contrôlée | référence |  | → tasks |
| `blocks_task_id` | Tâche bloquée jusqu'à levée | référence |  | → tasks |
| `price_id` | Prix | référence |  | → prices |
| `location_id` | Zone | référence |  | → locations |
| `reference_doc` | Référence (CCTP, plan de contrôle) | texte |  |  |
| `acceptance_criteria` | Critères d'acceptation | texte long |  |  |
| `status` | Statut | liste |  | `a_faire` À faire ; `planifie` Planifié ; `conforme` Conforme ; `non_conforme` Non conforme ; `leve` Levé |
| `planned_date` | Prévu le | date AAAA-MM-JJ |  |  |
| `done_date` | Réalisé le | date AAAA-MM-JJ |  |  |
| `inspector` | Intervenant | texte |  |  |
| `result` | Résultat | texte long |  |  |
| `proof_reference` | Preuve (PV, rapport) | texte |  |  |

## Non-conformités — table `nonconformities`

Écriture : admin_projet, conducteur, qualite, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `reference` | Référence | texte |  |  |
| `title` | Intitulé | texte | oui |  |
| `description` | Description | texte long |  |  |
| `task_id` | Tâche | référence |  | → tasks |
| `price_id` | Prix | référence |  | → prices |
| `location_id` | Zone | référence |  | → locations |
| `control_point_id` | Point de contrôle | référence |  | → control_points |
| `severity` | Gravité | liste |  | `mineure` Mineure ; `majeure` Majeure ; `critique` Critique |
| `corrective_action` | Action corrective | texte long |  |  |
| `responsible` | Responsable | texte |  |  |
| `due_date` | Échéance | date AAAA-MM-JJ |  |  |
| `status` | Statut | liste |  | `ouverte` Ouverte ; `action_en_cours` Action en cours ; `a_verifier` À vérifier ; `cloturee` Clôturée |
| `closed_at` | Clôturée le | date AAAA-MM-JJ |  |  |
| `closure_proof` | Preuve de clôture | texte |  |  |

## Sécurité — table `safety_incidents`

Écriture : admin_projet, conducteur, qualite, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `date` | Date | date AAAA-MM-JJ | oui |  |
| `type` | Type | liste | oui | `presque_accident` Presque-accident ; `accident_sans_arret` Accident sans arrêt ; `accident_avec_arret` Accident avec arrêt ; `situation_dangereuse` Situation dangereuse ; `observation` Observation |
| `description` | Description | texte long | oui |  |
| `location_id` | Zone | référence |  | → locations |
| `company_id` | Entreprise | référence |  | → companies |
| `action` | Action | texte long |  |  |
| `responsible` | Responsable | texte |  |  |
| `due_date` | Échéance | date AAAA-MM-JJ |  |  |
| `status` | Statut | liste |  | `ouvert` Ouvert ; `action_en_cours` Action en cours ; `clos` Clos |
| `closed_at` | Clos le | date AAAA-MM-JJ |  |  |

## Réceptions de supports — table `handovers`

Écriture : admin_projet, conducteur, qualite, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `location_id` | Zone | référence |  | → locations |
| `from_lot_id` | Lot livrant | référence |  | → lots |
| `to_lot_id` | Lot recevant | référence |  | → lots |
| `support_description` | Support | texte | oui |  |
| `date` | Date | date AAAA-MM-JJ |  |  |
| `status` | Statut | liste |  | `a_faire` À faire ; `accepte` Accepté ; `accepte_avec_reserves` Accepté avec réserves ; `refuse` Refusé |
| `observations` | Observations | texte long |  |  |
| `protection_measures` | Protection des ouvrages | texte |  |  |

## Réserves — table `punch_items`

Écriture : admin_projet, conducteur, qualite, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `reception_stage` | Étape | liste |  | `pre_reception` Pré-réception ; `reception_provisoire` Réception provisoire ; `reception_definitive` Réception définitive ; `autre` Autre |
| `location_id` | Zone | référence |  | → locations |
| `lot_id` | Lot | référence |  | → lots |
| `task_id` | Tâche | référence |  | → tasks |
| `description` | Réserve | texte long | oui |  |
| `responsible` | Responsable | texte |  |  |
| `due_date` | Échéance | date AAAA-MM-JJ |  |  |
| `status` | Statut | liste |  | `ouverte` Ouverte ; `levee_declaree` Levée déclarée ; `levee_acceptee` Levée acceptée |
| `raised_at` | Émise le | date AAAA-MM-JJ |  |  |
| `lifted_at` | Levée le | date AAAA-MM-JJ |  |  |

## DOE — table `doe_items`

Écriture : admin_projet, conducteur, qualite, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `lot_id` | Lot | référence |  | → lots |
| `title` | Document | texte | oui |  |
| `requirement_source` | Exigence (pièce du marché) | texte |  |  |
| `status` | Statut | liste |  | `a_produire` À produire ; `en_cours` En cours ; `remis` Remis ; `accepte` Accepté |
| `responsible` | Responsable | texte |  |  |
| `due_date` | Échéance | date AAAA-MM-JJ |  |  |

## Attachements — table `attachments`

Écriture : admin_projet, conducteur, finance, metreur — suppression interdite (historique conservé)

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `number` | N° attachement | texte | oui |  |
| `period_start` | Début de période | date AAAA-MM-JJ |  |  |
| `period_end` | Fin de période | date AAAA-MM-JJ | oui |  |
| `status` | Statut | liste |  | workflow — `brouillon` Brouillon ; `presente` Présenté ; `contradictoire_valide` Contradictoire validé ; `conteste` Contesté |
| `counterpart_signatory` | Signataire contradictoire | texte |  |  |
| `notes` | Notes | texte long |  |  |

## Situations de travaux — table `situations`

Écriture : admin_projet, conducteur, finance, metreur — suppression interdite (historique conservé)

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `number` | N° | entier | oui | workflow |
| `period_end` | Arrêtée au | date AAAA-MM-JJ | oui | workflow |
| `status` | Statut | liste |  | workflow — `brouillon` Brouillon ; `soumise` Soumise ; `approuvee` Approuvée ; `annulee` Annulée |
| `version` | Version | entier |  | workflow |
| `gross_cumulative` | Montant cumulé brut | montant |  | workflow |
| `gross_period` | Montant de la période | montant |  | workflow |
| `net_period` | Net de la période | montant |  | workflow |

## Pénalités — table `penalties`

Écriture : admin_projet, conducteur, finance — suppression interdite (historique conservé)

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `reference` | Référence du constat | texte | oui | Constat de retard, mise en demeure, courrier du maître d'ouvrage… |
| `kind` | Nature | liste |  | `retard` Retard ; `autre` Autre manquement |
| `label` | Objet | texte |  |  |
| `late_from` | Retard du | date AAAA-MM-JJ |  |  |
| `late_to` | au | date AAAA-MM-JJ |  |  |
| `days_late` | Jours de retard retenus | entier |  |  |
| `computed_amount` | Montant calculé (proposition) | montant |  | workflow |
| `calc_detail` | Détail du calcul | texte long |  | workflow |
| `amount` | Montant décidé | montant |  | workflow |
| `status` | Statut | liste |  | workflow — `constatee` Constatée (non déduite) ; `decidee` Décidée (déductible) ; `annulee` Annulée |
| `decision_reference` | Référence de la décision | texte |  | workflow |
| `decision_date` | Date de la décision | date AAAA-MM-JJ |  | workflow |
| `situation_id` | Déduite dans la situation | référence |  | workflow — → situations |
| `notes` | Notes | texte long |  |  |

## Formules de révision des prix — table `revision_formulas`

Écriture : admin_projet, conducteur, finance

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `label` | Intitulé | texte | oui |  |
| `lot_id` | Lot concerné (vide = tous les autres prix) | référence |  | → lots |
| `fixed_part` | Partie fixe a | nombre | oui |  |
| `terms` | Termes (JSON) | texte long | oui | [{"index":"CODE1","weight":0.35},{"index":"CODE2","weight":0.5}] — a + Σ poids = 1 |
| `base_month` | Mois zéro (AAAA-MM) | texte | oui |  |
| `month_rule` | Mois des indices | liste |  | `mois_arrete` Indices du mois de l'arrêté de la situation ; `mois_precedent` Indices du mois précédant l'arrêté |
| `k_decimals` | Arrondi de K (décimales, vide = aucun) | entier |  |  |
| `clause_id` | Clause source | référence |  | → clauses |
| `source_reference` | Référence source | texte |  |  |
| `status` | Statut | liste |  | workflow — `a_valider` À valider ; `valide` Validée ; `rejete` Rejetée |
| `notes` | Notes | texte long |  |  |

## Valeurs des index — table `revision_indices`

Écriture : admin_projet, conducteur, finance

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `code` | Code de l'index | texte | oui |  |
| `month` | Mois (AAAA-MM) | texte | oui |  |
| `value` | Valeur | nombre | oui |  |
| `source` | Source (publication) | texte | oui |  |

## Règlements — table `payments`

Écriture : admin_projet, conducteur, finance

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `situation_id` | Situation | référence |  | → situations |
| `date` | Date | date AAAA-MM-JJ | oui |  |
| `amount` | Montant | montant | oui |  |
| `reference` | Référence | texte |  |  |
| `status` | Statut | liste |  | `prevu` Prévu ; `recu` Reçu |

## Budget de coût interne — table `cost_budget`

Écriture : admin_projet, conducteur, finance

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `price_id` | Prix | référence |  | → prices |
| `lot_id` | Lot | référence |  | → lots |
| `category` | Nature de coût | liste | oui | `main_oeuvre` Main-d'œuvre ; `materiaux` Matériaux ; `materiel` Matériel ; `sous_traitance` Sous-traitance ; `frais_chantier` Frais de chantier ; `autre` Autre |
| `amount` | Montant budgété | montant | oui |  |
| `basis` | Base de calcul | texte |  |  |
| `notes` | Notes | texte |  |  |

## Coûts réels — table `cost_actuals`

Écriture : admin_projet, conducteur, finance

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `date` | Date | date AAAA-MM-JJ | oui |  |
| `price_id` | Prix | référence |  | → prices |
| `lot_id` | Lot | référence |  | → lots |
| `category` | Nature | liste | oui | `main_oeuvre` Main-d'œuvre ; `materiaux` Matériaux ; `materiel` Matériel ; `sous_traitance` Sous-traitance ; `frais_chantier` Frais de chantier ; `autre` Autre |
| `amount` | Montant | montant | oui |  |
| `source` | Source | texte |  |  |
| `reference` | Référence pièce | texte |  |  |

## Reste à dépenser estimé — table `cost_forecasts`

Écriture : admin_projet, conducteur, finance

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `price_id` | Prix | référence |  | → prices |
| `lot_id` | Lot | référence |  | → lots |
| `category` | Nature | liste | oui | `main_oeuvre` Main-d'œuvre ; `materiaux` Matériaux ; `materiel` Matériel ; `sous_traitance` Sous-traitance ; `frais_chantier` Frais de chantier ; `autre` Autre |
| `remaining_cost` | Reste à dépenser | montant | oui |  |
| `basis` | Base de l'estimation | texte | oui |  |
| `updated_at` | Mis à jour le | date AAAA-MM-JJ |  |  |

## Actions priorisées — table `actions`

Écriture : admin_projet, conducteur, qualite, acheteur, chef_chantier

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `priority` | Priorité (1 = haute) | entier |  |  |
| `problem` | Problème | texte | oui |  |
| `evidence` | Données justificatives | texte long |  |  |
| `evidence_type` | Nature de la justification | liste |  | `observation` Observation mesurée ; `estimation` Estimation |
| `price_refs` | Prix concernés | texte |  |  |
| `task_refs` | Tâches concernées | texte |  |  |
| `options` | Options | texte long |  |  |
| `prerequisites` | Prérequis | texte long |  |  |
| `extra_cost` | Coût supplémentaire estimé | montant |  |  |
| `estimated_gain` | Gain estimé | texte |  |  |
| `risks` | Risques | texte long |  |  |
| `responsible` | Responsable | texte |  |  |
| `due_date` | Échéance | date AAAA-MM-JJ |  |  |
| `status` | Statut | liste |  | `proposee` Proposée ; `decidee` Décidée ; `en_cours` En cours ; `realisee` Réalisée ; `rejetee` Rejetée |
| `decision` | Décision | texte long |  |  |

## Scénarios — table `scenarios`

Écriture : admin_projet, conducteur

| Champ | Libellé | Type | Obligatoire | Remarques |
|---|---|---|---|---|
| `name` | Nom | texte | oui |  |
| `category` | Levier | texte |  |  |
| `description` | Description | texte long |  |  |
| `assumptions` | Hypothèses | texte long |  |  |
| `modifications` | Modifications (JSON) | texte long |  | [{"task_id":1,"duration_days":5},{"dependency_id":3,"lag_days":-2}] |
| `extra_cost` | Coût supplémentaire estimé | montant |  |  |
| `status` | Statut | liste |  | workflow — `propose` Proposé ; `evalue` Évalué ; `applique` Appliqué ; `rejete` Rejeté |

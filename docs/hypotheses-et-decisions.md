# Hypothèses, ambiguïtés et décisions à valider

Aucune pièce de marché n'a été fournie dans le dépôt. Les éléments ci-dessous sont des **paramètres modifiables** ou des **choix de conception à confirmer**. Dans l'application, chaque projet a aussi sa propre liste (*Documents et prix → Hypothèses et arbitrages*), alimentée automatiquement à la création du projet et lors des imports.

## Questions bloquantes posées (en attente de réponse)
1. Quel est le marché concerné (nature, maître d'ouvrage, localisation) ? À la demande de l'utilisateur, un CPS (Word) a été importé depuis son Google Drive dans un projet réel local. Ce document contient uniquement les prescriptions techniques et le mode d'évaluation des ouvrages : les clauses administratives et financières, le BPU et le DQE restent à fournir. Les points à arbitrer relevés sont enregistrés dans le projet, et non dans ce dépôt.
2. Quels bâtiments, zones et niveaux ? Quels lots sont suivis : gros œuvre seul, ou aussi les lots architecturaux ?
3. Date de l'OS de commencement, délai contractuel et sa base (jours calendaires ou ouvrés) ; planning contractuel disponible ?
4. Calendrier : lundi–samedi ou lundi–vendredi, heures par jour, jours fériés, aménagements pendant le Ramadan ?
5. Devise (MAD par défaut) ; prix HT ou TTC ; TVA, retenue de garantie, avance, pénalités, révision des prix selon le CPS.
6. Utilisateurs et rôles.
7. Pièces manquantes : BPU, DQE, CPS, CCTP, plans indicés, OS, avenants, fiches techniques déjà soumises.

## Hypothèses par défaut (modifiables)
| Sujet | Valeur par défaut | Où la modifier |
|---|---|---|
| Devise | MAD | Paramètres → Projet |
| Régime des prix | non renseigné (à confirmer) | Paramètres → Projet |
| Calendrier | lundi–samedi, statut « à confirmer », sans jour férié | Paramètres → Calendriers |
| Base des délais de préparation | jours ouvrés | Paramètres → Projet |
| Commande avant approbation | **non autorisée** | Paramètres → Projet |
| Décalages de liens | comptés en jours ouvrés du calendrier **projet** (même si la tâche a son propre calendrier) | — (choix de conception) |
| Marge de préparation non renseignée | 0 jour, signalé « marge non définie » | Fiche du prérequis |
| Lignes de pointage anonymes | heures exprimées **par personne** (multipliées par l'effectif) | — |
| Retenue de garantie | base = brut de la période, dans le régime des prix (HT ou TTC) ; ordre : retenues puis TVA. **À confirmer selon le CPS** | — |
| Montant « réglé » par prix | compté seulement si la situation est entièrement réglée (pas de répartition au prorata) | — |
| Prévu à date | réparti linéairement sur les jours ouvrés de chaque tâche | — |
| Révision des prix : place dans le décompte | ajoutée au montant de la période **avant** retenues et TVA. **À confirmer selon le CPS** | — (choix de conception) |
| Révision : mois des index | mois de l'arrêté de la situation, ou mois précédent, à choisir pour chaque formule | Finances → Révision des prix |
| Révision : arrondi de K | aucun arrondi, sauf nombre de décimales saisi (arrondi au plus proche) | Finances → Révision des prix |
| Pénalités : place dans le décompte | déduites du net, sans effet sur la TVA. **À confirmer selon le CPS** | — (choix de conception) |
| Pénalité en ‰ : base | montant du marché révisé (marché initial + avenants approuvés). **À confirmer selon le CPS** | — (choix de conception) |

## Décisions de conception
- **Pas de priorité arbitraire entre pièces** : sans hiérarchie validée, une contradiction ouvre un point et conserve la valeur du BPU, sans la remplacer.
- **Pas de quantité inventée** : un BPU sans quantité donne des prix « quantité absente », et l'avancement reste non calculable jusqu'à l'import du DQE ou une saisie sourcée.
- **Pas de durée technique universelle** : cure, séchage et délais de revue ne sont jamais préremplis. Les valeurs de démonstration sont marquées « hypothèse à confirmer ».
- **Valeur de production ≠ coût ≠ somme exigible** : trois notions affichées séparément.
- **Optimisation non automatique** : toute modification du planning passe par un aperçu, un motif et une décision humaine. Un lien tiré sur le Gantt suit la même règle.
- **Pénalités** : le logiciel ne décide jamais. Il propose un montant à partir des taux validés ; seule la décision référencée du maître d'ouvrage est déduite.

## Jeu de démonstration
Toutes les valeurs du projet `DEMO-FICTIF` sont inventées : prix `FICTIF-…`, entreprises « Démo… », paramètres financiers marqués « DÉMO — paramètre fictif ». Elles ne doivent jamais servir de référence.

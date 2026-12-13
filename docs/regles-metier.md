# Règles métier appliquées par le serveur

Toutes ces règles sont contrôlées **côté serveur**. L'interface ne fait que les refléter. Les numéros entre crochets renvoient aux tests qui les vérifient.

## Référentiel contractuel
- Le numéro de prix est stocké en **texte exact** (`001`, `01.02a`…). Un numéro lu comme nombre dans Excel est signalé [import.test].
- Une cellule vide n'est jamais un zéro, et un PU absent n'est pas gratuit [domain.test, import.test].
- Pas de quantité inventée : le bordereau ne fournit pas de quantité, celle-ci provient du DQE ou d'une saisie avec sa source [import.test].
- Sont détectés : doublons, titres de lots, désignations sur plusieurs lignes, lignes de total, séparateurs ambigus, écarts quantité × PU ≠ montant, unités incompatibles, en-têtes répétés (tableaux multipages).
- Rien n'est écrit au référentiel avant la **validation humaine** du lot importé. Toutes les lignes doivent avoir été décidées (accepter, corriger ou ignorer), et aucune ligne acceptée ne doit garder une anomalie bloquante.
- **Hiérarchie des pièces** : elle n'est appliquée que si elle a été saisie avec la clause qui l'établit, puis validée. Sinon, toute contradiction (PU BPU ≠ PU DQE, par exemple) ouvre un point « contradiction » et conserve la valeur du BPU [import.test].
- Pas de fusion silencieuse : un même numéro présent deux fois bloque la validation tant qu'un humain n'a pas tranché.
- Chaque modification d'un prix est historisée (ancienne et nouvelle valeur, source, motif, auteur). Modifier un prix validé le repasse « corrigé » et exige une nouvelle validation.
- Un nouveau PU issu d'une nouvelle version ouvre un point à valider. Les **situations approuvées gardent leur PU** (copie dans `situation_lines`).
- Travaux supplémentaires : ils sont créés au statut « non approuvés » et ne sont pas facturables. Ils passent « approuvés » seulement à l'approbation de la modification liée, avec une référence d'acte et un PU fixé [rules.test].
- Les clauses du CPS sont repérées « à valider ». Un paramètre financier n'est actif qu'après validation, avec sa source.

## Structure, tâches, liens
- Relation N–N tâche ↔ prix, avec quantité allouée et localisation. Un double lien identique est refusé. Un dépassement des allocations sur la quantité révisée déclenche une alerte [rules.test].
- La production est saisie **une seule fois** par prix (et zone) dans le journal. Les liens portent des allocations prévisionnelles, jamais du réalisé : aucun double comptage [rules.test].
- Les tâches de préparation, de contrôle, les jalons et les récapitulatives sont non valorisables par défaut. Leurs liens deviennent de simples « références » sans facturation.
- Les interfaces avec les lots hors périmètre (réseaux, réservations) sont des tâches « interface », affichées distinctement.

## Préparation et démarrage
- Circuit : brouillon → soumis → en examen → accepté / accepté avec observations / refusé / à resoumettre. Une resoumission incrémente la révision. Tout est historisé (date, intervenant, commentaire, pièce).
- L'avis est enregistré avec le nom de l'intervenant qui l'a rendu. **L'application enregistre les visas, elle ne les remplace pas.** Un refus exige un motif.
- « Accepté avec observations » ne rend pas la tâche prête tant que les observations restent ouvertes. Chaque levée exige un justificatif [rules.test].
- **Prêt à démarrer** suppose, pour chaque prérequis requis, une acceptation **et** un justificatif ; tous les points d'arrêt bloquants levés ; les prédécesseurs FD terminés et DD commencés ; aucune non-conformité critique ouverte.
- Démarrage d'une tâche de travaux : impossible sans autorisation. L'autorisation est refusée si la tâche n'est pas prête, sauf **dérogation** réservée aux rôles administrateur ou conducteur, avec un motif d'au moins 15 caractères, journalisée avec la liste des manques [rules.test].
- Commande : par défaut, la commande suit l'approbation. Le paramètre projet « commande possible avant approbation » doit être activé explicitement. Une commande liée à un approvisionnement non approuvé ne peut pas être validée [workflows].

## Planning
- Cycles et dépendances impossibles (sur soi-même, entre une tâche récapitulative et ses sous-tâches) sont refusés à l'enregistrement et signalés au calcul [rules.test, domain.test].
- La **référence approuvée n'est jamais modifiée**. Le glisser-déposer et les scénarios ne touchent que le planning courant, après aperçu de l'impact et avec un motif obligatoire, et chaque révision est historisée.
- Aucune durée technique universelle (cure, séchage) n'est codée en dur. Les durées et décalages viennent des saisies, avec un champ « justification ». Les valeurs de démonstration sont marquées « hypothèse à confirmer ».
- Une durée manquante rend la tâche et ses successeurs « non calculables ».

## Journal, effectifs, quantités
- Un ouvrier n'est pointé qu'une fois par jour. Ses heures se répartissent par allocation, et les allocations ne peuvent dépasser les heures productives pointées [rules.test].
- Les heures pointées mais non allouées sont signalées comme incohérence.
- Statuts des quantités : déclarée → contrôlée → acceptée / refusée. L'acceptation exige une référence (attachement, visa, PV). Une quantité acceptée ou attachée est verrouillée ; une correction se fait par refus tracé et nouvelle saisie.
- Quantité déjà attachée dans un attachement validé : elle n'est jamais modifiée.
  - La correction est une **régularisation** : une nouvelle saisie signée (± écart), liée à la saisie corrigée, avec un motif.
  - Elle est datée après l'arrêté de l'attachement et suit le circuit contrôle → acceptation. Elle entre ensuite dans l'attachement suivant.
  - Les régularisations ne peuvent pas déduire plus que la quantité de la saisie corrigée. Une saisie ordinaire reste strictement positive [complements.test].
- Une **reprise** n'est jamais rémunérable [rules.test]. Un prix forfaitaire n'accepte pas de saisie de quantité : seuls les jalons comptent [rules.test].
- Un journal validé est verrouillé. Sa réouverture est réservée aux rôles habilités et exige un motif.
- Les photos et heures ne valent pas réception des travaux (mention portée sur les écrans et les rapports).

## Finances
- Un attachement ne reprend que des quantités acceptées, non reprises et non encore attachées. Une quantité appartient à un seul attachement. La validation contradictoire exige le nom du signataire.
- Situation : brouillon → soumise → approuvée (rôle finance ou administrateur). L'approbation fige la situation. Une nouvelle génération pour le même numéro crée une nouvelle version et annule le brouillon précédent. Une situation approuvée ne s'annule pas : la correction passe par la suivante.
- **Pas de refacturation** : la situation suivante ne reprend que la différence avec le dernier cumul approuvé [e2e.test].
- Marché initial, avenants approuvés, demandes en attente et travaux supplémentaires non approuvés sont présentés séparément.
- **Pénalités** : constatée → décidée → (déduite) ; annulation motivée possible tant qu'elle n'est pas déduite dans une situation approuvée.
  - La décision exige la référence, la date et le montant arrêté. Un écart avec le calcul proposé est tracé : la décision fait foi.
  - Une pénalité décidée ou annulée n'est plus modifiable. Le calcul et la décision sont réservés aux rôles administrateur du projet et finance [complements.test].
- **Révision des prix** : une formule ne s'applique qu'une fois validée avec sa source, et une seule formule validée est permise par lot. Toute modification de la formule la remet « à valider ».
  - Un index se saisit avec sa source, pour un mois donné. Le modifier impose de régénérer les brouillons ; les situations approuvées restent figées [complements.test].

## Aide à la décision
- Chaque proposition indique si elle repose sur une **observation** mesurée ou une **estimation**.
- Un scénario est évalué par recalcul complet du réseau. Accélérer une tâche hors chemin critique n'améliore pas la date de fin, ce qui est signalé. La comparaison de plusieurs scénarios recalcule leur combinaison (les gains ne s'additionnent pas).
- Aucune économie par suppression de contrôles ou réduction d'exigences. L'application d'un scénario est une décision humaine, motivée, qui ne modifie que le planning courant.

## Planning depuis le Gantt
- Un lien tiré à la souris est une **proposition** : il est affiché en pointillés et son impact est calculé, puis il n'est enregistré qu'avec la révision motivée.
- Le type de lien est contrôlé (FD, DD, FF, DF), ainsi que le décalage (entier). Sont refusés : un doublon, un cycle, un lien vers soi-même ou entre une tâche récapitulative et l'une de ses sous-tâches [complements.test].

## Sécurité et droits
- Sessions en cookie `httpOnly` ; mots de passe hachés avec scrypt.
- Toute écriture API exige l'en-tête `x-requested-with: pilotage`, ce qui protège contre les attaques CSRF.
- Les droits sont vérifiés pour **chaque** requête : appartenance au projet, rôle d'écriture par ressource, action de workflow. Les références d'un autre projet sont refusées. Un utilisateur non membre reçoit une erreur 403 et ne voit pas le projet [rules.test].
- Fichiers : extension sur liste blanche et signature binaire vérifiée. Les `.xlsx` et `.docx` contenant des macros sont refusés, comme les exécutables. Le stockage se fait sous l'empreinte SHA-256, sans droit d'exécution. Le téléchargement se fait en pièce jointe avec `nosniff` [import.test].
- Journal d'audit de toutes les écritures (avant / après, auteur, motif).
- Les comptes de démonstration (`@demo.invalid`, mot de passe public) ne sont **jamais** administrateurs de la plateforme. L'administrateur démo n'administre que le projet de démonstration et ne voit aucun projet réel [demo.test].
- Administration des comptes (administrateur de la plateforme uniquement) :
  - désactiver ou réactiver un compte, ce qui ferme ses sessions ;
  - générer un mot de passe provisoire, affiché une seule fois ; les sessions de l'utilisateur sont alors fermées.
- Filtres enregistrés : personnels ou partagés avec les membres du projet. Un lecteur ne partage pas ; seul l'auteur, ou l'administrateur du projet, supprime un filtre [complements.test].

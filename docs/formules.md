# Formules et bases de calcul

Conventions générales :
- Une valeur **absente** (NULL) n'est jamais remplacée par zéro. Un calcul qui en dépend affiche « non calculable » et en donne la raison.
- Les quantités d'unités différentes (m², m³, kg, u…) ne sont **jamais additionnées**. Les agrégats se font en valeur (montant) ou par prix.
- Les unités sont normalisées (`m2` = `m²`…) **sans conversion** : kg ≠ t et m ≠ ml, sauf validation explicite.
- Les montants sont dans la devise du projet, avec le régime HT/TTC du projet ou du prix.

## Quantités par prix (`server/src/services/production.ts`)

| Grandeur | Formule |
|---|---|
| Quantité initiale | `prices.contract_qty` issue de la pièce indiquée (DQE…) ; NULL si aucune pièce ne la donne |
| Variation approuvée | Σ `change_lines.qty_variation` des modifications au statut `approuve` |
| Quantité révisée | initiale + variations approuvées (NULL si l'initiale est NULL) |
| Base affichée | déclarée = statuts {déclarée, contrôlée, acceptée} ; contrôlée = {contrôlée, acceptée} ; acceptée = {acceptée}. Toujours hors reprises et refus |
| Réalisée du jour | Σ des saisies de la date choisie (base déclarée, hors reprises et refus) |
| Reste | révisée − quantité de la base affichée. **Un reste négatif est conservé** et déclenche l'alerte « Dépassement » |
| Avancement quantitatif | quantité de la base ÷ révisée, seulement si la révisée existe et est > 0, et si les unités sont cohérentes ; sinon « non calculable » |
| Forfait | Σ des % des jalons (acceptés pour la base « acceptée », déclarés ou acceptés sinon) ; aucun métré |
| Valeur de production | quantité de la base × PU (forfait : % × montant du forfait). C'est une **valeur contractuelle**, distincte du coût réel et des sommes exigibles |
| Prévu à date | Σ sur les liens tâche ↔ prix (rôle production) de quantité allouée × fraction prévue de la tâche. Fraction = jours ouvrés écoulés ÷ jours ouvrés de la tâche, sur la **référence approuvée** (à défaut, le planning courant, ce qui est indiqué). NULL si une allocation ou une date manque |
| Montant attaché | quantités acceptées dans des attachements `contradictoire_valide` × PU |
| Montant facturé | montant cumulé de la ligne dans la dernière situation **approuvée** |
| Montant réglé | montant cumulé de la ligne dans la dernière situation approuvée **entièrement réglée** (règlements reçus ≥ net) |
| Heures | Σ des allocations d'heures sur le prix |
| Effectif du jour | Σ des effectifs des lignes de pointage ayant une allocation sur ce prix ce jour-là |
| Productivité | quantité ÷ heures allouées |
| Consommation de main-d'œuvre | heures ÷ quantité |
| Cadence observée | quantité déclarée ÷ nombre de jours ayant une saisie |
| Délai restant estimé | ⌈reste ÷ cadence observée⌉ jours de production. Hypothèse : ressources et disponibilité inchangées. C'est une **estimation** |
| Écart de délai | jours ouvrés entre la fin de référence et la fin courante des tâches liées |

**Avancement global** = Σ(poids × min(avancement ; 1)) ÷ Σ(poids des prix couverts), avec poids = quantité révisée × PU, ou montant du forfait. La **couverture** est le rapport entre les montants couverts et le montant total. Les prix sans montant calculable sont comptés et signalés.

## Planning (`server/src/domain/schedule.ts`, `calendar.ts`)

- Une tâche de durée *d* jours ouvrés (dans son calendrier) commence au début du jour *S* et finit à la borne *F* = *S* + *d* jours ouvrés. La date de fin affichée est le dernier jour ouvré. Un jalon a *F* = *S*.
- Contraintes de lien, avec un décalage *L* compté en jours ouvrés du calendrier projet, positif ou négatif :
  - FD (fin → début) : S_succ ≥ F_pred + L
  - DD (début → début) : S_succ ≥ S_pred + L
  - FF (fin → fin) : F_succ ≥ F_pred + L
  - DF (début → fin) : F_succ ≥ S_pred + L
- Passe avant : on part de la date de l'OS, en appliquant les contraintes « début au plus tôt », « début imposé » et les dates réelles. Passe arrière : on part de la fin calculée, ou du délai contractuel s'il est **plus court**, ce qui donne des marges négatives.
- Marge totale = jours ouvrés entre le début au plus tôt (ES) et le début au plus tard (LS). Une tâche est **critique** si sa marge est ≤ 0.
- Délai contractuel = date de fin fixée, ou OS + durée (calendaire ou ouvrée) + jours approuvés par avenant.
- **Sans nivellement** : les surcharges de ressources sont calculées à part. Pour chaque jour ouvré et chaque équipe ou matériel, Σ des unités affectées > capacité donne une surcharge.

## Rétroplanning de préparation (`server/src/domain/preparation.ts`)

À partir de la date de début de la tâche (cible = planning courant, au plus tard = LS du CPM), en jours ouvrés ou calendaires selon le paramètre du projet :

```
disponible   = début − marge
livraison    = disponible − contrôle à réception
commande     = livraison − transport − fabrication
lancement achat = commande − passation
approbation  = min(commande, disponible)   si la commande exige l'approbation (ou si la procédure ne permet pas de commander avant)
             = disponible                   sinon (branches parallèles : la plus contraignante fixe les dates)
soumission   = approbation − revue − n × (reprise + revue)   (n = resoumissions prévues)
lancement études = soumission − préparation
```

Les enchaînements de prérequis (B après A) imposent : approbation ou aboutissement de A ≤ lancement des études de B. Les étapes séquentielles cumulent leurs délais.

La **première date techniquement possible** se calcule en avant depuis la date de situation, avec les dates réelles (soumis le, réponse le, commandé le, livré le). Elle vaut au minimum le début au plus tôt du CPM. Si un délai indispensable manque : « date non calculable », avec la liste des données manquantes.

## Situations (`server/src/services/finance.ts`)

- Quantité cumulée d'un prix = Σ des quantités **acceptées**, non reprises, figurant dans des attachements **contradictoires validés** dont la fin de période est ≤ la date d'arrêt.
- Précédent = cumul de la dernière situation approuvée. Période = cumulé − précédent. Une valeur de période négative est signalée comme correction.
- Forfait : % cumulé des jalons acceptés × montant.
- Exclus : travaux supplémentaires non approuvés. Une ligne sans PU n'est pas valorisée et fait l'objet d'une alerte.
- Une **régularisation** (quantité signée, liée à une saisie déjà attachée) entre dans le cumul comme toute quantité acceptée et attachée : une déduction donne une quantité et un montant de période négatifs, signalés comme correction.
- **Révision des prix** (`server/src/services/complements.ts`) : seulement avec une formule **validée et sourcée**, une par lot, ou une formule générale pour les autres prix.
  - K = a + Σ bᵢ × Iᵢ(m) / Iᵢ(m₀), avec a + Σ bᵢ = 1 (contrôlé). m₀ = mois zéro de la formule. m = mois de l'arrêté, ou le mois précédent, selon la règle choisie.
  - K est arrondi au nombre de décimales indiqué (au plus proche), ou n'est pas arrondi si ce nombre est vide.
  - Révision de la période = Σ (montant de période des prix de la formule) × (K − 1).
  - Si un seul index manque, la révision n'est **pas calculée** et l'index manquant est listé : aucune valeur n'est supposée.
- Base de la période = brut de période + révision (si calculée).
- Retenues : appliquées **seulement** si le paramètre est validé avec sa source.
  - Retenue de garantie = % × base de la période, plafonnée si un plafond est validé.
  - Récupération d'avance = % × base de la période.
  - TVA = taux × base de la période, si les prix sont HT et le taux validé.
- **Pénalités** : seules les pénalités **décidées** (référence et date de décision), non encore déduites et datées au plus tard à l'arrêté, sont déduites du net. Elles sont rattachées à la situation lors de son approbation, ce qui empêche une seconde déduction. Un constat seul n'est jamais déduit.
- Proposition de montant d'une pénalité, qui reste une aide et que la décision du maître d'ouvrage remplace :
  - si une pénalité par jour est validée : jours retenus × montant par jour ;
  - sinon : jours × ‰ validé × montant du marché révisé (marché initial + avenants approuvés ; base à confirmer selon le CPS) ;
  - dans les deux cas, plafonnée au % validé du marché, diminué des pénalités déjà décidées.
- Net de la période = base − retenues − pénalités décidées + TVA. Cet ordre est affiché sur la situation et reste à confirmer selon le CPS.
- L'approbation fige la situation. Elle est refusée si le cumul ou le net recalculé diffère du brouillon (quantités, index, pénalités ou paramètres modifiés entre-temps).

## Coûts, valeur acquise

- Coût à terminaison (par nature) = coût réel + reste à dépenser saisi. Il n'est pas calculé si une nature budgétée n'a pas de reste à dépenser.
- Marge à terminaison = chiffre d'affaires révisé − coût à terminaison. Non calculée si le coût à terminaison est incomplet ou si des prix n'ont pas de montant. **On ne calcule jamais une marge avec le seul prix de vente.**
- Valeur acquise, sur une base commune, le **budget de coût interne** (BAC) par prix :
  - PV = Σ BAC × fraction prévue
  - EV = Σ BAC × avancement
  - AC = Σ coûts réels imputés à ces mêmes prix
  - SPI = EV ÷ PV, CPI = EV ÷ AC
  - Ces indicateurs ne sont affichés que pour les prix qui ont à la fois un budget, un avancement et un prévu. La couverture, les exclusions et les coûts non imputés sont affichés.

## Courbe en S

Prévu et réalisé sont exprimés dans la **même** pondération : valeur contractuelle (quantité allouée × PU), sur le **même ensemble de prix**. Le réalisé portant sur d'autres prix est affiché séparément. La référence approuvée est utilisée si elle existe ; sinon le planning courant, ce qui est indiqué.

## Stocks

- Disponible = conforme − consommé − pertes − retours fournisseur + retours en stock + ajustements − réservé.
- À recevoir = commandé (commandes validées) − livré. Une livraison dont le contrôle n'est pas fait n'est pas comptée comme conforme.
- Besoin restant = Σ (révisée − réalisée) × ratio matériau/prix × (1 + taux de perte justifié).
- Rupture prévisible si disponible + à recevoir < besoin restant.

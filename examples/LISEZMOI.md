# Exemples d'import (FICTIFS)

Ces fichiers sont **inventés** pour tester le parcours d'import ; ils ne proviennent d'aucun marché.

| Fichier | Pièce | Cible d'import | Ce qu'il illustre |
|---|---|---|---|
| `bpu-fictif.csv` | Bordereau des prix | `prix` | numéros texte (`001`, `02.01a`), titres de lots, désignation sur 2 lignes, prix absent (`02.01b`), forfait (`Ens`), ligne de total ignorée, aucune quantité |
| `dqe-fictif.csv` | Détail estimatif | `quantites` | complète les quantités des prix déjà validés ; contrôle quantité × PU = montant ; contradiction de PU avec le BPU → point à arbitrer |

Parcours : *Documents et prix → Pièces et versions* → créer le document (type BPU ou DQE) → « Déposer une nouvelle version » → *Imports contrôlés* → « Nouvel import » → vérifier l'association des colonnes → « Analyser » → corriger / accepter / ignorer chaque ligne → « Valider l'import ».

Formats acceptés : `.xlsx` (sans macros), `.csv` (séparateur `;` ou `,`), `.docx` (tableaux), `.pdf` texte ; `.pdf` scanné via OCR Tesseract si installé sur le serveur.
Colonnes reconnues automatiquement (modifiables à l'écran) : N° / Désignation / Unité / Quantité / Prix unitaire / Montant.

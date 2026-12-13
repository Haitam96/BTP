# Pilotage de chantier — du gros œuvre aux lots architecturaux

Application web (en français) qui relie le **bordereau des prix** et le **CPS** au suivi réel du chantier : préparation et autorisations de démarrage, planning (CPM, Gantt), journal de chantier et effectifs, quantités par numéro de prix, achats et stocks, qualité, attachements, situations, coûts et aide à la décision.

> **Aucune donnée de marché réel n'est incluse.** Le dépôt ne contenait aucune pièce (BPU, CPS, DQE, planning…). Un **projet de démonstration séparé et fictif** (code `DEMO-FICTIF`, prix `FICTIF-…`, comptes `@demo.invalid`) permet d'essayer l'application. Vos pièces s'importent par le parcours d'import contrôlé.

## Démarrage rapide

Prérequis : Node.js 20 ou 22. Optionnel pour l'OCR des PDF scannés : `tesseract-ocr`, `tesseract-ocr-fra` et `poppler-utils` (`pdftoppm`).

```bash
npm install
npm run build                 # construit l'interface (dossier dist/)
npm run seed:demo             # (facultatif) crée le projet de DÉMONSTRATION fictif
npm run create-admin -- vous@entreprise.ma "Votre nom"   # crée l'administrateur (mot de passe affiché)
npm start                     # http://127.0.0.1:3000
```

### Sous Windows, sans ligne de commande
1. Installer **Node.js 22** (https://nodejs.org/fr/download, installateur `.msi`). Git n'est pas nécessaire.
2. Sur GitHub : **Code → Download ZIP**, puis clic droit sur le fichier téléchargé → **Extraire tout** (par exemple dans `Documents`).
3. Double-cliquer sur **`demarrer-windows.bat`**. Si Windows affiche « Windows a protégé votre ordinateur », cliquer sur *Informations complémentaires → Exécuter quand même*.
   - Au premier lancement, le script installe les composants et construit l'interface (quelques minutes).
   - Ensuite, il reprend le dossier `reprise\` s'il existe (sauvegarde à restaurer). Sinon, il crée le compte administrateur et affiche son mot de passe.
   - Le navigateur s'ouvre sur http://127.0.0.1:3000. Laisser la fenêtre noire ouverte pendant l'utilisation.

- Développement avec rechargement : `npm run dev` (API sur :3000, interface Vite sur :5173).
- Accès depuis les téléphones du chantier : `HOST=0.0.0.0 npm start` derrière un proxy HTTPS, avec `COOKIE_SECURE=1`.
- Variables : `PORT` (3000), `HOST` (127.0.0.1), `DB_PATH` (`data/chantier.sqlite`), `STORAGE_DIR` (`storage/`).

Comptes de démonstration (projet fictif uniquement) : `admin@`, `conducteur@`, `chef@`, `metreur@`, `qualite@`, `achats@`, `finance@`, `lecteur@` suivis de `demo.invalid`, mot de passe `demo-chantier-2026`.

## Tests

```bash
npm test          # 46 tests : domaine, import (CSV, Excel, Word tableaux et descriptifs, PDF, OCR), règles et droits, compléments (régularisation, pénalités, révision des prix, liens Gantt, filtres, comptes), démo, scénario de bout en bout
npm run typecheck
npm run test:ui   # test navigateur (Playwright) sur la démo — serveur lancé sur le port 3001
```

Le scénario de bout en bout (`tests/e2e.test.ts`) : importer et confirmer un prix → créer une tâche et ses prérequis → soumettre puis valider la fiche technique → confirmer l'approvisionnement → autoriser le démarrage → pointer une équipe, répartir ses heures et saisir une quantité → contrôler puis accepter → vérifier planning, tableau de production, courbe en S, effectifs → attachement contradictoire → situation générée, soumise, approuvée → aucune refacturation à la situation suivante.

## Utiliser vos pièces

1. **Paramètres → Projet** : date de l'OS, délai contractuel et sa base, régime HT/TTC, devise, calendrier.
2. **Documents et prix → Pièces et versions** : créer le BPU, le DQE et le CPS, puis déposer les fichiers. Chaque nouvelle version est conservée.
3. **Imports contrôlés** : vérifier l'association des colonnes, puis corriger, accepter ou ignorer chaque ligne avant de valider. Le BPU sert à créer les prix, le DQE à compléter les quantités, le CPS à repérer les clauses.
4. **Clauses** : valider une clause, et seulement ensuite activer le paramètre financier (TVA, retenue de garantie…). **Hiérarchie des pièces** : à saisir seulement si une clause l'établit.
   - **Révision des prix** (*Finances → Révision des prix*) : saisir la formule du CPS (a, index et poids, mois zéro) et sa référence, puis la valider. Saisir ensuite chaque mois la valeur des index, avec la publication consultée.
   - **Pénalités** (*Finances → Pénalités*) : enregistrer le constat ; le calcul est proposé à partir des taux validés. Seule la décision du maître d'ouvrage, avec sa référence, est déduite dans une situation.
5. **Structure et tâches** : saisir zones, niveaux, tâches, liens tâche ↔ prix (avec les allocations) et dépendances. Puis **Préparation**, **Planning** (référence approuvée), **Journal** au quotidien.

Exemples fictifs d'import : `examples/`.

### CPS / CPT en Word avec descriptif des prix

Beaucoup de CPS marocains décrivent les prix un par un (« PRIX 101. FOUILLES… », « Unité : mètre cube, au prix »), avec une numérotation **automatique** de Word : le numéro n'existe pas dans le texte. L'import « Prix » d'un `.docx` reconstitue ces numéros à partir du sommaire (signets `_Toc`) et du calcul de la numérotation Word (`numbering.xml`). Il lit les sous-prix écrits dans le texte (« … au prix N°501-a »), l'unité, les règles de métré et le chapitre (qui devient le lot). Il signale les anomalies : unité absente, ambiguë ou contradictoire, renvoi vers un autre numéro, numérotation incohérente, désignations identiques. Le PU et les quantités restent vides : ils viennent du BPU et du DQE. Réimporter le CPS n'efface jamais un PU connu.

Import en ligne de commande (même contrôle, validation ensuite dans l'application) :
```bash
npm run import:piece -- --projet CODE --nom-projet "Nom" --utilisateur vous@exemple.ma \
  --type CPS --titre "CPS …" --version 20260706 --fichier chemin/piece.docx --cibles prix,clauses --source "origine de la pièce"
```
Rangez les pièces réelles dans `pieces-reelles/` : ce dossier est exclu du dépôt Git, comme `data/` et `storage/`.

## Architecture (choix et justification)

| Couche | Choix | Pourquoi | Licence |
|---|---|---|---|
| Serveur | Node.js + TypeScript, **Fastify 5** (exécuté par `tsx`) | simple, typé, rapide, un seul langage avec le client | MIT |
| Base | **SQLite** via `better-sqlite3`, mode WAL, migrations SQL versionnées | base relationnelle sans serveur à administrer, transactions ACID, sauvegarde à chaud ; adaptée à une équipe de chantier | MIT |
| Interface | **React 18 + Vite** | écran réactif, ordinateur et mobile | MIT |
| Graphiques | **Chart.js 4** | léger, infobulles, accessible avec vue tableau | MIT |
| Gantt | composant **SVG maison** | contrôle total : 4 types de liens, référence et réel superposés, glisser-déposer avec aperçu d'impact | — |
| Excel | **ExcelJS** (lecture et export) | `.xlsx` sans exécuter de macros | MIT |
| PDF | **pdfjs-dist** (lecture), **PDFKit** (rapports) | extraction avec positions et page ; rapports PDF | Apache-2.0 / MIT |
| Word | **mammoth** + node-html-parser ; lecture XML directe avec **JSZip** | tableaux et paragraphes des `.docx` ; sommaire, signets et numérotation automatique pour les descriptifs de prix | BSD-2 / MIT ; JSZip : MIT ou GPL-3.0 (double licence, utilisée sous MIT) |
| OCR | **Tesseract** + `pdftoppm` (binaires système, facultatifs) | PDF scannés, sans service payant | Apache-2.0 / GPL (outil externe appelé en processus séparé) |

Aucun service payant ni API d'IA n'est utilisé. L'extraction se fait par règles explicites, et chaque ligne extraite reste corrigible à la main.

Arborescence : `server/src` (routes, services métier, `domain/` pour les calculs purs, `import/` pour les lecteurs de pièces, `migrations/`, `demo/`, `cli/`), `shared/resources.ts` (métadonnées communes : champs, listes, droits), `web/src` (interface), `tests/`, `docs/`, `examples/`.

## Documentation

- [docs/modele-de-donnees.md](docs/modele-de-donnees.md) : tables, relations et traçabilité.
- [docs/dictionnaire-des-champs.md](docs/dictionnaire-des-champs.md) : généré par `npm run docs:dictionnaire`.
- [docs/formules.md](docs/formules.md) : tous les calculs et leurs bases.
- [docs/regles-metier.md](docs/regles-metier.md) : règles appliquées par le serveur.
- [docs/hypotheses-et-decisions.md](docs/hypotheses-et-decisions.md) : hypothèses, points à valider, questions ouvertes.
- [docs/sauvegarde.md](docs/sauvegarde.md) : sauvegarde, restauration, migrations.
- [docs/limites.md](docs/limites.md) : ce qui fonctionne, limites connues, reste à faire.

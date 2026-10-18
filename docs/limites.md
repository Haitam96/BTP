# État de livraison, vérifications et limites

## Ce qui fonctionne (vérifié)
Vérifications réellement exécutées le 2026-10-17 dans l'environnement de développement :
- `npm test` : **40 tests passent**, répartis en 6 fichiers (dont la lecture structurée d'un CPS Word fictif : sommaire, numérotation automatique, sous-prix, unités).
  - Domaine : calendriers, CPM avec les 4 types de liens et décalages négatifs, cycles, marges négatives, changement de calendrier et jours fériés, rétroplanning séquentiel et parallèle, « non calculable ».
  - Import : CSV avec zéros initiaux et sous-numéros ; lot, multiligne, total, prix absent, nombre ambigu, doublon ; validation bloquée puis corrigée ; DQE avec contradiction de PU ; Excel avec numéro numérique ; Word `.docx` (converti par LibreOffice dans le test) ; PDF texte ; **PDF scanné par OCR Tesseract** ; clauses du CPS avec activation explicite d'un paramètre ; refus de fichiers falsifiés.
  - Règles et droits : prix lié à plusieurs tâches sans double comptage ; unités incompatibles ; pointage double et sur-allocation ; reprise ; forfait par jalons ; avenant et dépassement ; travaux supplémentaires exclus ; cycle refusé ; calendrier ; rejet d'un prérequis et dérogation ; observations à lever ; isolation entre projets ; rôles lecteur et chef ; protection CSRF ; exports Excel et PDF.
  - Démonstration : chargement, marquage fictif, tous les tableaux de bord.
  - **Scénario de bout en bout** : du prix importé à la situation approuvée, sans refacturation.
- `npm run typecheck` : aucune erreur.
- `npm run build` : l'interface se construit.
- Navigateur Chromium (Playwright) sur la démo : tous les écrans s'ouvrent sans erreur JavaScript ; le glisser-déposer du Gantt affiche l'aperçu d'impact ; l'acceptation groupée de quantités fonctionne ; le journal en largeur mobile (390 px) n'a pas de défilement horizontal.

## Limites connues
- **CPS Word descriptifs** : la numérotation est reconstituée par le sommaire et par le calcul de la numérotation Word, avec un compteur par liste. Sur une pièce réelle de 226 prix, elle concorde à 100 % avec le sommaire et avec les renvois « au prix N°… » du texte. Une mise en page atypique (numéros tapés à la main dans des zones de texte, listes redémarrées manuellement) peut nécessiter des corrections. Les zones de texte imbriquées ne sont pas lues.
- **Extraction** : la lecture des tableaux PDF repose sur la position des textes (seuil d'espacement), avec une heuristique de secours ; les tableaux complexes (cellules fusionnées, colonnes coupées) exigent la correction manuelle prévue. L'OCR dépend de la qualité du scan ; sa confiance est plafonnée à 60 %, et chaque ligne passe en « à vérifier ». Le repérage des clauses du CPS se fait par articles et mots-clés : il propose, il ne décide pas.
- **Planning** : les décalages sont comptés dans le calendrier projet ; pas de nivellement automatique (les surcharges sont seulement détectées) ; le Gantt ne propose ni repli de l'arborescence ni création de liens à la souris (liens saisis dans *Structure → Dépendances*). Glisser une barre crée une contrainte « début au plus tôt » ; tirer son extrémité change la durée.
- **Corrections après attachement** : une quantité déjà attachée et validée ne peut pas être corrigée dans l'application ; une correction négative dans un attachement ultérieur n'est pas encore gérée.
- **Finances** : les pénalités et la révision des prix (formules, indices) ne sont pas calculées ; les avances et retenues suivent un schéma simple qui reste à confirmer selon le CPS. La trésorerie prévisionnelle se limite aux règlements prévus saisis.
- **Filtres sauvegardés** : la vue, la base et les colonnes choisies sont mémorisées dans le navigateur ; la table `saved_filters` existe mais n'a pas encore d'écran de gestion partagée.
- **Comptes** : comptes locaux ; pas de SSO ni de réinitialisation de mot de passe par courriel (l'administrateur peut redéfinir un mot de passe avec `create-admin`).
- **Base** : SQLite convient à un serveur unique et à une équipe de chantier. Pour plusieurs sites simultanés à forte charge, une migration vers PostgreSQL est à prévoir (le SQL utilisé reste standard pour l'essentiel).
- **Notifications** : pas d'envoi de courriels ou de SMS ; les échéances et alertes sont visibles dans l'application et dans les rapports.
- **Windows** : `npm start` ne dépend plus d'une syntaxe propre à Linux ; les exports PDF utilisent Arial s'il est présent. Le parcours `demarrer-windows.bat` (installation, construction, reprise d'une sauvegarde, lancement) a été vérifié sous Linux, par les commandes équivalentes, sur une copie téléchargée. Le fichier `.bat` lui-même n'a pas pu être exécuté sous Windows dans l'environnement de développement.
- Le test d'interface (`npm run test:ui`) est un script Playwright de contrôle rapide : il ne fait pas partie de `npm test` et nécessite un serveur lancé.

## Données encore à fournir pour un projet réel
BPU, DQE ou BPDE (quantités), CPS (hiérarchie des pièces, délais, retenues, pénalités, avance, révision, modalités d'attachement), planning contractuel, OS de démarrage, avenants, plans indicés, liste des fiches techniques exigées et délais de revue convenus, calendrier de travail, organigramme et rôles.

# État de livraison, vérifications et limites

## Ce qui fonctionne (vérifié)
Vérifications réellement exécutées le 2026-12-13 dans l'environnement de développement :
- `npm test` : **46 tests passent**, répartis en 7 fichiers (dont la lecture structurée d'un CPS Word fictif : sommaire, numérotation automatique, sous-prix, unités).
  - Compléments (`tests/complements.test.ts`) : régularisation d'une quantité attachée, avec ses bornes ; pénalité proposée, plafonnée, décidée puis déduite une seule fois ; révision des prix avec index manquant puis calculée (K, base révisée, TVA) ; approbation refusée si un index change ; liens créés depuis le Gantt (type, doublon, cycle) ; filtres partagés ; administration des comptes.
  - Démonstration : l'administrateur démo ne voit aucun projet réel et n'a pas accès aux comptes de la plateforme.
  - Domaine : calendriers, CPM avec les 4 types de liens et décalages négatifs, cycles, marges négatives, changement de calendrier et jours fériés, rétroplanning séquentiel et parallèle, « non calculable ».
  - Import : CSV avec zéros initiaux et sous-numéros ; lot, multiligne, total, prix absent, nombre ambigu, doublon ; validation bloquée puis corrigée ; DQE avec contradiction de PU ; Excel avec numéro numérique ; Word `.docx` (converti par LibreOffice dans le test) ; PDF texte ; **PDF scanné par OCR Tesseract** ; clauses du CPS avec activation explicite d'un paramètre ; refus de fichiers falsifiés.
  - Règles et droits : prix lié à plusieurs tâches sans double comptage ; unités incompatibles ; pointage double et sur-allocation ; reprise ; forfait par jalons ; avenant et dépassement ; travaux supplémentaires exclus ; cycle refusé ; calendrier ; rejet d'un prérequis et dérogation ; observations à lever ; isolation entre projets ; rôles lecteur et chef ; protection CSRF ; exports Excel et PDF.
  - Démonstration : chargement, marquage fictif, tous les tableaux de bord.
  - **Scénario de bout en bout** : du prix importé à la situation approuvée, sans refacturation.
- `npm run typecheck` : aucune erreur.
- `npm run build` : l'interface se construit.
- Navigateur Chromium (Playwright) sur la démo : tous les écrans s'ouvrent sans erreur JavaScript ; le glisser-déposer du Gantt affiche l'aperçu d'impact ; l'acceptation groupée de quantités fonctionne ; le journal en largeur mobile (390 px) n'a pas de défilement horizontal.
- Navigateur, le 2026-12-13 :
  - Gantt : le repli masque les sous-tâches. Un lien tiré à la souris ouvre le choix du type, puis l'aperçu d'impact, avec le lien en pointillés.
  - Finances : les onglets Pénalités et Révision des prix fonctionnent (calcul refusé sans taux validé, test de K).
  - Production : un filtre partagé est enregistré, et la régularisation d'une saisie attachée est déclarée.
  - Paramètres : *Mon compte* s'affiche. *Comptes de la plateforme* s'affiche pour l'administrateur de la plateforme et reste masqué pour l'administrateur démo.

## Limites connues
- **CPS Word descriptifs** : la numérotation est reconstituée par le sommaire et par le calcul de la numérotation Word, avec un compteur par liste. Sur une pièce réelle de 226 prix, elle concorde à 100 % avec le sommaire et avec les renvois « au prix N°… » du texte. Une mise en page atypique (numéros tapés à la main dans des zones de texte, listes redémarrées manuellement) peut nécessiter des corrections. Les zones de texte imbriquées ne sont pas lues.
- **Extraction** : la lecture des tableaux PDF repose sur la position des textes (seuil d'espacement), avec une heuristique de secours ; les tableaux complexes (cellules fusionnées, colonnes coupées) exigent la correction manuelle prévue. L'OCR dépend de la qualité du scan ; sa confiance est plafonnée à 60 %, et chaque ligne passe en « à vérifier ». Le repérage des clauses du CPS se fait par articles et mots-clés : il propose, il ne décide pas.
- **Planning** :
  - Les décalages sont comptés dans le calendrier projet. Il n'y a pas de nivellement automatique : les surcharges sont seulement détectées.
  - Le Gantt replie et déplie les tâches récapitulatives. Un lien se crée en tirant le rond ● d'une barre vers une autre tâche ; il reste une proposition jusqu'à la révision motivée.
  - Le lien créé ainsi part de la **fin** de la tâche source ; son type se choisit ensuite. Un lien existant se modifie ou se supprime dans *Structure → Dépendances*.
  - Le glisser-déposer se fait à la souris : sur écran tactile, utiliser les formulaires.
- **Corrections après attachement** : une quantité attachée et validée se corrige par régularisation (± écart), reprise dans l'attachement suivant. Le montant de période négatif qui en résulte est signalé, mais il n'est pas réparti sur les situations passées : celles-ci restent figées.
- **Finances** :
  - Pénalités et révision des prix sont calculées **seulement** à partir de paramètres, formules et index saisis et validés avec leur source. Aucune valeur n'est fournie par le logiciel.
  - L'ordre de calcul est affiché et reste à confirmer selon le CPS : révision ajoutée à la base avant retenues et TVA ; pénalités déduites du net, sans effet sur la TVA. Le CPS peut prévoir un autre ordre.
  - La révision s'applique au montant de chaque période avec les index d'un seul mois. Les formules par sous-période, les seuils de déclenchement, la clause butoir et l'arrondi « par excès » ne sont pas gérés.
  - Les avances et retenues suivent un schéma simple, à confirmer selon le CPS. La trésorerie prévisionnelle se limite aux règlements prévus saisis.
- **Filtres enregistrés** : les tableaux et le tableau de production proposent des filtres personnels ou partagés, enregistrés sur le serveur. Les autres écrans (Gantt, graphiques) mémorisent seulement leurs choix dans le navigateur.
- **Comptes** :
  - Les comptes sont locaux : pas de SSO ni de réinitialisation de mot de passe par courriel.
  - L'administrateur de la plateforme gère les comptes dans *Paramètres → Comptes de la plateforme* : désactivation, mot de passe provisoire. Chacun change son mot de passe dans *Mon compte*.
- **Base** : SQLite convient à un serveur unique et à une équipe de chantier. Pour plusieurs sites simultanés à forte charge, une migration vers PostgreSQL est à prévoir (le SQL utilisé reste standard pour l'essentiel).
- **Notifications** : pas d'envoi de courriels ou de SMS ; les échéances et alertes sont visibles dans l'application et dans les rapports.
- **Windows** : `npm start` ne dépend plus d'une syntaxe propre à Linux ; les exports PDF utilisent Arial s'il est présent. Le parcours `demarrer-windows.bat` (installation, construction, reprise d'une sauvegarde, lancement) a été vérifié sous Linux, par les commandes équivalentes, sur une copie téléchargée. Le fichier `.bat` lui-même n'a pas pu être exécuté sous Windows dans l'environnement de développement.
- Le test d'interface (`npm run test:ui`) est un script Playwright de contrôle rapide : il ne fait pas partie de `npm test` et nécessite un serveur lancé.

## Données encore à fournir pour un projet réel
BPU, DQE ou BPDE (quantités), CPS (hiérarchie des pièces, délais, retenues, pénalités, avance, révision, modalités d'attachement), planning contractuel, OS de démarrage, avenants, plans indicés, liste des fiches techniques exigées et délais de revue convenus, calendrier de travail, organigramme et rôles.

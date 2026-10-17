# Sauvegarde, restauration et exploitation

## Ce qu'il faut sauvegarder
- La base : `data/chantier.sqlite` (ou `DB_PATH`). Elle tourne en mode WAL ; ne copiez pas le fichier « à la main » pendant que le serveur tourne.
- Les pièces : `storage/<id projet>/<sha256>.bin` (ou `STORAGE_DIR`).

## Sauvegarde (à chaud)
```bash
npm run backup                 # → backups/AAAA-MM-JJTHH-MM-SS/{chantier.sqlite, storage/, MANIFEST.txt}
npm run backup -- /mnt/nas/chantier    # vers un autre dossier
```
La base est copiée via l'API de sauvegarde en ligne de SQLite, ce qui donne une copie cohérente même pendant l'utilisation. Planification conseillée, par exemple une tâche cron quotidienne :
```
15 21 * * * cd /opt/pilotage && npm run -s backup -- /mnt/nas/chantier >> /var/log/pilotage-backup.log 2>&1
```
Conservez plusieurs générations hors du serveur : un NAS, et un support déconnecté chaque semaine.

## Restauration
1. Arrêter le serveur.
2. `npm run restore -- backups/AAAA-MM-JJTHH-MM-SS`. La base courante est conservée sous `*.avant-restauration-<horodatage>`.
3. Redémarrer (`npm start`). Les migrations éventuellement manquantes sont appliquées automatiquement.

## Vérifier une sauvegarde
```bash
sqlite3 backups/<dossier>/chantier.sqlite "PRAGMA integrity_check; SELECT count(*) FROM prices;"
```

## Mise en production
- Lancer avec `HOST=0.0.0.0` derrière un proxy HTTPS (nginx, Caddy…), avec `COOKIE_SECURE=1`.
- Créer l'administrateur : `npm run create-admin -- email "Nom"`. Le mot de passe initial s'affiche ; on peut aussi le passer par `ADMIN_PASSWORD`.
- Pour l'OCR : `apt install tesseract-ocr tesseract-ocr-fra poppler-utils`. Sans ces outils, un PDF scanné est signalé « OCR indisponible » et se saisit à la main.
- Ne chargez pas le jeu de démonstration en production, ou supprimez-le ensuite. Il est isolé (`is_demo = 1`) et ses comptes `@demo.invalid` n'ont accès qu'à lui.

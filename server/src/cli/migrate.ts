import { openDb, migrate } from '../lib/db.js';
import { DB_PATH } from '../config.js';
const db = openDb(DB_PATH);
const applied = migrate(db);
console.log(applied.length ? `Migrations appliquées : ${applied.join(', ')}` : 'Base à jour.');
db.close();

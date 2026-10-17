import { openDb, migrate } from '../lib/db.js';
import { DB_PATH } from '../config.js';
import { seedDemo, DEMO_PASSWORD } from '../demo/seed.js';
const db = openDb(DB_PATH); migrate(db);
const pid = seedDemo(db);
console.log(`Projet de DÉMONSTRATION (données fictives) prêt : id ${pid}.`);
console.log(`Comptes démo : admin@demo.invalid, conducteur@demo.invalid, chef@demo.invalid, metreur@demo.invalid, qualite@demo.invalid, achats@demo.invalid, finance@demo.invalid, lecteur@demo.invalid — mot de passe : ${DEMO_PASSWORD}`);
db.close();

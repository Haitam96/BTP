// Test d'interface (navigateur) sur le projet de démonstration. Prérequis : serveur lancé sur le port 3001 avec « npm run seed:demo ».
// Usage : CHROME=/chemin/vers/chrome npm run test:ui
import { chromium } from 'playwright';
const b = await chromium.launch({ executablePath: process.env.CHROME });
const errs = [];
const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
const p = await ctx.newPage();
p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
p.on('console', m => { if (m.type() === 'error' && !m.text().includes('401')) errs.push(m.text()); });
p.on('dialog', d => d.accept(d.type() === 'prompt' ? 'Attachement fictif UI' : undefined));
await p.goto('http://localhost:3001/');
await p.fill('input[autocomplete=username]', 'conducteur@demo.invalid');
await p.fill('input[type=password]', 'demo-chantier-2026');
await p.click('button[type=submit]'); await p.waitForTimeout(600);
await p.goto('http://localhost:3001/#/p/1/planning'); await p.waitForTimeout(1500);
const bar = p.locator('svg rect[height="12"]').nth(9); const bb = await bar.boundingBox();
await p.mouse.move(bb.x + 5, bb.y + 5); await p.mouse.down(); await p.mouse.move(bb.x + 60, bb.y + 5, { steps: 5 }); await p.mouse.up();
await p.waitForTimeout(1200);
console.log('aperçu impact :', await p.locator('text=Impact avant enregistrement').count());
await p.screenshot({ path: './drag.png' });
await p.goto('http://localhost:3001/#/p/1/production'); await p.waitForTimeout(800);
await p.click('text=Quantités saisies'); await p.waitForTimeout(800);
const before = await p.locator('tbody tr').count();
await p.locator('tbody input[type=checkbox]').first().check();
await p.click('button:has-text("Accepter")'); await p.waitForTimeout(1200);
console.log('lignes déclarées avant/après acceptation :', before, await p.locator('tbody tr').count());
// Lien tiré à la souris sur le Gantt → choix du type → aperçu d'impact (rien n'est enregistré)
await p.goto('http://localhost:3001/#/p/1/planning'); await p.waitForTimeout(1500);
const dot = await p.locator('svg circle').nth(2).boundingBox(); const tgt = await p.locator('svg rect[height="12"]').nth(8).boundingBox();
await p.mouse.move(dot.x + 4, dot.y + 4); await p.mouse.down(); await p.mouse.move(tgt.x + 20, tgt.y + 6, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(500);
if (await p.locator('text=Nouveau lien').count()) { await p.click('button:has-text("Voir l\'impact")'); await p.waitForTimeout(1200); }
console.log('lien Gantt — aperçu impact :', await p.locator('text=Impact avant enregistrement').count());
for (const tab of ['Pénalités', 'Révision des prix']) {
  await p.goto('http://localhost:3001/#/p/1/finances'); await p.waitForTimeout(800);
  await p.click(`button[role=tab]:has-text("${tab}")`); await p.waitForTimeout(800);
  console.log(`onglet ${tab} — lignes :`, await p.locator('tbody tr').count());
}
const m = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
const mp = await m.newPage(); mp.on('pageerror', e => errs.push('MOBILE ' + e.message));
await mp.goto('http://localhost:3001/');
await mp.fill('input[autocomplete=username]', 'chef@demo.invalid'); await mp.fill('input[type=password]', 'demo-chantier-2026');
await mp.click('button[type=submit]'); await mp.waitForTimeout(600);
await mp.goto('http://localhost:3001/#/p/1/journal'); await mp.waitForTimeout(1500);
await mp.screenshot({ path: './mobile-journal.png', fullPage: false });
console.log('largeur page mobile :', await mp.evaluate(() => document.documentElement.scrollWidth));
console.log(errs.join('\n') || 'aucune erreur');
await b.close();

import { describe, it, expect, beforeAll } from 'vitest';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { makeApp, setupProject, csv, importPrices, Client } from './helpers';
import { ocrAvailable } from '../server/src/import/readers';

// Toutes les données d'import ci-dessous sont FICTIVES (préfixe FICTIF / TEST).
const BPU = csv([
  ['N° prix', 'Désignation', 'Unité', 'Prix unitaire'],
  ['LOT 1 GROS ŒUVRE', '', '', ''],
  ['001', 'Béton de propreté (fictif)', 'm3', '850,00'],
  ['01.02a', 'Béton armé fondations (fictif)', 'M3', '1 450,50'],
  ['', 'y compris coffrage et vibration', '', ''],
  ['010', 'Installation de chantier (fictif)', 'Ens', '95 000'],
  ['011', 'Prix sans valeur (fictif)', 'm2', ''],
  ['012', 'Prix ambigu (fictif)', 'm2', '1.250'],
  ['012', 'Doublon de numéro (fictif)', 'm2', '40'],
  ['Total', '', '', '999'],
]);

describe('import contrôlé des prix', () => {
  let c: Client; let pid: number; let batch: any;
  beforeAll(async () => {
    const { app, db } = await makeApp();
    ({ c, pid } = await setupProject(app, db));
    batch = (await importPrices(c, pid, BPU)).batch;
  });
  it('conserve les numéros en texte (zéros initiaux, lettres, sous-numéros)', () => {
    const nums = batch.rows.filter((r: any) => r.decision !== 'ignorer').map((r: any) => r.number);
    expect(nums).toContain('001');
    expect(nums).toContain('01.02a');
    expect(nums).toContain('010');
  });
  it('détecte lot, désignation multiligne, total, prix absent, ambiguïté et doublon', () => {
    const by = (n: string) => batch.rows.filter((r: any) => r.number === n);
    expect(by('001')[0].lot_code).toBe('1');
    expect(by('01.02a')[0].designation).toContain('y compris coffrage');
    expect(by('01.02a')[0].issues.some((i: any) => i.code === 'multiligne')).toBe(true);
    expect(by('01.02a')[0].unit_price).toBe(1450.5);
    expect(by('011')[0].unit_price).toBeNull();
    expect(by('011')[0].issues.some((i: any) => i.code === 'prix_absent')).toBe(true);
    expect(by('012')[0].issues.some((i: any) => i.code === 'unit_price_ambigu')).toBe(true);
    expect(by('012').every((r: any) => r.issues.some((i: any) => i.code === 'doublon'))).toBe(true);
    expect(by('010')[0].price_kind).toBe('forfait');
    expect(batch.rows.some((r: any) => r.issues.some((i: any) => i.code === 'total'))).toBe(true);
  });
  it('refuse la validation tant que des lignes sont à vérifier, puis valide après correction', async () => {
    await c.post(`/api/p/${pid}/imports/${batch.id}/validate`, {}, 409);
    const doublon = batch.rows.filter((r: any) => r.number === '012')[1];
    await c.patch(`/api/p/${pid}/imports/${batch.id}/rows/${doublon.id}`, { decision: 'ignorer' });
    const amb = batch.rows.filter((r: any) => r.number === '012')[0];
    await c.patch(`/api/p/${pid}/imports/${batch.id}/rows/${amb.id}`, { unit_price: 1250, decision: 'accepter' });
    const pending = (await c.get(`/api/p/${pid}/imports/${batch.id}`)).rows.filter((r: any) => r.decision === 'a_verifier').map((r: any) => r.id);
    await c.post(`/api/p/${pid}/imports/${batch.id}/bulk`, { row_ids: pending, decision: 'accepter' });
    const res = await c.post(`/api/p/${pid}/imports/${batch.id}/validate`);
    expect(res.created).toBe(5);
    const prices = await c.get(`/api/p/${pid}/r/prices`);
    const p001 = prices.find((p: any) => p.number === '001');
    expect(p001.extraction_status).toBe('valide');
    expect(p001.contract_qty).toBeNull();                 // le bordereau ne donne pas de quantité : pas d'invention
    expect(p001.source_location).toMatch(/CSV!A\d+/);
    expect(prices.find((p: any) => p.number === '011').unit_price).toBeNull();
    expect(prices.find((p: any) => p.number === '012').unit_price).toBe(1250);
    const hist = await c.get(`/api/p/${pid}/prices/${prices.find((p: any) => p.number === '012').id}/history`);
    expect(hist[0].reason).toMatch(/corrig/);
  });
  it('complète les quantités depuis un DQE et ouvre un point si les PU se contredisent', async () => {
    const DQE = csv([['N°', 'Désignation', 'U', 'Quantité', 'P.U.', 'Montant'],
      ['001', 'Béton de propreté (fictif)', 'm3', '40', '850', '34000'], ['01.02a', 'Béton armé fondations (fictif)', 'm3', '120', '1500', '180000'], ['999', 'Prix inconnu (fictif)', 'u', '1', '1', '1']]);
    const { batch: b } = await importPrices(c, pid, DQE, 'dqe.csv', 'DQE');
    const r999 = b.rows.find((r: any) => r.number === '999');
    expect(r999.issues.some((i: any) => i.code === 'prix_inconnu')).toBe(true);
    const r12 = b.rows.find((r: any) => r.number === '01.02a');
    expect(r12.issues.some((i: any) => i.code === 'contradiction_pu')).toBe(true);
    await c.patch(`/api/p/${pid}/imports/${b.id}/rows/${r999.id}`, { decision: 'ignorer' });
    await c.post(`/api/p/${pid}/imports/${b.id}/bulk`, { row_ids: b.rows.filter((r: any) => r.number !== '999').map((r: any) => r.id), decision: 'accepter' });
    await c.post(`/api/p/${pid}/imports/${b.id}/validate`);
    const prices = await c.get(`/api/p/${pid}/r/prices`);
    const p = prices.find((x: any) => x.number === '01.02a');
    expect(p.contract_qty).toBe(120);
    expect(p.unit_price).toBe(1450.5);  // hiérarchie non établie : PU du BPU conservé
    const issues = await c.get(`/api/p/${pid}/r/issues?kind=contradiction`);
    expect(issues.length).toBe(1);
  });
  it('lit un Excel et signale un numéro stocké comme nombre', async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('BPU fictif');
    ws.addRow(['Bordereau FICTIF']); ws.addRow([]);
    ws.addRow(['N°', 'Désignation des ouvrages', 'Unité', 'Prix unitaire HT']);
    ws.addRow(['002', 'Texte (fictif)', 'm2', 120]); ws.addRow([3.1, 'Numéro numérique (fictif)', 'ml', 55.5]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const { batch: b } = await importPrices(c, pid, buf, 'bpu.xlsx');
    expect(b.parser).toBe('excel');
    const r = b.rows.find((x: any) => x.designation?.startsWith('Numéro'));
    expect(r.issues.some((i: any) => i.code === 'numero_numerique')).toBe(true);
    expect(r.source_location).toBe('BPU fictif!A5');
    expect(b.rows.find((x: any) => x.number === '002').unit_price).toBe(120);
  });
  it('refuse un fichier dont le contenu ne correspond pas à l\'extension', async () => {
    const doc = await c.post(`/api/p/${pid}/r/documents`, { kind: 'AUTRE', title: 'x' });
    await c.upload(`/api/p/${pid}/files`, 'faux.pdf', Buffer.from('MZ exécutable'), { document_id: String(doc.id) }, 400);
    await c.upload(`/api/p/${pid}/files`, 'script.exe', Buffer.from('MZ'), {}, 400);
  });
  it('extrait un PDF texte, et un PDF scanné par OCR si disponible', async () => {
    const mkPdf = () => new Promise<Buffer>(res => {
      const d = new PDFDocument({ size: 'A4', margin: 40 }); const ch: Buffer[] = []; d.on('data', x => ch.push(x)); d.on('end', () => res(Buffer.concat(ch)));
      d.fontSize(12); const row = (y: number, cells: string[]) => [40, 110, 380, 450].forEach((x, i) => d.text(cells[i], x, y, { lineBreak: false }));
      row(60, ['N°', 'Désignation', 'Unité', 'Prix unitaire']); row(90, ['101', 'Enduit ciment fictif', 'm2', '55,00']); row(120, ['102', 'Peinture fictive', 'm2', '32,50']); d.end();
    });
    const pdf = await mkPdf();
    const { batch: b } = await importPrices(c, pid, pdf, 'bpu.pdf');
    expect(b.parser).toBe('pdf_texte');
    const r101 = b.rows.find((x: any) => x.number === '101');
    expect(r101.unit_price).toBe(55);
    expect(r101.source_location).toMatch(/page 1/);
    expect(r101.confidence).toBeLessThan(0.95);
    if (!(await ocrAvailable())) return;
    const tmp = fs.mkdtempSync('/tmp/ocrtest-'); fs.writeFileSync(path.join(tmp, 'a.pdf'), pdf);
    execFileSync('pdftoppm', ['-r', '200', '-png', path.join(tmp, 'a.pdf'), path.join(tmp, 'img')]);
    const png = fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find(f => f.endsWith('.png'))!));
    const scanned = await new Promise<Buffer>(res => { const d = new PDFDocument({ size: 'A4', margin: 0 }); const ch: Buffer[] = []; d.on('data', x => ch.push(x)); d.on('end', () => res(Buffer.concat(ch))); d.image(png, 0, 0, { width: 595 }); d.end(); });
    const { batch: s } = await importPrices(c, pid, scanned, 'scan.pdf');
    expect(s.parser).toBe('pdf_ocr');
    expect(s.rows.every((x: any) => x.confidence <= 0.6)).toBe(true);
    expect(s.rows.some((x: any) => x.number === '101' || x.excerpt.includes('101'))).toBe(true);
  }, 120000);
  it('lit un tableau de prix dans un document Word (.docx)', async () => {
    let lo = true; try { execFileSync('libreoffice', ['--version']); } catch { lo = false; }
    if (!lo) return;
    const tmp = fs.mkdtempSync('/tmp/docxtest-');
    fs.writeFileSync(path.join(tmp, 'bpu.html'), '<html><body><p>Bordereau FICTIF</p><table><tr><td>N° prix</td><td>Désignation</td><td>Unité</td><td>Prix unitaire</td></tr><tr><td>0201</td><td>Carrelage fictif</td><td>m²</td><td>210,00</td></tr></table></body></html>');
    execFileSync('libreoffice', ['--headless', '--convert-to', 'docx:MS Word 2007 XML', '--outdir', tmp, path.join(tmp, 'bpu.html')], { timeout: 120000 });
    const { batch: b } = await importPrices(c, pid, fs.readFileSync(path.join(tmp, 'bpu.docx')), 'bpu.docx');
    expect(b.parser).toBe('word');
    const r = b.rows.find((x: any) => x.number === '0201');
    expect(r).toBeTruthy(); expect(r.unit_price).toBe(210); expect(r.unit).toBe('m²');
  }, 150000);
  it('repère les clauses d\'un CPS sans activer de paramètre', async () => {
    const pdf = await new Promise<Buffer>(res => { const d = new PDFDocument(); const ch: Buffer[] = []; d.on('data', x => ch.push(x)); d.on('end', () => res(Buffer.concat(ch)));
      d.text('Article 5 : Retenue de garantie'); d.text('Une retenue de garantie de 7 % est prélevée (texte fictif).'); d.text('Article 6 : Pénalités de retard'); d.text('Pénalité de 1/1000 du montant par jour (fictif).'); d.end(); });
    const doc = await c.post(`/api/p/${pid}/r/documents`, { kind: 'CPS', title: 'CPS fictif' });
    await c.upload(`/api/p/${pid}/files`, 'cps.pdf', pdf, { document_id: String(doc.id) });
    const v = (await c.get(`/api/p/${pid}/r/document_versions?document_id=${doc.id}`))[0];
    await c.post(`/api/p/${pid}/imports`, { document_version_id: v.id, target: 'clauses' });
    const clauses = await c.get(`/api/p/${pid}/r/clauses`);
    const rg = clauses.find((x: any) => x.category === 'retenue_garantie');
    expect(rg).toMatchObject({ param_key: 'retenue_garantie_pct', param_value: '7', status: 'a_valider' });
    expect((await c.get(`/api/p/${pid}/r/finance_params`)).length).toBe(0);
    await c.post(`/api/p/${pid}/clauses/${rg.id}/validate`, { apply_param: true });
    const fp = await c.get(`/api/p/${pid}/r/finance_params`);
    expect(fp[0]).toMatchObject({ key: 'retenue_garantie_pct', value: 7, status: 'valide' });
  });
});

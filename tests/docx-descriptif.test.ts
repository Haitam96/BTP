import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { readDocxStructure, extractPriceDescriptions, clauseParagraphs } from '../server/src/import/docx-structure';
import { extractClauses } from '../server/src/import/clauses';
import { makeApp, setupProject, importPrices } from './helpers';

// Document Word FICTIF reproduisant la structure d'un CPS marocain : sommaire relié par signets,
// titres de prix numérotés automatiquement (le numéro n'est pas dans le texte), sous-prix « N°501-a ».
const t = (s: string) => `<w:r><w:t xml:space="preserve">${s}</w:t></w:r>`;
const para = (inner: string, ppr = '') => `<w:p><w:pPr>${ppr}</w:pPr>${inner}</w:p>`;
const toc = (anchor: string, label: string, title: string, page: string) =>
  para(`<w:hyperlink w:anchor="${anchor}">${t(label)}<w:r><w:tab/></w:r>${t(title)}<w:r><w:tab/></w:r>${t(page)}</w:hyperlink>`, '<w:pStyle w:val="TM2"/>');
const heading = (anchor: string, text: string) => para(`<w:bookmarkStart w:id="1" w:name="${anchor}"/>${t(text)}<w:bookmarkEnd w:id="1"/>`, '<w:pStyle w:val="Titre2"/>');
const numbered = (text: string) => para(t(text), '<w:pStyle w:val="Paragraphedeliste"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="7"/></w:numPr>');

async function makeDocx() {
  const body = [
    toc('_Toc1', 'CHAPITRE I -', 'TERRASSEMENT', '3'), toc('_Toc2', 'PRIX 101.', 'FOUILLES', '3'),
    para(t('CLAUSES TECHNIQUES FICTIVES')),
    para(t('12. Essais de contrôle :')), para(t("Les essais sont à la charge de l'entrepreneur, par un laboratoire agréé (texte fictif).")),
    heading('_Toc1', 'TERRASSEMENT'),
    heading('_Toc2', 'FOUILLES EN PLEINE MASSE (FICTIF)'),
    para(t('Ces fouilles seront évaluées au mètre cube théorique.')), para(t('Unité : mètre cube, au prix')),
    numbered('BLOC PORTE FICTIF'),
    para(t('Ouvrage payé au m², OUVRANT 1.00 x 2.20 m, au prix ..........N°501-a')),
    para(t('Ouvrage payé au m², OUVRANT 0.90 x 2.20 m, au prix ..........N°501-b')),
    numbered('FENETRE FICTIVE'), para(t("Ouvrage payé à l'unité au prix ..........N°502")),
    numbered('ECRAN FICTIF'), para(t("Ouvrage payé à l'unité au mètre linéaire")),
    numbered('PRIX SANS UNITE FICTIF'),
  ].join('');
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>');
  z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
  z.file('word/numbering.xml', '<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="3"><w:lvl w:ilvl="0"><w:start w:val="501"/><w:numFmt w:val="decimal"/><w:lvlText w:val="PRIX N° %1."/></w:lvl></w:abstractNum><w:num w:numId="7"><w:abstractNumId w:val="3"/></w:num></w:numbering>');
  return Buffer.from(await z.generateAsync({ type: 'nodebuffer' }));
}

describe('lecture structurée d\'un CPS Word (descriptif de prix)', () => {
  it('reconstitue les numéros (sommaire et numérotation automatique), sous-prix, unités et anomalies', async () => {
    const s = await readDocxStructure(await makeDocx());
    const { rows } = extractPriceDescriptions(s);
    const by = (n: string) => rows.find(r => r.number === n)!;
    expect(rows.map(r => r.number)).toEqual(['101', '501-a', '501-b', '502', '503', '504']);
    expect(by('101')).toMatchObject({ unit: 'm³', lot_code: 'I', lot_name: 'TERRASSEMENT', designation: 'FOUILLES EN PLEINE MASSE (FICTIF)', decision: 'accepter', unit_price: null, quantity: null });
    expect(by('101').measurement_rules).toContain('évaluées au mètre cube');
    expect(by('501-a')).toMatchObject({ unit: 'm²', designation: 'BLOC PORTE FICTIF — Ouvrage payé au m², OUVRANT 1.00 x 2.20 m' });
    expect(by('501-a').issues.some(i => i.code === 'sous_prix')).toBe(true);
    expect(by('502').unit).toBe('u');
    expect(by('502').issues.some(i => i.code === 'numero_auto')).toBe(true);
    expect(by('503').unit).toBe('ml');
    expect(by('503').issues.some(i => i.code === 'unite_ambigue')).toBe(true);
    expect(by('504').issues.some(i => i.code === 'unite_absente')).toBe(true);
    expect(by('504').decision).toBe('a_verifier');
    const clauses = extractClauses(clauseParagraphs(s));
    const essais = clauses.find(c => c.title === 'Essais de contrôle');
    expect(essais).toMatchObject({ article: '12', category: 'qualite' });
    expect(clauses.some(c => /mètre cube|OUVRANT/.test(c.text))).toBe(false); // le texte des prix n'est pas repris en clause
  });

  it('s\'importe en prévisualisation sans effacer un PU connu, règles de métré et lots conservés', async () => {
    const { app, db } = await makeApp();
    const { c, pid } = await setupProject(app, db);
    const { batch } = await importPrices(c, pid, await makeDocx(), 'cps-fictif.docx', 'CPS');
    expect(batch.parser).toBe('word_descriptif_prix');
    expect(batch.rows).toHaveLength(6);
    const ids = batch.rows.filter((r: any) => r.number !== '504').map((r: any) => r.id);
    await c.post(`/api/p/${pid}/imports/${batch.id}/bulk`, { row_ids: ids, decision: 'accepter' });
    await c.patch(`/api/p/${pid}/imports/${batch.id}/rows/${batch.rows.find((r: any) => r.number === '504').id}`, { decision: 'ignorer' });
    expect((await c.post(`/api/p/${pid}/imports/${batch.id}/validate`)).created).toBe(5);
    const prices = await c.get(`/api/p/${pid}/r/prices`);
    const p101 = prices.find((p: any) => p.number === '101');
    expect(p101).toMatchObject({ unit_norm: 'm³', unit_price: null, contract_qty: null });
    expect(p101.measurement_rules).toContain('mètre cube');
    const lot = (await c.get(`/api/p/${pid}/r/lots`)).find((l: any) => l.code === 'I');
    expect(lot.name).toContain('TERRASSEMENT');
    // une pièce descriptive réimportée n'efface pas un PU saisi entre-temps
    await c.patch(`/api/p/${pid}/r/prices/${p101.id}`, { unit_price: 45 });
    const doc = (await c.get(`/api/p/${pid}/r/documents`)).find((d: any) => d.kind === 'CPS');
    const v = (await c.get(`/api/p/${pid}/r/document_versions?document_id=${doc.id}`))[0];
    const b2 = await c.post(`/api/p/${pid}/imports`, { document_version_id: v.id, target: 'prix' });
    await c.post(`/api/p/${pid}/imports/${b2.id}/bulk`, { row_ids: b2.rows.filter((r: any) => r.number === '101').map((r: any) => r.id), decision: 'accepter' });
    await c.post(`/api/p/${pid}/imports/${b2.id}/bulk`, { row_ids: b2.rows.filter((r: any) => r.number !== '101').map((r: any) => r.id), decision: 'ignorer' });
    await c.post(`/api/p/${pid}/imports/${b2.id}/validate`);
    expect((await c.get(`/api/p/${pid}/r/prices/${p101.id}`)).unit_price).toBe(45);
  });
});

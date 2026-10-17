import type { DB } from '../lib/db.js';
import type { Ctx } from '../lib/auth.js';
import { readStored } from '../lib/files.js';
import { bad, conflict, notFound } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { parseGrid, detectHeader, type CandidateRow, type ColumnMap, type Grid, type Issue } from '../import/tabular.js';
import { readCsv, readDocx, readExcel, readPdfText, pdfLinesToGrid, textLinesToGrid, ocrAvailable, ocrPdf } from '../import/readers.js';
import { extractClauses } from '../import/clauses.js';
import { readDocxStructure, extractPriceDescriptions, clauseParagraphs, type PriceDescriptionRow } from '../import/docx-structure.js';
import { normalizeUnit, unitsCompatible } from '../domain/units.js';

type Target = 'prix' | 'quantites' | 'clauses';

async function loadSource(db: DB, storageDir: string, pid: number, versionId: number) {
  const v = db.prepare(`SELECT v.*, d.kind, d.title, d.project_id, f.stored_name, f.mime, f.file_name FROM document_versions v JOIN documents d ON d.id=v.document_id LEFT JOIN files f ON f.id=v.file_id WHERE v.id=?`).get(versionId) as any;
  if (!v || v.project_id !== pid) throw notFound('Version de document introuvable');
  if (!v.stored_name) throw bad('Aucun fichier attaché à cette version');
  return { v, buf: readStored(storageDir, pid, v.stored_name) };
}

/** Lit la pièce et produit grilles et/ou paragraphes, en signalant la méthode (et ses limites). */
async function extract(buf: Buffer, mime: string) {
  const messages: string[] = [];
  if (mime.includes('spreadsheetml')) return { parser: 'excel', grids: await readExcel(buf), paragraphs: [], baseConfidence: 0.95, messages };
  if (mime === 'text/csv' || mime === 'text/plain') return { parser: 'csv', grids: readCsv(buf), paragraphs: [], baseConfidence: 0.95, messages };
  if (mime.includes('wordprocessingml')) {
    const d = await readDocx(buf);
    const st = await readDocxStructure(buf);
    const descr = extractPriceDescriptions(st);
    const paragraphs = clauseParagraphs(st);
    if (descr.rows.length >= 3) return { parser: 'word', grids: d.grids, paragraphs, baseConfidence: 0.85, messages, descriptif: descr };
    return { parser: 'word', grids: d.grids, paragraphs: paragraphs.length ? paragraphs : d.paragraphs, baseConfidence: 0.85, messages };
  }
  if (mime === 'application/pdf') {
    const t = await readPdfText(buf);
    if (t.textChars > 50 * t.pages) {
      const grid = pdfLinesToGrid(t.lines);
      const paragraphs = t.lines.map((l, i) => ({ text: l.items.map(x => x.str).join(' ').replace(/\s+/g, ' ').trim(), loc: `page ${l.page}, ligne ${i + 1}` }));
      const textGrid = textLinesToGrid(t.lines.map((l, i) => ({ text: l.items.map(x => x.str).join('  '), loc: `page ${l.page}, ligne ${i + 1}` })), 'PDF (heuristique)');
      return { parser: 'pdf_texte', grids: [grid], fallback: textGrid, paragraphs, baseConfidence: 0.75, messages };
    }
    if (!(await ocrAvailable())) {
      messages.push('PDF sans couche texte (scanné) et OCR indisponible sur le serveur : saisie manuelle nécessaire.');
      return { parser: 'pdf_scanne_sans_ocr', grids: [], paragraphs: [], baseConfidence: 0.4, messages };
    }
    const o = await ocrPdf(buf);
    messages.push(`PDF scanné : OCR Tesseract sur ${o.pages} page(s). Fiabilité réduite : vérifier chaque ligne.`);
    return { parser: 'pdf_ocr', grids: [textLinesToGrid(o.lines, 'OCR')], fallback: textLinesToGrid(o.lines, 'OCR'), paragraphs: o.lines, baseConfidence: 0.5, messages };
  }
  throw bad('Format non pris en charge pour l\'import');
}

const HEUR_MAP: ColumnMap = { number: 0, designation: 1, unit: 2, quantity: 3, unit_price: 4, amount: 5 };

function parseAll(src: { grids: Grid[]; fallback?: Grid; baseConfidence: number }, override?: { sheet?: string; headerRow?: number; map?: ColumnMap }) {
  const rows: CandidateRow[] = []; const messages: string[] = []; const maps: Record<string, unknown> = {};
  for (const g of src.grids) {
    if (override?.sheet && override.sheet !== g.name) continue;
    const r = parseGrid(g, { map: override?.map, headerRow: override?.headerRow, baseConfidence: src.baseConfidence, startIndex: rows.length });
    rows.push(...r.rows); messages.push(...r.messages); maps[g.name] = { map: r.map, headerRow: r.headerRow };
  }
  if (!rows.filter(r => r.decision !== 'ignorer').length && src.fallback) {
    const fb = { name: src.fallback.name, rows: src.fallback.rows.filter(r => r.length === 6) };
    const r = parseGrid(fb, { map: HEUR_MAP, headerRow: -1, baseConfidence: Math.min(0.6, src.baseConfidence) });
    rows.push(...r.rows.map(x => ({ ...x, confidence: Math.min(x.confidence, 0.6), decision: x.decision === 'ignorer' ? x.decision : 'a_verifier' as const, issues: [...x.issues, { code: 'heuristique', level: 'warn' as const, message: 'Ligne reconstituée par heuristique (pas d\'en-tête de tableau) : colonnes à vérifier' }] })));
    messages.push(`Aucun tableau structuré reconnu : ${r.rows.length} ligne(s) reconstituée(s) par heuristique.`);
  }
  return { rows, messages, maps };
}

/** Compare une ligne candidate au référentiel existant et ajoute les anomalies correspondantes. */
function annotate(db: DB, pid: number, target: Target, r: CandidateRow & { target_price_id?: number | null }, hierarchy: Map<string, number>, docKind: string) {
  r.issues = r.issues.filter(i => !['existant', 'pu_modifie', 'unite_incompatible', 'prix_inconnu', 'contradiction_pu', 'designation_differente', 'qte_modifiee'].includes(i.code));
  r.target_price_id = null;
  if (r.decision === 'ignorer' || !r.number) return;
  const ex = db.prepare('SELECT * FROM prices WHERE project_id=? AND number=? AND active=1').get(pid, r.number.trim()) as any;
  const add = (i: Issue) => r.issues.push(i);
  if (target === 'prix') {
    if (!ex) return;
    r.target_price_id = ex.id;
    const diffs: string[] = [];
    if (ex.designation !== r.designation) diffs.push('désignation');
    if (r.unit && ex.unit && !unitsCompatible(ex.unit, r.unit)) add({ code: 'unite_incompatible', level: 'error', message: `Unité incompatible avec le prix existant (${ex.unit} ≠ ${r.unit})` });
    if (r.unit_price != null && ex.unit_price != null && Math.abs(ex.unit_price - r.unit_price) > 1e-6) add({ code: 'pu_modifie', level: 'warn', message: `PU différent du référentiel : ${ex.unit_price} → ${r.unit_price} (vérifier version / avenant ; les situations approuvées ne sont pas modifiées)` });
    add({ code: 'existant', level: 'info', message: `Prix déjà au référentiel${diffs.length ? ` (différences : ${diffs.join(', ')})` : ''} : mise à jour tracée` });
  } else if (target === 'quantites') {
    if (!ex) { add({ code: 'prix_inconnu', level: 'error', message: 'Numéro absent du bordereau validé : aucun prix ne sera créé depuis le détail estimatif' }); return; }
    r.target_price_id = ex.id;
    if (r.quantity == null) add({ code: 'qte_modifiee', level: 'warn', message: 'Quantité absente dans cette pièce : la quantité existante est conservée' });
    else if (ex.contract_qty != null && Math.abs(ex.contract_qty - r.quantity) > 1e-9) add({ code: 'qte_modifiee', level: 'warn', message: `Quantité ${ex.contract_qty} → ${r.quantity}` });
    if (r.unit && ex.unit && !unitsCompatible(ex.unit, r.unit)) add({ code: 'unite_incompatible', level: 'error', message: `Unité incompatible avec le bordereau (${ex.unit} ≠ ${r.unit})` });
    if (r.unit_price != null && ex.unit_price != null && Math.abs(ex.unit_price - r.unit_price) > 1e-6) {
      const rk = hierarchy.get(docKind), rb = hierarchy.get('BPU');
      const rule = rk != null && rb != null ? (rb < rk ? 'le BPU prévaut selon la hiérarchie validée : PU du BPU conservé' : `la pièce ${docKind} prévaut selon la hiérarchie validée`) : 'hiérarchie des pièces non établie : point à arbitrer, PU du BPU conservé';
      add({ code: 'contradiction_pu', level: 'warn', message: `Contradiction de PU avec le bordereau (${ex.unit_price} ≠ ${r.unit_price}) : ${rule}` });
    }
    const norm = (s: string | null) => (s ?? '').toLowerCase().normalize('NFD').replace(/[^\w]/g, '');
    if (r.designation && norm(ex.designation).slice(0, 25) !== norm(r.designation).slice(0, 25)) add({ code: 'designation_differente', level: 'warn', message: 'Désignation différente de celle du bordereau : vérifier qu\'il s\'agit du même prix' });
  }
  if (r.issues.some(i => i.level === 'error') && r.decision === 'accepter') r.decision = 'a_verifier';
  if (r.issues.some(i => i.level === 'warn') && r.decision === 'accepter') r.decision = 'a_verifier';
}

function hierarchyMap(db: DB, pid: number) {
  return new Map((db.prepare('SELECT kind, rank FROM document_hierarchy WHERE project_id=? AND validated_at IS NOT NULL').all(pid) as any[]).map(h => [h.kind, h.rank]));
}

const insertRow = (db: DB, batchId: number, r: CandidateRow & { target_price_id?: number | null; measurement_rules?: string | null; lot_name?: string | null }) =>
  db.prepare(`INSERT INTO import_rows(batch_id,row_index,source_location,excerpt,raw,lot_code,lot_name,number,designation,unit,quantity_text,quantity,unit_price_text,unit_price,amount_text,amount,price_kind,measurement_rules,confidence,issues,decision,target_price_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(batchId, r.row_index, r.source_location, r.excerpt, JSON.stringify(r.raw), r.lot_code, r.lot_name ?? null, r.number, r.designation, r.unit,
    r.quantity_text, r.quantity, r.unit_price_text, r.unit_price, r.amount_text, r.amount, r.price_kind, r.measurement_rules ?? null, r.confidence, JSON.stringify(r.issues), r.decision, r.target_price_id ?? null);

export async function createBatch(ctx: Ctx, storageDir: string, versionId: number, target: Target, override?: { sheet?: string; headerRow?: number; map?: ColumnMap }) {
  const { db, pid } = ctx;
  const { v, buf } = await loadSource(db, storageDir, pid, versionId);
  const src = await extract(buf, v.mime);
  const hier = hierarchyMap(db, pid);
  if (target === 'clauses') {
    const paragraphs = src.paragraphs.length ? src.paragraphs : src.grids.flatMap(g => g.rows.map(r => ({ text: r.map(c => c.text).join(' '), loc: r[0]?.loc ?? g.name })));
    const clauses = extractClauses(paragraphs);
    return db.transaction(() => {
      const info = db.prepare(`INSERT INTO import_batches(project_id,doc_version_id,target,parser,status,stats,messages,created_by,validated_by,validated_at) VALUES (?,?,?,?, 'valide', ?, ?, ?, ?, datetime('now'))`)
        .run(pid, versionId, target, src.parser, JSON.stringify({ clauses: clauses.length }), JSON.stringify([...src.messages, `${clauses.length} clause(s) repérée(s), toutes « à valider »`]), ctx.user.id, ctx.user.id);
      const ins = db.prepare('INSERT INTO clauses(project_id,doc_version_id,article,title,text,category,param_key,param_value,source_location,confidence,status) VALUES (?,?,?,?,?,?,?,?,?,?,\'a_valider\')');
      for (const c of clauses) ins.run(pid, versionId, c.article, c.title, c.text, c.category, c.param_key, c.param_value, `${v.title} v${v.version_label}, ${c.source_location}`, c.confidence);
      if (!clauses.some(c => c.category === 'hierarchie_pieces') && !db.prepare(`SELECT 1 FROM issues WHERE project_id=? AND title='Hiérarchie des pièces non repérée dans le CPS' AND status='ouvert'`).get(pid)) db.prepare(`INSERT INTO issues(project_id,kind,title,detail,entity_type,entity_id,created_by) VALUES (?,?,?,?,?,?,?)`).run(pid, 'donnee_manquante', 'Hiérarchie des pièces non repérée dans le CPS', 'Aucune clause « pièces constitutives / ordre de priorité » détectée : à rechercher manuellement. Sans elle, les contradictions entre pièces restent à arbitrer.', 'document_versions', versionId, ctx.user.id);
      audit(db, { projectId: pid, userId: ctx.user.id, action: 'import_clauses', entityType: 'document_versions', entityId: versionId, after: { count: clauses.length } });
      return { id: Number(info.lastInsertRowid), clauses: clauses.length, messages: src.messages };
    })();
  }
  const descr = (src as any).descriptif as { rows: PriceDescriptionRow[]; messages: string[] } | undefined;
  const useDescr = target === 'prix' && descr && !override;
  const parsed = useDescr ? { rows: descr!.rows as (CandidateRow & Partial<PriceDescriptionRow>)[], messages: descr!.messages, maps: { mode: 'descriptif de prix (titres « PRIX n »)' } } : parseAll(src, override);
  const parserName = useDescr ? 'word_descriptif_prix' : src.parser;
  return db.transaction(() => {
    const info = db.prepare(`INSERT INTO import_batches(project_id,doc_version_id,target,parser,column_map,messages,created_by) VALUES (?,?,?,?,?,?,?)`)
      .run(pid, versionId, target, parserName, JSON.stringify(parsed.maps), JSON.stringify([...src.messages, ...parsed.messages]), ctx.user.id);
    const bid = Number(info.lastInsertRowid);
    for (const r of parsed.rows) { annotate(db, pid, target, r, hier, v.kind); insertRow(db, bid, r); }
    refreshStats(db, bid);
    audit(db, { projectId: pid, userId: ctx.user.id, action: 'import_preview', entityType: 'import_batches', entityId: bid, after: { rows: parsed.rows.length, parser: parserName } });
    return getBatch(db, pid, bid);
  })();
}

export async function gridPreview(ctx: Ctx, storageDir: string, versionId: number) {
  const { v, buf } = await loadSource(ctx.db, storageDir, ctx.pid, versionId);
  const src = await extract(buf, v.mime);
  const descr = (src as any).descriptif as { rows: unknown[]; messages: string[] } | undefined;
  return { parser: src.parser, messages: [...src.messages, ...(descr?.messages ?? [])], descriptif_count: descr?.rows.length ?? 0, sheets: src.grids.map(g => ({ name: g.name, detected: detectHeader(g), rows: g.rows.slice(0, 40).map(r => r.map(c => c.text)) })) };
}

function refreshStats(db: DB, bid: number) {
  const s = db.prepare(`SELECT count(*) total, sum(decision='accepter') accepter, sum(decision='a_verifier') a_verifier, sum(decision='ignorer') ignorer, avg(confidence) confidence FROM import_rows WHERE batch_id=?`).get(bid);
  db.prepare('UPDATE import_batches SET stats=? WHERE id=?').run(JSON.stringify(s), bid);
}

export function getBatch(db: DB, pid: number, bid: number) {
  const b = db.prepare('SELECT * FROM import_batches WHERE id=? AND project_id=?').get(bid, pid) as any;
  if (!b) throw notFound('Import introuvable');
  const rows = (db.prepare('SELECT * FROM import_rows WHERE batch_id=? ORDER BY row_index').all(bid) as any[]).map(r => ({ ...r, issues: JSON.parse(r.issues || '[]'), raw: JSON.parse(r.raw || '[]') }));
  return { ...b, stats: JSON.parse(b.stats || '{}'), messages: JSON.parse(b.messages || '[]'), column_map: JSON.parse(b.column_map || '{}'), rows };
}

const EDITABLE = ['lot_code', 'lot_name', 'number', 'designation', 'unit', 'quantity', 'unit_price', 'amount', 'price_kind', 'measurement_rules', 'decision'] as const;

export function updateRow(ctx: Ctx, bid: number, rowId: number, body: Record<string, unknown>) {
  const { db, pid } = ctx;
  const b = db.prepare('SELECT * FROM import_batches WHERE id=? AND project_id=?').get(bid, pid) as any;
  if (!b) throw notFound();
  if (b.status !== 'previsualisation') throw conflict('Import déjà validé ou rejeté : il n\'est plus modifiable');
  const row = db.prepare('SELECT * FROM import_rows WHERE id=? AND batch_id=?').get(rowId, bid) as any;
  if (!row) throw notFound();
  const upd: Record<string, unknown> = {};
  for (const k of EDITABLE) if (k in body) upd[k] = body[k] === '' ? null : body[k];
  for (const k of ['quantity', 'unit_price', 'amount']) if (upd[k] != null) { const n = Number(String(upd[k]).replace(',', '.')); if (!Number.isFinite(n)) throw bad(`${k} : nombre attendu`); upd[k] = n; }
  if (upd.decision && !['a_verifier', 'accepter', 'ignorer'].includes(String(upd.decision))) throw bad('Décision invalide');
  if (upd.price_kind && !['unitaire', 'forfait'].includes(String(upd.price_kind))) throw bad('Nature invalide');
  const merged = { ...row, ...upd };
  const content = EDITABLE.filter(k => k !== 'decision').some(k => k in upd && String(upd[k] ?? '') !== String(row[k] ?? ''));
  // recontrôle de la ligne corrigée
  let issues: Issue[] = JSON.parse(row.issues || '[]');
  if ('number' in upd) issues = issues.filter(i => i.code !== 'numero_numerique' && i.code !== 'numero_absent');
  if ('designation' in upd) issues = issues.filter(i => i.code !== 'multiligne' && i.code !== 'designation_absente');
  if ('unit' in upd) issues = issues.filter(i => i.code !== 'unite_absente');
  for (const k of ['quantity', 'unit_price', 'amount']) if (k in upd) issues = issues.filter(i => !i.code.startsWith(k));
  issues = issues.filter(i => !['ecart_calcul', 'prix_absent', 'doublon', 'heuristique'].includes(i.code) || !content);
  if (merged.unit_price == null) issues.push({ code: 'prix_absent', level: 'warn', message: 'Prix unitaire absent (un prix absent n\'est pas gratuit)' });
  if (merged.quantity != null && merged.unit_price != null && merged.amount != null && Math.abs(merged.quantity * merged.unit_price - merged.amount) > Math.max(0.02, Math.abs(merged.amount) * 0.005))
    issues.push({ code: 'ecart_calcul', level: 'warn', message: `Écart de calcul : ${merged.quantity} × ${merged.unit_price} ≠ ${merged.amount}` });
  if (merged.number) {
    const dup = db.prepare(`SELECT count(*) n FROM import_rows WHERE batch_id=? AND id<>? AND number=? AND decision<>'ignorer'`).get(bid, rowId, String(merged.number).trim()) as any;
    if (dup.n) issues.push({ code: 'doublon', level: 'error', message: `Numéro ${merged.number} présent plusieurs fois` });
  }
  if (normalizeUnit(merged.unit as string) === 'forfait' && !('price_kind' in upd)) upd.price_kind = 'forfait';
  const cand: any = { ...merged, issues, decision: upd.decision ?? (content ? 'a_verifier' : row.decision) };
  const v = db.prepare('SELECT d.kind FROM document_versions v JOIN documents d ON d.id=v.document_id WHERE v.id=?').get(b.doc_version_id) as any;
  annotate(db, pid, b.target, cand, hierarchyMap(db, pid), v?.kind ?? 'BPU');
  if (upd.decision) cand.decision = upd.decision; // la décision humaine explicite prime
  db.prepare(`UPDATE import_rows SET ${[...Object.keys(upd).filter(k => k !== 'decision')].map(k => `${k}=?`).concat(['issues=?', 'decision=?', 'corrected=?', 'target_price_id=?']).join(',')} WHERE id=?`)
    .run(...Object.keys(upd).filter(k => k !== 'decision').map(k => upd[k] as any), JSON.stringify(cand.issues), cand.decision, content ? 1 : row.corrected, cand.target_price_id ?? null, rowId);
  refreshStats(db, bid);
  audit(db, { projectId: pid, userId: ctx.user.id, action: 'import_row_update', entityType: 'import_rows', entityId: rowId, before: row, after: upd });
  return db.prepare('SELECT * FROM import_rows WHERE id=?').get(rowId);
}

export function validateBatch(ctx: Ctx, bid: number) {
  const { db, pid } = ctx;
  const batch = getBatch(db, pid, bid);
  if (batch.status !== 'previsualisation') throw conflict('Import déjà traité');
  const pending = batch.rows.filter((r: any) => r.decision === 'a_verifier');
  if (pending.length) throw conflict(`${pending.length} ligne(s) encore « à vérifier » : acceptez, corrigez ou ignorez chaque ligne avant validation.`, { rows: pending.map((r: any) => r.id) });
  const accepted = batch.rows.filter((r: any) => r.decision === 'accepter');
  const blocking = accepted.filter((r: any) => r.issues.some((i: Issue) => ['doublon', 'numero_absent', 'designation_absente', 'unite_incompatible', 'prix_inconnu'].includes(i.code)));
  if (blocking.length) throw conflict(`${blocking.length} ligne(s) acceptée(s) avec une anomalie bloquante (doublon, numéro/désignation absents, unité incompatible, prix inconnu) : corrigez ou ignorez-les.`, { rows: blocking.map((r: any) => r.id) });
  const v = db.prepare('SELECT v.*, d.kind, d.title FROM document_versions v JOIN documents d ON d.id=v.document_id WHERE v.id=?').get(batch.doc_version_id) as any;
  const proj = db.prepare('SELECT currency, price_tax_regime FROM projects WHERE id=?').get(pid) as any;
  const hier = hierarchyMap(db, pid);
  const srcLabel = `${v.title} v${v.version_label}`;
  let created = 0, updated = 0;
  db.transaction(() => {
    const lotId = (code: string | null, name?: string | null) => {
      if (!code) return null;
      const ex = db.prepare('SELECT id FROM lots WHERE project_id=? AND code=?').get(pid, code) as any;
      if (ex) return ex.id;
      return Number(db.prepare('INSERT INTO lots(project_id,code,name,sort_order) VALUES (?,?,?,?)').run(pid, code, name ? `${name} (intitulé repris de ${srcLabel})` : `Lot ${code} (créé à l'import — intitulé à compléter)`,
        (db.prepare('SELECT count(*) n FROM lots WHERE project_id=?').get(pid) as any).n).lastInsertRowid);
    };
    const hist = db.prepare('INSERT INTO price_history(price_id,field,old_value,new_value,source,reason,changed_by) VALUES (?,?,?,?,?,?,?)');
    for (const r of accepted) {
      const location = `${srcLabel}, ${r.source_location}`;
      if (batch.target === 'prix') {
        if (r.target_price_id) {
          const ex = db.prepare('SELECT * FROM prices WHERE id=?').get(r.target_price_id) as any;
          const upd: Record<string, unknown> = { designation: r.designation, unit: r.unit, unit_norm: normalizeUnit(r.unit), price_kind: r.price_kind };
          if (r.unit_price != null || batch.parser !== 'word_descriptif_prix') upd.unit_price = r.unit_price; // une pièce descriptive n'efface pas un PU connu
          if (r.measurement_rules) upd.measurement_rules = r.measurement_rules;
          if (r.quantity != null) { upd.contract_qty = r.quantity; upd.contract_qty_source = location; }
          if (r.amount != null) upd.amount = r.amount;
          for (const [k, val] of Object.entries(upd)) if (k !== 'unit_norm' && String(ex[k] ?? '') !== String(val ?? '')) hist.run(ex.id, k, ex[k] == null ? null : String(ex[k]), val == null ? null : String(val), `import #${bid} (${srcLabel})`, r.corrected ? 'valeur corrigée en prévisualisation' : null, ctx.user.id);
          Object.assign(upd, { source_doc_version_id: batch.doc_version_id, source_location: location, source_excerpt: r.excerpt, confidence: r.confidence, extraction_status: 'valide', validated_by: ctx.user.id, validated_at: new Date().toISOString() });
          db.prepare(`UPDATE prices SET ${Object.keys(upd).map(k => `${k}=?`).join(',')} WHERE id=?`).run(...Object.values(upd) as any[], ex.id);
          if (r.issues.some((i: Issue) => i.code === 'pu_modifie')) db.prepare('INSERT INTO issues(project_id,kind,title,detail,entity_type,entity_id,created_by) VALUES (?,?,?,?,?,?,?)').run(pid, 'decision', `PU du prix ${r.number} modifié par ${srcLabel}`, 'Vérifier la pièce justificative (avenant, nouvelle version validée). Les situations déjà approuvées conservent leur PU.', 'prices', ex.id, ctx.user.id);
          updated++;
        } else {
          const info = db.prepare(`INSERT INTO prices(project_id,lot_id,number,designation,unit,unit_norm,price_kind,measurement_rules,contract_qty,contract_qty_source,unit_price,amount,currency,tax_regime,origin,source_doc_version_id,source_location,source_excerpt,extraction_status,confidence,validated_by,validated_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'marche',?,?,?,'valide',?,?,datetime('now'))`).run(pid, lotId(r.lot_code, r.lot_name), r.number.trim(), r.designation, r.unit, normalizeUnit(r.unit), r.price_kind, r.measurement_rules ?? null,
            r.quantity, r.quantity != null ? location : null, r.unit_price, r.amount, proj.currency, proj.price_tax_regime, batch.doc_version_id, location, r.excerpt, r.confidence, ctx.user.id);
          hist.run(Number(info.lastInsertRowid), 'creation', null, JSON.stringify({ number: r.number, designation: r.designation, unit: r.unit, unit_price: r.unit_price, quantity: r.quantity }), `import #${bid} (${srcLabel})`, r.corrected ? 'valeurs corrigées en prévisualisation' : null, ctx.user.id);
          created++;
        }
      } else if (batch.target === 'quantites' && r.target_price_id) {
        const ex = db.prepare('SELECT * FROM prices WHERE id=?').get(r.target_price_id) as any;
        if (r.quantity != null && ex.contract_qty !== r.quantity) {
          hist.run(ex.id, 'contract_qty', ex.contract_qty == null ? null : String(ex.contract_qty), String(r.quantity), `import #${bid} (${srcLabel})`, null, ctx.user.id);
          db.prepare('UPDATE prices SET contract_qty=?, contract_qty_source=? WHERE id=?').run(r.quantity, location, ex.id);
          updated++;
        }
        const contra = r.issues.find((i: Issue) => i.code === 'contradiction_pu');
        if (contra) {
          const rk = hier.get(v.kind), rb = hier.get('BPU');
          if (rk != null && rb != null && rk < rb) {
            hist.run(ex.id, 'unit_price', String(ex.unit_price), String(r.unit_price), `import #${bid} (${srcLabel})`, `hiérarchie validée : ${v.kind} prévaut sur BPU`, ctx.user.id);
            db.prepare('UPDATE prices SET unit_price=? WHERE id=?').run(r.unit_price, ex.id);
          } else db.prepare('INSERT INTO issues(project_id,kind,title,detail,entity_type,entity_id,created_by) VALUES (?,?,?,?,?,?,?)').run(pid, 'contradiction', `Prix ${r.number} : PU différent entre BPU et ${v.kind}`, `${contra.message}. Extrait : ${r.excerpt}`, 'prices', ex.id, ctx.user.id);
        }
      }
    }
    db.prepare(`UPDATE import_batches SET status='valide', validated_by=?, validated_at=datetime('now') WHERE id=?`).run(ctx.user.id, bid);
    audit(db, { projectId: pid, userId: ctx.user.id, action: 'import_validate', entityType: 'import_batches', entityId: bid, after: { created, updated } });
  })();
  return { created, updated };
}

// Lecture structurée d'un document Word (.docx) : paragraphes, styles, signets et sommaire.
// Utile pour les CPS / CPT dont les titres de prix sont numérotés automatiquement par Word :
// la numérotation (« PRIX 101. ») n'existe que dans le sommaire, relié au titre par un signet _Toc.
// Le contenu est traité comme une donnée : aucune instruction du document n'est exécutée.
import JSZip from 'jszip';
import type { CandidateRow, Issue } from './tabular.js';

export interface DocxParagraph {
  index: number; text: string; style: string; bookmarks: string[]; isToc: boolean;
  /** numéro automatique Word calculé (ex. « PRIX N° 501. »), absent du texte */
  listLabel?: string;
  /** rôle déduit du sommaire */
  kind: 'price' | 'chapter' | 'article' | 'section' | 'subheading' | null;
  /** libellé du titre (sommaire ou numérotation automatique) */
  tocLabel?: string; tocPage?: string; labelSource?: 'sommaire' | 'numerotation';
}
export interface DocxStructure { paragraphs: DocxParagraph[]; toc: Map<string, { label: string; page: string | null }> }

const unescapeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');

/** Texte d'un fragment XML : w:t, tabulations et retours ligne, sans les champs masqués. */
function xmlText(xml: string): string {
  let out = '';
  const re = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:br\/>|<w:delText[^>]*>[^<]*<\/w:delText>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[0].startsWith('<w:tab')) out += '\t';
    else if (m[0].startsWith('<w:br')) out += '\n';
    else if (m[0].startsWith('<w:delText')) continue; // texte supprimé en mode révision : ignoré
    else out += unescapeXml(m[1]);
  }
  return out;
}

// ───── Numérotation automatique Word (numbering.xml) ─────
interface LvlDef { start: number; fmt: string; text: string }
function roman(n: number) { const r: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]; let o = ''; for (const [v, l] of r) while (n >= v) { o += l; n -= v; } return o; }
function fmtNum(n: number, fmt: string) {
  switch (fmt) {
    case 'upperRoman': return roman(n); case 'lowerRoman': return roman(n).toLowerCase();
    case 'upperLetter': return String.fromCharCode(64 + ((n - 1) % 26) + 1); case 'lowerLetter': return String.fromCharCode(96 + ((n - 1) % 26) + 1);
    case 'decimalZero': return n < 10 ? `0${n}` : String(n);
    case 'bullet': case 'none': return '';
    default: return String(n);
  }
}
function parseNumbering(xml: string | undefined) {
  const abstracts = new Map<string, Map<number, LvlDef>>(); const nums = new Map<string, { abs: string; overrides: Map<number, number> }>();
  if (!xml) return { abstracts, nums };
  for (const [, id, inner] of xml.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)) {
    const lv = new Map<number, LvlDef>();
    for (const [, il, l] of inner.matchAll(/<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g))
      lv.set(Number(il), { start: Number(/<w:start w:val="(\d+)"/.exec(l)?.[1] ?? 1), fmt: /<w:numFmt w:val="([^"]+)"/.exec(l)?.[1] ?? 'decimal', text: unescapeXml(/<w:lvlText w:val="([^"]*)"/.exec(l)?.[1] ?? '') });
    abstracts.set(id, lv);
  }
  for (const [, id, inner] of xml.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)) {
    const overrides = new Map<number, number>();
    for (const [, il, st] of inner.matchAll(/<w:lvlOverride w:ilvl="(\d+)"[^>]*>[\s\S]*?<w:startOverride w:val="(\d+)"/g)) overrides.set(Number(il), Number(st));
    nums.set(id, { abs: /<w:abstractNumId w:val="(\d+)"/.exec(inner)?.[1] ?? '', overrides });
  }
  return { abstracts, nums };
}

const PRICE_LABEL = /^PRIX\s+(?:N[°º]\s*)?([0-9A-Z][\w.\-/]*?)[\s.:\-–]*(?:\s(.*))?$/i;
const CHAPTER_LABEL = /^CHAPITRE\s+([IVXLC]+|\d+)\b[\s.:\-–]*(.*)$/i;
const ARTICLE_LABEL = /^ARTICLE\s+(\d+[\w.]*)\b[\s.:\-–]*(.*)$/i;

export async function readDocxStructure(buf: Buffer): Promise<DocxStructure> {
  const zip = await JSZip.loadAsync(buf);
  const docXml = await zip.file('word/document.xml')?.async('string');
  const { abstracts, nums } = parseNumbering(await zip.file('word/numbering.xml')?.async('string'));
  // compteurs par instance de liste (w:num) ; une instance repart de son début ou de son startOverride
  const counters = new Map<string, number[]>();
  if (!docXml) throw new Error('document.xml absent : fichier Word invalide');
  const body = docXml.slice(docXml.indexOf('<w:body>'));
  const raw = body.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? [];
  const toc = new Map<string, { label: string; page: string | null }>();
  const paragraphs: DocxParagraph[] = [];
  raw.forEach((p, index) => {
    const style = /<w:pStyle w:val="([^"]+)"/.exec(p)?.[1] ?? '';
    const links = [...p.matchAll(/<w:hyperlink[^>]*w:anchor="(_Toc\d+)"[^>]*>([\s\S]*?)<\/w:hyperlink>/g)];
    for (const [, anchor, inner] of links) {
      const t = xmlText(inner);
      const parts = t.split('\t').map(s => s.trim()).filter(Boolean);
      if (!toc.has(anchor) && parts.length) toc.set(anchor, { label: parts[0], page: parts.length > 1 && /^\d+$/.test(parts[parts.length - 1]) ? parts[parts.length - 1] : null });
    }
    const bookmarks = [...p.matchAll(/<w:bookmarkStart[^>]*w:name="([^"]+)"/g)].map(m => m[1]);
    const isToc = links.length > 0 || /^(TM|TOC|Sommaire)\d*/i.test(style);
    let listLabel: string | undefined;
    const numId = /<w:numPr>[\s\S]*?<w:numId w:val="(\d+)"/.exec(p)?.[1];
    if (numId && numId !== '0' && nums.has(numId)) {
      const ilvl = Number(/<w:numPr>[\s\S]*?<w:ilvl w:val="(\d+)"/.exec(p)?.[1] ?? 0);
      const num = nums.get(numId)!; const lv = abstracts.get(num.abs);
      if (lv?.has(ilvl)) {
        const c: (number | undefined)[] = counters.get(numId) ?? [];
        const startOf = (l: number) => num.overrides.get(l) ?? lv.get(l)?.start ?? 1;
        c[ilvl] = c[ilvl] === undefined ? startOf(ilvl) : c[ilvl]! + 1;
        for (let l = ilvl + 1; l < 9; l++) c[l] = undefined;
        for (let l = 0; l < ilvl; l++) if (c[l] === undefined) c[l] = startOf(l);
        counters.set(numId, c as number[]);
        const def = lv.get(ilvl)!;
        if (def.fmt !== 'bullet') listLabel = def.text.replace(/%(\d)/g, (_, k) => fmtNum(c[Number(k) - 1] ?? startOf(Number(k) - 1), lv.get(Number(k) - 1)?.fmt ?? 'decimal')).trim();
      }
    }
    paragraphs.push({ index, text: xmlText(p).replace(/[\s ]+/g, ' ').trim(), style, bookmarks, isToc, kind: null, listLabel });
  });
  for (const p of paragraphs) {
    if (p.isToc) continue;
    const b = p.bookmarks.find(x => toc.has(x));
    let label: string | null = null;
    if (b) { label = toc.get(b)!.label; p.tocPage = toc.get(b)!.page ?? undefined; p.labelSource = 'sommaire'; }
    else if (p.listLabel && (PRICE_LABEL.test(p.listLabel) || CHAPTER_LABEL.test(p.listLabel))) { label = p.listLabel; p.labelSource = 'numerotation'; }
    if (!label) continue;
    p.tocLabel = label;
    p.kind = PRICE_LABEL.test(label) ? 'price' : CHAPTER_LABEL.test(label) ? 'chapter' : ARTICLE_LABEL.test(label) ? 'article'
      : /^(PIECE|PIÈCE|MODE D|TITRE|ANNEXE)/i.test(label) ? 'section' : 'subheading';
  }
  return { paragraphs, toc };
}

/** Unité normalisée à partir d'une formule du type « Unité : mètre carré, au prix » ou « évalué au mètre cube ». */
export function unitFromPhrase(s: string): string | null {
  const t = s.toLowerCase().replace(/[’']/g, "'");
  if (/carr[ée]|m²|\bm2\b/.test(t)) return 'm²';
  if (/cube|m³|\bm3\b/.test(t)) return 'm³';
  if (/lin[ée]aire|\(ml\)|\bml\b/.test(t)) return 'ml';
  if (/kilogramme|\bkg\b/.test(t)) return 'kg';
  if (/\btonne/.test(t)) return 't';
  if (/forfait|forait|ensemble|\bens\b/.test(t)) return 'forfait';
  if (/unit[ée]|\(u\)|(?<![a-zà-ÿ])u(?![a-zà-ÿ])/.test(t)) return 'u';
  if (/\bm[èe]tre\b/.test(t)) return 'm';
  return null;
}

const UNIT_LINE = /^Unit[ée](?:\s+de\s+mesure)?\s*[:\-–]?\s*(.+)$/i;
const VERB = /(?:[ée]valu|r[ée]mun[ée]r|pay[ée]|compt[ée]|mesur[ée]|m[ée]tr[ée])[a-zà-ÿ]*/i;
const UNIT_WORD = /m[èe]tres?\s+carr[ée]s?(?![a-zà-ÿ])|m[èe]tres?\s+cubes?(?![a-zà-ÿ])|m[èe]tres?\s+lin[ée]aires?(?![a-zà-ÿ])|kilogrammes?|(?<![a-zà-ÿ])tonnes?(?![a-zà-ÿ])|(?<![a-zà-ÿ])forfait(?![a-zà-ÿ])|(?<=l['’]\s?)ensemble(?![a-zà-ÿ])|(?<![a-zà-ÿ])unit[ée]s?(?![a-zà-ÿ])|(?<![a-zà-ÿ])m²|(?<![a-zà-ÿ])m2(?![\w])|(?<![a-zà-ÿ])m³|(?<![a-zà-ÿ])m3(?![\w])|(?<![a-zà-ÿ])ml(?![a-zà-ÿ])|(?<![a-zà-ÿ])kg(?![a-zà-ÿ])/gi;
const RULE_HINT = /([ée]valu|r[ée]mun[ée]r|pay[ée]|compt[ée]|mesur|m[ée]tr[ée]|vide pour plein|vides?\s+d[ée]duits?|plus-value|^Unit[ée])/i;
const PRICE_REF = /au\s+prix[\s.…]*N[°º]\s*(\d{3,4})(?:\s*[-–]\s*([a-z]{1,2}))?/gi;
const SUB_REF = /N[°º]\s*(\d{3,4}\s*[-–]\s*[a-z]{1,2})\s*\.?\s*$/i;

/** Unité d'une phrase de métré : privilégie l'unité dimensionnelle si « unité » et « mètre carré » coexistent. */
function unitInSentence(text: string): { unit: string | null; ambiguous: boolean; phrase: string } {
  const v = VERB.exec(text);
  let region = v ? text.slice(v.index, v.index + 90) : text;
  let units = [...region.matchAll(UNIT_WORD)].map(m => unitFromPhrase(m[0])).filter(Boolean) as string[];
  if (!units.length && v) { region = text.slice(0, 160); units = [...region.matchAll(UNIT_WORD)].map(m => unitFromPhrase(m[0])).filter(Boolean) as string[]; }
  if (!units.length) return { unit: null, ambiguous: false, phrase: '' };
  const dim = units.filter(u => u !== 'u' && u !== 'forfait');
  const unit = dim[0] ?? units[0];
  return { unit, ambiguous: new Set(units).size > 1, phrase: region.slice(0, 90) };
}

export interface PriceDescriptionRow extends CandidateRow { measurement_rules: string | null; lot_name: string | null }

/** Descriptifs de prix d'un CPS / CPT : un titre « PRIX n » (sommaire ou numérotation Word) = un prix ;
 *  les lignes « … au prix N°501-a » à l'intérieur d'un prix sont des sous-prix. */
export function extractPriceDescriptions(s: DocxStructure, sourceLabel = ''): { rows: PriceDescriptionRow[]; messages: string[] } {
  const ps = s.paragraphs.filter(p => !p.isToc);
  const rows: PriceDescriptionRow[] = []; const messages: string[] = [];
  let lotCode: string | null = null, lotName: string | null = null, lastMain: string | null = null;
  const mk = (o: { number: string; designation: string; unit: string | null; rules: string | null; excerpt: string; loc: string; raw: string[]; issues: Issue[]; confidence: number }): PriceDescriptionRow => ({
    row_index: rows.length, source_location: o.loc, excerpt: o.excerpt.slice(0, 600), raw: o.raw, lot_code: lotCode, lot_name: lotName, number: o.number, designation: o.designation,
    unit: o.unit, quantity_text: null, quantity: null, unit_price_text: null, unit_price: null, amount_text: null, amount: null, price_kind: o.unit === 'forfait' ? 'forfait' : 'unitaire',
    confidence: Math.max(0, Math.round(o.confidence * 100) / 100), issues: o.issues, decision: 'a_verifier', measurement_rules: o.rules,
  });
  const PU_INFO: Issue = { code: 'pu_hors_piece', level: 'info', message: 'Pièce descriptive : pas de prix unitaire ni de quantité (à importer depuis le bordereau / le détail estimatif)' };
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    if (p.kind === 'chapter') { const m = CHAPTER_LABEL.exec(p.tocLabel!)!; lotCode = m[1].toUpperCase(); lotName = p.text || m[2] || null; continue; }
    if (p.kind === 'section') { lotCode = null; lotName = null; continue; }
    if (p.kind !== 'price') continue;
    const m = PRICE_LABEL.exec(p.tocLabel!)!;
    const number = m[1].replace(/[.:\-–]+$/, '');
    const designation = (p.text || m[2] || '').trim();
    const loc = `${sourceLabel}§${p.index}${p.tocPage ? ` (page ${p.tocPage} du sommaire)` : ''}${p.labelSource === 'numerotation' ? ' — n° issu de la numérotation automatique Word' : ''}`;
    const body: DocxParagraph[] = [];
    for (let j = i + 1; j < ps.length && !['price', 'chapter', 'article', 'section'].includes(ps[j].kind ?? ''); j++) if (ps[j].text) body.push(ps[j]);
    const baseIssues: Issue[] = [];
    if (/^\d+\.\d+$/.test(number)) {
      const main = number.split('.')[0];
      if (lastMain && main !== lastMain) baseIssues.push({ code: 'numero_incoherent', level: 'error', message: `Numéro ${number} placé sous le PRIX ${lastMain} (chapitre ${lotCode ?? '?'}) : numérotation incohérente dans la pièce, à vérifier avec le bordereau` });
    } else lastMain = number;
    const refs = [...new Set(body.flatMap(b => [...b.text.matchAll(PRICE_REF)].map(r => r[1])))];
    const mainNum = number.split(/[.\-]/)[0];
    const foreign = refs.filter(r => r !== mainNum);
    if (foreign.length) baseIssues.push({ code: 'renvoi_numero_different', level: 'error', message: `Le titre est numéroté ${number} mais le texte renvoie « au prix N°${foreign.join(', N°')} » : numérotation de la pièce à arbitrer avec le bordereau` });
    if (p.labelSource === 'numerotation') baseIssues.push({ code: 'numero_auto', level: 'info', message: `Numéro « ${p.tocLabel} » reconstitué depuis la numérotation automatique Word (absent du texte et du sommaire)` });
    // sous-prix « … au prix ……… N°501-a »
    const subs = body.filter(b => SUB_REF.test(b.text));
    const rules = body.filter(b => RULE_HINT.test(b.text) && !SUB_REF.test(b.text)).map(b => b.text);
    if (subs.length) {
      for (const sb of subs) {
        const n = SUB_REF.exec(sb.text)![1].replace(/\s+/g, '').replace('–', '-');
        const variant = sb.text.replace(/,?\s*au\s+prix[\s.…]*N[°º]\s*\S+\s*$/i, '').replace(SUB_REF, '').replace(/[.…\s]+$/, '').trim();
        const u = unitInSentence(variant);
        const issues: Issue[] = [...baseIssues, PU_INFO, { code: 'sous_prix', level: 'info', message: `Sous-prix du PRIX ${number} (variante décrite dans le texte)` }];
        let conf = 0.8;
        if (!u.unit) { issues.push({ code: 'unite_absente', level: 'warn', message: 'Aucune unité dans la ligne du sous-prix' }); conf -= 0.3; }
        else if (u.ambiguous) { issues.push({ code: 'unite_ambigue', level: 'warn', message: `Plusieurs unités dans « ${u.phrase} » : ${u.unit} retenue, à vérifier` }); conf -= 0.15; }
        rows.push(mk({ number: n, designation: `${designation} — ${variant}`, unit: u.unit, rules: [variant, ...rules].join(' / ').slice(0, 2000) || null,
          excerpt: `${p.tocLabel} ${designation} / ${sb.text}`, loc: `${sourceLabel}§${sb.index} (sous-prix du ${p.tocLabel} §${p.index})`, raw: [p.tocLabel!, designation, sb.text], issues, confidence: conf }));
      }
      continue;
    }
    const issues: Issue[] = [...baseIssues];
    let confidence = 0.85;
    const unitLines = body.map((b, k) => ({ k, m: UNIT_LINE.exec(b.text) })).filter(x => x.m);
    let unit: string | null = null; let unitSource = '';
    if (unitLines.length) {
      const u0 = unitInSentence(`payé au ${unitLines[0].m![1]}`);
      unit = unitFromPhrase(unitLines[0].m![1]); unitSource = body[unitLines[0].k].text;
      if (u0.unit && unit !== u0.unit) unit = u0.unit;
      const distinct = new Set(unitLines.map(x => unitFromPhrase(x.m![1])));
      if (distinct.size > 1) { issues.push({ code: 'unites_multiples', level: 'warn', message: `Plusieurs lignes d'unité différentes dans la description (${[...distinct].join(', ')}) : vérifier` }); confidence -= 0.2; }
      const phraseUnits = new Set(body.filter((b, k) => !unitLines.some(x => x.k === k) && VERB.test(b.text)).map(b => unitInSentence(b.text).unit).filter(Boolean));
      phraseUnits.delete(unit);
      if (phraseUnits.size) { issues.push({ code: 'unite_contradictoire', level: 'warn', message: `La ligne « Unité » indique ${unit} mais le texte mentionne aussi ${[...phraseUnits].join(', ')} : vérifier` }); confidence -= 0.15; }
      const after = body.slice(unitLines[unitLines.length - 1].k + 1).filter(b => b.text.length > 40);
      if (after.length) { issues.push({ code: 'texte_apres_unite', level: 'warn', message: `Texte après la ligne d'unité (§${after[0].index}) : vérifier qu'il concerne bien ce prix` }); confidence -= 0.1; }
    } else {
      const found = body.map(b => ({ b, u: VERB.test(b.text) ? unitInSentence(b.text) : null })).filter(x => x.u?.unit);
      if (found.length) {
        unit = found[0].u!.unit; unitSource = found[0].u!.phrase;
        issues.push({ code: 'unite_deduite', level: 'info', message: `Unité déduite de « ${unitSource} »` }); confidence -= 0.1;
        const distinct = new Set(found.map(f => f.u!.unit));
        if (distinct.size > 1) { issues.push({ code: 'unites_multiples', level: 'warn', message: `Unités différentes dans les phrases de métré (${[...distinct].join(', ')}) : vérifier` }); confidence -= 0.2; }
        else if (found[0].u!.ambiguous) { issues.push({ code: 'unite_ambigue', level: 'warn', message: `Plusieurs unités dans « ${unitSource} » : ${unit} retenue, à vérifier` }); confidence -= 0.15; }
      }
    }
    if (!unit) { issues.push({ code: 'unite_absente', level: 'warn', message: 'Aucune unité trouvée dans la description' }); confidence -= 0.3; }
    if (!designation) { issues.push({ code: 'designation_absente', level: 'error', message: 'Titre de prix vide' }); confidence -= 0.4; }
    issues.push(PU_INFO);
    if (!rules.length) issues.push({ code: 'regle_metre_absente', level: 'info', message: 'Pas de règle de métré explicite repérée' });
    rows.push(mk({ number, designation, unit, rules: rules.length ? rules.join(' / ').slice(0, 2000) : null, excerpt: `${p.tocLabel} ${designation} — ${body.map(b => b.text).join(' ')}`,
      loc, raw: [p.tocLabel!, designation, unitSource], issues, confidence }));
  }
  // doublons de numéro et désignations identiques
  const byNum = new Map<string, PriceDescriptionRow[]>(); const byDes = new Map<string, PriceDescriptionRow[]>();
  for (const r of rows) {
    byNum.set(r.number!, [...(byNum.get(r.number!) ?? []), r]);
    const k = (r.designation ?? '').toLowerCase().replace(/\s+/g, ' ');
    byDes.set(k, [...(byDes.get(k) ?? []), r]);
  }
  for (const [n, list] of byNum) if (list.length > 1) for (const r of list) { r.issues.push({ code: 'doublon', level: 'error', message: `Numéro ${n} présent ${list.length} fois : ne pas fusionner sans confirmation` }); r.confidence = Math.max(0, r.confidence - 0.3); }
  for (const [, list] of byDes) if (list.length > 1 && list[0].designation) for (const r of list) r.issues.push({ code: 'designation_identique', level: 'warn', message: `Même désignation que ${list.filter(x => x !== r).map(x => `PRIX ${x.number}`).join(', ')} : vérifier la pièce (aucune fusion)` });
  for (const r of rows) r.decision = r.issues.some(i => i.level !== 'info') ? 'a_verifier' : 'accepter';
  const lots = new Set(rows.map(r => r.lot_code).filter(Boolean));
  const auto = rows.filter(r => r.issues.some(i => i.code === 'numero_auto')).length;
  messages.push(`Descriptif de prix : ${rows.length} prix (dont ${rows.filter(r => r.issues.some(i => i.code === 'sous_prix')).length} sous-prix « N°…-a ») dans ${lots.size} chapitre(s) → lots. ${auto} numéro(s) reconstitué(s) depuis la numérotation automatique Word, les autres lus dans le sommaire.`);
  const noUnit = rows.filter(r => !r.unit).length;
  if (noUnit) messages.push(`${noUnit} prix sans unité repérée.`);
  return { rows, messages };
}

/** Paragraphes pour le repérage des clauses (hors sommaire), avec le rôle des titres. */
export function clauseParagraphs(s: DocxStructure, sourceLabel = '') {
  return s.paragraphs.filter(p => !p.isToc && p.text).map(p => ({ text: p.text, loc: `${sourceLabel}§${p.index}`, kind: p.kind, label: p.tocLabel ?? null }));
}

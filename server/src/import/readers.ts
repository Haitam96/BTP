// Lecture des pièces sources en grilles de cellules (Excel, CSV, Word, PDF texte, PDF scanné par OCR).
import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { parse as parseHtml } from 'node-html-parser';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Cell, Grid } from './tabular.js';
import { heuristicPriceLine, splitTextLine } from './tabular.js';

const run = promisify(execFile);
const STD_FONTS = path.join(path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')), 'standard_fonts') + path.sep;
const colLetter = (n: number) => { let s = ''; n++; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

export async function readExcel(buf: Buffer): Promise<Grid[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const grids: Grid[] = [];
  wb.eachSheet(ws => {
    const rows: Cell[][] = [];
    const merged = new Map<string, string>();
    ws.eachRow({ includeEmpty: true }, (row, rn) => {
      const cells: Cell[] = [];
      for (let c = 1; c <= ws.columnCount; c++) {
        const cell = row.getCell(c);
        let text = '';
        try { text = cell.text ?? ''; } catch { text = String(cell.value ?? ''); }
        if (cell.isMerged && cell.master && cell.master.address !== cell.address) { text = ''; merged.set(cell.address, cell.master.address); }
        const v = cell.value as any;
        const numeric = typeof v === 'number' || (v && typeof v === 'object' && typeof v.result === 'number');
        cells.push({ text: String(text).replace(/\r?\n/g, ' '), numeric, loc: `${ws.name}!${colLetter(c - 1)}${rn}` });
      }
      rows[rn - 1] = cells;
    });
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    grids.push({ name: ws.name, rows });
  });
  return grids;
}

export function readCsv(buf: Buffer): Grid[] {
  let text = buf.toString('utf8');
  if (text.includes('�')) text = buf.toString('latin1');
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/)[0] ?? '';
  const delim = (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: Cell[][] = []; let row: string[] = []; let cur = ''; let q = false; let line = 1;
  const push = () => { rows.push(row.map((t, i) => ({ text: t, loc: `CSV!${colLetter(i)}${line}` }))); row = []; line++; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); cur = ''; push(); }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); push(); }
  return [{ name: 'CSV', rows }];
}

export async function readDocx(buf: Buffer): Promise<{ grids: Grid[]; text: string; paragraphs: { text: string; loc: string }[] }> {
  const { value: html } = await mammoth.convertToHtml({ buffer: buf });
  const root = parseHtml(html);
  const grids: Grid[] = [];
  root.querySelectorAll('table').forEach((t, ti) => {
    const rows: Cell[][] = [];
    t.querySelectorAll('tr').forEach((tr, ri) => {
      rows.push(tr.querySelectorAll('td,th').map((td, ci) => ({ text: td.text.replace(/\s+/g, ' ').trim(), loc: `Tableau ${ti + 1}, ligne ${ri + 1}, col ${ci + 1}` })));
    });
    grids.push({ name: `Tableau ${ti + 1}`, rows });
  });
  const paragraphs = root.querySelectorAll('p,h1,h2,h3,h4,li').map((p, i) => ({ text: p.text.replace(/\s+/g, ' ').trim(), loc: `§${i + 1}` })).filter(p => p.text);
  const { value: text } = await mammoth.extractRawText({ buffer: buf });
  return { grids, text, paragraphs };
}

interface PdfLine { page: number; y: number; items: { x: number; str: string; w: number }[] }

export async function readPdfText(buf: Buffer): Promise<{ lines: PdfLine[]; pages: number; textChars: number }> {
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, standardFontDataUrl: STD_FONTS }).promise;
  const lines: PdfLine[] = []; let chars = 0;
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const items = (tc.items as any[]).filter(i => i.str && i.str.trim()).map(i => ({ x: i.transform[4], y: i.transform[5], str: i.str, w: i.width }));
    chars += items.reduce((s, i) => s + i.str.length, 0);
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const pageLines: PdfLine[] = [];
    for (const it of items) {
      const l = pageLines.find(l => Math.abs(l.y - it.y) < 3);
      if (l) l.items.push(it); else pageLines.push({ page: p, y: it.y, items: [it] });
    }
    for (const l of pageLines) l.items.sort((a, b) => a.x - b.x);
    lines.push(...pageLines);
  }
  await doc.destroy();
  return { lines, pages: doc.numPages, textChars: chars };
}

/** Convertit les lignes PDF en grille : nouvelle cellule quand l'espace entre deux fragments dépasse un seuil. */
export function pdfLinesToGrid(lines: PdfLine[]): Grid {
  const rows: Cell[][] = lines.map((l, i) => {
    const cells: Cell[] = []; let cur = ''; let lastEnd = -1;
    for (const it of l.items) {
      if (lastEnd >= 0 && it.x - lastEnd > 8) { cells.push({ text: cur.trim(), loc: `page ${l.page}, ligne ${i + 1}` }); cur = ''; }
      cur += (cur && it.x - lastEnd > 1.5 ? ' ' : '') + it.str; lastEnd = it.x + it.w;
    }
    if (cur.trim()) cells.push({ text: cur.trim(), loc: `page ${l.page}, ligne ${i + 1}` });
    return cells;
  });
  return { name: 'PDF', rows };
}

export function textLinesToGrid(lines: { text: string; loc: string }[], name: string): Grid {
  return { name, rows: lines.map(l => {
    const cells = splitTextLine(l.text);
    const h = heuristicPriceLine(cells);
    return (h ?? cells).map(t => ({ text: t, loc: l.loc }));
  }) };
}

export async function ocrAvailable(): Promise<boolean> {
  try { await run('tesseract', ['--version']); await run('pdftoppm', ['-v']); return true; } catch { return false; }
}

/** OCR d'un PDF scanné (Tesseract + pdftoppm, logiciels libres installés sur le serveur). */
export async function ocrPdf(buf: Buffer, maxPages = 40): Promise<{ lines: { text: string; loc: string }[]; pages: number }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-'));
  try {
    const pdf = path.join(dir, 'in.pdf'); fs.writeFileSync(pdf, buf, { mode: 0o600 });
    await run('pdftoppm', ['-r', '300', '-gray', '-png', '-l', String(maxPages), pdf, path.join(dir, 'p')], { timeout: 300000 });
    const imgs = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort();
    const lines: { text: string; loc: string }[] = [];
    for (const [i, img] of imgs.entries()) {
      let lang = 'fra';
      try { await run('tesseract', ['--list-langs']).then(r => { if (!r.stdout.includes('fra')) lang = 'eng'; }); } catch { /* ignore */ }
      const { stdout } = await run('tesseract', [path.join(dir, img), 'stdout', '-l', lang, '--psm', '6', '-c', 'preserve_interword_spaces=1'], { timeout: 180000, maxBuffer: 20 * 1024 * 1024 });
      stdout.split(/\r?\n/).forEach((t, li) => { if (t.trim()) lines.push({ text: t, loc: `page ${i + 1} (OCR), ligne ${li + 1}` }); });
    }
    return { lines, pages: imgs.length };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

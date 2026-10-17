import React, { useEffect, useRef, useState } from 'react';
import { Chart, LineController, BarController, LineElement, BarElement, PointElement, LinearScale, CategoryScale, Tooltip, Legend, Filler } from 'chart.js';
Chart.register(LineController, BarController, LineElement, BarElement, PointElement, LinearScale, CategoryScale, Tooltip, Legend, Filler);

const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
export const seriesColor = (i: number) => css(`--series-${(i % 8) + 1}`);

export interface Series { label: string; data: (number | null)[]; type?: 'line' | 'bar'; stack?: string; dashed?: boolean }
/** Graphique alimenté par les données persistées. Les valeurs absentes (null) ne sont pas tracées comme des zéros. */
export function ChartView({ title, labels, series, unit, kind = 'line', onPick, percent, note, height = 280 }: {
  title: string; labels: string[]; series: Series[]; unit?: string; kind?: 'line' | 'bar'; onPick?: (index: number) => void; percent?: boolean; note?: React.ReactNode; height?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [table, setTable] = useState(false);
  useEffect(() => {
    if (!ref.current || table) return;
    const text = css('--text-2'), grid = css('--border');
    const ch = new Chart(ref.current, {
      type: kind,
      data: { labels, datasets: series.map((s, i) => ({
        type: s.type ?? kind, label: s.label, data: s.data, stack: s.stack,
        borderColor: seriesColor(i), backgroundColor: seriesColor(i), borderWidth: 2, pointRadius: (s.type ?? kind) === 'line' ? 0 : undefined, pointHoverRadius: 5,
        borderDash: s.dashed ? [6, 4] : undefined, spanGaps: false, borderRadius: (s.type ?? kind) === 'bar' ? 4 : undefined, borderSkipped: 'start' as const, maxBarThickness: 28,
      })) as any },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: series.length > 1, labels: { color: text, boxWidth: 12, boxHeight: 3 } },
          tooltip: { callbacks: { label: c => `${c.dataset.label} : ${c.parsed.y == null ? 'donnée absente' : percent ? (c.parsed.y * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' %' : c.parsed.y.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + (unit ? ' ' + unit : '')}` } },
        },
        scales: {
          x: { stacked: series.some(s => s.stack), ticks: { color: text, maxRotation: 0, autoSkip: true }, grid: { display: false } },
          y: { stacked: series.some(s => s.stack), beginAtZero: true, ticks: { color: text, callback: v => percent ? `${Math.round(Number(v) * 100)} %` : Number(v).toLocaleString('fr-FR') }, grid: { color: grid }, title: { display: !!unit, text: unit, color: text } },
        },
        onClick: (_e, els) => { if (onPick && els[0]) onPick(els[0].index); },
      },
    });
    return () => ch.destroy();
  }, [labels, series, kind, table, unit, percent]);
  return <div className="card">
    <div className="row" style={{ justifyContent: 'space-between' }}><h3 style={{ margin: 0 }}>{title}</h3><button className="small" onClick={() => setTable(!table)}>{table ? 'Graphique' : 'Tableau'}</button></div>
    {note && <div className="muted small" style={{ margin: '4px 0' }}>{note}</div>}
    {!labels.length ? <div className="empty">Aucune donnée enregistrée (l'absence de données n'est pas représentée comme zéro).</div> :
      table ? <div className="tbl-wrap" style={{ maxHeight: height }}><table><thead><tr><th>—</th>{series.map(s => <th key={s.label} className="num">{s.label}</th>)}</tr></thead>
        <tbody>{labels.map((l, i) => <tr key={l + i} onClick={() => onPick?.(i)} style={onPick ? { cursor: 'pointer' } : undefined}><td>{l}</td>{series.map(s => <td key={s.label} className="num">{s.data[i] == null ? '—' : percent ? `${(s.data[i]! * 100).toFixed(1)} %` : s.data[i]!.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}</td>)}</tr>)}</tbody></table></div>
        : <div className="chart-box" style={{ height }}><canvas ref={ref} role="img" aria-label={title} /></div>}
  </div>;
}

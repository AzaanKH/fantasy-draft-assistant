import { useState, useRef, useLayoutEffect, type ReactElement } from 'react';
import { ADP_GAP_THRESHOLD, type AdpGap } from '../draft-review';
import { byeWindow } from '../roster-needs';
import { delta, good, lilac, line, soft, type Props } from './shared';
import './story.css';

function Timeline({ review }: Props): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const observer = new ResizeObserver(() => { setWidth(box.clientWidth); });
    observer.observe(box);
    return () => { observer.disconnect(); };
  }, []);
  const picks = review.gaps;
  const last = picks.at(-1)?.pickNumber ?? 1;
  const x = (pick: number): number => 50 + (width - 65) * pick / last;
  // Square-root distance keeps a late defense with a very large ADP from flattening the early rounds.
  const scale = (v: number): number => Math.sign(v) * Math.sqrt(Math.abs(v));
  const high = Math.max(25, ...picks.map(p => p.gap));
  const low = Math.min(-25, ...picks.map(p => p.gap));
  const y = (v: number): number => 16 + 218 * (scale(high) - scale(v)) / (scale(high) - scale(low));
  const levels = [-400, -225, -100, -50, -25, -10, 0, 10, 25, 50, 100, 225, 400].filter(n => n >= low && n <= high);
  const step = Math.ceil(last / Math.max(2, Math.floor((width - 65) / 56)) / 10) * 10;
  return <div ref={ref}>
    <svg height="276" role="img" aria-label="Pick value by overall pick. Positive means later than ADP. Full values follow.">
      <rect x="45" width={Math.max(0, width - 48)} y={y(ADP_GAP_THRESHOLD)} height={y(-ADP_GAP_THRESHOLD) - y(ADP_GAP_THRESHOLD)} fill={line} opacity=".26" />
      {levels.map(n => <g key={n}>
        <line x1="45" x2={width - 3} y1={y(n)} y2={y(n)} stroke={n ? line : soft} />
        <text x="36" y={y(n) + 4} fontSize="13" textAnchor="end" fill={soft}>{delta(n)}</text>
      </g>)}
      {Array.from({ length: Math.floor(last / step) + 1 }, (_, i) => i * step).map(n =>
        <text key={n} textAnchor="middle" x={x(n || 1)} y="258" fontSize="13" fill={soft}>#{n || 1}</text>)}
      {picks.map(({ pickNumber, gap, player }) => {
        const color = Math.abs(gap) < ADP_GAP_THRESHOLD ? soft : gap > 0 ? good : lilac;
        return <g key={pickNumber}>
          <title>#{pickNumber} {player.name} · {delta(gap)}</title>
          <line x1={x(pickNumber)} x2={x(pickNumber)} y1={y(0)} y2={y(gap)} stroke={color} strokeWidth="3" />
          <circle cx={x(pickNumber)} cy={y(gap)} r="5" fill={color} />
        </g>;
      })}
    </svg>
  </div>;
}

function Highlight({ pick, label, color }: { readonly pick?: AdpGap | undefined; readonly label: string; readonly color: string }): ReactElement {
  return <div className="viz-name"><span style={{ color }}>{label}</span><br />
    {pick ? <><b>{pick.player.name}</b> · #{pick.pickNumber} <strong style={{ color }}>{delta(pick.gap)}</strong></> : 'None'}</div>;
}

function Byes({ review }: Props): ReactElement {
  const range = byeWindow(review.starters);
  if (!range) return <p>No known starter byes.</p>;
  const weeks = Array.from({ length: range.last - range.first + 1 }, (_, i) => range.first + i);
  const counts = weeks.map(w => review.starters.filter(p => p.byeWeek === w).length);
  const clashes = weeks.filter((_, i) => (counts[i] ?? 0) > 1);
  return <>
    <p>{clashes.length ? 'Multiple starters out in ' + (clashes.length > 1 ? 'weeks ' : 'week ') + clashes.join(', ') + '.' : 'No overlapping known byes.'}</p>
    <div className="roster-table-scroll">
      <table className="viz-byes" style={{ minWidth: weeks.length * 31 }} aria-label="Starting players on bye by week">
        <thead><tr><th>Week</th>{weeks.map(w => <th key={w}>{w}</th>)}</tr></thead>
        <tbody>
          {review.starters.map(p => <tr key={p.id}>
            <th scope="row"><span className="position-text" data-position={p.position}>{p.position}</span> {p.name}{!p.byeWeek && ' · unknown'}</th>
            {weeks.map(w => <td key={w} data-out={p.byeWeek === w ? clashes.includes(w) ? 'clash' : 'single' : undefined}>
              {p.byeWeek === w && <><span className="sr-only">On bye</span><span aria-hidden="true">×</span></>}
            </td>)}
          </tr>)}
          <tr><th scope="row">Out</th>{weeks.map((w, i) => <th key={w} style={{ color: clashes.includes(w) ? 'var(--color-warning)' : soft }}>{counts[i]}</th>)}</tr>
        </tbody>
      </table>
    </div>
  </>;
}

export default function Story({ review }: Props): ReactElement {
  return <div className="viz">
    <section>
      <h3>When you beat ADP</h3>
      <p>Overall pick vs average draft position. Shading marks ±{ADP_GAP_THRESHOLD} picks. Square-root scale.</p>
      {!review.gaps.length ? <p>No draft picks with ADP.</p> : <>
        <Timeline review={review} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Highlight label="Biggest steal · late" color={good} pick={review.steals[0]} />
          <Highlight label="Biggest reach · early" color={lilac} pick={review.reaches[0]} />
        </div>
        <details className="viz-data"><summary>All picks with ADP</summary>
          <table className="roster-table" aria-label="All your picks with an ADP">
            <thead><tr><th>Pick</th><th>Player</th><th>ADP</th><th>Gap</th></tr></thead>
            <tbody>{review.gaps.map(g => <tr key={g.pickNumber}><th scope="row">{g.pickNumber}</th><td>{g.player.name}</td><td>{g.adp.toFixed(1)}</td><td>{delta(g.gap)}</td></tr>)}</tbody>
          </table>
        </details>
      </>}
    </section>
    <section><h3>Starter byes</h3><Byes review={review} /></section>
  </div>;
}

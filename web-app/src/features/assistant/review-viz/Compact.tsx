import type { ReactElement } from 'react';
import { ordinal } from '../roster-needs';
import { ADP_GAP_THRESHOLD, type GroupReview } from '../draft-review';
import { delta, good, ink, lilac, line, number, positionColor, Scores, soft, type Props } from './shared';
import './compact.css';

function Sparkbars({ group, review }: Props & { readonly group: GroupReview }): ReactElement {
  const values = review.league.map(t => ({ name: t.name, mine: t.isMine, points: group.teamPoints[t.teamIndex] ?? 0 }))
    .sort((a, b) => a.points - b.points);
  const median = group.points - group.vsMedian;
  const range = Math.max(1, ...values.map(v => Math.abs(v.points - median)));
  const step = 100 / values.length;
  return <svg role="img" height="34" aria-label={group.group + ' points, lowest to highest. You ' + delta(group.vsMedian) + ' versus median.'}>
    <line x2="100%" y1="17" y2="17" stroke={line} />
    {values.map(({ name, mine, points }, i) => {
      const height = Math.max(mine ? 3 : 2, 16 * Math.abs(points - median) / range);
      return <rect key={i} x={String(step * (i + 0.1)) + '%'} width={String(step * 0.8) + '%'} height={height}
        y={points === median ? 17 - height / 2 : points > median ? 17 - height : 17}
        rx="1" fill={mine ? positionColor(group.group) : soft} opacity={mine ? 1 : 0.58} stroke={mine ? ink : 'none'}>
        <title>{name} · {number(points)} points</title>
      </rect>;
    })}
  </svg>;
}

function Strip({ review }: Props): ReactElement {
  // Bin near-identical gaps together so every pick remains visible at phone width.
  const span = Math.max(20, ...review.gaps.map(g => Math.abs(g.gap)));
  const stacks = new Map<number, number>();
  const dots = review.gaps.map(g => {
    const bin = Math.round(12 * Math.sign(g.gap) * Math.sqrt(Math.abs(g.gap) / span));
    const level = stacks.get(bin) ?? 0;
    stacks.set(bin, level + 1);
    return { ...g, bin, level };
  });
  const base = Math.max(3, ...stacks.values()) * 12;
  return <>
    <div className="viz-key" style={{ justifyContent: 'space-between' }}>
      <span style={{ color: lilac }}>Early · {delta(-span)}</span><span>ADP</span><span style={{ color: good }}>{delta(span)} · Late</span>
    </div>
    <svg height={base + 12} role="img" aria-label="Your picks by distance from ADP, early on the left and late on the right">
      <line y1={base + 6} y2={base + 6} x2="100%" stroke={line} />
      <line x1="50%" x2="50%" y2={base + 6} stroke={soft} strokeDasharray="3 3" />
      {dots.map(g => <circle key={g.pickNumber} cx={String(50 + g.bin * 4) + '%'} cy={base - 12 * g.level - 2} r="5"
        fill={Math.abs(g.gap) < ADP_GAP_THRESHOLD ? soft : g.gap > 0 ? good : lilac}>
        <title>{g.player.name} · {delta(g.gap)}</title>
      </circle>)}
    </svg>
    <details className="viz-data">
      <summary>All {dots.length} picks with ADP</summary>
      {dots.map(g => <div className="viz-name" key={g.pickNumber}>{g.label} · {g.player.name} · {delta(g.gap)} picks</div>)}
    </details>
  </>;
}

export default function Compact({ review }: Props): ReactElement {
  return <div className="viz">
    <section>
      <h3>Position grades</h3>
      <p>Each bar is a team, lowest to highest. Your bar is outlined. Each row has its own scale.</p>
      <div className="viz-grade viz-rule" style={{ color: soft }}><span>Slot</span><span>vs median</span><span>Gap</span><span>Pts</span><span>Rank</span><span>Grade</span></div>
      {review.groups.map(g => <div className="viz-grade viz-rule" key={g.group}>
        <span className="position-text" data-position={g.group}>{g.group}</span>
        <Sparkbars group={g} review={review} />
        <b style={{ color: g.vsMedian > 0 ? good : g.vsMedian < 0 ? 'var(--color-danger)' : soft }}>{delta(g.vsMedian)}</b>
        <span>{number(g.points)}</span><span>{ordinal(g.rank)}</span><strong className="viz-num">{g.grade}</strong>
      </div>)}
      <Scores review={review} />
    </section>
    <section>
      <h3>Pick value</h3>
      <p>One dot per pick with ADP. Gaps under 10 picks are grey. Square-root scale.</p>
      {review.gaps.length > 0 && <Strip review={review} />}
      {([['Steals', review.steals, good], ['Reaches', review.reaches, lilac]] as const).map(([label, picks, color]) =>
        <div key={label} style={{ marginTop: 10 }}>
          <b style={{ color }}>{label}</b>
          {picks.length === 0 && <p>None by 10 or more picks.</p>}
          {picks.map(g => <div className="viz-pick viz-rule" key={g.pickNumber}>
            <span>{g.label}</span><b className="viz-name">{g.player.name}</b><span>ADP {number(g.adp)}</span><strong style={{ color }}>{delta(g.gap)}</strong>
          </div>)}
        </div>)}
    </section>
  </div>;
}

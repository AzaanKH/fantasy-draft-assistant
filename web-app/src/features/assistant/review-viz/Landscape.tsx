import type { ReactElement } from 'react';
import type { LeagueRow } from '../draft-review';
import { accent, delta, ink, lilac, line, number, Scores, soft, strength, type Props } from './shared';
import './landscape.css';

function Profile({ review }: Props): ReactElement | null {
  const mine = review.league.find(t => t.isMine);
  const leader = review.league[0];
  const groups = review.groups.filter(g => new Set(g.teamPoints).size > 1);
  if (!leader || !mine || groups.length < 3) return <p>Fewer than three positions vary across teams.</p>;
  const xy = (i: number, r: number): [number, number] => {
    const angle = 2 * Math.PI * i / groups.length;
    return [r * Math.sin(angle), -r * Math.cos(angle)];
  };
  // Leave an inner ring for last place so adjacent low scores stay distinguishable.
  const polygon = (level: number | LeagueRow): string => groups.map((g, i) =>
    xy(i, 18 + 96 * (typeof level === 'number' ? level : strength(g, level))).join(',')).join(' ');
  return <>
    <svg role="img" aria-label="Your positional standing compared with the median and league leader" viewBox="-166 -142 332 284" style={{ maxWidth: 350, margin: 'auto' }}>
      {groups.map((g, i) => {
        const [x, y] = xy(i, 114);
        const [tx, ty] = xy(i, 136);
        return <g key={g.group}>
          <line x2={x} y2={y} stroke={line} />
          <text x={tx} y={ty} fill={ink} textAnchor="middle" dy="0.35em" fontWeight="700">{g.group}</text>
        </g>;
      })}
      {[0, 0.25, 0.5, 0.75, 1].map(r => <polygon key={r} points={polygon(r)} fill="none"
        stroke={r === 0.5 ? soft : line} strokeDasharray={r === 0.5 ? '4 3' : undefined} />)}
      {!leader.isMine && <polygon points={polygon(leader)} stroke={lilac} strokeWidth="2" fill={lilac} fillOpacity=".09" />}
      <polygon points={polygon(mine)} stroke={accent} strokeWidth="2.5" fill={accent} fillOpacity=".16" />
      {groups.map((g, i) => {
        const [cx, cy] = xy(i, 18 + 96 * strength(g, mine));
        return <circle key={g.group} cx={cx} cy={cy} r="4" stroke={accent} strokeWidth="2" fill="var(--color-card)" />;
      })}
    </svg>
    <div className="viz-key" style={{ justifyContent: 'center', marginTop: 10 }}>
      <span style={{ color: accent }}>○ You{leader.isMine && ' · 1st'}</span>
      <span style={{ color: soft }}>╌ Median</span>
      {!leader.isMine && <span className="viz-name" style={{ color: lilac }}>━ {leader.name} · 1st</span>}
    </div>
  </>;
}

export default function Landscape({ review }: Props): ReactElement {
  const span = Math.max(1, ...review.league.map(t => Math.abs(t.vsMedian)));
  return <div className="viz">
    <section>
      <h3>Projected standings</h3>
      <p>Bars show the gap from the league median of <b>{number(review.points - review.vsMedian)}</b> starter points.</p>
      <div className="viz-standing viz-rule" style={{ color: soft, fontSize: 13 }}>
        <span>#</span><span>Team</span><span style={{ textAlign: 'center' }}>Median</span><span>Gap</span><span>Points</span>
      </div>
      {review.league.map(t => {
        const width = 50 * Math.abs(t.vsMedian) / span;
        return <div className="viz-standing" key={t.teamIndex} style={t.isMine ? { background: 'var(--color-primary-subtle)', color: accent, fontWeight: 700 } : undefined}>
          <span>{t.rank}</span><span className="viz-name">{t.name}</span>
          <svg height="33" role="img" aria-label={t.name + ', ' + delta(t.vsMedian) + ' points versus median'}>
            <rect x={String(t.vsMedian < 0 ? 50 - width : 50) + '%'} y="10" width={String(width) + '%'} height="13" rx="2"
              fill={t.isMine ? accent : soft} opacity={t.isMine || t.vsMedian > 0 ? 1 : 0.62} />
            <line x1="50%" x2="50%" y2="33" stroke={soft} />
          </svg>
          <span>{delta(t.vsMedian)}</span><span>{number(t.points)}</span>
        </div>;
      })}
    </section>
    <section>
      <h3>Strength by position</h3>
      <p>Further out beats more teams. Positions tied across the league are omitted.</p>
      <Profile review={review} />
      <Scores review={review} />
    </section>
  </div>;
}

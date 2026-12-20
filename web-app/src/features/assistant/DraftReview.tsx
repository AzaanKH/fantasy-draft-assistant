import type { Player } from '@fantasy-draft/shared/league';
import { formatAdp } from '@/lib/player-status';
import * as React from 'react';
import { ordinal } from './roster-needs';
import type { AdpGap, DraftReview as Review, Grade } from './draft-review';
import './decision-hero.css';
import './roster-needs.css';

const points = (value: number): string => Math.round(value).toLocaleString('en-US');
const signed = (value: number): string => {
  const rounded = Math.round(value);
  return rounded > 0 ? `+${points(rounded)}` : rounded < 0 ? `−${points(-rounded)}` : '0';
};
const gradeTone = (grade: Grade): 'good' | 'bad' | undefined =>
  grade.startsWith('A') ? 'good' : grade === 'D' || grade === 'F' ? 'bad' : undefined;

function GapTable({ title, rows, reach }: { readonly title: string; readonly rows: readonly AdpGap<Player>[]; readonly reach?: boolean }): React.ReactElement {
  return (
    <section className="review-block" aria-label={title}>
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="roster-empty">None by 10 or more picks.</p> : (
        <table className="roster-table">
          <thead><tr><th scope="col">Pick</th><th scope="col">Player</th><th scope="col">ADP</th><th scope="col">vs ADP</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.pickNumber}>
                <th scope="row">{row.label}</th>
                <td><span className="position-text" data-position={row.player.position}>{row.player.position}</span> {row.player.name}</td>
                <td>{formatAdp(row.adp)}</td>
                <td>{reach ? <span className="review-reach">Reach</span> : null} {Math.abs(Math.round(row.gap))} {reach ? 'early' : 'late'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Notes({ title, notes }: { readonly title: string; readonly notes: readonly string[] }): React.ReactElement | null {
  if (notes.length === 0) return null;
  return (
    <section className="review-block" aria-label={title}>
      <h3>{title}</h3>
      <ul className="review-notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>
    </section>
  );
}

// The production build drops the switch and all four chart imports.
const options = import.meta.env.DEV ? {
  a: React.lazy(() => import('./review-viz/Landscape')),
  b: React.lazy(() => import('./review-viz/Story')),
  c: React.lazy(() => import('./review-viz/Skyline')),
  d: React.lazy(() => import('./review-viz/Compact')),
} : null;

/** The post-draft report card: grade and rank, each starter group, ADP steals and reaches, takeaways and the league. */
export function DraftReview({ review }: { readonly review: Review<Player> }): React.ReactElement {
  const key = options && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('reviewViz');
  const Chart = options && (key === 'a' || key === 'b' || key === 'c' || key === 'd') ? options[key] : null;
  return (
    <div className="review">
      <section className="call" aria-labelledby="review-title">
        <div className="call-main review-hero">
          <b className="review-grade" aria-label={`Grade ${review.grade}`}>{review.grade}</b>
          <div>
            <h2 id="review-title">Your draft, ranked {ordinal(review.rank)} of {review.teamCount}</h2>
            <p className="call-context">
              {points(review.points)} projected starter points, {signed(review.vsMedian)} vs the league median.
            </p>
          </div>
        </div>
        {Chart ? (
          <React.Suspense fallback={<p role="status">Loading charts…</p>}>
            <Chart review={review} />
          </React.Suspense>
        ) : <PositionTable review={review} />}
      </section>

      {Chart && key !== 'd' && key !== 'c' ? <PositionTable review={review} /> : null}
      <div className="review-grid">
        {key !== 'd' && <>
          <GapTable title="Best value" rows={review.steals} />
          <GapTable title="Reaches" rows={review.reaches} reach />
        </>}
        <Notes title="Went well" notes={review.wentWell} />
        <Notes title="Could improve" notes={review.couldImprove} />
        {review.waiverTargets.length > 0 ? (
          <section className="review-block" aria-label="Waiver targets">
            <h3>Waiver targets</h3>
            <table className="roster-table">
              <thead><tr><th scope="col">Player</th><th scope="col">Projected</th></tr></thead>
              <tbody>
                {review.waiverTargets.map((player) => (
                  <tr key={player.id}>
                    <td><span className="position-text" data-position={player.position}>{player.position}</span> {player.name}</td>
                    <td>{points(player.projectedPoints)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}
        <section className="review-block" aria-label="League">
          <h3>League</h3>
          <table className="roster-table">
            <thead><tr><th scope="col">Team</th><th scope="col">Rank</th><th scope="col">Points</th><th scope="col">vs median</th></tr></thead>
            <tbody>
              {review.league.map((team) => (
                <tr key={team.teamIndex} data-mine={team.isMine || undefined}>
                  <th scope="row">{team.name}</th>
                  <td>{ordinal(team.rank)}</td>
                  <td>{points(team.points)}</td>
                  <td>{signed(team.vsMedian)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
      <p className="roster-empty">Points are season projections for each team’s best lineup.</p>
    </div>
  );
}

function PositionTable({ review }: { readonly review: Review<Player> }): React.ReactElement {
  return (
    <table className="roster-table" aria-label="By position">
      <thead><tr><th scope="col">Starters</th><th scope="col">Points</th><th scope="col">Rank</th><th scope="col">vs median</th><th scope="col">Grade</th></tr></thead>
      <tbody>
        {review.groups.map((group) => (
          <tr key={group.group}>
            <th scope="row">{group.group === 'FLEX' ? 'FLEX' : <span className="position-text" data-position={group.group}>{group.group}</span>}</th>
            <td>{points(group.points)}</td>
            <td>{ordinal(group.rank)}</td>
            <td>{signed(group.vsMedian)}</td>
            <td className="review-group-grade" data-tone={gradeTone(group.grade)}>{group.grade}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

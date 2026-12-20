import type { ReactElement } from 'react';
import type { DraftReview, GroupReview, LeagueRow } from '../draft-review';
import './charts.css';

export interface Props { readonly review: DraftReview }
export const number = (n: number): string => Math.round(n).toLocaleString('en-US');
export const delta = (n: number): string => (Math.round(n) > 0 ? '+' : '') + number(n).replace('-', '−');
export const soft = 'var(--color-muted-foreground)';
export const ink = 'var(--color-foreground)';
export const accent = 'var(--color-primary)';
export const line = 'var(--color-border)';
export const lilac = 'var(--tier-1)';
export const good = 'var(--color-success)';
export const positionColor = (group: string): string => group === 'FLEX' ? 'var(--color-position-def)' : 'var(--color-position-' + group.toLowerCase() + ')';
export const score = (g: GroupReview, team: LeagueRow): number => g.teamPoints[team.teamIndex] ?? 0;

// Fraction of opponents beaten, splitting ties. A flat position has no variation to plot.
export function strength(g: GroupReview, team: LeagueRow): number {
  const value = score(g, team);
  const beaten = g.teamPoints.reduce((sum, p) => sum + (p < value ? 1 : p === value ? 0.5 : 0), 0);
  return g.teamPoints.length < 2 ? 0.5 : (beaten - 0.5) / (g.teamPoints.length - 1);
}

export function Scores({ review }: Props): ReactElement {
  return <details className="viz-data">
    <summary>All teams by position</summary>
    <div className="roster-table-scroll">
      <table className="roster-table" aria-label="Projected points by starter group">
        <thead><tr><th>Team</th>{review.groups.map(g => <th key={g.group}>{g.group}</th>)}<th>Total</th></tr></thead>
        <tbody>
          {review.league.map(team => <tr key={team.teamIndex} data-mine={team.isMine || undefined}>
            <th scope="row">{team.name}</th>
            {review.groups.map(g => <td key={g.group}>{number(score(g, team))}</td>)}<td>{number(team.points)}</td>
          </tr>)}
          <tr><th scope="row">Median</th>{review.groups.map(g => <td key={g.group}>{number(g.points - g.vsMedian)}</td>)}<td>{number(review.points - review.vsMedian)}</td></tr>
        </tbody>
      </table>
    </div>
  </details>;
}

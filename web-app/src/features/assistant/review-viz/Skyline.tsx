import { useRef, useState, type ReactElement } from 'react';
import { usePrefersReducedMotion } from '@/components/motion';
import { ordinal } from '../roster-needs';
import { accent, delta, ink, line, number, positionColor, Scores, soft, strength, type Props } from './shared';
import './skyline.css';

const initial = 0.44;
const clamp = (n: number): number => Math.max(0.08, Math.min(1.25, n));

export default function Skyline({ review }: Props): ReactElement {
  const reduced = usePrefersReducedMotion();
  const [angle, setAngle] = useState(initial);
  const drag = useRef<{ x: number; angle: number } | null>(null);
  const a = reduced ? initial : angle;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const teams = review.league;
  const groups = review.groups.filter(g => new Set(g.teamPoints).size > 1);
  const nx = teams.length;
  const nz = groups.length;
  // Orthographic projection. Depth increases toward the viewer, so the far rows paint first.
  const project = (x: number, z: number, h = 0): [number, number] =>
    [x * 62 * cos - z * 78 * sin, (x * 62 * sin + z * 78 * cos) * 0.55 - h];
  const width = nx * 62 * cos + nz * 78 * sin;
  const height = project(nx, nz)[1];
  const tile = (x: number, z: number, w: number, d: number, h = 0): string =>
    [project(x, z, h), project(x + w, z, h), project(x + w, z + d, h), project(x, z + d, h)].join(' ');
  const hint = reduced ? 'Static view' : 'Drag horizontally or use the arrow keys to rotate';
  return <div className="viz viz-sky">
    <section>
      <h3>Roster skyline</h3>
      <p>Teams in projected order. Taller columns beat more opponents at that position. {hint}.</p>
      {!nz ? <p>All positions are tied.</p> :
        <svg role={reduced ? 'img' : 'slider'} aria-label="League strength by team and position" tabIndex={reduced ? undefined : 0}
          aria-valuetext={reduced ? undefined : String(Math.round(a * 180 / Math.PI)) + ' degrees'}
          aria-valuemin={reduced ? undefined : 5} aria-valuemax={reduced ? undefined : 72}
          aria-valuenow={reduced ? undefined : Math.round(a * 180 / Math.PI)}
          viewBox={[-nz * 78 * sin - 22, -106, width + 128, height + 164].join(' ')}
          style={{ height: 'clamp(230px, 38vw, 484px)', touchAction: reduced ? 'auto' : 'pan-y', cursor: reduced ? 'default' : 'ew-resize', userSelect: 'none' }}
          onKeyDown={event => {
            if (reduced) return;
            if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
              event.preventDefault();
              setAngle(clamp(a + (event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -0.1 : 0.1)));
            }
          }}
          onPointerDown={event => {
            if (reduced) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { x: event.clientX, angle: a };
          }}
          onPointerMove={event => {
            if (!reduced && drag.current) setAngle(clamp(drag.current.angle + (event.clientX - drag.current.x) / 320));
          }}
          onLostPointerCapture={() => { drag.current = null; }}>
          {teams.map((team, i) => {
            const [x, y] = project(i + 0.5, nz);
            return <g key={team.teamIndex}>
              <polygon points={tile(i, 0, 1, nz)} fill={team.isMine ? 'var(--color-primary-subtle)' : 'var(--color-surface-inset)'} stroke={team.isMine ? accent : line} />
              <text x={x} y={y + 31} textAnchor="middle" fontSize="17" fill={team.isMine ? accent : soft} fontWeight="700">{team.isMine ? 'You' : String(team.rank)}</text>
            </g>;
          })}
          {groups.map((g, j) => {
            const [x, y] = project(nx, j + 0.5);
            const color = positionColor(g.group);
            return <g key={g.group}>
              <text x={x + 22} y={y + 5} fontSize="16" fill={color} fontWeight="700">{g.group}</text>
              {teams.map((team, i) => {
                const h = 7 + 92 * strength(g, team);
                const left = i + 0.21;
                const back = j + 0.27;
                const right = i + 0.79;
                const front = j + 0.73;
                const face = (u: number, v: number): string =>
                  [project(u, v), project(right, front), project(right, front, h), project(u, v, h)].join(' ');
                return <g key={team.teamIndex} fill={team.isMine ? accent : color} stroke={team.isMine ? ink : 'var(--color-surface-inset)'} strokeWidth=".65">
                  <title>{team.name} · {g.group} · {number(g.teamPoints[team.teamIndex] ?? 0)} pts</title>
                  <polygon points={face(left, front)} />
                  <polygon points={face(right, back)} />
                  <polygon points={face(left, front)} fill="var(--color-surface-inset)" opacity={team.isMine ? 0.2 : 0.53} />
                  <polygon points={face(right, back)} fill="var(--color-surface-inset)" opacity={team.isMine ? 0.42 : 0.78} />
                  <polygon points={tile(left, back, 0.58, 0.46, h)} />
                </g>;
              })}
            </g>;
          })}
        </svg>}
    </section>
    <section>
      <h3>Your lineup</h3>
      <p>Cyan marks your team. Positions tied across the league are omitted from the skyline.</p>
      <table className="roster-table" aria-label="Your starters by league rank">
        <thead><tr><th>Slot</th><th>Rank</th><th>Points</th><th>vs median</th><th>Grade</th></tr></thead>
        <tbody>{review.groups.map(g => <tr key={g.group}>
          <th scope="row"><span className="position-text" data-position={g.group}>{g.group}</span></th>
          <td>{ordinal(g.rank)}</td><td>{number(g.points)}</td><td>{delta(g.vsMedian)}</td><td className="review-group-grade">{g.grade}</td>
        </tr>)}</tbody>
      </table>
      <Scores review={review} />
    </section>
  </div>;
}

import { useViewParam } from '@/lib/use-view-param';
import type { Player } from '@fantasy-draft/shared/league';
import { formatAdp } from '@/lib/player-status';
import { useIsPhone } from '@/hooks/useIsPhone';
import * as React from 'react';
import { byeWindow, ordinal } from './roster-needs';
import { ADP_GAP_THRESHOLD, type AdpGap, type DraftReview as Review, type Grade, type GroupReview, type LeagueRow, type PickReview, standingPoints, usesAdp } from './draft-review';
import './decision-hero.css';
import './roster-needs.css';
import './draft-review.css';

type Props = { readonly review: Review<Player> };
type Tone = 'good' | 'bad' | 'reach' | undefined;

const points = (value: number): string => Math.round(value).toLocaleString('en-US');
const signed = (value: number): string => {
  const rounded = Math.round(value);
  return rounded > 0 ? `+${points(rounded)}` : rounded < 0 ? `−${points(-rounded)}` : '0';
};
const signTone = (value: number): Tone => (Math.round(value) > 0 ? 'good' : Math.round(value) < 0 ? 'bad' : undefined);
const gradeTone = (grade: Grade): Tone => (grade.startsWith('A') ? 'good' : grade === 'D' || grade === 'F' ? 'bad' : undefined);
const gapTone = (gap: number): Tone => (gap >= ADP_GAP_THRESHOLD ? 'good' : gap <= -ADP_GAP_THRESHOLD ? 'reach' : undefined);
const gapText = (gap: number): string => {
  const picks = Math.abs(Math.round(gap));
  return picks === 0 ? 'at his ADP' : `${String(picks)} ${picks === 1 ? 'pick' : 'picks'} ${gap > 0 ? 'after' : 'before'} his ADP`;
};

function Position({ group }: { readonly group: string }): React.ReactElement {
  return group === 'FLEX' ? <span>FLEX</span> : <span className="position-text" data-position={group}>{group}</span>;
}

/**
 * Arrow keys, Home and End move focus among the container's `[data-roving]` items (one tab stop for the group) and
 * report the new index.
 */
function roving(event: React.KeyboardEvent<HTMLElement>, onMove: (index: number) => void): void {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-roving]')];
  const index = items.findIndex((item) => item === document.activeElement);
  const keys: Record<string, number> = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: items.length - 1 };
  const next = keys[event.key];
  if (index < 0 || next === undefined) return;
  event.preventDefault();
  const target = (next + items.length) % items.length;
  items[target]?.focus();
  onMove(target);
}

const TABS = [['overview', 'Overview'], ['picks', 'Picks'], ['league', 'League']] as const;
type Tab = typeof TABS[number][0];

/** The post-draft report card: an always-visible grade over three tabs to explore, Overview, Picks and League. */
export function DraftReview({ review }: Props): React.ReactElement {
  const [tab, setTab] = useViewParam<Tab>('review', 'overview', TABS.map(([id]) => id));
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
        <div className="rec-tabs review-tabs" role="tablist" aria-label="Draft review" onKeyDown={(event) => { roving(event, (index) => { setTab(TABS[index]?.[0] ?? 'overview'); }); }}>
          {TABS.map(([id, label]) => (
            <button
              key={id} id={`review-tab-${id}`} type="button" role="tab" data-roving
              aria-selected={tab === id} aria-controls={tab === id ? 'review-panel' : undefined} tabIndex={tab === id ? 0 : -1}
              onClick={() => { setTab(id); }}
            >{label}</button>
          ))}
        </div>
        <div id="review-panel" className="review-panel" role="tabpanel" aria-labelledby={`review-tab-${tab}`} tabIndex={0}>
          {tab === 'overview' ? <Overview review={review} /> : tab === 'picks' ? <Picks review={review} /> : <League review={review} />}
        </div>
      </section>
      <p className="roster-empty">Points are season projections for each team’s best lineup.</p>
    </div>
  );
}

// ── Overview ────────────────────────────────────────────────────────────────────────────────────────────────────────

function Overview({ review }: Props): React.ReactElement {
  const [open, setOpen] = React.useState<string | null>(null);
  const [byes, setByes] = React.useState(false);
  return (
    <>
      <h3>Position grades</h3>
      <p className="review-note">Each bar is a team, lowest to highest; yours is outlined. Select a position for its starters.</p>
      <div className="review-strips">
        <div className="review-strip review-head" aria-hidden="true"><span>Slot</span><span>Teams</span><span>vs median</span><span>Pts</span><span>Rank</span><span>Grade</span></div>
        {review.groups.map((group) => (
          <Strip key={group.group} group={group} review={review} open={open === group.group} onToggle={() => { setOpen(open === group.group ? null : group.group); }} />
        ))}
      </div>
      <button type="button" className="review-toggle" aria-expanded={byes} aria-controls="review-byes" onClick={() => { setByes(!byes); }}>
        Bye weeks
      </button>
      {byes ? <div id="review-byes"><Byes review={review} /></div> : null}
      <div className="review-grid">
        <Notes title="Went well" notes={review.wentWell} />
        <Notes title="Could improve" notes={review.couldImprove} />
        {review.waiverTargets.length > 0 ? (
          <section className="review-block" aria-label="Waiver targets">
            <h3>Waiver targets</h3>
            <ul className="review-list">
              {review.waiverTargets.map((player) => (
                <li key={player.id}><span className="review-name"><Position group={player.position} /> {player.name}</span><span>{points(player.projectedPoints)} pts</span></li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}

function Strip({ group, review, open, onToggle }: Props & { readonly group: GroupReview<Player>; readonly open: boolean; readonly onToggle: () => void }): React.ReactElement {
  if (group.rank === null || group.grade === null) {
    return (
      <div className="review-strip" data-flat="">
        <Position group={group.group} /><span>No projection</span>
      </div>
    );
  }
  const median = group.points - group.vsMedian;
  const bars = review.league.map((team) => ({ team, value: group.teamPoints[team.teamIndex] ?? 0 }))
    .sort((first, second) => first.value - second.value || first.team.teamIndex - second.team.teamIndex);
  const range = Math.max(1, ...bars.map(({ value }) => Math.abs(value - median)));
  const panel = `review-pos-${group.group}`;
  const rival = group.rival;
  return (
    <>
      {/* The whole row toggles. Bars only show tooltips on hover; the expansion lists every team's points for keyboard and screen readers. */}
      <button type="button" className="review-strip" data-open={open || undefined} aria-expanded={open} aria-controls={panel} onClick={onToggle}
        aria-label={`${group.group}: ${points(group.points)} points, ${ordinal(group.rank)}, grade ${group.grade}`}
      >
        <Position group={group.group} />
        <span className="review-bars" aria-hidden="true" data-position={group.group}>
          {bars.map(({ team, value }, index) => {
            const height = Math.max(team.isMine ? 10 : 6, 50 * Math.abs(value - median) / range);
            return (
              <span key={team.teamIndex} data-tip={`${team.name}: ${points(value)} points`} data-mine={team.isMine || undefined}
                style={{ '--tip-x': index / Math.max(1, bars.length - 1) } as React.CSSProperties}>
                <i style={{ top: `${String(value >= median ? 50 - height : 50)}%`, height: `${String(height)}%` }} />
              </span>
            );
          })}
        </span>
        <b data-tone={signTone(group.vsMedian)}>{signed(group.vsMedian)}</b>
        <span>{points(group.points)}</span>
        <span>{ordinal(group.rank)}</span>
        <b className="review-letter" data-tone={gradeTone(group.grade)}>{group.grade}</b>
      </button>
      {open ? (
        <div id={panel} className="review-expand">
          <p>
            <b>Your {group.group === 'FLEX' ? 'FLEX' : group.group} starters: </b>
            {group.starters.length === 0 ? 'none' : group.starters.map((player) => `${player.name} ${points(player.projectedPoints)}`).join(', ')}
          </p>
          {rival ? (
            <p>
              <b>Best other team: </b>{rival.name}, {points(rival.points)} points.{' '}
              {Math.round(group.points - rival.points) === 0 ? 'You are level.' : `You are ${signed(group.points - rival.points)}.`}
            </p>
          ) : null}
          <p className="review-note">
            <b>Every team: </b>{[...bars].reverse().map(({ team, value }) => `${team.name} ${points(value)}`).join(', ')}
          </p>
        </div>
      ) : null}
    </>
  );
}

function Byes({ review }: Props): React.ReactElement {
  const isPhone = useIsPhone();
  const range = byeWindow(review.starters);
  if (!range) return <p className="review-note">No known starter byes.</p>;
  const weeks = Array.from({ length: range.last - range.first + 1 }, (_, index) => range.first + index)
    // Empty weeks would push the last byes off a phone's screen.
    .filter((week) => !isPhone || review.starters.some((player) => player.byeWeek === week));
  const counts = weeks.map((week) => review.starters.filter((player) => player.byeWeek === week).length);
  const clashes = weeks.filter((_, index) => (counts[index] ?? 0) > 1);
  const clear = review.starters.every((player) => player.byeWeek > 0) ? 'No week has two starters on bye.' : 'No two known starter byes share a week.';
  return (
    <>
      <p className="review-note">
        {clashes.length > 0 ? `Two or more starters out in ${clashes.length > 1 ? 'weeks' : 'week'} ${clashes.join(', ')}.` : clear}
      </p>
      <div className="roster-table-scroll">
        <table className="review-byes" aria-label="Starters on bye by week">
          <thead><tr><th scope="col">Week</th>{weeks.map((week) => <th key={week} scope="col">{week}</th>)}</tr></thead>
          <tbody>
            {review.starters.map((player) => (
              <tr key={player.id}>
                <th scope="row"><Position group={player.position} /> {player.name}{player.byeWeek > 0 ? '' : ', bye unknown'}</th>
                {weeks.map((week) => (
                  <td key={week} data-out={player.byeWeek === week ? (clashes.includes(week) ? 'clash' : 'single') : undefined}>
                    {player.byeWeek === week ? <><span className="sr-only">On bye</span><span aria-hidden="true">×</span></> : null}
                  </td>
                ))}
              </tr>
            ))}
            <tr><th scope="row">Out</th>{weeks.map((week, index) => <td key={week} data-tone={clashes.includes(week) ? 'bad' : undefined}>{counts[index]}</td>)}</tr>
          </tbody>
        </table>
      </div>
    </>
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

// ── Picks ───────────────────────────────────────────────────────────────────────────────────────────────────────────

function Picks({ review }: Props): React.ReactElement {
  const [selected, setSelected] = React.useState<number | null>(review.picks[0]?.pickNumber ?? null);
  // The list the selection came from, if any: narrow layouts repeat the detail under that row so focus and detail stay together.
  const [from, setFrom] = React.useState<string | null>(null);
  const pick = review.picks.find((item) => item.pickNumber === selected) ?? null;
  const detail = pick ? <PickDetail pick={pick} /> : null;
  const fromTimeline = (pickNumber: number): void => { setSelected(pickNumber); setFrom(null); };
  // Opening a row's detail closes the one above it, shifting rows up: keep the focused row clear of the sticky header.
  React.useLayoutEffect(() => {
    if (document.activeElement?.classList.contains('review-row')) document.activeElement.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  const list = (title: string, rows: readonly (AdpGap<Player> | PickReview<Player>)[], note?: string): React.ReactElement => (
    <PickList title={title} note={note} rows={rows} selected={selected} inline={from === title ? detail : null}
      onSelect={(pickNumber) => { setSelected(pickNumber); setFrom(title); }} />
  );
  return (
    <div className="review-picks">
      <section className="review-tl-wrap" aria-labelledby="review-tl-title">
        <h3 id="review-tl-title">Picks against ADP</h3>
        <Timeline review={review} selected={selected} onSelect={fromTimeline} />
      </section>
      <aside className="review-detail" aria-label="Pick detail" aria-live="polite" data-inline={from !== null || undefined}>
        {detail ?? <p className="review-note">No picks yet.</p>}
      </aside>
      <div className="review-pick-lists">
        <div className="review-grid">
          {list('Best value', review.steals, 'None by 10 or more picks.')}
          {list('Reaches', review.reaches, 'None by 10 or more picks.')}
        </div>
        {list('All your picks', review.picks)}
      </div>
    </div>
  );
}

function Timeline({ review, selected, onSelect }: Props & { readonly selected: number | null; readonly onSelect: (pickNumber: number) => void }): React.ReactElement {
  const { limit, ticks, points: dots } = review.timeline;
  if (dots.length === 0) return <p className="review-note">None of your picks has an ADP to compare.</p>;
  const first = review.picks[0]?.pickNumber ?? 1;
  const last = review.picks.at(-1)?.pickNumber ?? first;
  const x = (pickNumber: number): number => 3 + 94 * (last === first ? 0.5 : (pickNumber - first) / (last - first));
  const y = (value: number): number => 50 - 50 * value / limit;
  const byPick = new Map(review.gaps.map((gap) => [gap.pickNumber, gap]));
  const color = (gap: number): string => {
    const tone = gapTone(gap);
    return tone === 'good' ? 'var(--color-success)' : tone === 'reach' ? 'var(--tier-1)' : 'var(--color-muted-foreground)';
  };
  const focusable = dots.some((dot) => dot.pickNumber === selected) ? selected : dots[0]?.pickNumber;
  return (
    <>
      <p className="review-note">
        Above the line means later than ADP. Hollow squares mark picks beyond ±{limit}.
      </p>
      <div className="review-tl" role="group" aria-label="Your picks by overall pick and distance from ADP"
        onKeyDown={(event) => { roving(event, (index) => { const dot = dots[index]; if (dot) onSelect(dot.pickNumber); }); }}>
        <svg aria-hidden="true">
          <rect x="0" width="100%" y={`${String(y(ADP_GAP_THRESHOLD))}%`} height={`${String(y(-ADP_GAP_THRESHOLD) - y(ADP_GAP_THRESHOLD))}%`} fill="var(--color-border)" opacity=".35" />
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1="0" x2="100%" y1={`${String(y(tick))}%`} y2={`${String(y(tick))}%`} stroke="var(--color-border)" strokeDasharray={tick === 0 ? undefined : '2 4'} />
              <text x="-6" y={`${String(y(tick))}%`} dy=".35em" textAnchor="end" fontSize="13" fill="var(--color-muted-foreground)">{signed(tick)}</text>
            </g>
          ))}
          {dots.map((dot) => (
            <line key={dot.pickNumber} x1={`${String(x(dot.pickNumber))}%`} x2={`${String(x(dot.pickNumber))}%`}
              y1="50%" y2={`${String(y(dot.value))}%`} stroke={color(dot.gap)} strokeWidth="2" />
          ))}
          <text x="0" y="100%" dy="1.4em" fontSize="13" fill="var(--color-muted-foreground)">Pick {first}</text>
          <text x="100%" y="100%" dy="1.4em" fontSize="13" textAnchor="end" fill="var(--color-muted-foreground)">Pick {last}</text>
        </svg>
        {dots.map((dot) => {
          const gap = byPick.get(dot.pickNumber);
          return (
            <button key={dot.pickNumber} type="button" className="review-dot" data-roving data-off={dot.offScale || undefined}
              aria-pressed={selected === dot.pickNumber} tabIndex={focusable === dot.pickNumber ? 0 : -1}
              aria-label={`${gap?.label ?? ''} ${gap?.player.name ?? ''}, ${gapText(dot.gap)}${dot.offScale ? ', off the scale' : ''}`}
              data-tip={`${gap?.label ?? ''} ${gap?.player.name ?? ''} ${signed(dot.gap)}`}
              style={{ left: `${String(x(dot.pickNumber))}%`, top: `${String(y(dot.value))}%`, color: color(dot.gap), '--tip-x': x(dot.pickNumber) / 100 } as React.CSSProperties}
              onClick={() => { onSelect(dot.pickNumber); }}
            />
          );
        })}
      </div>
    </>
  );
}

function PickList({ title, note, rows, selected, inline, onSelect }: {
  readonly title: string;
  readonly note?: string | undefined;
  readonly rows: readonly (AdpGap<Player> | PickReview<Player>)[];
  readonly selected: number | null;
  /** The pick detail to show under the selected row on narrow layouts (CSS hides it beside the sticky detail). */
  readonly inline: React.ReactNode;
  readonly onSelect: (pickNumber: number) => void;
}): React.ReactElement {
  return (
    <section className="review-block" aria-label={title}>
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="review-note">{note}</p> : (
        <ul className="review-rows">
          {rows.map((row) => (
            <li key={row.pickNumber}>
              <button type="button" className="review-row" aria-pressed={selected === row.pickNumber} onClick={() => { onSelect(row.pickNumber); }}>
                <span>{row.label}</span>
                <span className="review-name"><Position group={row.player.position} /> {row.player.name}</span>
                {row.gap === null ? <span>{'keeper' in row && row.keeper ? 'Keeper' : '—'}</span> : (
                  <>
                    <span>ADP {formatAdp(row.adp)}</span>
                    <b data-tone={gapTone(row.gap)}>{signed(row.gap)}</b>
                  </>
                )}
              </button>
              {inline !== null && selected === row.pickNumber ? <div className="review-detail review-detail-inline">{inline}</div> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PickDetail({ pick }: { readonly pick: PickReview<Player> }): React.ReactElement {
  const { player, alternative } = pick;
  const adp = pick.adp === null || pick.gap === null
    ? pick.keeper ? 'Kept before the draft, so not compared.' : !usesAdp(player.position) ? 'Not compared for kickers and defenses.' : 'No ADP.'
    : `${formatAdp(pick.adp)}, taken ${gapText(pick.gap)}.`;
  return (
    <>
      <h3 className="review-detail-name"><Position group={player.position} /> {player.name} <span className="review-note">{pick.keeper ? 'Keeper' : 'Pick'} {pick.label}</span></h3>
      <dl>
        <dt>ADP</dt><dd>{adp}</dd>
        <dt>Projected</dt><dd>{points(player.projectedPoints)} points</dd>
        <dt>Best player you passed</dt>
        <dd>
          {alternative ? (
            <>
              <b>{alternative.player.name}</b> ({alternative.player.position}), {points(alternative.edge)} more points over a fill-in starter.{' '}
              {alternative.label === null ? 'Nobody drafted him.' : `${alternative.teamName ?? 'Another team'} took him at ${alternative.label}.`}
            </>
          ) : pick.keeper || !usesAdp(player.position) ? 'Not compared.' : 'Nobody you missed was worth a full point more over a fill-in starter.'}
        </dd>
      </dl>
    </>
  );
}

// ── League ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function League({ review }: Props): React.ReactElement {
  const mine = review.league.find((team) => team.isMine);
  const [selected, setSelected] = React.useState<number | null>(review.league.find((team) => !team.isMine)?.teamIndex ?? null);
  const other = review.league.find((team) => team.teamIndex === selected && !team.isMine) ?? null;
  const span = Math.max(1, ...review.league.map((team) => Math.abs(team.vsMedian)));
  const totals = new Map(standingPoints(review.league).map((label, index) => [review.league[index]?.teamIndex, label]));
  const total = (team: LeagueRow<Player>): string => totals.get(team.teamIndex) ?? points(team.points);
  return (
    <>
      <div className="review-league">
        <section className="review-standings" aria-labelledby="review-standings">
          <h3 id="review-standings">Projected standings</h3>
          <p className="review-note">Each team against the league median of {points(review.points - review.vsMedian)} starter points. Select a team to compare.</p>
          <ul className="review-rows">
            {review.league.map((team) => {
              const width = 50 * Math.abs(team.vsMedian) / span;
              return (
                <li key={team.teamIndex}>
                  <button type="button" className="review-row review-standing" data-mine={team.isMine || undefined}
                    aria-pressed={team.isMine ? undefined : selected === team.teamIndex} disabled={team.isMine}
                    onClick={() => { setSelected(team.teamIndex); }}>
                    <span>{ordinal(team.rank)}</span>
                    <span className="review-name">{team.name}</span>
                    <span className="review-standing-bar" aria-hidden="true">
                      <i style={{ left: `${String(team.vsMedian < 0 ? 50 - width : 50)}%`, width: `${String(width)}%` }} />
                    </span>
                    <span>{signed(team.vsMedian)}</span>
                    <span>{total(team)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="review-detail" aria-label="Team comparison" aria-live="polite">
          {mine && other ? <Compare mine={mine} other={other} total={total} /> : <p className="review-note">Select a team to compare.</p>}
        </section>
      </div>
      <h3>All teams by position</h3>
      <div className="roster-table-scroll">
        <table className="roster-table" aria-label="Projected starter points by team and position">
          <thead><tr><th scope="col">Team</th>{review.groups.map((group) => <th key={group.group} scope="col">{group.group}</th>)}<th scope="col">Total</th></tr></thead>
          <tbody>
            {review.league.map((team) => (
              <tr key={team.teamIndex} data-mine={team.isMine || undefined}>
                <th scope="row">{team.name}</th>
                {review.groups.map((group) => (
                  <td key={group.group}>
                    {group.rank === null ? <><span className="sr-only">No projection</span><span aria-hidden="true">—</span></> : points(group.teamPoints[team.teamIndex] ?? 0)}
                  </td>
                ))}
                <td>{total(team)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Compare({ mine, other, total }: {
  readonly mine: LeagueRow<Player>;
  readonly other: LeagueRow<Player>;
  readonly total: (team: LeagueRow<Player>) => string;
}): React.ReactElement {
  const cell = (row: LeagueRow<Player>, key: string): string => {
    const player = row.slots.find((slot) => slot.key === key)?.player;
    return player ? `${player.name}, ${points(player.projectedPoints)}` : 'Empty';
  };
  return (
    <>
      <h3>You vs {other.name}</h3>
      <table className="roster-table review-compare" aria-label={`Your starters and ${other.name}’s, by position`}>
        <thead><tr><th scope="col">Slot</th><th scope="col">You</th><th scope="col">{other.name}</th></tr></thead>
        <tbody>
          {mine.slots.map((slot) => (
            <tr key={slot.key}>
              <th scope="row"><Position group={slot.group} /></th>
              <td>{cell(mine, slot.key)}</td>
              <td>{cell(other, slot.key)}</td>
            </tr>
          ))}
          <tr><th scope="row">Total</th><td>{total(mine)}</td><td>{total(other)}</td></tr>
        </tbody>
      </table>
    </>
  );
}

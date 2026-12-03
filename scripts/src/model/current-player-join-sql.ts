/**
 * SQL for the current-player join. FantasyPros tables carry no Sleeper ID, so they join Sleeper rows
 * by normalized name, position and team under the shared matching rules: a clamped name (ending in
 * `…`, see `isClampedName`) never keys a join, and a key that two players share resolves to neither.
 * Contracts carry the Sleeper player ID and join on it alone.
 */

/** The normalized join key for a name column, or null for a clamped name so it never matches. */
export const normalizeNameSql = (column: string): string =>
  `case when ends_with(${column}, '…') then null else regexp_replace(lower(${column}), '[^a-z0-9]', '', 'g') end`;

const NAME_KEY = 'normalized_name, position, team';

/** Rows of `table` whose name key exactly one row carries. */
const uniqueByNameKey = (table: string): string =>
  `select * from ${table} where normalized_name is not null qualify count(*) over (partition by ${NAME_KEY}) = 1`;

export function currentPlayerJoinSql(tables: {
  readonly sleeper: string;
  readonly rankings: string;
  readonly adp: string;
  readonly projections: string;
  readonly news: string;
  readonly contracts: string;
  readonly teamEnvironment: string;
}): string {
  const nameJoin = (alias: string) => `s.name_key_players = 1
          and s.normalized_name = ${alias}.normalized_name
          and s.position = ${alias}.position
          and s.team = ${alias}.team`;
  return `with sleeper as (
          select *, count(*) over (partition by ${NAME_KEY}) as name_key_players
          from ${tables.sleeper}
        ),
        rankings as (${uniqueByNameKey(tables.rankings)}),
        adp as (${uniqueByNameKey(tables.adp)}),
        projections as (${uniqueByNameKey(tables.projections)}),
        -- One player can have several news items, so the latest one stands for the player. A key whose
        -- items name different FantasyPros IDs is shared by different players and resolves to neither;
        -- items without an ID count as one unidentified player.
        news as (
          select * from (
            select *, coalesce(fantasy_pros_id, '') as news_player_id from ${tables.news}
            where normalized_name is not null
          )
          qualify min(news_player_id) over (partition by ${NAME_KEY}) = max(news_player_id) over (partition by ${NAME_KEY})
            and row_number() over (partition by ${NAME_KEY} order by updated_at desc nulls last) = 1
        )
        select
          s.sleeper_player_id,
          coalesce(s.player_name, r.player_name, p.player_name) as player_name,
          coalesce(s.position, r.position, p.position) as position,
          coalesce(s.team, r.team, p.team) as team,
          s.sleeper_adp,
          a.consensus_adp,
          s.age,
          s.years_experience,
          s.status,
          r.ecr_rank,
          r.positional_rank,
          r.best_rank,
          r.worst_rank,
          r.avg_rank,
          p.projected_points,
          p.floor_points,
          p.ceiling_points,
          n.news_status,
          n.headline,
          c.contract_end_year,
          coalesce(c.is_contract_year, false) as is_contract_year,
          te.offense_score,
          te.pass_volume,
          te.rush_volume,
          te.points_rank,
          te.pass_attempts_rank,
          te.rush_attempts_rank,
          te.coaching_stability,
          case
            when s.years_experience is null then 'source_gap'
            when s.years_experience = 0 then 'rookie'
            when s.years_experience <= 2 then 'limited_experience'
            else null
          end as missing_history_reason
        from sleeper s
        left join rankings r
          on ${nameJoin('r')}
        left join adp a
          on ${nameJoin('a')}
        left join projections p
          on ${nameJoin('p')}
        left join news n
          on ${nameJoin('n')}
        left join (
          select * from ${tables.contracts}
          where sleeper_player_id is not null
          qualify row_number() over (partition by sleeper_player_id order by contract_end_year desc) = 1
        ) c
          on s.sleeper_player_id = c.sleeper_player_id
        left join ${tables.teamEnvironment} te
          on s.team = te.team`;
}

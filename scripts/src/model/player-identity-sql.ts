/**
 * One DynastyProcess identity row for each nflverse player-season. The identity table is deduplicated per
 * coalesce(sleeper_id, gsis_id, fantasypros_id) and position, so a gsis_id can keep several rows when they differ in
 * Sleeper ID or position. Joined on gsis_id alone, each extra row would duplicate the player-season and double every
 * trailing workload sum built from it.
 *
 * Rule, in order: a row with a Sleeper ID ('NA' is the source's missing value), then a row whose position matches the
 * player-season, then the lowest Sleeper ID and FantasyPros ID, so the choice never depends on scan order.
 * `player_season` carries the season the identity was resolved for; the identity's own `season` is unchanged.
 */
export function playerSeasonIdentitySql(playerSeasons: string, identities: string): string {
  return `
    select player_seasons.season as player_season, identities.*
    from ${playerSeasons} player_seasons
    join ${identities} identities on identities.gsis_id = player_seasons.gsis_id
    qualify row_number() over (
      partition by player_seasons.season, player_seasons.gsis_id
      order by
        coalesce(identities.sleeper_player_id, 'NA') = 'NA',
        identities.position is distinct from player_seasons.position,
        identities.sleeper_player_id nulls last,
        identities.fantasypros_id nulls last
    ) = 1`;
}

/**
 * At most one DynastyProcess pre-draft ranking for each nflverse player-season and position. A ranking matches on the
 * player's GSIS ID or on the Sleeper ID of the identity resolved above; two FantasyPros IDs can map to the same
 * GSIS or Sleeper ID, and each extra match would duplicate the training row and double its target.
 *
 * Rule: the best (lowest) ECR, then the lowest FantasyPros ID, so the choice never depends on scan order. That
 * tie-break only picks among aliases of one player: matches that agree on a Sleeper ID, or where one side has none
 * ('NA' is the source's missing value and matches nothing). Matches that carry two different real Sleeper IDs are two
 * players sharing a GSIS ID, and picking the better ECR would attach one player's ranking to the other, so the query
 * fails naming every conflicting identity instead. The `player_*` columns key the match to its player-season.
 */
export function playerSeasonRankingSql(playerSeasons: string, identities: string, rankings: string): string {
  const match = 'partition by player_season, player_gsis_id, player_position';
  const realSleeperId = "nullif(sleeper_player_id, 'NA')";
  // Every distinct real Sleeper ID among the matches with its lowest FantasyPros ID, sorted so the message is stable.
  // string_agg, not list(): DuckDB 1.5.3 fails internally on a windowed list() once this query is joined.
  const conflictingIds = `string_agg(_sleeper_entry, ', ') over (${match} order by _sleeper_entry
    rows between unbounded preceding and unbounded following)`;
  return `
    select * exclude (_min_sleeper_id, _max_sleeper_id, _conflicting_ids, _sleeper_entry, _match_rank)
    from (
      select
        *,
        min(${realSleeperId}) over (${match}) as _min_sleeper_id,
        max(${realSleeperId}) over (${match}) as _max_sleeper_id,
        ${conflictingIds} as _conflicting_ids,
        row_number() over (
          ${match}
          order by predraft_ecr asc nulls last, fantasypros_id nulls last
        ) as _match_rank
      from (
        select
          player_seasons.season as player_season,
          player_seasons.gsis_id as player_gsis_id,
          player_seasons.position as player_position,
          rankings.*,
          case when row_number() over (
            partition by player_seasons.season, player_seasons.gsis_id, player_seasons.position,
              nullif(rankings.sleeper_player_id, 'NA')
            order by rankings.fantasypros_id nulls last
          ) = 1 then nullif(rankings.sleeper_player_id, 'NA') || ' (FantasyPros ' || rankings.fantasypros_id || ')'
          end as _sleeper_entry
        from ${playerSeasons} player_seasons
        left join (${playerSeasonIdentitySql(playerSeasons, identities)}) ids
          on ids.gsis_id = player_seasons.gsis_id
          and ids.player_season = player_seasons.season
        join ${rankings} rankings
          on (
            player_seasons.gsis_id = rankings.gsis_id
            or (coalesce(ids.sleeper_player_id, 'NA') <> 'NA' and ids.sleeper_player_id = rankings.sleeper_player_id)
          )
          and player_seasons.season = rankings.season
          and player_seasons.position = rankings.position
      )
    )
    where case
      when _min_sleeper_id <> _max_sleeper_id then error(
        'Conflicting DynastyProcess rankings for GSIS ID ' || player_gsis_id || ' in ' || player_season::varchar ||
        ' (' || player_position || '): Sleeper IDs ' || regexp_replace(_conflicting_ids, ', ([^,]+)$', ' and \\1') ||
        ' are different players'
      )
      else _match_rank = 1
    end`;
}

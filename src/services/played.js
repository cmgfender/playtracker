// One definition for lists, counts and suggestions. A playthrough is an explicit
// memory even if neither date nor duration is known. Never invent either value.
// Use with games g and entries e, excluding evidence from ignored copies.
export const GAME_HISTORY = `(g.status IN ('beaten', 'completed', 'playing', 'dropped')
  OR g.started_on IS NOT NULL OR g.beaten_on IS NOT NULL OR g.completed_on IS NOT NULL OR g.dropped_on IS NOT NULL)`;
export const ENTRY_HISTORY = `(e.excluded = 0 AND (e.playtime_min > 0 OR COALESCE(e.last_played_at, 0) > 0
  OR COALESCE(e.last_session_at, 0) > 0 OR COALESCE(e.first_played_at, 0) > 0
  OR COALESCE(json_extract(e.hist, '$.first_played_at'), 0) > 0
  OR (e.account_id IS NULL AND e.ext_id GLOB 'playthrough:*')
  OR EXISTS (SELECT 1 FROM achievements earned WHERE earned.entry_id = e.id AND earned.unlocked = 1)))`;

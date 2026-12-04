# Game of Skate

## Scope

The dashboard Game of Skate flow supports an in-person game between two skaters and a third user acting as judge. The judge records each attempt, assigns any letters, and publishes the official result. Players can rate only the judge.

## Game flow

1. A signed-in skater with a complete profile and fresh shared location challenges a different nearby skater from the main Game of Skate page. The challenger and opponent must be within 100 meters.
2. The opponent accepts or declines the challenge. Accepting moves the game to the judge queue.
3. Any other active user with a complete profile and fresh shared location can volunteer to judge. The volunteer, challenger, and opponent must all be within 100 meters of one another. The first volunteer to claim the game is assigned as judge.
4. Both players approve or reject the proposed judge. If either rejects, the judge is unassigned and the game returns to the queue. Once both approve, the game starts.
5. Only the assigned judge can record trick attempts, landed/missed results, optional letters, and notes.
6. Once a player receives all five letters, the game awaits the judge's report. The judge may also end a game early by publishing a report after at least one recorded turn.
7. The judge selects the winner and provides the official report. Only then does the result count toward the Game of Skate leaderboard.
8. Each of the two players may submit one 1-to-5 rating of the judge, optionally with a comment. Players do not rate one another.

Challenge responses, judge offers, judge approvals, and the ready-to-play state are handled inline on the main Game of Skate page. Nearby eligible users receive an in-app notification when a game enters the judge queue. The queue is available only to signed-in eligible users while their map visibility and location freshness requirements are met, and refreshes automatically while the page is open.

## Persistence and ranking

- `SkateGame` stores the players, judge, both player approvals for the proposed judge, optional legacy spot, acceptance state, letters, winner/loser, report, and lifecycle timestamps. New games use the challenger's shared location as their meeting reference and do not persist its coordinates in the game.
- `SkateGameTurn` stores each attempt and judge decision.
- `SkateGameCheckIn` is retained in the schema for the earlier check-in flow; the current judge-claim flow validates fresh shared locations directly and does not create check-in records.
- `SkateGameRating` stores a player's rating of the assigned judge; the game API exposes the judge's aggregate score, not another player's rating comment.
- The dashboard leaderboard's Game of Skate tab orders completed, judge-reported games by wins, then fewer losses, then existing challenge points. Cancelled and unreported games are excluded.

## Current safeguards and limits

- The server verifies that only game participants or the assigned judge can view a game, only the invited opponent can accept, only the assigned judge can record turns or report, and only players can rate the judge.
- The judge must be a third, active user with a complete profile. The server checks fresh shared locations and enforces the 100-meter distance between every pair of participants when listing and claiming a game.
- Candidate search and judge-queue matching require map visibility (`showOnMap`) and filter by distance server-side. Other users' coordinates are never sent to the client.
- A user may create at most three simultaneously open games as challenger.
- Trick names are limited to 80 characters; judge notes to 500; reports to 3,000; rating comments to 500.
- GPS proximity is a convenience check, not proof against spoofed device locations.

## Migration

The additive Prisma migrations include `20261016_z_add_skate_games`, `20261016_zz_make_skate_game_spot_optional`, `20261110_validate_skate_game_proximity`, and `20261203_add_skate_game_judge_approval`. Apply pending migrations with `npx prisma migrate deploy` against the intended database, then regenerate Prisma Client if needed.

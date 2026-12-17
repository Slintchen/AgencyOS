# Victorian Study Cutscene — Official Tactical Event-Chain Example

**English** | [简体中文](README.zh-CN.md)

This official example demonstrates a full RPG-style multi-room tactical event chain using `tables.tactical-events-v1`, `tables.tactical-v1`, and `tables.pack-pawns-v1` (AgencyOS-64px pawns).

## Scenario Overview

Four connected scenes model an investigation inside a Victorian manor:

1. `scene-corridor` — Second-floor corridor with a grand study door (`portal`) at `(7, 1)`.
2. `scene-study` — Victorian study before the crime, with the suspect and study owner standing inside and a hidden escape door at `(15, 6)`.
3. `scene-study-aftermath` — Identical study after the crime, with the downed victim and blood pool already on the floor.
4. `scene-escape` — Stone secret passage behind the hidden door.

All characters use built-in **AgencyOS-64px** recipes (`pack1:agencyos-64px:...`), including the native downed sprite frame.

## Variables & Event Chain

Global variables:

- `case_happened` (`boolean`, initial `false`) — automatically set to `true` by `evt-case-timeout` once tactical round reaches `21` (`round > 20`).
- `event_played` (`boolean`, initial `false`) — set to `true` after playback to guard against duplicate triggering.

Main cutscene event `evt-enter-study`:

- Trigger: `enter_scene` on `scene-study` (fires when a player token enters through the corridor door).
- `lockMovement: true`: locks non-host player movement until the cutscene completes.
- **Branch A (`case_happened == false`) — Witness the crime live**:
  1. Wait `320 ms` after entering the room.
  2. Suspect walks at `1x` speed to `(8, 6)` beside the victim (automatically waits for walk animation completion).
  3. Full-screen white fade-in/out flash (`weather` with `effect: "flash"`, `durationMs: 200`).
  4. Victim switches to downed state (`override: true`) and pixel blood pool props appear on the floor.
  5. Pause `550 ms`, then suspect sprints at `2x` speed (`speed: 2`) to the secret door `(15, 6)` and escapes via `portal`.
  6. Sets `case_happened = true` and `event_played = true`, then unlocks movement.
- **Branch B (`case_happened == true`) — Arrive after the crime**:
  1. Immediately transfers the player to `scene-study-aftermath` facing the downed victim.
  2. Pause `380 ms`, then plays the player's shock reaction: vertical hop + overhead `!` bubble (`emotion` with `icon: "!"`, `jump: true`).
  3. After landing (`500 ms`), the event drives the player at `2x` speed to `(8, 6)` beside the victim and faces the body.
  4. Clears the `!` bubble after `650 ms`, sets `event_played = true`, and unlocks movement.

## Running Against a Local Preview

Provision two ready-to-play demo tables (Round 19 and Round 21) on a local Generic Troupe (`dice-chat`) server:

```bash
AGENCY_URL=http://127.0.0.1:3001 \
AGENCY_GM_EMAIL=gm@example.local \
AGENCY_GM_PASSWORD=your-local-gm-password \
AGENCY_PLAYER_EMAIL=player@example.local \
AGENCY_PLAYER_PASSWORD=your-local-player-password \
node examples/tactical-events/victorian-study-cutscene/victorian-study-cutscene.mjs
```

You can also import `buildVictorianStudyScenes`, `buildVictorianStudyVariables`, and `buildVictorianStudyEvents` directly as reference payloads in tests or custom tooling.

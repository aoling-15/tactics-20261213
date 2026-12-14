# Cinderward Tactics: Every foe telegraphs its next shot — break its line, stun it, or take the hit you saw coming. 12 encounters, 4 districts, 4 wardens, 16 abilities, 9 foe types, 9 AI behaviours, 79 host deployments, 12 upgrades, 3 objective types, 6 status effects, 7 terrains, 960 campaign tiles

[![make.fun bounty](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/aoling-15/tactics-20261213/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/aoling-15/tactics-20261213/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)

A turn-based squad tactics game for the
[make.fun "best turn-based tactics game" bounty](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600).
Ash is swallowing the coast one lantern at a time — command four wardens
through twelve generated grid battles against the Ashen Host and relight
the shore. Every number above is counted from the data tables at runtime
(`counts()` in `game/src/main.js` reads `game/src/data.js`); nothing is
hand-typed into the HUD.

![Cinderward Tactics cover](screenshots/1-cover.jpg)
![Intent forecast in the Ashlord finale](screenshots/2-intent-forecast.jpg)

## The hook: intent forecast

The enemy AI is deterministic given the board, and one function —
`Sim.decideEnemy` — both **telegraphs** each foe's next action in the
intent forecast panel (NEXT acts first, dashed lines point at targets)
and **executes** it in the enemy phase. Shots, area blasts, marks, mends
and wards are all shown before they happen, with hit chance and damage.
Move, stun, suppress, challenge or break line of sight and the forecast
recomputes instantly. A plan preview scores your selected warden's best
shot, and the campaign route panel tracks all 12 encounters.

## Content

- **12 encounters = 4 districts × 3** (Ashen Shore → Ruined Causeway →
  Emberwood → Ashlord's Pyre). Maps are procedurally generated per
  campaign seed from each district's terrain weights, with guaranteed
  connected spawn/exit ground; foe compositions are designed and escalate
  (79 total host deployments, district HP/damage bonuses).
- **3 objective types:** eliminate the Host, hold the lantern line for a
  stated number of turns, or run any warden to the marked exit tile.
  Wiping the Host always wins too.
- **4 wardens × 4 abilities = 16 abilities**, each with cooldowns:
  Bram (Shield Bash stun, Bulwark shield, Challenge, Sweeping Arc),
  Sella (Piercing Shot, Mark Prey, Suppressing Fire, Arrow Volley),
  Odo (Fireball, Ignite, Ember Shield, Backdraft push),
  Wren (Kindle heal, Dawn Ward, Cleanse, Sanctuary).
- **6 status effects:** stun, burn (2/turn), mark (+2 taken), suppress
  (−25% to hit), shield (absorbs), challenge (pulls enemy aim) — combos
  multiply, e.g. mark into a fireball, challenge onto a shielded Bram.
- **9 foe types, 9 AI behaviours:** husk, spitter, wraith, slag hound
  (bite burns), ember cultist (marks your wardens), ash witch (mends and
  shields allies), slag brute (area slam), iron revenant (starts
  shielded, halberd suppresses), and the Ashlord (telegraphed pyre blast).
  All seek cover/high ground, focus the wounded and marked, keep ranged
  foes at distance, and avoid overwatch lanes.
- **7 terrain types:** ash plain, cinder pines (−25% cover), high ground
  (+10% aim), rubble (−15% cover), ember vents (burn occupants for 2),
  ruins (block sight), black water (blocks movement). Terrain move costs,
  Dijkstra movement, Bresenham line of sight, hit preview with expected
  damage, overwatch, turn-order strip.
- **12 draft upgrades** (8 squad-wide + 4 class signatures): pick 1 of 3
  after every victory; squad rests +30% HP, downed wardens return at 40%.
- **Codex (C key / 📖):** big-number blocks plus full class, foe, terrain,
  status, upgrade and route tables — all counted from the data.
- Counts strip on cover, battle, codex, draft and a fixed bottom bar.

## How to play

Open `game/index.html` in a desktop browser (or serve the folder with any
static server). No build step, no network requests, no external assets —
every sound is synthesized with WebAudio (sparse chimes, no sustained hum).

- **Your turn:** each warden has **2 AP**. Move, attack, use an ability,
  set overwatch, or wait — in any order. The screen auto-scrolls to the
  next control you need.
- **Move:** select a warden, click/tap a blue tile. Pines, high ground and
  rubble cost 2 movement.
- **Attack / abilities:** tap a foe with a ring, or arm an ability first.
  Hit chance, damage and expected value are always previewed before you
  confirm — cover, height and distance all count.
- **Read the forecast:** NEXT is the first foe to act. Later foes re-decide
  on the board earlier foes leave behind, so THEN rows are current intent.
- **Controls:** mouse / touch, or keyboard — `1–4` select, `Tab` next
  warden, `Q` cycle abilities, `O` overwatch, `E` end turn, `C` codex,
  `WASD`/arrows + `Enter` cursor, `P` pause, `M` mute, `H` help.

## Structure

Simulation and rendering are fully separated; input is an explicit action
layer shared by mouse, touch and keyboard.

| File | Job |
| --- | --- |
| `game/index.html` | Page shell: hook banner, turn strip, board, forecast/plan/route panels, counts bar, overlay |
| `game/styles.css` | HUD / cover / codex styling, mobile layout |
| `game/src/data.js` | Hook, terrain, 4 classes × 4 abilities, 9 foes, 4 districts, 12 encounters, 12 upgrades, 6 statuses (pure data) |
| `game/src/sim.js` | Seeded map generation, grid, Dijkstra movement, LOS, hit maths, abilities, statuses, objectives, enemy AI + exact intent forecast |
| `game/src/render.js` | Canvas battlefield: 7 terrains, exit marker, intent lines, status badges, FX |
| `game/src/input.js` | Pointer/keyboard → game actions mapping |
| `game/src/audio.js` | Synthesized SFX and sparse chime music (no assets, no hum) |
| `game/src/random.js` | Seeded RNG for reproducible battles |
| `game/src/main.js` | Cover-as-manual, counts strip, forecast/plan/route, codex, HUD, overlays, screenshot scenes, self-test |
| `main.ts` / `serve.ts` | make.fun entry point and local static server |
| `vendor/makefun-game.ts` | Kit library, unchanged |

`game/index.html?test=1` runs a scripted self-test (counts vs data, map
generation for all 12 encounters, forecast determinism, abilities,
objectives, full enemy phase) and reports PASS/FAIL in the DOM;
`?shot=1..4` stages the deterministic scenes used for `screenshots/`
(cover, Ashlord intent forecast, fireball, codex; `?shot=5` is the draft).

Balance was checked with a greedy bot playing full campaigns headlessly
against `sim.js`: it clears the 12-encounter campaign on 9 of seeds 1–11.

## License

MIT — see `LICENSE`.

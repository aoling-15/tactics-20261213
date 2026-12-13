# Cinderward Tactics

[![make.fun bounty](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/aoling-15/tactics-20261213/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/aoling-15/tactics-20261213/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)

A complete turn-based tactics game for the
[make.fun "best turn-based tactics game" bounty](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600).
Ash is swallowing the coast one lantern at a time — command four wardens
through three grid battles against the Ashen Host and relight the shore.

![Cinderward Tactics](screenshots/1-cover.jpg)

## How to play

Open `game/index.html` in a desktop browser (or serve the folder with any
static server). No build step, no network requests, no external assets —
every sound is synthesized with WebAudio.

- **Your turn:** each warden has **2 AP**. Move, attack, use an ability,
  set overwatch, or wait — in any order.
- **Move:** select a warden, click/tap a blue tile. Cinder pines and high
  ground cost 2 movement.
- **Attack:** click a foe with a red ring. Hit chance and damage are always
  previewed before you confirm — cover, height and distance all count.
- **Terrain matters:** pines give −25% cover, high ground gives +10% aim
  (shooting uphill −10%), ruins block sight, black water blocks movement.
  Hovering a foe shows every tile it threatens.
- **Abilities:** Bram's Shield Bash stuns, Sella's Piercing Shot ignores
  cover, Odo's Fireball blasts 3×3 (friendly fire!), Wren's Kindle heals.
  Bram and Sella can set overwatch.
- **Campaign:** three missions (Ashen Shore → Ruined Causeway → the
  Ashlord's Pyre), an upgrade draft after each victory, downed wardens
  returning at 40% HP. The enemy AI seeks cover and high ground, focus-fires
  the wounded, keeps its spitters at range, and the Ashlord blasts clusters.
- **Controls:** mouse / touch, or keyboard — `1–4` select, `Tab` next warden,
  `WASD`/arrows + `Enter` cursor, `Q` ability, `O` overwatch, `E` end turn,
  `P` pause, `M` mute, `H` help.

## Structure

Simulation and rendering are fully separated; input is an explicit action
layer shared by mouse, touch and keyboard.

| File | Job |
| --- | --- |
| `game/index.html` | Page shell: top bar, turn-order strip, board, HUD panel, overlay |
| `game/styles.css` | HUD / overlay styling, mobile layout |
| `game/src/data.js` | Terrain, warden classes, foes, missions, upgrades (pure data) |
| `game/src/sim.js` | Grid, Dijkstra movement, line of sight, hit maths, abilities, enemy AI |
| `game/src/render.js` | Canvas battlefield: terrain, range overlays, unit tokens, FX |
| `game/src/input.js` | Pointer/keyboard → game actions mapping |
| `game/src/audio.js` | Synthesized SFX and sparse chime music (no assets) |
| `game/src/random.js` | Seeded RNG for reproducible battles |
| `game/src/main.js` | HUD, overlays, animation queue, turn flow, screenshot scenes |
| `main.ts` / `serve.ts` | make.fun entry point and local static server |
| `vendor/makefun-game.ts` | Kit library, unchanged |

`game/index.html?test=1` runs a scripted self-test turn and reports PASS/FAIL
in the DOM; `?shot=1..4` stages the deterministic scenes used for
`screenshots/`.

## License

MIT — see `LICENSE`.

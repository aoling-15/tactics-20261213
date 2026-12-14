/* Cinderward Tactics v2 — simulation. Pure game logic: seeded map
   generation, grid, movement, line of sight, hit maths, 16 warden
   abilities, status effects, 3 objective types and enemy AI with an exact
   intent forecast (decideEnemy is shared by forecast and execution).
   No DOM, no canvas: every action mutates state and returns events. */
(function () {
  'use strict';
  var CW = (window.CW = window.CW || {});
  var W = CW.GRID_W, H = CW.GRID_H;

  function key(x, y) { return x + ',' + y; }
  function inBounds(x, y) { return x >= 0 && y >= 0 && x < W && y < H; }
  function manhattan(ax, ay, bx, by) { return Math.abs(ax - bx) + Math.abs(ay - by); }

  /* ---------------- campaign & mission setup ---------------- */

  function createCampaign(seed) {
    return {
      seed: seed || 1,
      missionIdx: 0,
      bonuses: CW.freshBonuses(),
      squadHp: {}, // classId -> hp carried between missions (null = full)
      stats: { shots: 0, hits: 0, kills: 0, turns: 0, heals: 0 }
    };
  }

  function perClass(bonuses, kind) {
    return (bonuses.perClass && bonuses.perClass[kind]) ||
      { maxHp: 0, dmg: 0, hit: 0, abilityPower: 0, healBonus: 0 };
  }
  function maxHpFor(campaign, classId) {
    return CW.CLASSES[classId].hp + campaign.bonuses.maxHp +
      perClass(campaign.bonuses, classId).maxHp;
  }
  function abilityPower(state, unit) {
    if (unit.side !== 'player') return 0;
    return state.campaign.bonuses.abilityPower +
      perClass(state.campaign.bonuses, unit.kind).abilityPower;
  }
  function healBonus(state, unit) {
    return unit.side === 'player'
      ? perClass(state.campaign.bonuses, unit.kind).healBonus : 0;
  }

  function makeUnit(id, side, kind, x, y, bonuses, carriedHp, district) {
    var base = side === 'player' ? CW.CLASSES[kind] : CW.FOES[kind];
    var maxHp = base.hp + (side === 'player'
      ? bonuses.maxHp + perClass(bonuses, kind).maxHp
      : (district ? district.hpBonus : 0));
    var hp = maxHp;
    if (side === 'player' && carriedHp != null) {
      hp = carriedHp <= 0 ? Math.ceil(maxHp * 0.4) : Math.min(maxHp, carriedHp);
    }
    var abilities = base.abilities || [];
    var cooldowns = {};
    abilities.forEach(function (ab) { cooldowns[ab.id] = 0; });
    if (side === 'enemy') { cooldowns.mend = 0; cooldowns.mark = 0; }
    return {
      id: id, side: side, kind: kind,
      name: base.name || base.title, title: base.title,
      glyph: base.glyph, icon: base.icon, color: base.color,
      x: x, y: y, hp: hp, maxHp: maxHp,
      move: base.move + (side === 'player' ? bonuses.move : 0),
      weapon: base.weapon, abilities: abilities,
      ability: abilities[0] || null, cooldowns: cooldowns,
      dmgBonus: side === 'enemy' && district ? district.dmgBonus : 0,
      status: { burn: 0, marked: 0, suppressed: 0, challenge: 0,
                challengeTarget: null,
                shield: side === 'player' ? bonuses.startShield
                                          : (base.startShield || 0) },
      canOverwatch: !!base.canOverwatch, ai: base.ai || null,
      ap: 2, overwatch: false, stunned: false, alive: true
    };
  }

  var SQUAD_SPOTS = [
    [[0, 1], [0, 3], [0, 5], [1, 6]],
    [[0, 2], [0, 4], [1, 5], [0, 6]],
    [[1, 1], [0, 3], [0, 4], [1, 6]]
  ];

  // Seeded procedural map from the district's terrain weights. Guarantees:
  // squad spawns and the exit tile are clear and connected by passable
  // ground, and the foe half of the field has room for the composition.
  function generateMap(rng, district, objective, squadSpots) {
    var weights = district.weights;
    var chars = Object.keys(weights).filter(function (c) { return weights[c] > 0; });
    var exit = objective === 'reach' ? { x: W - 1, y: 2 + rng.int(0, 3) } : null;
    for (var attempt = 0; attempt < 80; attempt++) {
      var grid = [];
      for (var y = 0; y < H; y++) {
        var row = [];
        for (var x = 0; x < W; x++) {
          var roll = rng.next(), ch = '.', acc = 0;
          for (var i = 0; i < chars.length; i++) {
            acc += weights[chars[i]];
            if (roll < acc) { ch = chars[i]; break; }
          }
          row.push(ch);
        }
        grid.push(row);
      }
      squadSpots.forEach(function (s) { grid[s[1]][s[0]] = '.'; });
      if (exit) grid[exit.y][exit.x] = '.';
      // flood fill passable ground from the first squad spot
      var seen = {}, stack = [{ x: squadSpots[0][0], y: squadSpots[0][1] }];
      seen[key(stack[0].x, stack[0].y)] = true;
      while (stack.length) {
        var cur = stack.pop();
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
          var nx = cur.x + d[0], ny = cur.y + d[1];
          if (!inBounds(nx, ny) || seen[key(nx, ny)]) return;
          if (CW.TERRAIN[grid[ny][nx]].blocked) return;
          seen[key(nx, ny)] = true;
          stack.push({ x: nx, y: ny });
        });
      }
      var squadOk = squadSpots.every(function (s) { return seen[key(s[0], s[1])]; });
      var exitOk = !exit || seen[key(exit.x, exit.y)];
      var foeRoom = 0;
      for (var fy = 0; fy < H; fy++) for (var fx = 6; fx < W; fx++) {
        if (seen[key(fx, fy)] && !(exit && fx === exit.x && fy === exit.y)) foeRoom++;
      }
      if (squadOk && exitOk && foeRoom >= 14) {
        return { map: grid.map(function (r) { return r.join(''); }), exit: exit };
      }
    }
    // deterministic fallback: open field with a pine/ridge spine
    var fallback = [];
    for (var yy = 0; yy < H; yy++) fallback.push('....T^....');
    return { map: fallback, exit: exit };
  }

  function startMission(campaign) {
    var encounter = CW.ENCOUNTERS[campaign.missionIdx];
    var district = CW.DISTRICTS[encounter.district];
    var rng = CW.makeRng(campaign.seed + campaign.missionIdx * 7919);
    var squadSpots = SQUAD_SPOTS[campaign.missionIdx % SQUAD_SPOTS.length];
    var generated = generateMap(rng, district, encounter.objective, squadSpots);
    var units = [];
    CW.SQUAD_ORDER.forEach(function (classId, i) {
      var spot = squadSpots[i];
      units.push(makeUnit('p' + i, 'player', classId, spot[0], spot[1],
        campaign.bonuses, campaign.squadHp[classId], district));
    });
    // foe spawn tiles: seeded pick from the connected right half, spaced out
    var probe = { map: generated.map, units: units };
    var candidates = [];
    for (var y = 0; y < H; y++) for (var x = 6; x < W; x++) {
      if (terrainAt(probe, x, y).blocked) continue;
      if (generated.exit && x === generated.exit.x && y === generated.exit.y) continue;
      candidates.push({ x: x, y: y });
    }
    candidates = rng.shuffle(candidates);
    var taken = [];
    encounter.foes.forEach(function (kind, i) {
      var spot = null;
      for (var pass = 0; pass < 3 && !spot; pass++) {
        for (var j = 0; j < candidates.length; j++) {
          var c = candidates[j];
          if (taken.some(function (t) { return t.x === c.x && t.y === c.y; })) continue;
          if (kind === 'ashlord' && c.x < 8 && pass < 2) continue;
          var spaced = taken.every(function (t) {
            return manhattan(t.x, t.y, c.x, c.y) >= (pass === 0 ? 2 : 1);
          });
          if (spaced) { spot = c; break; }
        }
      }
      if (!spot) spot = { x: 9, y: i % H };
      taken.push(spot);
      units.push(makeUnit('e' + i, 'enemy', kind, spot.x, spot.y,
        campaign.bonuses, null, district));
    });
    var state = {
      campaign: campaign, mission: encounter, district: district, rng: rng,
      map: generated.map, units: units,
      objective: { type: encounter.objective,
                   holdTurns: encounter.holdTurns || 0,
                   exit: generated.exit },
      turn: 1, phase: 'player', activeId: null,
      log: [], over: false, result: null
    };
    log(state, district.name + ' — ' + encounter.name + '. ' + encounter.intro, 'hl');
    log(state, 'Your move, Warden. The intent forecast shows every foe’s next shot.');
    return state;
  }

  function log(state, text, cls) {
    state.log.push({ text: text, cls: cls || '' });
    if (state.log.length > 80) state.log.splice(0, state.log.length - 80);
  }

  /* ---------------- grid queries ---------------- */

  function terrainAt(state, x, y) {
    if (!inBounds(x, y)) return CW.TERRAIN['#'];
    return CW.TERRAIN[state.map[y][x]] || CW.TERRAIN['.'];
  }
  function unitAt(state, x, y) {
    for (var i = 0; i < state.units.length; i++) {
      var u = state.units[i];
      if (u.alive && u.x === x && u.y === y) return u;
    }
    return null;
  }
  function byId(state, id) {
    for (var i = 0; i < state.units.length; i++) if (state.units[i].id === id) return state.units[i];
    return null;
  }
  function living(state, side) {
    return state.units.filter(function (u) { return u.alive && u.side === side; });
  }

  // Bresenham line; ruins between the endpoints block sight.
  function hasLoS(state, ax, ay, bx, by) {
    var dx = Math.abs(bx - ax), dy = Math.abs(by - ay);
    var sx = ax < bx ? 1 : -1, sy = ay < by ? 1 : -1;
    var err = dx - dy, x = ax, y = ay, guard = 0;
    while (guard++ < 64) {
      if (x === bx && y === by) return true;
      if (!(x === ax && y === ay) && terrainAt(state, x, y).blocksSight) return false;
      var e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
    }
    return true;
  }

  // Dijkstra over terrain costs; occupied tiles are impassable (own tile excluded).
  function reachable(state, unit) {
    var dist = {}, prev = {}, out = {};
    var startK = key(unit.x, unit.y);
    dist[startK] = 0;
    var frontier = [{ x: unit.x, y: unit.y, c: 0 }];
    while (frontier.length) {
      var bi = 0;
      for (var i = 1; i < frontier.length; i++) if (frontier[i].c < frontier[bi].c) bi = i;
      var cur = frontier.splice(bi, 1)[0];
      var ck = key(cur.x, cur.y);
      if (cur.c > dist[ck]) continue;
      var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (var d = 0; d < 4; d++) {
        var nx = cur.x + dirs[d][0], ny = cur.y + dirs[d][1];
        if (!inBounds(nx, ny)) continue;
        var t = terrainAt(state, nx, ny);
        if (t.blocked) continue;
        var occ = unitAt(state, nx, ny);
        if (occ && occ.id !== unit.id) continue;
        var nc = cur.c + t.moveCost;
        if (nc > unit.move) continue;
        var nk = key(nx, ny);
        if (dist[nk] == null || nc < dist[nk]) {
          dist[nk] = nc; prev[nk] = ck;
          frontier.push({ x: nx, y: ny, c: nc });
        }
      }
    }
    Object.keys(dist).forEach(function (k) {
      if (k === startK) return;
      var parts = k.split(','), x = +parts[0], y = +parts[1];
      var path = [], ck2 = k;
      while (ck2 && ck2 !== startK) {
        var p = ck2.split(',');
        path.unshift({ x: +p[0], y: +p[1] });
        ck2 = prev[ck2];
      }
      out[k] = { x: x, y: y, cost: dist[k], path: path };
    });
    return out;
  }

  /* ---------------- combat maths ---------------- */

  // opts: {ignoreCover, overwatch, fromX, fromY} — from* lets the AI and the
  // preview ask "what if I stood there?" without moving the unit.
  function hitChance(state, attacker, defender, opts) {
    opts = opts || {};
    var ax = opts.fromX != null ? opts.fromX : attacker.x;
    var ay = opts.fromY != null ? opts.fromY : attacker.y;
    var chance = attacker.weapon.hit;
    if (attacker.side === 'player') {
      chance += state.campaign.bonuses.hit +
        perClass(state.campaign.bonuses, attacker.kind).hit;
    }
    if (attacker.status && attacker.status.suppressed > 0) chance -= 25;
    var hAtt = terrainAt(state, ax, ay).height;
    var hDef = terrainAt(state, defender.x, defender.y).height;
    if (hAtt > hDef) chance += 10;
    if (hDef > hAtt) chance -= 10;
    if (!opts.ignoreCover) chance -= terrainAt(state, defender.x, defender.y).cover;
    var d = manhattan(ax, ay, defender.x, defender.y);
    if (d > 4) chance -= (d - 4) * 4; // long shots get hard
    if (defender.side === 'player') chance -= state.campaign.bonuses.ward;
    if (opts.overwatch) chance -= 10;
    return Math.max(5, Math.min(95, chance));
  }

  function damageRange(state, attacker, bonus) {
    var extra = (bonus || 0) + (attacker.dmgBonus || 0);
    if (attacker.side === 'player') {
      extra += state.campaign.bonuses.dmg +
        perClass(state.campaign.bonuses, attacker.kind).dmg;
    }
    return [Math.max(0, attacker.weapon.dmg[0] + extra),
            Math.max(0, attacker.weapon.dmg[1] + extra)];
  }

  function inWeaponRange(attacker, x, y, rangeOverride) {
    var r = rangeOverride || attacker.weapon.range;
    var d = manhattan(attacker.x, attacker.y, x, y);
    return d >= r[0] && d <= r[1];
  }
  function canShoot(state, attacker, defender, rangeOverride) {
    return defender.alive &&
      inWeaponRange(attacker, defender.x, defender.y, rangeOverride) &&
      hasLoS(state, attacker.x, attacker.y, defender.x, defender.y);
  }

  // Mark adds +2 to every damage instance (not burn ticks); shield absorbs
  // before HP. opts: {ignoreMark, ignoreShield}.
  function applyDamage(state, target, dmg, events, sourceName, opts) {
    opts = opts || {};
    if (!opts.ignoreMark && target.status && target.status.marked > 0) dmg += 2;
    if (!opts.ignoreShield && target.status && target.status.shield > 0 && dmg > 0) {
      var absorbed = Math.min(target.status.shield, dmg);
      target.status.shield -= absorbed;
      dmg -= absorbed;
      events.push({ type: 'shieldHit', unit: target, amount: absorbed });
      log(state, '  ' + target.name + '’s shield absorbs ' + absorbed + '.');
    }
    target.hp -= dmg;
    if (target.hp <= 0 && target.alive) {
      target.hp = 0; target.alive = false; target.overwatch = false;
      events.push({ type: 'death', unit: target });
      log(state, target.name + ' falls' + (sourceName ? ' to ' + sourceName : '') + '.',
        target.side === 'enemy' ? 'good' : 'bad');
      if (target.side === 'enemy') state.campaign.stats.kills++;
    }
  }

  // One weapon shot. Returns nothing; pushes events + log lines.
  function resolveShot(state, attacker, defender, events, opts) {
    opts = opts || {};
    var chance = hitChance(state, attacker, defender, opts);
    var roll = state.rng.int(1, 100);
    var hit = roll <= chance;
    var crit = hit && state.rng.chance(10);
    var dmg = 0;
    if (attacker.side === 'player') state.campaign.stats.shots++;
    if (hit) {
      var range = damageRange(state, attacker, opts.dmgBonus);
      dmg = state.rng.int(range[0], range[1]);
      if (crit) dmg = Math.round(dmg * 1.5);
      if (attacker.side === 'player') state.campaign.stats.hits++;
    }
    events.push({
      type: 'shot', attacker: attacker, defender: defender,
      hit: hit, crit: crit, dmg: dmg, chance: chance, roll: roll,
      ability: opts.ability || null, overwatch: !!opts.overwatch
    });
    var verb = opts.abilityName || attacker.weapon.name;
    if (hit) {
      log(state, attacker.name + ' — ' + verb + ' hits ' + defender.name +
        ' for ' + dmg + (crit ? ' (CRIT!)' : '') + ' [' + chance + '%]',
        defender.side === 'enemy' ? 'good' : 'bad');
      applyDamage(state, defender, dmg, events, attacker.name);
      // foe signatures on a landed hit: hounds burn, revenants suppress
      if (defender.alive && attacker.ai === 'hunter') {
        defender.status.burn = Math.max(defender.status.burn, 2);
        events.push({ type: 'status', unit: defender, kind: 'burn' });
        log(state, '  ' + defender.name + ' is burning!', 'bad');
      }
      if (defender.alive && (attacker.ai === 'guard' || opts.applySuppress)) {
        defender.status.suppressed = Math.max(defender.status.suppressed, 2);
        events.push({ type: 'status', unit: defender, kind: 'suppress' });
        log(state, '  ' + defender.name + ' is suppressed (−25% to hit).',
          defender.side === 'enemy' ? 'good' : 'bad');
      }
    } else {
      var why = terrainAt(state, defender.x, defender.y).cover > 0 && !opts.ignoreCover
        ? ' — the pines swallow the shot' : '';
      log(state, attacker.name + ' — ' + verb + ' misses ' + defender.name +
        ' [' + chance + '%]' + why + '.', '');
    }
    return hit;
  }

  /* ---------------- player actions ---------------- */
  // Each returns an events array, or null if the action is illegal.

  function doMove(state, unit, tile) {
    if (!unit.alive || unit.ap < 1 || state.phase !== unit.side) return null;
    var reach = reachable(state, unit);
    var dest = reach[key(tile.x, tile.y)];
    if (!dest) return null;
    var events = [{ type: 'move', unit: unit, from: { x: unit.x, y: unit.y }, path: dest.path.slice() }];
    unit.x = tile.x; unit.y = tile.y; unit.ap -= 1; unit.overwatch = false;
    log(state, unit.name + ' moves to ' + terrainAt(state, tile.x, tile.y).name.toLowerCase() + '.');
    if (unit.side === 'enemy') resolveOverwatch(state, unit, events);
    checkEnd(state, events);
    return events;
  }

  function resolveOverwatch(state, mover, events) {
    living(state, 'player').forEach(function (watcher) {
      if (!mover.alive || !watcher.overwatch) return;
      if (!canShoot(state, watcher, mover)) return;
      watcher.overwatch = false;
      log(state, watcher.name + ' fires on overwatch!', 'hl');
      resolveShot(state, watcher, mover, events, { overwatch: true, abilityName: 'Overwatch' });
    });
  }

  function doAttack(state, unit, target) {
    if (!unit.alive || unit.ap < 1 || state.phase !== unit.side) return null;
    if (!canShoot(state, unit, target)) return null;
    var events = [];
    unit.ap -= 1; unit.overwatch = false;
    resolveShot(state, unit, target, events, {});
    checkEnd(state, events);
    return events;
  }

  function abilityById(unit, abilityId) {
    return (unit.abilities || []).filter(function (a) { return a.id === abilityId; })[0] || null;
  }
  function grantShield(state, target, amount, events, sourceName) {
    target.status.shield = Math.min(12, target.status.shield + amount);
    events.push({ type: 'shield', unit: target, amount: amount });
    log(state, '  ' + target.name + ' gains shield ' + amount +
      ' (now ' + target.status.shield + ').', target.side === 'player' ? 'good' : 'bad');
  }
  function healUnit(state, target, amount, events) {
    var healed = Math.min(amount, target.maxHp - target.hp);
    target.hp += healed;
    if (target.side === 'player') state.campaign.stats.heals += healed;
    events.push({ type: 'heal', unit: target, amount: healed });
    return healed;
  }

  /* One of a warden's four abilities. target: a unit for kind foe/ally,
     a {x,y} tile for kind tile, ignored for kind self. */
  function doAbility(state, unit, abilityId, target) {
    var ab = abilityById(unit, abilityId);
    if (!unit.alive || unit.ap < 1 || !ab) return null;
    if (unit.cooldowns[ab.id] > 0 || state.phase !== unit.side) return null;
    var events = [], power = abilityPower(state, unit);

    // validate targeting before spending anything
    if (ab.kind === 'foe') {
      if (!target || target.side === unit.side || !target.alive) return null;
      if (!canShoot(state, unit, target, ab.range)) return null;
    } else if (ab.kind === 'ally') {
      if (!target || target.side !== unit.side || !target.alive) return null;
      if (!inWeaponRange(unit, target.x, target.y, ab.range)) return null;
      if (ab.id === 'heal' && target.hp >= target.maxHp) return null;
    } else if (ab.kind === 'tile') {
      if (!target || !inWeaponRange(unit, target.x, target.y, ab.range)) return null;
      if (!hasLoS(state, unit.x, unit.y, target.x, target.y)) return null;
    }

    unit.ap -= 1;
    unit.cooldowns[ab.id] = ab.cooldown;
    unit.overwatch = false;

    switch (ab.id) {
      case 'bash': case 'pierce': case 'suppress': {
        var hit = resolveShot(state, unit, target, events, {
          ability: ab.id, abilityName: ab.name,
          ignoreCover: ab.id === 'pierce',
          applySuppress: ab.id === 'suppress',
          dmgBonus: (ab.id === 'pierce' ? 2 : -2) + power
        });
        if (ab.id === 'bash' && hit && target.alive) {
          target.stunned = true;
          events.push({ type: 'stun', unit: target });
          log(state, target.name + ' is stunned and will lose its turn!', 'hl');
        }
        break;
      }
      case 'mark':
        target.status.marked = Math.max(target.status.marked, 2);
        events.push({ type: 'status', unit: target, kind: 'mark' });
        log(state, unit.name + ' marks ' + target.name +
          ' — every hit on it deals +2 for 2 turns.', 'hl');
        break;
      case 'ignite': {
        var igniteDmg = 2 + power;
        log(state, unit.name + ' ignites ' + target.name + '!', 'hl');
        events.push({ type: 'blastHit', unit: target, dmg: igniteDmg });
        applyDamage(state, target, igniteDmg, events, 'Ignite');
        if (target.alive) {
          target.status.burn = Math.max(target.status.burn, 2);
          events.push({ type: 'status', unit: target, kind: 'burn' });
          log(state, '  ' + target.name + ' is burning (2/turn, 2 turns).', 'good');
        }
        break;
      }
      case 'heal': {
        var healed = healUnit(state, target, 7 + healBonus(state, unit), events);
        log(state, unit.name + ' kindles ' + target.name + ' for +' + healed + ' HP.', 'good');
        break;
      }
      case 'cleanse': {
        target.status.burn = 0; target.status.marked = 0;
        target.status.suppressed = 0; target.stunned = false;
        var cleansed = healUnit(state, target, 3 + healBonus(state, unit), events);
        log(state, unit.name + ' cleanses ' + target.name +
          ' (statuses cleared, +' + cleansed + ' HP).', 'good');
        break;
      }
      case 'ward': grantShield(state, target, 7, events); break;
      case 'embershield': grantShield(state, target, 5, events); break;
      case 'bulwark':
        log(state, unit.name + ' raises a bulwark!', 'hl');
        living(state, 'player').forEach(function (ally) {
          if (manhattan(unit.x, unit.y, ally.x, ally.y) <= 1) {
            grantShield(state, ally, 6, events);
          }
        });
        break;
      case 'challenge': {
        var challenged = 0;
        living(state, 'enemy').forEach(function (foe) {
          if (manhattan(unit.x, unit.y, foe.x, foe.y) <= 2) {
            foe.status.challenge = 2;
            foe.status.challengeTarget = unit.id;
            challenged++;
          }
        });
        events.push({ type: 'status', unit: unit, kind: 'challenge' });
        log(state, unit.name + ' challenges the Host — ' + challenged +
          ' foe(s) will prefer shooting ' + unit.name + '.', 'hl');
        break;
      }
      case 'sweep': {
        var tiles = [], victims = [];
        [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
          .forEach(function (d) {
            var x = unit.x + d[0], y = unit.y + d[1];
            if (!inBounds(x, y)) return;
            tiles.push({ x: x, y: y });
            var v = unitAt(state, x, y);
            if (v && v.side === 'enemy') victims.push(v);
          });
        events.push({ type: 'blast', x: unit.x, y: unit.y, tiles: tiles, name: 'Sweeping Arc' });
        log(state, unit.name + ' sweeps the arc!', 'hl');
        victims.forEach(function (v) {
          events.push({ type: 'blastHit', unit: v, dmg: 3 + power });
          applyDamage(state, v, 3 + power, events, 'Sweeping Arc');
        });
        break;
      }
      case 'sanctuary':
        log(state, unit.name + ' lights a sanctuary!', 'hl');
        living(state, 'player').forEach(function (ally) {
          healUnit(state, ally, 3 + healBonus(state, unit), events);
          grantShield(state, ally, 3, events);
        });
        break;
      case 'fireball':
        blast(state, unit, target.x, target.y, 5 + power, events, 'Fireball');
        break;
      case 'volley':
        blast(state, unit, target.x, target.y, 3 + power, events, 'Arrow Volley');
        break;
      case 'backdraft': {
        blast(state, unit, target.x, target.y, 2 + power, events, 'Backdraft');
        living(state, 'enemy').slice().forEach(function (foe) {
          if (Math.abs(foe.x - target.x) > 1 || Math.abs(foe.y - target.y) > 1) return;
          var dx = Math.sign(foe.x - target.x), dy = Math.sign(foe.y - target.y);
          if (!dx && !dy) dx = 1;
          var nx = foe.x + dx, ny = foe.y + dy;
          if (inBounds(nx, ny) && !terrainAt(state, nx, ny).blocked &&
              !unitAt(state, nx, ny)) {
            foe.x = nx; foe.y = ny;
            events.push({ type: 'status', unit: foe, kind: 'push' });
            log(state, '  Backdraft shoves ' + foe.name + ' back!', 'good');
          }
        });
        break;
      }
      default:
        unit.ap += 1; unit.cooldowns[ab.id] = 0;
        return null;
    }
    checkEnd(state, events);
    return events;
  }

  // 3×3 area damage, friendly fire included. Fixed damage, always hits.
  // opts.spareSource: the brute stands in its own slam and takes no damage.
  function blast(state, source, cx, cy, dmg, events, name, opts) {
    var tiles = [], hits = [];
    for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
      var x = cx + dx, y = cy + dy;
      if (!inBounds(x, y)) continue;
      tiles.push({ x: x, y: y });
      var u = unitAt(state, x, y);
      if (u && !(opts && opts.spareSource && u.id === source.id)) hits.push(u);
    }
    events.push({ type: 'blast', x: cx, y: cy, tiles: tiles, name: name });
    log(state, source.name + ' unleashes ' + name + '!', 'hl');
    hits.forEach(function (u) {
      events.push({ type: 'blastHit', unit: u, dmg: dmg });
      log(state, '  ' + u.name + ' takes ' + dmg + ' blast damage.',
        u.side === 'enemy' ? 'good' : 'bad');
      applyDamage(state, u, dmg, events, name);
    });
  }

  function doOverwatch(state, unit) {
    if (!unit.alive || unit.ap < 1 || !unit.canOverwatch || state.phase !== unit.side) return null;
    unit.ap = 0; unit.overwatch = true;
    log(state, unit.name + ' sets overwatch — will fire at the first foe that moves in range.');
    return [{ type: 'overwatch', unit: unit }];
  }

  function doWait(state, unit) {
    if (!unit.alive || state.phase !== unit.side) return null;
    unit.ap = 0;
    return [{ type: 'wait', unit: unit }];
  }

  /* ---------------- turn flow ---------------- */

  // Burn and ember vents tick at the start of the owner's phase; status
  // durations decrement once per full turn at the start of the player
  // phase, so "2 turns" means two enemy phases / two player phases.
  function tickHazards(state, side) {
    var events = [];
    living(state, side).slice().forEach(function (u) {
      if (!u.alive) return;
      if (u.status.burn > 0) {
        log(state, u.name + ' burns for 2.', u.side === 'enemy' ? 'good' : 'bad');
        events.push({ type: 'blastHit', unit: u, dmg: 2 });
        applyDamage(state, u, 2, events, 'burn', { ignoreMark: true });
      }
      var hazard = terrainAt(state, u.x, u.y).hazard;
      if (u.alive && hazard) {
        log(state, u.name + ' stands on an ember vent and takes ' + hazard + '.',
          u.side === 'enemy' ? 'good' : 'bad');
        events.push({ type: 'blastHit', unit: u, dmg: hazard });
        applyDamage(state, u, hazard, events, 'ember vent', { ignoreMark: true });
      }
    });
    return events;
  }
  function decrementStatuses(state) {
    state.units.forEach(function (u) {
      ['burn', 'marked', 'suppressed', 'challenge'].forEach(function (k) {
        if (u.status[k] > 0) u.status[k] -= 1;
      });
      if (u.status.challenge <= 0) u.status.challengeTarget = null;
    });
  }
  function tickCooldowns(u) {
    Object.keys(u.cooldowns).forEach(function (id) {
      if (u.cooldowns[id] > 0) u.cooldowns[id] -= 1;
    });
  }

  function beginPlayerPhase(state) {
    state.phase = 'player';
    state.turn += 1;
    state.campaign.stats.turns += 1;
    // defend objective: surviving holdTurns enemy phases wins the encounter
    if (state.objective.type === 'defend' &&
        state.turn > state.objective.holdTurns &&
        living(state, 'player').length > 0) {
      state.over = true; state.result = 'won'; state.phase = 'won';
      log(state, 'The dawn bell rings — the lantern line held!', 'good');
      return [{ type: 'missionWon' }];
    }
    var events = tickHazards(state, 'player');
    decrementStatuses(state);
    living(state, 'player').forEach(function (u) {
      u.ap = u.stunned ? 0 : 2;
      u.overwatch = false;
      tickCooldowns(u);
      u.stunned = false;
    });
    log(state, '— Turn ' + state.turn + ': wardens to move. —', 'hl');
    checkEnd(state, events);
    return events;
  }

  function beginEnemyPhase(state) {
    state.phase = 'enemy';
    var events = tickHazards(state, 'enemy');
    living(state, 'enemy').forEach(function (u) {
      u.ap = u.stunned ? 0 : 2;
      tickCooldowns(u);
    });
    log(state, '— The Ashen Host moves. —', 'bad');
    checkEnd(state, events);
    return events;
  }

  function checkEnd(state, events) {
    if (state.over) return;
    if (living(state, 'enemy').length === 0) {
      state.over = true; state.result = 'won'; state.phase = 'won';
      log(state, 'The field is yours. The lanterns burn again.', 'good');
      events.push({ type: 'missionWon' });
    } else if (living(state, 'player').length === 0) {
      state.over = true; state.result = 'lost'; state.phase = 'lost';
      log(state, 'The last lantern goes out…', 'bad');
      events.push({ type: 'missionLost' });
    } else if (state.objective.type === 'reach' && state.objective.exit &&
        living(state, 'player').some(function (u) {
          return u.x === state.objective.exit.x && u.y === state.objective.exit.y;
        })) {
      state.over = true; state.result = 'won'; state.phase = 'won';
      log(state, 'A warden reaches the far lantern — through!', 'good');
      events.push({ type: 'missionWon' });
    }
  }

  // Persist squad HP into the campaign after a won mission.
  function bankSquadHp(state) {
    state.units.forEach(function (u) {
      if (u.side === 'player') state.campaign.squadHp[u.kind] = u.alive ? u.hp : 0;
    });
  }

  /* ---------------- enemy AI ----------------
     Each foe scores every tile it can reach (plus staying put) combined with
     the best shot from that tile: expected damage, kill bonus, wounded-target
     bonus, cover/height preference, and a small pull toward the fight.
     Brutes and the Ashlord also score area attacks. */

  function bestShotFrom(state, foe, x, y) {
    var best = null;
    living(state, 'player').forEach(function (target) {
      var d = manhattan(x, y, target.x, target.y);
      var r = foe.weapon.range;
      if (d < r[0] || d > r[1]) return;
      if (!hasLoS(state, x, y, target.x, target.y)) return;
      var chance = hitChance(state, foe, target, { fromX: x, fromY: y });
      var range = damageRange(state, foe);
      var expected = (chance / 100) * (range[0] + range[1]) / 2;
      var score = expected * 2;
      if (range[1] >= target.hp) score += 7 * (chance / 100); // can kill
      score += (1 - target.hp / target.maxHp) * 2.5;           // finish the wounded
      if (foe.ai === 'wraith') score += (1 - target.hp / target.maxHp) * 4;
      if (target.status.marked > 0) score += 2;                // marked prey first
      if (foe.status.challenge > 0 &&
          foe.status.challengeTarget === target.id) score += 6; // challenged
      if (!best || score > best.score) best = { target: target, score: score, chance: chance };
    });
    return best;
  }

  function bestBlastTile(state, foe, x, y) {
    // Ashlord: pyre blast centred on any tile in range. Brute: slam = blast on itself.
    var centres = [];
    if (foe.ai === 'brute') {
      centres.push({ x: x, y: y });
    } else {
      for (var ty = 0; ty < H; ty++) for (var tx = 0; tx < W; tx++) {
        var d = manhattan(x, y, tx, ty);
        if (d >= 1 && d <= 5 && hasLoS(state, x, y, tx, ty)) centres.push({ x: tx, y: ty });
      }
    }
    var best = null;
    centres.forEach(function (c) {
      var victims = 0, score = 0;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        var u = unitAt(state, c.x + dx, c.y + dy);
        if (!u) continue;
        if (u.side === 'player') { victims++; score += 5 + (u.hp <= 5 ? 6 : 0); }
        else if (u.id !== foe.id) score -= 4; // don't blast friends
      }
      if (victims > 0 && (!best || score > best.score)) {
        best = { x: c.x, y: c.y, victims: victims, score: score };
      }
    });
    return best;
  }

  function planEnemy(state, foe) {
    var reach = reachable(state, foe);
    var options = [{ x: foe.x, y: foe.y, cost: 0, path: [] }];
    Object.keys(reach).forEach(function (k) { options.push(reach[k]); });
    var players = living(state, 'player');
    var best = null;
    options.forEach(function (tile) {
      var t = terrainAt(state, tile.x, tile.y);
      var score = 0;
      if (t.cover > 0) score += 1.6;          // prefer the pines
      if (t.height > 0) score += 1.2;         // prefer high ground
      var nearest = 99;
      players.forEach(function (p) {
        nearest = Math.min(nearest, manhattan(tile.x, tile.y, p.x, p.y));
      });
      score -= nearest * 0.55;                // close with the enemy
      if (foe.ai === 'ranged' && nearest < 2) score -= 3; // spitters keep away
      // Standing in a warden's overwatch lane is dangerous.
      living(state, 'player').forEach(function (p) {
        if (p.overwatch && manhattan(p.x, p.y, tile.x, tile.y) <= p.weapon.range[1] &&
            hasLoS(state, p.x, p.y, tile.x, tile.y)) score -= 2.2;
      });
      var shot = bestShotFrom(state, foe, tile.x, tile.y);
      var action = null;
      if (shot) { score += shot.score; action = { kind: 'attack', target: shot.target }; }
      if (foe.ai === 'boss' || foe.ai === 'brute') {
        var blastPlan = bestBlastTile(state, foe, tile.x, tile.y);
        if (blastPlan && (blastPlan.victims >= 2 || (foe.ai === 'boss' && blastPlan.score > (shot ? shot.score : 0)))) {
          var blastScore = blastPlan.score * 1.15;
          if (!shot || blastScore > shot.score) {
            score += blastScore - (shot ? shot.score : 0);
            action = { kind: 'blast', x: blastPlan.x, y: blastPlan.y };
          }
        }
      }
      // No random jitter: planning is deterministic given the board, which
      // is what makes the intent forecast exact rather than a guess.
      if (!best || score > best.score) best = { tile: tile, action: action, score: score };
    });
    return best;
  }

  // Best reachable tile (or staying put) from which `predicate(x,y)` holds,
  // preferring cover, high ground and not moving far. Used by support and
  // marker foes so their telegraphed tile is the tile they really take.
  function bestTileFor(state, foe, predicate) {
    var reach = reachable(state, foe);
    var options = [{ x: foe.x, y: foe.y, cost: 0, path: [] }];
    Object.keys(reach).forEach(function (k) { options.push(reach[k]); });
    var best = null;
    options.forEach(function (tile) {
      if (!predicate(tile.x, tile.y)) return;
      var t = terrainAt(state, tile.x, tile.y);
      var score = (t.cover > 0 ? 1.6 : 0) + (t.height > 0 ? 1.2 : 0) -
        tile.cost * 0.15 - (t.hazard ? 3 : 0);
      if (!best || score > best.score) best = { tile: tile, score: score };
    });
    return best ? best.tile : null;
  }

  /* THE telegraph. decideEnemy is the single decision function for a foe:
     the intent forecast panel displays it during the player phase, and
     enemyAct executes exactly it during the enemy phase. Deterministic —
     no rng is consulted while deciding, only while resolving shots. */
  function decideEnemy(state, foe) {
    if (!foe.alive) return { kind: 'down', foe: foe };
    if (foe.stunned) return { kind: 'stunned', foe: foe };

    if (foe.ai === 'support' && foe.cooldowns.mend <= 0) {
      var wounded = living(state, 'enemy').filter(function (a) {
        return a.id !== foe.id && a.hp <= a.maxHp * 0.65;
      }).sort(function (a, b) { return a.hp / a.maxHp - b.hp / b.maxHp; })[0];
      if (wounded) {
        var mendTile = bestTileFor(state, foe, function (x, y) {
          return manhattan(x, y, wounded.x, wounded.y) <= 4;
        });
        if (mendTile) return { kind: 'mend', foe: foe, target: wounded, tile: mendTile, amount: 5 };
      }
      var unshielded = living(state, 'enemy').filter(function (a) {
        return a.id !== foe.id && a.status.shield <= 0 && a.hp < a.maxHp;
      })[0];
      if (unshielded) {
        var wardTile = bestTileFor(state, foe, function (x, y) {
          return manhattan(x, y, unshielded.x, unshielded.y) <= 4;
        });
        if (wardTile) return { kind: 'ward', foe: foe, target: unshielded, tile: wardTile, amount: 4 };
      }
    }

    if (foe.ai === 'marker' && foe.cooldowns.mark <= 0) {
      var prey = living(state, 'player').filter(function (p) {
        return p.status.marked <= 0;
      }).sort(function (a, b) { return a.hp - b.hp; })[0];
      if (prey) {
        var markTile = bestTileFor(state, foe, function (x, y) {
          var d = manhattan(x, y, prey.x, prey.y);
          return d >= 2 && d <= 5 && hasLoS(state, x, y, prey.x, prey.y);
        });
        if (markTile) return { kind: 'mark', foe: foe, target: prey, tile: markTile };
      }
    }

    var plan = planEnemy(state, foe);
    if (!plan.action) return { kind: 'move', foe: foe, tile: plan.tile };
    if (plan.action.kind === 'attack') {
      return { kind: 'attack', foe: foe, target: plan.action.target, tile: plan.tile,
               chance: hitChance(state, foe, plan.action.target,
                 { fromX: plan.tile.x, fromY: plan.tile.y }),
               dmg: damageRange(state, foe) };
    }
    return { kind: 'blast', foe: foe, tile: plan.tile,
             x: plan.action.x, y: plan.action.y,
             dmg: foe.ai === 'boss' ? 5 : 4 };
  }

  // Intent forecast for every living foe, in activation order.
  function forecast(state) {
    return living(state, 'enemy').map(function (foe) {
      return decideEnemy(state, foe);
    });
  }

  // Execute one foe's whole activation by executing its telegraphed
  // decision. Main calls this foe by foe with animation pauses between.
  function enemyAct(state, foe) {
    var events = [];
    if (!foe.alive || state.over) return events;
    state.activeId = foe.id;
    var decision = decideEnemy(state, foe);
    if (decision.kind === 'stunned') {
      foe.stunned = false; foe.ap = 0;
      log(state, foe.name + ' is stunned and cannot act.', 'good');
      events.push({ type: 'stunnedSkip', unit: foe });
      return events;
    }
    if (decision.tile && (decision.tile.x !== foe.x || decision.tile.y !== foe.y)) {
      var moveEvents = doMove(state, foe, decision.tile);
      if (moveEvents) events = events.concat(moveEvents);
      if (!foe.alive || state.over) return events; // overwatch got him
    }
    if (foe.ap >= 1) {
      if (decision.kind === 'attack') {
        var target = decision.target;
        if (target.alive && canShoot(state, foe, target)) {
          foe.ap -= 1;
          resolveShot(state, foe, target, events, {});
        }
      } else if (decision.kind === 'blast') {
        foe.ap -= 1;
        blast(state, foe, decision.x, decision.y, decision.dmg, events,
          foe.ai === 'boss' ? 'Pyre Blast' : 'Slag Slam',
          { spareSource: foe.ai === 'brute' });
      } else if (decision.kind === 'mend' && decision.target.alive &&
          manhattan(foe.x, foe.y, decision.target.x, decision.target.y) <= 4) {
        foe.ap -= 1; foe.cooldowns.mend = 2;
        var mended = healUnit(state, decision.target, decision.amount, events);
        log(state, foe.name + ' mends ' + decision.target.name +
          ' for +' + mended + ' HP.', 'bad');
      } else if (decision.kind === 'ward' && decision.target.alive &&
          manhattan(foe.x, foe.y, decision.target.x, decision.target.y) <= 4) {
        foe.ap -= 1; foe.cooldowns.mend = 2;
        log(state, foe.name + ' wards ' + decision.target.name + '.', 'bad');
        grantShield(state, decision.target, decision.amount, events);
      } else if (decision.kind === 'mark' && decision.target.alive &&
          canShoot(state, foe, decision.target, [2, 5])) {
        foe.ap -= 1; foe.cooldowns.mark = 3;
        decision.target.status.marked = Math.max(decision.target.status.marked, 2);
        events.push({ type: 'status', unit: decision.target, kind: 'mark' });
        log(state, foe.name + ' marks ' + decision.target.name +
          ' — the Host hits marked prey for +2!', 'bad');
      }
    }
    foe.ap = 0;
    checkEnd(state, events);
    return events;
  }

  CW.Sim = {
    createCampaign: createCampaign,
    startMission: startMission,
    terrainAt: terrainAt, unitAt: unitAt, byId: byId, living: living,
    hasLoS: hasLoS, reachable: reachable,
    hitChance: hitChance, damageRange: damageRange,
    inWeaponRange: inWeaponRange, canShoot: canShoot,
    doMove: doMove, doAttack: doAttack, doAbility: doAbility,
    doOverwatch: doOverwatch, doWait: doWait,
    beginPlayerPhase: beginPlayerPhase, beginEnemyPhase: beginEnemyPhase,
    enemyAct: enemyAct, decideEnemy: decideEnemy, forecast: forecast,
    abilityById: abilityById, abilityPower: abilityPower, maxHpFor: maxHpFor,
    generateMap: generateMap, bankSquadHp: bankSquadHp, log: log,
    manhattan: manhattan, key: key, inBounds: inBounds
  };
})();

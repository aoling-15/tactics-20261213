/* Cinderward Tactics — simulation. Pure game logic: grid, movement, line of
   sight, hit maths, abilities and enemy AI. No DOM, no canvas: every action
   mutates state and returns a list of events the renderer animates. */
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

  function makeUnit(id, side, kind, x, y, bonuses, carriedHp) {
    var base = side === 'player' ? CW.CLASSES[kind] : CW.FOES[kind];
    var maxHp = base.hp + (side === 'player' ? bonuses.maxHp : 0);
    var hp = maxHp;
    if (side === 'player' && carriedHp != null) {
      hp = carriedHp <= 0 ? Math.ceil(maxHp * 0.4) : Math.min(maxHp, carriedHp);
    }
    return {
      id: id, side: side, kind: kind,
      name: base.name || base.title, title: base.title,
      glyph: base.glyph, icon: base.icon, color: base.color,
      x: x, y: y, hp: hp, maxHp: maxHp,
      move: base.move + (side === 'player' ? bonuses.move : 0),
      weapon: base.weapon, ability: base.ability || null,
      canOverwatch: !!base.canOverwatch, ai: base.ai || null,
      ap: 2, cooldown: 0, overwatch: false, stunned: false, alive: true
    };
  }

  function startMission(campaign) {
    var mission = CW.MISSIONS[campaign.missionIdx];
    var rng = CW.makeRng(campaign.seed + campaign.missionIdx * 7919);
    var units = [];
    CW.SQUAD_ORDER.forEach(function (classId, i) {
      var spot = mission.squad[i];
      units.push(makeUnit('p' + i, 'player', classId, spot[0], spot[1],
        campaign.bonuses, campaign.squadHp[classId]));
    });
    mission.foes.forEach(function (f, i) {
      units.push(makeUnit('e' + i, 'enemy', f[0], f[1], f[2], campaign.bonuses, null));
    });
    var state = {
      campaign: campaign, mission: mission, rng: rng,
      map: mission.map, units: units,
      turn: 1, phase: 'player', activeId: null,
      log: [], over: false, result: null
    };
    log(state, mission.name + ' — ' + mission.intro, 'hl');
    log(state, 'Your move, Warden. Select a unit (blue tiles = move, tap a foe to aim).');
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
    if (attacker.side === 'player') chance += state.campaign.bonuses.hit;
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
    var extra = (attacker.side === 'player' ? state.campaign.bonuses.dmg : 0) + (bonus || 0);
    return [attacker.weapon.dmg[0] + extra, attacker.weapon.dmg[1] + extra];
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

  function applyDamage(state, target, dmg, events, sourceName) {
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

  function doAbility(state, unit, target) {
    // target: a unit for bash/pierce/heal, or {x,y} tile for fireball.
    if (!unit.alive || unit.ap < 1 || !unit.ability || unit.cooldown > 0) return null;
    if (state.phase !== unit.side) return null;
    var ab = unit.ability, events = [];
    if (ab.id === 'bash' || ab.id === 'pierce') {
      if (!target || !canShoot(state, unit, target, ab.range)) return null;
      unit.ap -= 1; unit.cooldown = ab.cooldown; unit.overwatch = false;
      var hit = resolveShot(state, unit, target, events, {
        ability: ab.id, abilityName: ab.name,
        ignoreCover: ab.id === 'pierce',
        dmgBonus: ab.id === 'pierce' ? 2 : -2
      });
      if (ab.id === 'bash' && hit && target.alive) {
        target.stunned = true;
        events.push({ type: 'stun', unit: target });
        log(state, target.name + ' is stunned and will lose its turn!', 'hl');
      }
    } else if (ab.id === 'heal') {
      if (!target || target.side !== 'player' || !target.alive) return null;
      if (!inWeaponRange(unit, target.x, target.y, ab.range)) return null;
      if (target.hp >= target.maxHp) return null;
      unit.ap -= 1; unit.cooldown = ab.cooldown;
      var amount = Math.min(7, target.maxHp - target.hp);
      target.hp += amount;
      state.campaign.stats.heals += amount;
      events.push({ type: 'heal', unit: target, amount: amount, from: unit });
      log(state, unit.name + ' kindles ' + target.name + ' for +' + amount + ' HP.', 'good');
    } else if (ab.id === 'fireball') {
      if (!target || !inWeaponRange(unit, target.x, target.y, ab.range)) return null;
      if (!hasLoS(state, unit.x, unit.y, target.x, target.y)) return null;
      unit.ap -= 1; unit.cooldown = ab.cooldown; unit.overwatch = false;
      blast(state, unit, target.x, target.y, 5, events, 'Fireball');
    } else {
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

  function beginPlayerPhase(state) {
    state.phase = 'player';
    state.turn += 1;
    state.campaign.stats.turns += 1;
    living(state, 'player').forEach(function (u) {
      u.ap = u.stunned ? 0 : 2;
      u.overwatch = false;
      if (u.cooldown > 0) u.cooldown -= 1;
      u.stunned = false;
    });
    log(state, '— Turn ' + state.turn + ': wardens to move. —', 'hl');
  }

  function beginEnemyPhase(state) {
    state.phase = 'enemy';
    living(state, 'enemy').forEach(function (u) {
      u.ap = u.stunned ? 0 : 2;
      if (u.cooldown > 0) u.cooldown -= 1;
    });
    log(state, '— The Ashen Host moves. —', 'bad');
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
      score += state.rng.next() * 0.6; // a little unpredictability
      if (!best || score > best.score) best = { tile: tile, action: action, score: score };
    });
    return best;
  }

  // Execute one foe's whole activation. Main calls this foe by foe with
  // animation pauses between, so the player can follow the enemy phase.
  function enemyAct(state, foe) {
    var events = [];
    if (!foe.alive || state.over) return events;
    state.activeId = foe.id;
    if (foe.stunned) {
      foe.stunned = false; foe.ap = 0;
      log(state, foe.name + ' is stunned and cannot act.', 'good');
      events.push({ type: 'stunnedSkip', unit: foe });
      return events;
    }
    var plan = planEnemy(state, foe);
    if (plan.tile.x !== foe.x || plan.tile.y !== foe.y) {
      var moveEvents = doMove(state, foe, plan.tile);
      if (moveEvents) events = events.concat(moveEvents);
      if (!foe.alive || state.over) return events; // overwatch got him
    }
    if (plan.action && foe.ap >= 1) {
      if (plan.action.kind === 'attack') {
        var target = plan.action.target;
        if (target.alive && canShoot(state, foe, target)) {
          foe.ap -= 1;
          resolveShot(state, foe, target, events, {});
        }
      } else if (plan.action.kind === 'blast') {
        foe.ap -= 1;
        var name = foe.ai === 'boss' ? 'Pyre Blast' : 'Slag Slam';
        var dmg = foe.ai === 'boss' ? 5 : 4;
        blast(state, foe, plan.action.x, plan.action.y, dmg, events, name,
          { spareSource: foe.ai === 'brute' });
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
    enemyAct: enemyAct, bankSquadHp: bankSquadHp, log: log,
    manhattan: manhattan, key: key, inBounds: inBounds
  };
})();

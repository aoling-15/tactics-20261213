/* Cinderward Tactics v2 — game shell: cover-as-manual, counts strip,
   intent forecast + plan + route panels, codex, HUD, overlays, animation
   queue, turn flow. Simulation lives in sim.js, drawing in render.js,
   input mapping in input.js; this file owns presentation state.
   Hook: every foe telegraphs its next shot — break its line, stun it, or
   take the hit you saw coming. */
(function () {
  'use strict';
  var CW = window.CW, Sim = CW.Sim;
  var $ = function (id) { return document.getElementById(id); };

  var canvas = $('board');
  var renderer = CW.Render.create(canvas);
  var params = new URLSearchParams(location.search);

  var campaign = null, state = null;
  var selected = null;        // warden currently commanded
  var inspected = null;       // unit shown in the card when nothing selected
  var armed = null;           // 'attack' | 'ability' targeting mode
  var preview = null;         // {kind, unit, target} awaiting confirm
  var hover = null, cursor = null;
  var busy = false;           // animation / enemy phase lock
  var paused = false;
  var posOverride = {};
  var missionStartHp = {};
  var bannerTimer = null;

  /* ---------------- small helpers ---------------- */
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  // Auto-scroll straight to the control needed next — never back to the top.
  function ensureVisible(el, block) {
    if (!el) return;
    var r = el.getBoundingClientRect();
    var vh = window.innerHeight || document.documentElement.clientHeight;
    if (r.top >= 4 && r.bottom <= vh - 4) return; // already fully visible
    el.scrollIntoView({ behavior: 'smooth', block: block || 'center' });
  }
  /* Counts strip: every number counted live from the data tables in
     data.js — never hand-typed, so the strip can never overclaim. */
  function counts() {
    var abilities = CW.SQUAD_ORDER.reduce(function (n, id) {
      return n + CW.CLASSES[id].abilities.length;
    }, 0);
    var deployments = CW.ENCOUNTERS.reduce(function (n, e) {
      return n + e.foes.length;
    }, 0);
    var aiKinds = {};
    Object.keys(CW.FOES).forEach(function (id) { aiKinds[CW.FOES[id].ai] = true; });
    var objectives = {};
    CW.ENCOUNTERS.forEach(function (e) { objectives[e.objective] = true; });
    var tiles = CW.GRID_W * CW.GRID_H;
    return [
      [CW.ENCOUNTERS.length, 'ENCOUNTERS'],
      [CW.DISTRICTS.length, 'DISTRICTS'],
      [CW.SQUAD_ORDER.length, 'WARDENS'],
      [abilities, 'ABILITIES'],
      [Object.keys(CW.FOES).length, 'FOE TYPES'],
      [Object.keys(aiKinds).length, 'AI BEHAVIOURS'],
      [deployments, 'HOST DEPLOYMENTS'],
      [CW.UPGRADES.length, 'UPGRADES'],
      [Object.keys(objectives).length, 'OBJECTIVE TYPES'],
      [CW.STATUSES.length, 'STATUS EFFECTS'],
      [Object.keys(CW.TERRAIN).length, 'TERRAINS'],
      [tiles, 'TILES A FIELD'],
      [tiles * CW.ENCOUNTERS.length, 'CAMPAIGN TILES']
    ];
  }
  function countsHtml() {
    return counts().map(function (c) {
      return '<b>' + c[0] + '</b> ' + c[1];
    }).join(' · ');
  }
  function paintCounts() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-counts]'),
      function (el) { el.innerHTML = countsHtml(); });
    $('hook-banner').innerHTML = '👁 <b>INTENT FORECAST</b> — ' + esc(CW.HOOK);
  }

  function showBanner(text, ms) {
    $('banner-text').textContent = text;
    $('banner').classList.remove('hidden');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { $('banner').classList.add('hidden'); }, ms || 1150);
  }
  function players() { return Sim.living(state, 'player'); }
  function foes() { return Sim.living(state, 'enemy'); }

  /* ---------------- campaign flow ---------------- */
  function newCampaign(seed) {
    campaign = Sim.createCampaign(seed || (Date.now() % 100000000));
    startMission();
  }
  function startMission() {
    state = Sim.startMission(campaign);
    missionStartHp = JSON.parse(JSON.stringify(campaign.squadHp));
    selected = null; inspected = null; armed = null; preview = null;
    busy = false; paused = false; posOverride = {};
    $('mission-line').textContent = state.district.icon + ' ' + state.district.name +
      ' · ' + state.mission.name + ' · Encounter ' +
      (campaign.missionIdx + 1) + ' of ' + CW.ENCOUNTERS.length;
    $('objective').innerHTML = '<b>Objective (' + state.objective.type + '):</b> ' +
      state.mission.objectiveText;
    hideOverlay();
    selectUnit(players()[0], false);
    refreshHud();
    showBanner(state.mission.name.toUpperCase(), 1400);
  }

  function onMissionWon() {
    CW.Audio.play('win');
    Sim.bankSquadHp(state);
    if (campaign.missionIdx >= CW.ENCOUNTERS.length - 1) {
      showCampaignVictory();
      return;
    }
    showDraft();
  }
  function onMissionLost() {
    CW.Audio.play('lose');
    showDefeat();
  }
  function afterAction() {
    refreshHud();
    if (state.over) {
      busy = false;
      setTimeout(state.result === 'won' ? onMissionWon : onMissionLost, 650);
      return;
    }
    busy = false;
    if (selected && (!selected.alive || selected.ap <= 0)) {
      var next = players().filter(function (u) { return u.ap > 0; })[0];
      if (next) selectUnit(next, false);
    }
    refreshHud();
    ensureVisible($('panel'), 'center');
  }

  /* ---------------- selection & targeting ---------------- */
  function selectUnit(unit, scroll) {
    if (!unit || !unit.alive) return;
    selected = unit; inspected = null; armed = null; preview = null;
    CW.Audio.play('select');
    refreshHud();
    if (scroll) ensureVisible($('board-wrap'), 'start');
  }
  function reachMap() {
    if (!selected || selected.ap < 1 || state.phase !== 'player' || busy) return null;
    return Sim.reachable(state, selected);
  }
  function attackTargets(unit) {
    return foes().filter(function (f) { return Sim.canShoot(state, unit, f); });
  }
  function armedAbility(unit) {
    if (!unit || !armed || armed === 'attack') return null;
    return Sim.abilityById(unit, armed);
  }
  function abilityReady(unit, ab) {
    return ab && unit.ap >= 1 && unit.cooldowns[ab.id] <= 0;
  }
  function abilityTargets(unit, ab) {
    if (!abilityReady(unit, ab)) return [];
    if (ab.kind === 'ally') {
      return players().filter(function (p) {
        if (!Sim.inWeaponRange(unit, p.x, p.y, ab.range)) return false;
        if (ab.id === 'heal') return p.hp < p.maxHp;
        return true;
      });
    }
    if (ab.kind === 'foe') {
      return foes().filter(function (f) { return Sim.canShoot(state, unit, f, ab.range); });
    }
    return [];
  }
  function abilityUsable(unit, ab) {
    if (!abilityReady(unit, ab)) return false;
    if (ab.kind === 'self') {
      if (ab.id === 'sweep') {
        return foes().some(function (f) {
          return Sim.manhattan(unit.x, unit.y, f.x, f.y) <= 1;
        });
      }
      if (ab.id === 'challenge') {
        return foes().some(function (f) {
          return Sim.manhattan(unit.x, unit.y, f.x, f.y) <= 2;
        });
      }
      return true;
    }
    if (ab.kind === 'tile') return true;
    return abilityTargets(unit, ab).length > 0;
  }

  function onTile(x, y) {
    CW.Audio.unlock();
    if (busy || paused || !state || state.over || state.phase !== 'player') return;
    if (!$('overlay').classList.contains('hidden')) return;
    cursor = null;
    var unit = Sim.unitAt(state, x, y);

    if (preview) { // tapping anywhere else cancels the aim first
      var same = preview.target && preview.target.x === x && preview.target.y === y;
      if (same) { confirmPreview(); return; }
      preview = null; armed = null; refreshHud();
      return;
    }

    var ab = armedAbility(selected);
    if (unit && unit.side === 'player') {
      if (ab && ab.kind === 'ally' &&
          abilityTargets(selected, ab).indexOf(unit) >= 0) {
        showPreview(ab.id, selected, unit);
      } else {
        selectUnit(unit, false);
      }
      return;
    }
    if (unit && unit.side === 'enemy') {
      if (selected && selected.ap >= 1) {
        if (ab && ab.kind === 'foe' &&
            abilityTargets(selected, ab).indexOf(unit) >= 0) {
          showPreview(ab.id, selected, unit); return;
        }
        if (ab && ab.kind === 'tile' &&
            Sim.inWeaponRange(selected, x, y, ab.range) &&
            Sim.hasLoS(state, selected.x, selected.y, x, y)) {
          showPreview(ab.id, selected, { x: x, y: y }); return;
        }
        if (!ab && Sim.canShoot(state, selected, unit)) {
          showPreview('attack', selected, unit); return;
        }
      }
      inspected = unit; armed = null;
      CW.Audio.play('select');
      refreshHud();
      ensureVisible($('panel'), 'center');
      return;
    }
    // empty tile
    if (selected && ab && ab.kind === 'tile') {
      if (Sim.inWeaponRange(selected, x, y, ab.range) &&
          Sim.hasLoS(state, selected.x, selected.y, x, y)) {
        showPreview(ab.id, selected, { x: x, y: y });
      } else {
        CW.Audio.play('denied');
      }
      return;
    }
    var reach = reachMap();
    if (selected && reach && reach[Sim.key(x, y)]) {
      armed = null;
      runAction(Sim.doMove(state, selected, { x: x, y: y }));
      return;
    }
    if (selected) { armed = null; refreshHud(); }
  }

  function showPreview(kind, unit, target) {
    preview = { kind: kind, unit: unit, target: target };
    CW.Audio.play('select');
    refreshHud();
    ensureVisible($('preview'), 'center');
  }
  function confirmPreview() {
    if (!preview || busy) return;
    var p = preview;
    preview = null; armed = null;
    var events = p.kind === 'attack'
      ? Sim.doAttack(state, p.unit, p.target)
      : Sim.doAbility(state, p.unit, p.kind, p.target);
    if (!events) { CW.Audio.play('denied'); refreshHud(); return; }
    runAction(events);
  }

  function runAction(events) {
    if (!events) { CW.Audio.play('denied'); return; }
    busy = true;
    refreshHud();
    playEvents(events, afterAction);
  }

  /* ---------------- enemy phase ---------------- */
  function endTurn() {
    if (busy || paused || !state || state.over || state.phase !== 'player') return;
    preview = null; armed = null; selected = null; inspected = null;
    busy = true;
    var phaseEvents = Sim.beginEnemyPhase(state) || [];
    CW.Audio.play('enemyTurn');
    showBanner('ASHEN HOST', 950);
    refreshHud();
    ensureVisible($('board-wrap'), 'start');
    var queue = foes().slice();
    var step = function () {
      if (state.over || queue.length === 0) { finishEnemyPhase(); return; }
      var foe = queue.shift();
      if (!foe.alive) { step(); return; }
      state.activeId = foe.id;
      refreshHud();
      var events = Sim.enemyAct(state, foe);
      playEvents(events, function () {
        state.activeId = null;
        refreshHud();
        setTimeout(step, state.over ? 0 : 260);
      });
    };
    // burn/vent ticks at phase start animate before the Host acts
    playEvents(phaseEvents, function () { setTimeout(step, 450); });
  }
  function finishEnemyPhase() {
    state.activeId = null;
    if (state.over) { afterAction(); return; }
    var events = Sim.beginPlayerPhase(state) || [];
    CW.Audio.play('turn');
    if (!state.over) showBanner('WARDENS’ TURN', 950);
    playEvents(events, function () {
      if (state.over) { afterAction(); return; }
      busy = false;
      var first = players().filter(function (u) { return u.ap > 0; })[0] || players()[0];
      if (first) selectUnit(first, false);
      refreshHud();
      ensureVisible($('board-wrap'), 'start');
    });
  }

  /* ---------------- event animation ---------------- */
  function playEvents(events, done) {
    var i = 0;
    var next = function () {
      if (i >= events.length) { refreshHud(); done(); return; }
      animateEvent(events[i++], function () { refreshHud(); next(); });
    };
    next();
  }
  function animateEvent(ev, done) {
    var u = ev.unit;
    switch (ev.type) {
      case 'move': {
        CW.Audio.play('move');
        var pts = ev.path.slice();
        var all = [ev.from || { x: u.x, y: u.y }].concat(pts);
        var t0 = performance.now(), dur = Math.max(160, pts.length * 115);
        var finished = false;
        var finish = function () {
          if (finished) return;
          finished = true;
          delete posOverride[u.id];
          done();
        };
        var tick = function () {
          if (finished) return;
          var f = Math.min(1, (performance.now() - t0) / dur);
          var pos = f * (all.length - 1);
          var idx = Math.min(all.length - 2, Math.floor(pos));
          var frac = pos - idx;
          var a = all[idx], b = all[idx + 1] || a;
          posOverride[u.id] = { x: a.x + (b.x - a.x) * frac, y: a.y + (b.y - a.y) * frac };
          if (f < 1) requestAnimationFrame(tick);
          else finish();
        };
        tick();
        setTimeout(finish, dur + 500); // never let a stalled frame lock the game
        break;
      }
      case 'shot': {
        var dist = Sim.manhattan(ev.attacker.x, ev.attacker.y, ev.defender.x, ev.defender.y);
        var ranged = dist > 1;
        if (ranged) {
          renderer.addProjectile(ev.attacker, ev.defender,
            ev.attacker.side === 'player' ? '#ffc46b' : '#b78cff', 300);
          CW.Audio.play(ev.attacker.kind === 'ranger' ? 'bow' : 'bolt');
        } else {
          CW.Audio.play('blade');
        }
        setTimeout(function () {
          if (ev.hit) {
            renderer.addFloater(ev.defender.x, ev.defender.y,
              '-' + ev.dmg + (ev.crit ? ' CRIT' : ''), ev.crit ? '#ffd76b' : '#ff8a7a', ev.crit);
            renderer.burst(ev.defender.x, ev.defender.y,
              ev.defender.side === 'enemy' ? '#b78cff' : '#ff9a3c', ev.crit ? 22 : 13);
            CW.Audio.play(ev.crit ? 'crit' : 'hit');
          } else {
            renderer.addFloater(ev.defender.x, ev.defender.y, 'MISS', '#a7adc4', false);
            CW.Audio.play('miss');
          }
          done();
        }, ranged ? 320 : 210);
        break;
      }
      case 'blast':
        renderer.addFlash(ev.tiles);
        renderer.burst(ev.x, ev.y, '#ff9a3c', 34, 210);
        renderer.burst(ev.x, ev.y, '#ffd76b', 18, 150);
        CW.Audio.play('blast');
        setTimeout(done, 560);
        break;
      case 'blastHit':
        renderer.addFloater(ev.unit.x, ev.unit.y, '-' + ev.dmg, '#ffb454', false);
        setTimeout(done, 190);
        break;
      case 'heal':
        renderer.addFloater(ev.unit.x, ev.unit.y, '+' + ev.amount, '#5fd68a', false);
        renderer.burst(ev.unit.x, ev.unit.y, '#5fd68a', 16, 90);
        CW.Audio.play('heal');
        setTimeout(done, 520);
        break;
      case 'stun':
        renderer.addFloater(ev.unit.x, ev.unit.y, 'STUNNED', '#ffd76b', true);
        CW.Audio.play('stun');
        setTimeout(done, 480);
        break;
      case 'death':
        renderer.burst(ev.unit.x, ev.unit.y, ev.unit.color, 30, 180);
        renderer.addFloater(ev.unit.x, ev.unit.y, 'DOWN', '#ffffff', true);
        CW.Audio.play('death');
        setTimeout(done, 560);
        break;
      case 'overwatch':
        renderer.addFloater(ev.unit.x, ev.unit.y, '👁 OVERWATCH', '#7ad7ff', false);
        CW.Audio.play('overwatch');
        setTimeout(done, 420);
        break;
      case 'shield':
        renderer.addFloater(ev.unit.x, ev.unit.y, '🛡 +' + ev.amount, '#7ad7ff', false);
        CW.Audio.play('overwatch');
        setTimeout(done, 380);
        break;
      case 'shieldHit':
        renderer.addFloater(ev.unit.x, ev.unit.y, '🛡 −' + ev.amount, '#a7c8e8', false);
        setTimeout(done, 300);
        break;
      case 'status': {
        var label = { burn: '🔥 BURNING', mark: '◎ MARKED', suppress: '▼ SUPPRESSED',
                      challenge: '⚑ CHALLENGE', push: '💨 SHOVED' }[ev.kind] || ev.kind;
        renderer.addFloater(ev.unit.x, ev.unit.y, label,
          ev.kind === 'mark' || ev.kind === 'burn' ? '#ffb454' : '#7ad7ff', false);
        CW.Audio.play(ev.kind === 'burn' ? 'blast' : 'stun');
        setTimeout(done, 420);
        break;
      }
      case 'stunnedSkip':
        renderer.addFloater(ev.unit.x, ev.unit.y, '💫 STUNNED', '#ffd76b', false);
        setTimeout(done, 460);
        break;
      default:
        setTimeout(done, 60);
    }
  }

  /* ---------------- HUD ---------------- */
  function refreshHud() {
    if (!state) return;
    // phase + turn
    var badge = $('phase-badge');
    if (state.phase === 'enemy') { badge.textContent = 'ASHEN HOST'; badge.className = 'enemy'; }
    else if (state.over) { badge.textContent = state.result === 'won' ? 'VICTORY' : 'DEFEAT'; badge.className = ''; }
    else { badge.textContent = 'WARDENS’ TURN'; badge.className = ''; }
    badge.id = 'phase-badge';
    var objectiveNote = state.objective.type === 'defend'
      ? ' · Hold ' + Math.max(0, state.objective.holdTurns - state.turn + 1) + ' more turn(s)'
      : state.objective.type === 'reach' ? ' · Reach 🏮' : '';
    $('turn-count').textContent = 'Turn ' + state.turn +
      ' · Foes ' + foes().length + '/' + state.units.filter(function (u) { return u.side === 'enemy'; }).length +
      objectiveNote;

    // turn order strip: wardens then host, active lit, spent dimmed
    var order = state.units.slice().sort(function (a, b) {
      if (a.side !== b.side) return a.side === 'player' ? -1 : 1;
      return a.id < b.id ? -1 : 1;
    });
    $('turn-order').innerHTML = order.map(function (u) {
      var cls = 'to-chip ' + u.side;
      if (!u.alive) cls += ' dead';
      else if ((selected && selected.id === u.id) || state.activeId === u.id) cls += ' active';
      else if (state.phase === u.side && u.ap <= 0) cls += ' done';
      return '<span class="' + cls + '"><span class="dot">' + u.glyph + '</span>' +
        esc(u.name) + (u.alive ? ' ' + u.hp : '') + '</span>';
    }).join('');

    renderUnitCard();
    renderPreview();
    renderActions();
    renderForecast();
    renderPlan();
    renderSquad();
    renderRoute();
    renderLog();

    var endBtn = $('btn-end-turn');
    var canEnd = !busy && !state.over && state.phase === 'player';
    endBtn.disabled = !canEnd;
    var allSpent = players().every(function (u) { return u.ap <= 0; });
    endBtn.classList.toggle('pulse', canEnd && allSpent);
    endBtn.textContent = state.phase === 'enemy' ? 'ASHEN HOST MOVING…' : 'END TURN ▸';
  }

  function renderUnitCard() {
    var u = inspected || selected;
    var el = $('unit-card');
    if (!u) {
      el.innerHTML = '<div class="uc-empty">Select a warden to command. ' +
        '<b>Blue tiles</b> are movement, <b>red rings</b> are targets in range. ' +
        'Pines give cover, high ground gives aim.</div>';
      return;
    }
    var frac = Math.max(0, u.hp / u.maxHp * 100);
    var w = u.weapon;
    var dmg = Sim.damageRange(state, u);
    var chips = [
      '⚔ <b>' + esc(w.name) + '</b> ' + dmg[0] + '–' + dmg[1],
      '◎ range <b>' + (w.range[0] === w.range[1] ? w.range[0] : w.range[0] + '–' + w.range[1]) + '</b>',
      '👢 move <b>' + u.move + '</b>'
    ];
    if (u.side === 'player') {
      chips.push('AP <span class="ap-pips">' + '●'.repeat(u.ap) + '○'.repeat(2 - u.ap) + '</span>');
      chips.push('✦ <b>' + u.abilities.length + ' abilities</b>');
    }
    if (u.status.shield > 0) chips.push('🛡 shield <b>' + u.status.shield + '</b>');
    if (u.status.burn > 0) chips.push('🔥 burning <b>' + u.status.burn + '</b>');
    if (u.status.marked > 0) chips.push('◎ marked <b>+2 taken</b>');
    if (u.status.suppressed > 0) chips.push('▼ suppressed <b>−25%</b>');
    if (u.status.challenge > 0) chips.push('⚑ challenged');
    var terr = Sim.terrainAt(state, u.x, u.y);
    chips.push('📍 ' + terr.name + (terr.cover ? ' · cover −' + terr.cover + '%' : '') +
      (terr.height ? ' · +10% aim' : ''));
    if (u.overwatch) chips.push('👁 overwatch');
    if (u.stunned) chips.push('💫 stunned');
    el.innerHTML =
      '<div class="uc-head"><div class="uc-face' + (u.side === 'enemy' ? ' enemy' : '') + '">' + u.icon + '</div>' +
      '<div><div class="uc-name">' + esc(u.name) + '</div>' +
      '<div class="uc-class">' + esc(u.title) + (u.side === 'enemy' ? ' · Ashen Host' : ' · Warden') + '</div></div></div>' +
      '<div class="hpbar' + (frac <= 30 ? ' low' : '') + '"><i style="width:' + frac + '%"></i>' +
      '<span>HP ' + u.hp + ' / ' + u.maxHp + '</span></div>' +
      '<div class="uc-stats">' + chips.map(function (c) {
        return '<span class="stat-chip">' + c + '</span>';
      }).join('') + '</div>';
  }

  function previewNotes(unit, target, ignoreCover) {
    var notes = [];
    var terr = Sim.terrainAt(state, target.x, target.y);
    if (terr.cover && !ignoreCover) notes.push('target in pines: −' + terr.cover + '%');
    if (terr.cover && ignoreCover) notes.push('cover ignored');
    var hA = Sim.terrainAt(state, unit.x, unit.y).height;
    var hD = terr.height;
    if (hA > hD) notes.push('high ground: +10%');
    if (hD > hA) notes.push('shooting uphill: −10%');
    var d = Sim.manhattan(unit.x, unit.y, target.x, target.y);
    if (d > 4) notes.push('long shot: −' + (d - 4) * 4 + '%');
    return notes;
  }

  function renderPreview() {
    var el = $('preview');
    if (!preview) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    var p = preview, u = p.unit, t = p.target;
    var html = '';
    var ab = p.kind === 'attack' ? null : Sim.abilityById(u, p.kind);
    var power = Sim.abilityPower(state, u);
    if (p.kind === 'attack' || p.kind === 'bash' || p.kind === 'pierce' || p.kind === 'suppress') {
      var ignoreCover = p.kind === 'pierce';
      var chance = Sim.hitChance(state, u, t, { ignoreCover: ignoreCover });
      var dmg = Sim.damageRange(state, u,
        p.kind === 'attack' ? 0 : (p.kind === 'pierce' ? 2 : -2) + power);
      var name = p.kind === 'attack' ? u.weapon.name : ab.name;
      var expected = (chance / 100 * (dmg[0] + dmg[1]) / 2).toFixed(1);
      html = '<h3>' + u.icon + ' ' + esc(name) + ' → ' + esc(t.name) + '</h3>' +
        '<div class="pv-row"><span>Hit chance</span><span class="pv-big">' + chance + '%</span></div>' +
        '<div class="pv-row"><span>Damage</span><b>' + dmg[0] + '–' + dmg[1] +
        ' (crit ×1.5, 10%) · expected ' + expected + '</b></div>' +
        '<div class="pv-row"><span>Target HP</span><b>' + t.hp + ' / ' + t.maxHp +
        (t.status.shield ? ' · shield ' + t.status.shield : '') +
        (t.status.marked ? ' · marked +2' : '') + '</b></div>' +
        previewNotes(u, t, ignoreCover).map(function (n) {
          return '<div class="pv-row"><span>·</span><span>' + esc(n) + '</span></div>';
        }).join('') +
        (p.kind === 'bash'
          ? '<div class="pv-row"><span>On hit</span><b>stuns for 1 turn — cancels its telegraphed shot</b></div>' : '') +
        (p.kind === 'suppress'
          ? '<div class="pv-row"><span>On hit</span><b>suppressed: −25% to hit for 2 turns</b></div>' : '');
    } else if (p.kind === 'mark' || p.kind === 'ignite') {
      html = '<h3>' + ab.icon + ' ' + esc(ab.name) + ' → ' + esc(t.name) + '</h3>' +
        '<div class="pv-row"><span>Effect</span><span class="pv-big">' +
        (p.kind === 'mark' ? '◎ +2 taken' : '🔥 ' + (2 + power) + ' + burn') + '</span></div>' +
        '<div class="pv-row"><span>Target HP</span><b>' + t.hp + ' / ' + t.maxHp + '</b></div>' +
        '<div class="pv-row"><span>Note</span><span>always lands · lasts 2 turns</span></div>';
    } else if (ab && ab.kind === 'ally') {
      var healAmt = p.kind === 'heal' ? 7 : p.kind === 'cleanse' ? 3 : 0;
      var amount = Math.min(healAmt, t.maxHp - t.hp);
      html = '<h3>' + ab.icon + ' ' + esc(ab.name) + ' → ' + esc(t.name) + '</h3>' +
        (healAmt
          ? '<div class="pv-row"><span>Heals</span><span class="pv-big">+' + amount + ' HP</span></div>' +
            '<div class="pv-row"><span>Target HP</span><b>' + t.hp + ' → ' + (t.hp + amount) + ' / ' + t.maxHp + '</b></div>'
          : '<div class="pv-row"><span>Shield</span><span class="pv-big">🛡 +' +
            (p.kind === 'ward' ? 7 : 5) + '</span></div>') +
        '<div class="pv-row"><span>Note</span><span>' + esc(ab.desc) + '</span></div>';
    } else { // tile blast: fireball / volley / backdraft
      var blastDmg = (p.kind === 'fireball' ? 5 : p.kind === 'volley' ? 3 : 2) + power;
      var victims = [];
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        var v = Sim.unitAt(state, t.x + dx, t.y + dy);
        if (v) victims.push(v);
      }
      html = '<h3>' + ab.icon + ' ' + esc(ab.name) + ' → 3×3 blast</h3>' +
        '<div class="pv-row"><span>Damage</span><span class="pv-big">' + blastDmg + '</span></div>' +
        '<div class="pv-row"><span>Caught in blast</span><b>' +
        (victims.length ? victims.map(function (v) {
          return esc(v.name) + (v.side === 'player' ? ' (ally!)' : '') +
            (v.hp <= blastDmg ? ' (dies)' : '');
        }).join(', ') : 'nobody') + '</b></div>' +
        '<div class="pv-row"><span>Note</span><span>always hits · friendly fire' +
        (p.kind === 'backdraft' ? ' · foes pushed 1 tile' : '') + '</span></div>';
    }
    html += '<div class="pv-btns">' +
      '<button class="ov-btn" id="pv-confirm" style="flex:1;margin:0;padding:11px">CONFIRM</button>' +
      '<button class="ov-btn ghost" id="pv-cancel" style="margin:0;padding:11px 18px">Cancel</button></div>';
    el.innerHTML = html;
    el.classList.remove('hidden');
    $('pv-confirm').onclick = confirmPreview;
    $('pv-cancel').onclick = function () { preview = null; armed = null; refreshHud(); };
  }

  function renderActions() {
    var el = $('actions');
    var u = selected;
    if (!u || state.phase !== 'player' || state.over) { el.innerHTML = ''; return; }
    var targets = attackTargets(u);
    var btn = function (id, name, desc, disabled, armedCls) {
      return '<button class="act-btn' + (armedCls ? ' armed' : '') + '" id="' + id + '"' +
        (disabled ? ' disabled' : '') + '><span class="a-name">' + name +
        '</span><span class="a-desc">' + desc + '</span></button>';
    };
    var html =
      btn('act-attack', '⚔ Attack', targets.length
        ? targets.length + ' foe' + (targets.length > 1 ? 's' : '') + ' in range — tap one'
        : 'No foe in range / sight', u.ap < 1 || targets.length === 0, armed === 'attack') +
      btn('act-overwatch', '👁 Overwatch',
        u.canOverwatch ? 'Fire at first foe that moves in range (−10%)' : u.title + ' cannot overwatch',
        u.ap < 1 || !u.canOverwatch, false) +
      btn('act-wait', '⏳ Wait', 'End activation', u.ap < 1, false);
    html += u.abilities.map(function (ab) {
      var cd = u.cooldowns[ab.id];
      var desc = cd > 0 ? 'Cooldown ' + cd + ' turn' + (cd > 1 ? 's' : '')
        : esc(ab.desc) + (ab.cooldown ? ' · cd ' + ab.cooldown : '');
      return btn('act-ab-' + ab.id, ab.icon + ' ' + esc(ab.name), desc,
        !abilityUsable(u, ab), armed === ab.id);
    }).join('');
    el.innerHTML = html;
    $('act-attack').onclick = function () {
      armed = armed === 'attack' ? null : 'attack'; preview = null;
      CW.Audio.play('select'); refreshHud();
      ensureVisible($('board-wrap'), 'start');
    };
    u.abilities.forEach(function (ab) {
      $('act-ab-' + ab.id).onclick = function () {
        if (busy) return;
        if (ab.kind === 'self') {
          // self abilities fire immediately — no targeting step
          armed = null; preview = null;
          runAction(Sim.doAbility(state, u, ab.id, null));
          return;
        }
        armed = armed === ab.id ? null : ab.id; preview = null;
        CW.Audio.play('select'); refreshHud();
        ensureVisible($('board-wrap'), 'start');
      };
    });
    $('act-overwatch').onclick = function () {
      if (!busy) runAction(Sim.doOverwatch(state, u));
    };
    $('act-wait').onclick = function () {
      if (!busy) runAction(Sim.doWait(state, u));
    };
  }

  /* Intent forecast panel: Sim.forecast() runs the exact decision function
     the enemy phase executes. NEXT = first foe to act; later foes re-decide
     on the board earlier foes leave behind, so THEN rows are current intent. */
  function forecastLine(d, idx) {
    var foe = d.foe;
    var tag = idx === 0 ? '<span class="fc-tag next">NEXT</span>'
      : idx === 1 ? '<span class="fc-tag">THEN</span>' : '<span class="fc-tag dim">·</span>';
    var body;
    switch (d.kind) {
      case 'attack':
        body = '→ <b>' + esc(d.target.name) + '</b> ' + d.chance + '% ' +
          d.dmg[0] + '–' + d.dmg[1] +
          (d.dmg[1] >= d.target.hp + d.target.status.shield ? ' <span class="fc-kill">LETHAL</span>' : '');
        break;
      case 'blast':
        body = '→ <b>BLAST ' + d.dmg + '</b> @' + String.fromCharCode(65 + d.x) + (d.y + 1) + ' 3×3';
        break;
      case 'mark': body = '→ <b>◎ ' + esc(d.target.name) + '</b> +2 taken'; break;
      case 'mend': body = '→ <b>✚ ' + esc(d.target.name) + '</b> +' + d.amount; break;
      case 'ward': body = '→ <b>🛡 ' + esc(d.target.name) + '</b> +' + d.amount; break;
      case 'stunned': body = '→ <b>💫 stunned</b>'; break;
      default: body = '→ advances';
    }
    return '<div class="fc-row' + (idx === 0 ? ' fc-next' : '') + '">' + tag +
      '<span class="fc-foe">' + foe.icon + ' ' + esc(foe.name) + '</span>' +
      '<span class="fc-body">' + body + '</span></div>';
  }
  function renderForecast() {
    var el = $('forecast');
    if (!state || state.over) { el.innerHTML = ''; return; }
    var rows = Sim.forecast(state);
    var incoming = rows.filter(function (d) { return d.kind === 'attack'; })
      .reduce(function (sum, d) {
        return sum + d.chance / 100 * (d.dmg[0] + d.dmg[1]) / 2;
      }, 0);
    el.innerHTML = '<div class="panel-head">👁 INTENT FORECAST ' +
      '<span>≈' + incoming.toFixed(1) + ' incoming</span></div>' +
      rows.map(forecastLine).join('') +
      '<div class="fc-note">Exact, in order. Move / stun / suppress / break sight to change them.</div>';
  }

  /* Plan preview: selected warden's best projected outcome right now. */
  function renderPlan() {
    var el = $('plan');
    if (!state || state.over || state.phase !== 'player' || !selected) {
      el.innerHTML = ''; return;
    }
    var u = selected;
    var reach = reachMap();
    var reachCount = reach ? Object.keys(reach).length : 0;
    var best = null;
    attackTargets(u).forEach(function (t) {
      var chance = Sim.hitChance(state, u, t);
      var dmg = Sim.damageRange(state, u);
      var expected = chance / 100 * (dmg[0] + dmg[1]) / 2;
      var kill = dmg[1] >= t.hp + t.status.shield;
      var score = expected + (kill ? 3 : 0);
      if (!best || score > best.score) {
        best = { t: t, chance: chance, dmg: dmg, expected: expected, kill: kill, score: score };
      }
    });
    var threatened = Sim.forecast(state).filter(function (d) {
      return d.kind === 'attack' && d.target.id === u.id;
    });
    var planText;
    if (preview) {
      planText = 'Confirm or cancel the preview above — forecast updates after every action.';
    } else if (best) {
      planText = '<b>' + esc(u.name) + '</b> best shot: <b>' + esc(best.t.name) + '</b> ' +
        best.chance + '% · ' + best.dmg[0] + '–' + best.dmg[1] +
        ' · expected ' + best.expected.toFixed(1) + (best.kill ? ' · <span class="fc-kill">CAN KILL</span>' : '') +
        '. ' + reachCount + ' move tiles, ' + u.ap + ' AP left.';
    } else {
      planText = '<b>' + esc(u.name) + '</b>: no shot from here. ' + reachCount +
        ' move tiles open, ' + u.ap + ' AP left — move for line of sight, high ground or cover.';
    }
    if (threatened.length) {
      planText += ' <span class="fc-warn">⚠ ' + threatened.length +
        ' foe(s) telegraphing shots at ' + esc(u.name) + '.</span>';
    }
    el.innerHTML = '<div class="panel-head">✦ PLAN PREVIEW</div><div class="plan-body">' +
      planText + '</div>';
  }

  /* Campaign route: 4 districts x 3 encounters, current lit. */
  function renderRoute() {
    var el = $('route');
    if (!campaign) { el.innerHTML = ''; return; }
    el.innerHTML = '<div class="panel-head">🗺 CAMPAIGN ROUTE <span>' +
      (campaign.missionIdx + 1) + '/' + CW.ENCOUNTERS.length + '</span></div>' +
      CW.DISTRICTS.map(function (d, di) {
        var cells = CW.ENCOUNTERS.map(function (e, ei) {
          if (e.district !== di) return '';
          var cls = ei < campaign.missionIdx ? 'done'
            : ei === campaign.missionIdx ? 'current' : '';
          var objIcon = e.objective === 'reach' ? '🏮'
            : e.objective === 'defend' ? '🛡' : '⚔';
          return '<span class="route-cell ' + cls + '" title="' + esc(e.name) +
            ' (' + e.objective + ')">' + objIcon + ' ' + esc(e.name) + '</span>';
        }).join('');
        return '<div class="route-district"><span class="route-dname">' +
          d.icon + ' ' + esc(d.name) + '</span>' + cells + '</div>';
      }).join('');
  }

  function renderSquad() {
    $('squad-row').innerHTML = state.units.filter(function (u) { return u.side === 'player'; })
      .map(function (u) {
        var cls = 'sq-btn';
        if (!u.alive) cls += ' down';
        else if (selected && selected.id === u.id) cls += ' selected';
        else if (u.ap <= 0) cls += ' spent';
        return '<button class="' + cls + '" data-unit="' + u.id + '"' + (u.alive ? '' : ' disabled') + '>' +
          '<span class="sq-ap">' + (u.alive ? '●'.repeat(u.ap) : '') + '</span>' +
          '<span class="sq-ico">' + u.icon + '</span>' +
          '<span class="sq-name">' + esc(u.name) + '</span>' +
          '<span class="sq-hp"><i style="width:' + Math.max(0, u.hp / u.maxHp * 100) + '%"></i></span></button>';
      }).join('');
    Array.prototype.forEach.call($('squad-row').querySelectorAll('.sq-btn'), function (b) {
      b.onclick = function () {
        if (busy || state.phase !== 'player') return;
        var u = Sim.byId(state, b.getAttribute('data-unit'));
        selectUnit(u, true); // next control is the board: scroll to it
      };
    });
  }

  function renderLog() {
    var el = $('log');
    el.innerHTML = state.log.slice(-30).map(function (entry) {
      return '<div class="' + entry.cls + '">' + esc(entry.text) + '</div>';
    }).join('');
    el.scrollTop = el.scrollHeight;
  }

  /* ---------------- overlays ---------------- */
  function showOverlay(html) {
    $('overlay-card').innerHTML = html;
    $('overlay').classList.remove('hidden');
  }
  function hideOverlay() { $('overlay').classList.add('hidden'); }

  function rosterHtml() {
    return '<div class="roster">' + CW.SQUAD_ORDER.map(function (id) {
      var c = CW.CLASSES[id];
      return '<div class="r-card"><div class="r-ico">' + c.icon + '</div>' +
        '<div class="r-name">' + c.name + ' · ' + c.title + '</div>' +
        '<div class="r-role">HP ' + c.hp + ' · move ' + c.move + ' · ' +
        esc(c.weapon.name) + ' ' + c.weapon.dmg[0] + '–' + c.weapon.dmg[1] + '</div>' +
        '<div class="r-abilities">' + c.abilities.map(function (ab) {
          return '<span title="' + esc(ab.desc) + '">' + ab.icon + ' ' + esc(ab.name) + '</span>';
        }).join('') + '</div></div>';
    }).join('') + '</div>';
  }

  function systemCardsHtml() {
    var cards = [
      ['👁', 'Intent Forecast', 'Every foe telegraphs its next shot, blast, mark or mend — exact decisions from the AI, in activation order. Stun it, suppress it, break its line, or take the hit you saw coming.'],
      ['🌲', 'Terrain Is Armour', 'Cinder pines −25% to be hit, rubble −15%, high ground +10% aim, ruins block sight, black water blocks movement, ember vents burn occupants for 2.'],
      ['✦', 'Four Wardens, 16 Abilities', 'Stun, mark, suppress, burn, shield, challenge, cleanse, volley, backdraft… combos multiply: mark (+2 taken) into a fireball, challenge onto a shielded Bram.'],
      ['🗺', '12 Encounters, 3 Objectives', '4 districts × 3 seeded generated fields. Eliminate the Host, hold the lantern line, or run a warden to the exit — drafting 1 of 3 upgrades from a pool of 12 after every win.']
    ];
    return '<div class="system-cards">' + cards.map(function (c) {
      return '<div class="sys-card"><div class="sys-ico">' + c[0] + '</div>' +
        '<div class="sys-name">' + c[1] + '</div>' +
        '<div class="sys-desc">' + c[2] + '</div></div>';
    }).join('') + '</div>';
  }

  function showStart() {
    showOverlay(
      '<div class="ov-kicker">TURN-BASED TACTICS · INTENT FORECAST</div>' +
      '<h2>CINDERWARD TACTICS</h2>' +
      '<p class="ov-hook">' + esc(CW.HOOK) + '</p>' +
      systemCardsHtml() +
      rosterHtml() +
      '<div class="counts-strip" data-counts></div>' +
      '<button class="ov-btn" id="ov-start">▶ &nbsp;BEGIN THE CAMPAIGN</button>' +
      '<button class="ov-btn ghost" id="ov-codex">📖 Codex</button>' +
      '<button class="ov-btn ghost" id="ov-help">How to play</button>' +
      '<p style="font-size:12.5px;margin-top:10px">Mouse, touch or keyboard · C codex · P pause · M mute</p>');
    paintCounts();
    $('ov-start').onclick = function () { CW.Audio.unlock(); newCampaign(); };
    $('ov-codex').onclick = function () { showCodex('start'); };
    $('ov-help').onclick = function () { showHelp(true); };
  }

  /* Codex: the numbers showcase — big blocks counted from data, then the
     full class / foe / terrain / upgrade / route tables. */
  function showCodex(from) {
    var big = counts().slice(0, 8).map(function (c) {
      return '<div class="codex-num"><b>' + c[0] + '</b><span>' + c[1] + '</span></div>';
    }).join('');
    var classRows = CW.SQUAD_ORDER.map(function (id) {
      var c = CW.CLASSES[id];
      return '<tr><td>' + c.icon + ' <b>' + c.name + '</b> ' + c.title + '</td>' +
        '<td>' + c.hp + '</td><td>' + c.move + '</td>' +
        '<td>' + esc(c.weapon.name) + ' ' + c.weapon.dmg[0] + '–' + c.weapon.dmg[1] +
        ' · rng ' + c.weapon.range[0] + '–' + c.weapon.range[1] + ' · ' + c.weapon.hit + '%</td>' +
        '<td>' + c.abilities.map(function (ab) {
          return ab.icon + ' ' + esc(ab.name) + (ab.cooldown ? ' (cd ' + ab.cooldown + ')' : '');
        }).join('<br>') + '</td></tr>';
    }).join('');
    var foeRows = Object.keys(CW.FOES).map(function (id) {
      var f = CW.FOES[id];
      return '<tr><td>' + f.icon + ' <b>' + f.title + '</b></td>' +
        '<td>' + f.hp + '</td><td>' + f.move + '</td>' +
        '<td>' + esc(f.weapon.name) + ' ' + f.weapon.dmg[0] + '–' + f.weapon.dmg[1] +
        ' · rng ' + f.weapon.range[0] + '–' + f.weapon.range[1] + ' · ' + f.weapon.hit + '%</td>' +
        '<td>' + f.ai + '</td><td>' + esc(f.blurb) + '</td></tr>';
    }).join('');
    var terrainRows = Object.keys(CW.TERRAIN).map(function (ch) {
      var t = CW.TERRAIN[ch];
      return '<tr><td><b>' + esc(t.name) + '</b></td><td>' +
        (t.blocked ? 'blocked' : 'cost ' + t.moveCost) + '</td><td>' +
        (t.cover ? '−' + t.cover + '% to be hit' : '—') + '</td><td>' +
        (t.height ? '+10% aim' : t.blocksSight ? 'blocks sight'
          : t.hazard ? 'burns occupant ' + t.hazard : '—') + '</td></tr>';
    }).join('');
    var statusRows = CW.STATUSES.map(function (s) {
      return '<span class="stat-chip">' + s.icon + ' <b>' + s.name + '</b> ' + esc(s.desc) + '</span>';
    }).join(' ');
    var upgradeRows = CW.UPGRADES.map(function (u) {
      return '<span class="stat-chip">' + u.icon + ' <b>' + esc(u.name) + '</b> ' + esc(u.desc) + '</span>';
    }).join(' ');
    var routeRows = CW.DISTRICTS.map(function (d, di) {
      var encs = CW.ENCOUNTERS.filter(function (e) { return e.district === di; })
        .map(function (e) {
          return esc(e.name) + ' (' + e.objective + ', ' + e.foes.length + ' foes)';
        }).join(' → ');
      return '<tr><td>' + d.icon + ' <b>' + esc(d.name) + '</b><br>' + esc(d.blurb) +
        '</td><td>' + encs + '</td></tr>';
    }).join('');
    showOverlay(
      '<div class="ov-kicker">CODEX</div><h2>Everything, counted</h2>' +
      '<p class="ov-hook">' + esc(CW.HOOK) + '</p>' +
      '<div class="codex-nums">' + big + '</div>' +
      '<div class="counts-strip" data-counts></div>' +
      '<h3 class="codex-h">Wardens — 4 classes × 4 abilities</h3>' +
      '<div class="codex-table"><table><tr><th>Warden</th><th>HP</th><th>Move</th><th>Weapon</th><th>Abilities</th></tr>' +
      classRows + '</table></div>' +
      '<h3 class="codex-h">The Ashen Host — 9 types, 9 AI behaviours</h3>' +
      '<div class="codex-table"><table><tr><th>Foe</th><th>HP</th><th>Move</th><th>Weapon</th><th>AI</th><th>Notes</th></tr>' +
      foeRows + '</table></div>' +
      '<h3 class="codex-h">Terrain — 7 types</h3>' +
      '<div class="codex-table"><table><tr><th>Terrain</th><th>Move</th><th>Cover</th><th>Effect</th></tr>' +
      terrainRows + '</table></div>' +
      '<h3 class="codex-h">Status effects — 6</h3><div class="codex-chips">' + statusRows + '</div>' +
      '<h3 class="codex-h">Draft upgrades — 12 (pick 1 of 3 after each win)</h3>' +
      '<div class="codex-chips">' + upgradeRows + '</div>' +
      '<h3 class="codex-h">Campaign — 4 districts × 3 encounters</h3>' +
      '<div class="codex-table"><table>' + routeRows + '</table></div>' +
      '<button class="ov-btn" id="ov-codex-close">CLOSE</button>');
    paintCounts();
    $('overlay-card').classList.add('wide');
    $('ov-codex-close').onclick = function () {
      $('overlay-card').classList.remove('wide');
      if (from === 'start') showStart();
      else { hideOverlay(); paused = false; }
    };
  }

  function showHelp(fromStart) {
    showOverlay(
      '<div class="ov-kicker">HOW TO PLAY</div><h2>Wardens’ Field Manual</h2>' +
      '<div class="help-grid">' +
      '<div><b>Your turn:</b> each warden has <b>2 AP</b>. Move, attack, use an ability, overwatch or wait — in any order.</div>' +
      '<div><b>Move:</b> select a warden, tap a <b>blue tile</b>. Pines and high ground cost 2 movement.</div>' +
      '<div><b>Attack:</b> tap a foe with a <b>red ring</b>. You always see hit % and damage before confirming.</div>' +
      '<div><b>Cover:</b> standing in cinder pines makes foes <b>−25%</b> to hit you. Ruins block sight entirely.</div>' +
      '<div><b>High ground:</b> shooting downhill is <b>+10%</b>; uphill −10%. Long shots past 4 tiles lose 4% per tile.</div>' +
      '<div><b>Intent forecast:</b> the panel lists every foe’s exact next action, in order — NEXT acts first. Dashed lines on the board point at their targets. Change the board and the forecast changes.</div>' +
      '<div><b>Abilities:</b> each warden has <b>4 abilities</b> (16 total) with cooldowns. Mark +2 taken, suppress −25%, burn 2/turn, shield absorbs, challenge pulls aim, cleanse clears statuses.</div>' +
      '<div><b>Objectives:</b> eliminate the Host, <b>hold</b> the lantern line for the stated turns, or <b>reach</b> the 🏮 exit tile — wiping the Host always works too.</div>' +
      '<div><b>Overwatch:</b> Bram and Sella can guard a lane and fire at the first foe that moves through it — it can interrupt a telegraphed move.</div>' +
      '<div><b>Campaign:</b> 12 encounters in 4 districts, maps generated per seed. Win, draft 1 of 3 upgrades (pool of 12), heal up. Downed wardens return at 40% HP.</div>' +
      '<div><b>Codex:</b> press <b>C</b> for every class, foe, terrain, status and upgrade, counted from the data.</div>' +
      '</div>' +
      '<button class="ov-btn" id="ov-close">GOT IT</button>');
    $('ov-close').onclick = function () {
      if (fromStart) showStart(); else { hideOverlay(); paused = false; }
    };
  }

  function showPause() {
    paused = true;
    showOverlay(
      '<div class="ov-kicker">PAUSED</div><h2>The ash holds its breath</h2>' +
      '<p>' + esc(state.mission.name) + ' · Turn ' + state.turn + ' · ' +
      foes().length + ' foes remain.</p>' +
      '<button class="ov-btn" id="ov-resume">▶ RESUME</button>' +
      '<button class="ov-btn ghost" id="ov-help2">How to play</button>' +
      '<button class="ov-btn ghost" id="ov-quit">Restart campaign</button>');
    $('ov-resume').onclick = function () { paused = false; hideOverlay(); };
    $('ov-help2').onclick = function () { showHelp(false); };
    $('ov-quit').onclick = function () { paused = false; state = null; showStart(); };
  }

  function showDraft() {
    var rng = CW.makeRng(campaign.seed + campaign.missionIdx * 131);
    var picks = rng.shuffle(CW.UPGRADES).slice(0, 3);
    var next = CW.ENCOUNTERS[campaign.missionIdx + 1];
    var nextDistrict = CW.DISTRICTS[next.district];
    showOverlay(
      '<div class="ov-kicker">VICTORY · ' + esc(state.mission.name.toUpperCase()) +
      ' · ENCOUNTER ' + (campaign.missionIdx + 1) + '/' + CW.ENCOUNTERS.length + '</div>' +
      '<div class="ov-art">🕯️</div><h2>The lanterns burn again</h2>' +
      '<p>' + esc(next.intro) + '</p>' +
      '<p><b>Choose one upgrade</b> (1 of 3 from a pool of ' + CW.UPGRADES.length +
      ') before ' + esc(nextDistrict.name) + ' — ' + esc(next.name) +
      ' (' + next.objective + '). The squad rests: +30% HP restored.</p>' +
      '<div class="counts-strip" data-counts></div>' +
      '<div class="draft">' + picks.map(function (u, i) {
        return '<button class="draft-card" data-pick="' + i + '">' +
          '<span class="d-ico">' + u.icon + '</span>' +
          '<span class="d-name">' + esc(u.name) + '</span>' +
          '<span class="d-desc">' + esc(u.desc) + '</span></button>';
      }).join('') + '</div>');
    paintCounts();
    Array.prototype.forEach.call($('overlay-card').querySelectorAll('.draft-card'), function (card) {
      card.onclick = function () {
        var upgrade = picks[+card.getAttribute('data-pick')];
        upgrade.apply(campaign.bonuses);
        // rest + upgrade healing, applied to carried HP
        CW.SQUAD_ORDER.forEach(function (id) {
          var maxHp = Sim.maxHpFor(campaign, id);
          var hp = campaign.squadHp[id];
          hp = hp == null || hp <= 0 ? Math.ceil(maxHp * 0.4) : hp;
          hp += Math.ceil(maxHp * 0.3) + campaign.bonuses.healNow;
          if (campaign.bonuses.fullHeal) hp = maxHp;
          campaign.squadHp[id] = Math.min(maxHp, hp);
        });
        campaign.bonuses.healNow = 0;
        campaign.bonuses.fullHeal = false;
        campaign.missionIdx += 1;
        CW.Audio.play('heal');
        startMission();
        ensureVisible($('board-wrap'), 'start');
      };
    });
  }

  function statsHtml() {
    var s = campaign.stats;
    var acc = s.shots ? Math.round(s.hits / s.shots * 100) : 0;
    return '<div class="ov-stats">' +
      '<div><b>' + s.kills + '</b><span>FOES FELLED</span></div>' +
      '<div><b>' + s.turns + '</b><span>TURNS</span></div>' +
      '<div><b>' + acc + '%</b><span>ACCURACY</span></div>' +
      '<div><b>' + s.heals + '</b><span>HP MENDED</span></div></div>';
  }

  function showCampaignVictory() {
    showOverlay(
      '<div class="ov-kicker">CAMPAIGN COMPLETE</div>' +
      '<div class="ov-art">🏮</div><h2>The coast is lit again</h2>' +
      '<p>The Ashlord is ash, the pyre is cold, and every lantern from the shore ' +
      'to the causeway burns steady. The wardens can finally rest.</p>' +
      statsHtml() +
      '<button class="ov-btn" id="ov-again">↺ PLAY AGAIN</button>');
    $('ov-again').onclick = function () { newCampaign(); };
  }

  function showDefeat() {
    showOverlay(
      '<div class="ov-kicker">DEFEAT</div>' +
      '<div class="ov-art">🌑</div><h2>The last lantern goes out…</h2>' +
      '<p>' + esc(state.mission.name) + ' has fallen. But lanterns can be relit: ' +
      'retry the mission with the squad as it arrived, or start the campaign anew.</p>' +
      statsHtml() +
      '<button class="ov-btn" id="ov-retry">↺ RETRY MISSION</button>' +
      '<button class="ov-btn ghost" id="ov-restart">Restart campaign</button>');
    $('ov-retry').onclick = function () {
      campaign.squadHp = JSON.parse(JSON.stringify(missionStartHp));
      startMission();
    };
    $('ov-restart').onclick = function () { newCampaign(); };
  }

  /* ---------------- view model & render loop ---------------- */
  function viewModel() {
    var view = {
      selected: selected, hover: hover, cursor: cursor,
      activeId: state ? state.activeId : null,
      phase: state ? state.phase : 'player',
      posOverride: posOverride,
      reachTiles: null, pathPreview: null, targetRings: [], blastPreview: null,
      threatTiles: null, intentLines: []
    };
    if (!state || state.over) return view;

    // telegraphed intent lines on the board during the player phase
    if (state.phase === 'player' && !busy) {
      view.intentLines = Sim.forecast(state).filter(function (d) {
        return d.target || d.kind === 'blast';
      }).map(function (d, i) {
        return { x1: d.foe.x, y1: d.foe.y,
                 x2: d.kind === 'blast' ? d.x : d.target.x,
                 y2: d.kind === 'blast' ? d.y : d.target.y,
                 kind: d.kind, next: i === 0 };
      });
    }

    // hovering a foe shows the tiles it threatens (move + weapon range)
    var hoverUnit = hover ? Sim.unitAt(state, hover.x, hover.y) : null;
    if (hoverUnit && hoverUnit.side === 'enemy' && state.phase === 'player' && !busy) {
      var reach = Sim.reachable(state, hoverUnit);
      var tiles = [{ x: hoverUnit.x, y: hoverUnit.y }];
      Object.keys(reach).forEach(function (k) { tiles.push(reach[k]); });
      var threat = {};
      tiles.forEach(function (t) {
        for (var y = 0; y < CW.GRID_H; y++) for (var x = 0; x < CW.GRID_W; x++) {
          var d = Sim.manhattan(t.x, t.y, x, y);
          if (d >= hoverUnit.weapon.range[0] && d <= hoverUnit.weapon.range[1] &&
              Sim.hasLoS(state, t.x, t.y, x, y)) threat[Sim.key(x, y)] = { x: x, y: y };
        }
      });
      view.threatTiles = Object.keys(threat).map(function (k) { return threat[k]; });
    }

    if (selected && state.phase === 'player' && !busy && !preview) {
      var rm = reachMap();
      if (rm && !armed) {
        view.reachTiles = Object.keys(rm).map(function (k) { return rm[k]; });
        if (hover && rm[Sim.key(hover.x, hover.y)]) {
          view.pathPreview = rm[Sim.key(hover.x, hover.y)].path;
        }
      }
      if (selected.ap >= 1) {
        var ab = armedAbility(selected);
        if (ab) {
          if (ab.kind === 'tile') {
            if (hover && Sim.inWeaponRange(selected, hover.x, hover.y, ab.range)) {
              view.blastPreview = blastTiles(hover.x, hover.y);
            }
          } else {
            view.targetRings = abilityTargets(selected, ab).map(function (t) {
              return { x: t.x, y: t.y, color: ab.kind === 'ally' ? '#5fd68a' : '#ffb454' };
            });
          }
        } else {
          view.targetRings = attackTargets(selected).map(function (t) {
            return { x: t.x, y: t.y, color: '#ff6b6b' };
          });
        }
      }
    }
    if (preview) {
      var t = preview.target;
      var pab = preview.kind === 'attack' ? null
        : Sim.abilityById(preview.unit, preview.kind);
      if (pab && pab.kind === 'tile') {
        view.blastPreview = blastTiles(t.x, t.y);
      } else if (t && t.x != null) {
        view.targetRings = [{ x: t.x, y: t.y, color: '#ffd76b' }];
      }
    }
    return view;
  }
  function blastTiles(cx, cy) {
    var out = [];
    for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
      var x = cx + dx, y = cy + dy;
      if (Sim.inBounds(x, y)) out.push({ x: x, y: y });
    }
    return out;
  }

  function frame() {
    if (state) renderer.draw(state, viewModel());
    requestAnimationFrame(frame);
  }

  /* ---------------- input wiring ---------------- */
  CW.Input.attach(canvas, function (action) {
    switch (action.type) {
      case 'tile': onTile(action.x, action.y); break;
      case 'hover': hover = action.tile; break;
      case 'cursor': {
        if (!state) break;
        var base = cursor || (selected ? { x: selected.x, y: selected.y } : { x: 0, y: 0 });
        cursor = {
          x: Math.max(0, Math.min(CW.GRID_W - 1, base.x + action.dx)),
          y: Math.max(0, Math.min(CW.GRID_H - 1, base.y + action.dy))
        };
        hover = cursor;
        break;
      }
      case 'confirmCursor': if (cursor) onTile(cursor.x, cursor.y); break;
      case 'selectIndex': {
        var list = players();
        if (list[action.index] && !busy && state.phase === 'player') selectUnit(list[action.index], true);
        break;
      }
      case 'selectNext': {
        if (busy || !state || state.phase !== 'player') break;
        var ready = players().filter(function (u) { return u.ap > 0; });
        var pool = ready.length ? ready : players();
        var idx = selected ? pool.indexOf(selected) : -1;
        selectUnit(pool[(idx + 1) % pool.length], true);
        break;
      }
      case 'endTurn': endTurn(); break;
      case 'ability': {
        // Q cycles through the selected warden's usable abilities
        if (!selected || busy || state.phase !== 'player') break;
        var usable = selected.abilities.filter(function (ab) {
          return abilityUsable(selected, ab);
        });
        if (!usable.length) break;
        var idx = usable.findIndex(function (ab) { return ab.id === armed; });
        var next = usable[(idx + 1) % usable.length];
        var btn = $('act-ab-' + next.id);
        if (btn && !btn.disabled) btn.click();
        break;
      }
      case 'codex':
        if ($('overlay').classList.contains('hidden')) showCodex('battle');
        break;
      case 'overwatch': {
        var o = $('act-overwatch');
        if (o && !o.disabled) o.click();
        break;
      }
      case 'pause':
        if (state && !state.over) {
          if (paused) { paused = false; hideOverlay(); } else showPause();
        }
        break;
      case 'mute': toggleMute(); break;
      case 'help': if (state) showHelp(false); break;
      case 'cancel':
        if (preview || armed) { preview = null; armed = null; refreshHud(); }
        else if (paused) { paused = false; hideOverlay(); }
        break;
    }
  });

  function toggleMute() {
    CW.Audio.unlock();
    var muted = CW.Audio.toggleMute();
    $('btn-mute').classList.toggle('off', muted);
    $('btn-mute').textContent = muted ? '✕' : '♪';
  }
  $('btn-end-turn').onclick = endTurn;
  $('btn-codex').onclick = function () {
    if ($('overlay').classList.contains('hidden')) showCodex('battle');
  };
  $('btn-mute').onclick = toggleMute;
  $('btn-pause').onclick = function () {
    if (state && !state.over) { if (paused) { paused = false; hideOverlay(); } else showPause(); }
  };
  $('btn-help').onclick = function () { showHelp(!state); };
  $('btn-restart').onclick = function () { state = null; paused = false; showStart(); };
  document.addEventListener('pointerdown', function () { CW.Audio.unlock(); }, { once: true });

  /* ---------------- screenshot scenes & self-test ----------------
     ?shot=1..4 stages deterministic mid-battle scenes for screenshots.
     ?test=1 plays a scripted turn and reports into the DOM. */
  function place(unit, x, y, hp) {
    // nudge to the nearest passable, unoccupied tile so staged scenes never
    // bury a unit inside a ruin on a generated map
    var best = null;
    for (var yy = 0; yy < CW.GRID_H; yy++) for (var xx = 0; xx < CW.GRID_W; xx++) {
      if (Sim.terrainAt(state, xx, yy).blocked) continue;
      var occ = Sim.unitAt(state, xx, yy);
      if (occ && occ.id !== unit.id) continue;
      var d = Sim.manhattan(xx, yy, x, y);
      if (!best || d < best.d) best = { x: xx, y: yy, d: d };
    }
    unit.x = best.x; unit.y = best.y;
    if (hp != null) unit.hp = hp;
  }
  function setupShot(n) {
    newCampaign(20261214);
    var p, e;
    var grab = function () {
      p = state.units.filter(function (u) { return u.side === 'player'; });
      e = state.units.filter(function (u) { return u.side === 'enemy'; });
    };
    grab();
    if (n === 1) { // cover-as-manual over the staged first field
      place(p[0], 3, 3); place(p[1], 4, 2); place(p[2], 2, 5); place(p[3], 1, 6);
      place(e[0], 6, 2, 8); place(e[1], 8, 4); place(e[2], 7, 6, 6);
      place(e[3], 9, 2); place(e[4], 6, 5, 7);
      refreshHud();
      showStart();
    } else if (n === 2) { // busiest battle: Ashlord finale, forecast + preview
      campaign.missionIdx = 11;
      startMission(); grab();
      place(p[0], 4, 4); place(p[1], 3, 2); place(p[2], 3, 5); place(p[3], 2, 6);
      place(e[0], 7, 3); place(e[1], 6, 4); place(e[2], 8, 2);
      place(e[3], 8, 5); place(e[4], 6, 6); place(e[5], 7, 5);
      place(e[6], 9, 3); place(e[7], 6, 2);
      p[0].hp = 17; p[0].status.shield = 6; p[1].hp = 12;
      e[0].status.marked = 2; e[5].status.burn = 2; e[1].status.suppressed = 2;
      state.turn = 4;
      selectUnit(p[1], false);
      showPreview('attack', p[1], e[0]);
      Sim.log(state, 'Sella marks the Ashlord — every hit lands +2. Read the forecast: his blast is telegraphed.', 'hl');
      refreshHud();
    } else if (n === 3) { // fireball blast preview, Emberwood vent field
      campaign.missionIdx = 7;
      startMission(); grab();
      place(p[0], 3, 4); place(p[1], 2, 2); place(p[2], 4, 5); place(p[3], 2, 6);
      place(e[0], 7, 4); place(e[1], 8, 3, 8); place(e[2], 7, 5);
      place(e[3], 6, 6); place(e[4], 9, 2); place(e[5], 8, 6); place(e[6], 8, 5, 17);
      p[0].status.shield = 6; e[6].status.marked = 2;
      state.turn = 3;
      selectUnit(p[2], false);
      armed = 'fireball';
      hover = { x: 7, y: 4 };
      showPreview('fireball', p[2], { x: 7, y: 4 });
      Sim.log(state, 'Odo gathers the ember — the Host is clustered on the vents.', 'hl');
      refreshHud();
    } else if (n === 4) { // codex numbers showcase
      refreshHud();
      showCodex('battle');
    } else if (n === 5) { // upgrade draft between encounters
      Sim.bankSquadHp(state);
      state.phase = 'won'; state.over = true; state.result = 'won';
      showDraft();
      refreshHud();
    }
    $('banner').classList.add('hidden');
    window.scrollTo(0, 0);
  }

  function runSelfTest() {
    var out = [];
    var check = function (name, ok) { out.push((ok ? 'PASS' : 'FAIL') + ' ' + name); };
    newCampaign(424242);
    check('encounter starts, 4 wardens', players().length === 4);
    check('foes present', foes().length === CW.ENCOUNTERS[0].foes.length);
    // content counts, computed from data
    var c = counts();
    var countOf = function (label) {
      return c.filter(function (x) { return x[1] === label; })[0][0];
    };
    check('12 encounters = 4 districts x 3',
      countOf('ENCOUNTERS') === 12 && countOf('DISTRICTS') === 4 &&
      CW.ENCOUNTERS.length === CW.DISTRICTS.length * 3);
    check('16 abilities (4x4)', countOf('ABILITIES') === 16);
    check('9 foe types / 9 AI', countOf('FOE TYPES') === 9 && countOf('AI BEHAVIOURS') === 9);
    check('12 upgrades, 3 objectives, 6 statuses, 7 terrains',
      countOf('UPGRADES') === 12 && countOf('OBJECTIVE TYPES') === 3 &&
      countOf('STATUS EFFECTS') === 6 && countOf('TERRAINS') === 7);
    check('80 tiles, 960 campaign tiles',
      countOf('TILES A FIELD') === 80 && countOf('CAMPAIGN TILES') === 960);
    // every encounter generates a connected field with room for its foes
    var genOk = true;
    for (var ei = 0; ei < CW.ENCOUNTERS.length; ei++) {
      var probeCampaign = Sim.createCampaign(1000 + ei);
      probeCampaign.missionIdx = ei;
      var probe = Sim.startMission(probeCampaign);
      if (Sim.living(probe, 'enemy').length !== CW.ENCOUNTERS[ei].foes.length) genOk = false;
      if (probe.objective.type === 'reach' && !probe.objective.exit) genOk = false;
    }
    check('all 12 encounters generate', genOk);
    // intent forecast: one row per foe, deterministic across calls
    var fc1 = Sim.forecast(state), fc2 = Sim.forecast(state);
    check('forecast covers every foe', fc1.length === foes().length);
    check('forecast deterministic', fc1.every(function (d, i) {
      return d.kind === fc2[i].kind &&
        (!d.target || (fc2[i].target && d.target.id === fc2[i].target.id));
    }));
    var bram = players()[0];
    var reach = Sim.reachable(state, bram);
    check('reachable tiles computed', Object.keys(reach).length > 3);
    var dest = Object.keys(reach).map(function (k) { return reach[k]; })
      .sort(function (a, b) { return b.x - a.x; })[0];
    var ev = Sim.doMove(state, bram, dest);
    check('move applies, AP spent', !!ev && bram.ap === 1 && bram.x === dest.x);
    // teleport a foe into range and attack until a hit lands (bounded)
    var foe = foes()[0];
    foe.x = bram.x + 1; foe.y = bram.y;
    var hpBefore = foe.hp, attacked = false;
    for (var i = 0; i < 6 && foe.alive; i++) {
      bram.ap = 2;
      if (Sim.doAttack(state, bram, foe)) attacked = true;
    }
    check('attack resolves', attacked);
    check('damage or misses logged', state.log.length > 3);
    check('hit chance clamped', Sim.hitChance(state, bram, foe) >= 5 &&
      Sim.hitChance(state, bram, foe) <= 95);
    // abilities: fireball, heal, mark, ignite, shield, cleanse, overwatch
    var odo = players()[2], wren = players()[3], sella = players()[1];
    odo.x = 4; odo.y = 4; odo.ap = 2; odo.cooldowns.fireball = 0;
    var fb = Sim.doAbility(state, odo, 'fireball', { x: 6, y: 4 });
    check('fireball casts', !!fb && odo.cooldowns.fireball > 0);
    bram.hp = 5; wren.x = bram.x; wren.y = Math.min(7, bram.y + 1);
    wren.ap = 2;
    var heal = Sim.doAbility(state, wren, 'heal', bram);
    check('heal restores HP', !!heal && bram.hp > 5);
    var markTarget = foes().filter(function (f) {
      return Sim.canShoot(state, sella, f, [2, 6]);
    })[0];
    if (!markTarget) { // stage one in bow range with clear sight
      markTarget = foes()[0];
      markTarget.x = Math.min(9, sella.x + 3); markTarget.y = sella.y;
    }
    sella.ap = 2; sella.cooldowns.mark = 0;
    var markEv = Sim.doAbility(state, sella, 'mark', markTarget);
    check('mark applies +2 status', !!markEv && markTarget.status.marked > 0);
    odo.ap = 2; odo.cooldowns.ignite = 0;
    odo.x = Math.max(0, markTarget.x - 3); odo.y = markTarget.y;
    var igniteEv = Sim.doAbility(state, odo, 'ignite', markTarget);
    check('ignite burns', !!igniteEv && markTarget.status.burn > 0);
    wren.ap = 2; wren.cooldowns.ward = 0;
    var wardEv = Sim.doAbility(state, wren, 'ward', bram);
    check('dawn ward shields', !!wardEv && bram.status.shield >= 7);
    bram.status.burn = 2; bram.status.marked = 2;
    wren.ap = 2; wren.cooldowns.cleanse = 0;
    var cleanseEv = Sim.doAbility(state, wren, 'cleanse', bram);
    check('cleanse clears statuses', !!cleanseEv &&
      bram.status.burn === 0 && bram.status.marked === 0);
    sella.ap = 2;
    check('overwatch sets', !!Sim.doOverwatch(state, sella) && sella.overwatch);
    // objectives: reach + defend resolve truthfully
    var reachCampaign = Sim.createCampaign(777);
    reachCampaign.missionIdx = 1; // reach encounter
    var reachState = Sim.startMission(reachCampaign);
    var runner = Sim.living(reachState, 'player')[0];
    var exit = reachState.objective.exit;
    // stage the runner beside the exit and really move onto it
    var beside = [[-1, 0], [0, -1], [0, 1]].map(function (d) {
      return { x: exit.x + d[0], y: exit.y + d[1] };
    }).filter(function (t) {
      return Sim.inBounds(t.x, t.y) && !Sim.terrainAt(reachState, t.x, t.y).blocked &&
        !Sim.unitAt(reachState, t.x, t.y);
    })[0];
    runner.x = beside.x; runner.y = beside.y; runner.ap = 2;
    reachState.phase = 'player';
    var reachMove = Sim.doMove(reachState, runner, exit);
    check('reach objective wins on exit tile', !!reachMove &&
      reachState.over && reachState.result === 'won');
    var defendCampaign = Sim.createCampaign(888);
    defendCampaign.missionIdx = 2; // defend, hold 6
    var defendState = Sim.startMission(defendCampaign);
    defendState.turn = defendState.objective.holdTurns;
    Sim.beginPlayerPhase(defendState);
    check('defend objective wins after hold', defendState.over &&
      defendState.result === 'won');
    // full enemy phase through the real UI path
    busy = false; state.phase = 'player';
    players().forEach(function (u) { u.ap = 0; });
    endTurn();
    var waited = 0;
    var poll = setInterval(function () {
      waited += 250;
      if ((state.phase === 'player' && !busy) || state.over || waited > 20000) {
        clearInterval(poll);
        check('enemy phase completes back to player', state.phase === 'player' || state.over);
        check('turn advanced', state.turn >= 2 || state.over);
        var div = document.createElement('div');
        div.id = 'test-result';
        div.textContent = out.join(' | ');
        document.body.appendChild(div);
        document.title = out.some(function (l) { return l.indexOf('FAIL') === 0; })
          ? 'TEST FAIL' : 'TEST PASS';
      }
    }, 250);
  }

  /* ?uitest=1 — scripted DOM click-through: cover → start → select →
     move on canvas → ability arm → end turn → enemy phase → codex → mute. */
  function runUiTest() {
    var out = [];
    var check = function (name, ok) { out.push((ok ? 'PASS' : 'FAIL') + ' ' + name); };
    var clickTile = function (x, y) {
      var rect = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true,
        clientX: rect.left + (x + 0.5) / CW.GRID_W * rect.width,
        clientY: rect.top + (y + 0.5) / CW.GRID_H * rect.height
      }));
    };
    var waitFor = function (cond, timeoutMs, done) {
      var waited = 0;
      var poll = setInterval(function () {
        waited += 200;
        if (cond() || waited > timeoutMs) { clearInterval(poll); done(cond()); }
      }, 200);
    };
    newCampaign(20261214);
    showStart();
    check('cover shows hook + counts',
      $('overlay-card').textContent.indexOf('telegraphs its next shot') >= 0 &&
      $('overlay-card').textContent.indexOf('12 ENCOUNTERS') >= 0);
    $('ov-start').click();
    check('start hides cover', $('overlay').classList.contains('hidden'));
    check('forecast panel populated',
      $('forecast').textContent.indexOf('INTENT FORECAST') >= 0 &&
      $('forecast').querySelectorAll('.fc-row').length === foes().length);
    check('counts bar populated',
      $('counts-bar').textContent.indexOf('16 ABILITIES') >= 0);
    var bram = players()[0];
    var from = { x: bram.x, y: bram.y };
    var reach = Sim.reachable(state, bram);
    var dest = Object.keys(reach).map(function (k) { return reach[k]; })
      .sort(function (a, b) { return b.x - a.x; })[0];
    clickTile(dest.x, dest.y);
    waitFor(function () { return !busy; }, 6000, function () {
      check('canvas click moves warden', bram.x === dest.x && bram.y === dest.y &&
        (bram.x !== from.x || bram.y !== from.y));
      // select Sella via squad row, arm an ability if one is usable
      var sellaBtn = $('squad-row').querySelectorAll('.sq-btn')[1];
      sellaBtn.click();
      check('squad row selects Sella', selected && selected.name === 'Sella');
      // stage a foe in bow range, then cast Mark Prey through the real UI:
      // arm button → click foe tile → CONFIRM preview
      var sella = selected;
      var prey = foes()[0];
      prey.x = Math.min(9, sella.x + 3); prey.y = sella.y;
      refreshHud();
      var abBtn = $('act-ab-mark');
      check('ability button usable (Mark Prey)', !!abBtn && !abBtn.disabled);
      abBtn.click();
      check('ability button arms Mark Prey', armed === 'mark');
      clickTile(prey.x, prey.y);
      check('clicking foe opens preview', !!preview && preview.kind === 'mark');
      $('pv-confirm').click();
      waitFor(function () { return !busy; }, 6000, function () {
        check('Mark Prey cast through UI marks foe', prey.status.marked > 0);
        finishUiTest();
      });
    });
    var finishUiTest = function () {
      $('btn-end-turn').click();
      waitFor(function () {
        return (state.phase === 'player' && !busy && state.turn >= 2) || state.over;
      }, 25000, function (ok) {
        check('end turn → enemy phase → turn 2', ok);
        $('btn-codex').click();
        check('codex opens with numbers',
          !$('overlay').classList.contains('hidden') &&
          $('overlay-card').textContent.indexOf('Everything, counted') >= 0);
        $('ov-codex-close').click();
        check('codex closes', $('overlay').classList.contains('hidden'));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm' }));
        check('M mutes', CW.Audio.isMuted());
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm' }));
        check('M unmutes', !CW.Audio.isMuted());
        var div = document.createElement('div');
        div.id = 'test-result';
        div.textContent = out.join(' | ');
        document.body.appendChild(div);
        document.title = out.some(function (l) { return l.indexOf('FAIL') === 0; })
          ? 'TEST FAIL' : 'TEST PASS';
      });
    };
  }

  /* ---------------- boot ---------------- */
  window.__CW = { Sim: Sim, counts: counts, getState: function () { return state; },
    getCampaign: function () { return campaign; }, newCampaign: newCampaign };
  paintCounts();
  if (params.get('shot')) {
    setupShot(+params.get('shot'));
  } else if (params.get('uitest')) {
    runUiTest();
  } else if (params.get('test')) {
    runSelfTest();
  } else {
    // stage mission 1 behind the start overlay so the first screen is alive
    newCampaign(20261214);
    showStart();
  }
  frame();
})();

/* Cinderward Tactics — game shell: HUD, overlays, animation queue, turn flow.
   Simulation lives in sim.js, drawing in render.js, input mapping in
   input.js; this file wires them together and owns presentation state. */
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
    $('mission-line').textContent = state.mission.name + ' · Mission ' +
      (campaign.missionIdx + 1) + ' of ' + CW.MISSIONS.length;
    $('objective').innerHTML = '<b>Objective:</b> ' + state.mission.objective;
    hideOverlay();
    selectUnit(players()[0], false);
    refreshHud();
    showBanner(state.mission.name.split('·')[1].trim().toUpperCase(), 1400);
  }

  function onMissionWon() {
    CW.Audio.play('win');
    Sim.bankSquadHp(state);
    if (campaign.missionIdx >= CW.MISSIONS.length - 1) {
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
  function abilityTargets(unit) {
    if (!unit.ability || unit.cooldown > 0 || unit.ap < 1) return [];
    var ab = unit.ability;
    if (ab.id === 'heal') {
      return players().filter(function (p) {
        return p.hp < p.maxHp && Sim.inWeaponRange(unit, p.x, p.y, ab.range);
      });
    }
    return foes().filter(function (f) { return Sim.canShoot(state, unit, f, ab.range); });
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

    if (unit && unit.side === 'player') {
      if (armed === 'ability' && selected && selected.ability.id === 'heal' &&
          abilityTargets(selected).indexOf(unit) >= 0) {
        showPreview('ability', selected, unit);
      } else {
        selectUnit(unit, false);
      }
      return;
    }
    if (unit && unit.side === 'enemy') {
      if (selected && selected.ap >= 1) {
        if (armed === 'ability' && abilityTargets(selected).indexOf(unit) >= 0) {
          showPreview('ability', selected, unit); return;
        }
        if (armed !== 'ability' && Sim.canShoot(state, selected, unit)) {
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
    if (selected && armed === 'ability' && selected.ability.id === 'fireball') {
      var ab = selected.ability;
      if (Sim.inWeaponRange(selected, x, y, ab.range) &&
          Sim.hasLoS(state, selected.x, selected.y, x, y)) {
        showPreview('ability', selected, { x: x, y: y });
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
      : Sim.doAbility(state, p.unit, p.target);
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
    Sim.beginEnemyPhase(state);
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
    setTimeout(step, 700);
  }
  function finishEnemyPhase() {
    state.activeId = null;
    if (state.over) { afterAction(); return; }
    Sim.beginPlayerPhase(state);
    CW.Audio.play('turn');
    showBanner('WARDENS’ TURN', 950);
    busy = false;
    var first = players().filter(function (u) { return u.ap > 0; })[0] || players()[0];
    if (first) selectUnit(first, false);
    refreshHud();
    ensureVisible($('board-wrap'), 'start');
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
    $('turn-count').textContent = 'Turn ' + state.turn +
      ' · Foes ' + foes().length + '/' + state.units.filter(function (u) { return u.side === 'enemy'; }).length;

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
    renderSquad();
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
      if (u.ability) chips.push(u.icon + ' <b>' + esc(u.ability.name) + '</b>' +
        (u.cooldown > 0 ? ' (cd ' + u.cooldown + ')' : ''));
    }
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
    if (p.kind === 'attack' || (p.kind === 'ability' && u.ability.id !== 'heal' && u.ability.id !== 'fireball')) {
      var ignoreCover = p.kind === 'ability' && u.ability.id === 'pierce';
      var chance = Sim.hitChance(state, u, t, { ignoreCover: ignoreCover });
      var dmg = Sim.damageRange(state, u,
        p.kind === 'ability' ? (u.ability.id === 'pierce' ? 2 : -2) : 0);
      var name = p.kind === 'attack' ? u.weapon.name : u.ability.name;
      html = '<h3>' + u.icon + ' ' + esc(name) + ' → ' + esc(t.name) + '</h3>' +
        '<div class="pv-row"><span>Hit chance</span><span class="pv-big">' + chance + '%</span></div>' +
        '<div class="pv-row"><span>Damage</span><b>' + dmg[0] + '–' + dmg[1] + ' (crit ×1.5, 10%)</b></div>' +
        '<div class="pv-row"><span>Target HP</span><b>' + t.hp + ' / ' + t.maxHp + '</b></div>' +
        previewNotes(u, t, ignoreCover).map(function (n) {
          return '<div class="pv-row"><span>·</span><span>' + esc(n) + '</span></div>';
        }).join('') +
        (p.kind === 'ability' && u.ability.id === 'bash'
          ? '<div class="pv-row"><span>On hit</span><b>stuns for 1 turn</b></div>' : '');
    } else if (u.ability.id === 'heal') {
      var amount = Math.min(7, t.maxHp - t.hp);
      html = '<h3>✚ Kindle → ' + esc(t.name) + '</h3>' +
        '<div class="pv-row"><span>Heals</span><span class="pv-big">+' + amount + ' HP</span></div>' +
        '<div class="pv-row"><span>Target HP</span><b>' + t.hp + ' → ' + (t.hp + amount) + ' / ' + t.maxHp + '</b></div>';
    } else { // fireball
      var victims = [];
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        var v = Sim.unitAt(state, t.x + dx, t.y + dy);
        if (v) victims.push(v);
      }
      html = '<h3>🔥 Fireball → 3×3 blast</h3>' +
        '<div class="pv-row"><span>Damage</span><span class="pv-big">5</span></div>' +
        '<div class="pv-row"><span>Caught in blast</span><b>' +
        (victims.length ? victims.map(function (v) {
          return esc(v.name) + (v.side === 'player' ? ' (ally!)' : '');
        }).join(', ') : 'nobody') + '</b></div>' +
        '<div class="pv-row"><span>Note</span><span>always hits · friendly fire</span></div>';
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
    var abTargets = abilityTargets(u);
    var ab = u.ability;
    var abReady = ab && u.cooldown <= 0 && u.ap >= 1 &&
      (ab.id === 'fireball' || abTargets.length > 0);
    var btn = function (id, name, desc, disabled, armedCls) {
      return '<button class="act-btn' + (armedCls ? ' armed' : '') + '" id="' + id + '"' +
        (disabled ? ' disabled' : '') + '><span class="a-name">' + name +
        '</span><span class="a-desc">' + desc + '</span></button>';
    };
    el.innerHTML =
      btn('act-attack', '⚔ Attack', targets.length
        ? targets.length + ' foe' + (targets.length > 1 ? 's' : '') + ' in range — tap one'
        : 'No foe in range / sight', u.ap < 1 || targets.length === 0, armed === 'attack') +
      btn('act-ability', u.icon + ' ' + esc(ab.name),
        u.cooldown > 0 ? 'Cooldown ' + u.cooldown + ' turn' + (u.cooldown > 1 ? 's' : '') : esc(ab.desc),
        !abReady, armed === 'ability') +
      btn('act-overwatch', '👁 Overwatch',
        u.canOverwatch ? 'Fire at first foe that moves in range (−10%)' : u.title + ' cannot overwatch',
        u.ap < 1 || !u.canOverwatch, false) +
      btn('act-wait', '⏳ Wait', 'End this warden’s activation', u.ap < 1, false);
    $('act-attack').onclick = function () {
      armed = armed === 'attack' ? null : 'attack'; preview = null;
      CW.Audio.play('select'); refreshHud();
      ensureVisible($('board-wrap'), 'start');
    };
    $('act-ability').onclick = function () {
      armed = armed === 'ability' ? null : 'ability'; preview = null;
      CW.Audio.play('select'); refreshHud();
      ensureVisible($('board-wrap'), 'start');
    };
    $('act-overwatch').onclick = function () {
      if (!busy) runAction(Sim.doOverwatch(state, u));
    };
    $('act-wait').onclick = function () {
      if (!busy) runAction(Sim.doWait(state, u));
    };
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
        '<div class="r-name">' + c.name + '</div>' +
        '<div class="r-role">' + c.title + '<br>' + esc(c.blurb) + '</div></div>';
    }).join('') + '</div>';
  }

  function showStart() {
    showOverlay(
      '<div class="ov-kicker">TURN-BASED TACTICS</div>' +
      '<div class="ov-art">🕯️</div>' +
      '<h2>CINDERWARD TACTICS</h2>' +
      '<p>Ash is swallowing the coast, one lantern at a time. Command four wardens ' +
      'through <b>three grid battles</b> against the Ashen Host: use cover, take the ' +
      'high ground, combine abilities, and draft an upgrade after every victory.</p>' +
      rosterHtml() +
      '<button class="ov-btn" id="ov-start">▶ &nbsp;BEGIN THE CAMPAIGN</button>' +
      '<button class="ov-btn ghost" id="ov-help">How to play</button>' +
      '<p style="font-size:12.5px;margin-top:10px">Mouse, touch or keyboard · P pause · M mute</p>');
    $('ov-start').onclick = function () { CW.Audio.unlock(); newCampaign(); };
    $('ov-help').onclick = function () { showHelp(true); };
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
      '<div><b>Abilities:</b> Shield Bash stuns, Piercing Shot ignores cover, Fireball blasts 3×3 (friendly fire!), Kindle heals.</div>' +
      '<div><b>Overwatch:</b> Bram and Sella can guard a lane and fire at the first foe that moves through it.</div>' +
      '<div><b>Campaign:</b> win a mission, draft 1 of 3 upgrades, heal up. Downed wardens return at 40% HP next mission.</div>' +
      '</div>' +
      '<button class="ov-btn" id="ov-close">GOT IT</button>');
    $('ov-close').onclick = function () {
      if (fromStart && !state) showStart(); else { hideOverlay(); paused = false; }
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
    var next = CW.MISSIONS[campaign.missionIdx + 1];
    showOverlay(
      '<div class="ov-kicker">VICTORY · ' + esc(state.mission.name.toUpperCase()) + '</div>' +
      '<div class="ov-art">🕯️</div><h2>The lanterns burn again</h2>' +
      '<p>' + esc(next.intro) + '</p>' +
      '<p><b>Choose one upgrade</b> before ' + esc(next.name) + '. The squad rests: +30% HP restored.</p>' +
      '<div class="draft">' + picks.map(function (u, i) {
        return '<button class="draft-card" data-pick="' + i + '">' +
          '<span class="d-ico">' + u.icon + '</span>' +
          '<span class="d-name">' + esc(u.name) + '</span>' +
          '<span class="d-desc">' + esc(u.desc) + '</span></button>';
      }).join('') + '</div>');
    Array.prototype.forEach.call($('overlay-card').querySelectorAll('.draft-card'), function (card) {
      card.onclick = function () {
        var upgrade = picks[+card.getAttribute('data-pick')];
        upgrade.apply(campaign.bonuses);
        // rest + upgrade healing, applied to carried HP
        CW.SQUAD_ORDER.forEach(function (id) {
          var maxHp = CW.CLASSES[id].hp + campaign.bonuses.maxHp;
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
      reachTiles: null, pathPreview: null, targetRings: [], blastPreview: null, threatTiles: null
    };
    if (!state || state.over) return view;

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
      if (rm && armed !== 'attack' && armed !== 'ability') {
        view.reachTiles = Object.keys(rm).map(function (k) { return rm[k]; });
        if (hover && rm[Sim.key(hover.x, hover.y)]) {
          view.pathPreview = rm[Sim.key(hover.x, hover.y)].path;
        }
      }
      if (selected.ap >= 1) {
        if (armed === 'ability') {
          if (selected.ability.id === 'fireball') {
            if (hover && Sim.inWeaponRange(selected, hover.x, hover.y, selected.ability.range)) {
              view.blastPreview = blastTiles(hover.x, hover.y);
            }
          } else {
            view.targetRings = abilityTargets(selected).map(function (t) {
              return { x: t.x, y: t.y, color: selected.ability.id === 'heal' ? '#5fd68a' : '#ffb454' };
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
      if (preview.unit.ability && preview.kind === 'ability' && preview.unit.ability.id === 'fireball') {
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
        var b = $('act-ability');
        if (b && !b.disabled) b.click();
        break;
      }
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
  function place(unit, x, y, hp) { unit.x = x; unit.y = y; if (hp != null) unit.hp = hp; }
  function setupShot(n) {
    newCampaign(20261214);
    var p = state.units.filter(function (u) { return u.side === 'player'; });
    var e = state.units.filter(function (u) { return u.side === 'enemy'; });
    if (n === 1) { // cover: ranger aiming from high ground, preview open
      place(p[0], 3, 3); place(p[1], 4, 2); place(p[2], 2, 5); place(p[3], 1, 6);
      place(e[0], 6, 2, 8); place(e[1], 8, 4); place(e[2], 7, 6, 6);
      place(e[3], 9, 2); place(e[4], 6, 5, 7);
      p[0].hp = 19;
      selectUnit(p[1], false);
      showPreview('attack', p[1], e[0]);
      Sim.log(state, 'Sella takes the ridge — high ground, clear shot.', 'hl');
      refreshHud();
    } else if (n === 2) { // movement + ranges: vanguard selected, reach shown
      place(p[0], 4, 4); place(p[1], 3, 2); place(p[2], 2, 5); place(p[3], 3, 6);
      place(e[0], 6, 4, 9); place(e[1], 8, 3); place(e[2], 7, 6);
      place(e[3], 9, 2, 6); place(e[4], 6, 6, 10);
      p[2].overwatch = false; p[1].overwatch = true; p[1].ap = 0;
      selectUnit(p[0], false);
      hover = { x: 5, y: 4 };
      Sim.log(state, 'Bram advances through the pines. Sella covers the lane.', 'hl');
      refreshHud();
    } else if (n === 3) { // fireball blast preview on clustered foes, mission 2
      campaign.missionIdx = 1;
      startMission();
      p = state.units.filter(function (u) { return u.side === 'player'; });
      e = state.units.filter(function (u) { return u.side === 'enemy'; });
      place(p[0], 3, 4); place(p[1], 2, 2); place(p[2], 4, 5); place(p[3], 2, 6);
      place(e[0], 7, 4); place(e[1], 8, 3, 8); place(e[2], 7, 5);
      place(e[3], 9, 2); place(e[4], 9, 6); place(e[5], 6, 7); place(e[6], 8, 5, 17);
      selectUnit(p[2], false);
      armed = 'ability';
      hover = { x: 7, y: 4 };
      showPreview('ability', p[2], { x: 7, y: 4 });
      Sim.log(state, 'Odo gathers the ember — the Host is clustered in the ruins.', 'hl');
      refreshHud();
    } else if (n === 4) { // upgrade draft between missions
      Sim.bankSquadHp(state);
      state.phase = 'won'; state.over = true; state.result = 'won';
      showDraft();
      refreshHud();
    }
    $('banner').classList.add('hidden');
  }

  function runSelfTest() {
    var out = [];
    var check = function (name, ok) { out.push((ok ? 'PASS' : 'FAIL') + ' ' + name); };
    newCampaign(424242);
    check('mission starts, 4 wardens', players().length === 4);
    check('foes present', foes().length === 5);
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
    // fireball + heal + overwatch
    var odo = players()[2], wren = players()[3];
    odo.x = 4; odo.y = 4; odo.ap = 2; odo.cooldown = 0;
    var fb = Sim.doAbility(state, odo, { x: 6, y: 4 });
    check('fireball casts', !!fb && odo.cooldown > 0);
    bram.hp = 5; wren.x = bram.x; wren.y = Math.min(7, bram.y + 1);
    wren.ap = 2; wren.cooldown = 0;
    var heal = Sim.doAbility(state, wren, bram);
    check('heal restores HP', !!heal && bram.hp > 5);
    var sella = players()[1];
    sella.ap = 2;
    check('overwatch sets', !!Sim.doOverwatch(state, sella) && sella.overwatch);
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

  /* ---------------- boot ---------------- */
  window.__CW = { Sim: Sim, getState: function () { return state; },
    getCampaign: function () { return campaign; }, newCampaign: newCampaign };
  if (params.get('shot')) {
    setupShot(+params.get('shot'));
  } else if (params.get('test')) {
    runSelfTest();
  } else {
    // stage mission 1 behind the start overlay so the first screen is alive
    newCampaign(20261214);
    showStart();
  }
  frame();
})();

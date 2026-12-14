/* Cinderward Tactics — canvas renderer. Draws the battlefield, terrain,
   range overlays and unit tokens from simulation state plus a view model
   (selection, hover, animation overrides). Owns transient FX: projectiles,
   floating damage numbers, particles and blast flashes. */
(function () {
  'use strict';
  var CW = (window.CW = window.CW || {});
  var TILE = 96;

  function hash(x, y, salt) {
    var n = Math.sin(x * 127.1 + y * 311.7 + (salt || 0) * 74.7) * 43758.5453;
    return n - Math.floor(n);
  }

  function create(canvas) {
    var ctx = canvas.getContext('2d');
    var floaters = [], particles = [], projectiles = [], flashes = [];

    function tileCenter(x, y) { return { px: x * TILE + TILE / 2, py: y * TILE + TILE / 2 }; }

    /* ---------- terrain ---------- */
    function drawTile(state, x, y, time) {
      var ch = state.map[y][x];
      var px = x * TILE, py = y * TILE;
      var checker = (x + y) % 2 === 0;
      var base = checker ? '#2b3040' : '#272c3a';
      if (ch === 'T') base = checker ? '#24382e' : '#21342a';
      if (ch === '^') base = checker ? '#4a3f30' : '#443a2c';
      if (ch === '~') base = checker ? '#1d2c3d' : '#1a2838';
      if (ch === '#') base = '#33333d';
      if (ch === 'r') base = checker ? '#35313a' : '#302c35';
      if (ch === 'v') base = checker ? '#3d2a24' : '#382620';
      ctx.fillStyle = base;
      ctx.fillRect(px, py, TILE, TILE);

      // ash speckles / ground texture, deterministic per tile
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      for (var i = 0; i < 5; i++) {
        var sx = px + 8 + hash(x, y, i) * (TILE - 16);
        var sy = py + 8 + hash(y, x, i + 9) * (TILE - 16);
        ctx.beginPath(); ctx.arc(sx, sy, 1.6 + hash(x, y, i + 20) * 2.2, 0, 7); ctx.fill();
      }

      if (ch === 'T') drawPines(px, py, x, y);
      else if (ch === '^') drawHill(px, py);
      else if (ch === '#') drawRuin(px, py, x, y);
      else if (ch === '~') drawWater(px, py, x, y, time);
      else if (ch === 'r') drawRubble(px, py, x, y);
      else if (ch === 'v') drawVent(px, py, x, y, time);

      ctx.strokeStyle = 'rgba(10,12,18,0.55)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px + 0.75, py + 0.75, TILE - 1.5, TILE - 1.5);
    }

    function drawPines(px, py, x, y) {
      var spots = [[0.3, 0.34, 30], [0.66, 0.3, 24], [0.5, 0.62, 34], [0.24, 0.72, 20], [0.76, 0.7, 22]];
      spots.forEach(function (s, i) {
        var cx = px + s[0] * TILE + (hash(x, y, i) - 0.5) * 8;
        var cy = py + s[1] * TILE;
        var h = s[2];
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.beginPath(); ctx.ellipse(cx, cy + h * 0.42, h * 0.34, h * 0.12, 0, 0, 7); ctx.fill();
        ctx.fillStyle = '#5a4030';
        ctx.fillRect(cx - 2.5, cy + h * 0.22, 5, h * 0.24);
        for (var tier = 0; tier < 3; tier++) {
          var w = h * (0.62 - tier * 0.16), ty = cy + h * 0.3 - tier * h * 0.3;
          ctx.fillStyle = ['#2e5d43', '#35704f', '#3f855c'][tier];
          ctx.beginPath();
          ctx.moveTo(cx - w / 2, ty); ctx.lineTo(cx + w / 2, ty); ctx.lineTo(cx, ty - h * 0.42);
          ctx.closePath(); ctx.fill();
        }
        ctx.fillStyle = 'rgba(255,170,80,0.5)';
        ctx.beginPath(); ctx.arc(cx, cy - h * 0.52, 2.2, 0, 7); ctx.fill();
      });
      badge(px, py, '🛡', 'rgba(95,214,138,0.9)');
    }

    function drawHill(px, py) {
      ctx.fillStyle = 'rgba(255,214,140,0.13)';
      ctx.beginPath();
      ctx.moveTo(px + 10, py + TILE - 14);
      ctx.lineTo(px + TILE / 2, py + 16);
      ctx.lineTo(px + TILE - 10, py + TILE - 14);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(255,205,120,0.55)';
      ctx.lineWidth = 3; ctx.lineCap = 'round';
      [0.34, 0.52, 0.7].forEach(function (f) {
        var w = TILE * (f - 0.12);
        ctx.beginPath();
        ctx.moveTo(px + TILE / 2 - w / 2, py + TILE * f);
        ctx.lineTo(px + TILE / 2, py + TILE * f - 13);
        ctx.lineTo(px + TILE / 2 + w / 2, py + TILE * f);
        ctx.stroke();
      });
      badge(px, py, '▲', 'rgba(255,205,120,0.95)');
    }

    function drawRuin(px, py, x, y) {
      ctx.fillStyle = '#454552';
      ctx.fillRect(px + 8, py + 30, TILE - 16, TILE - 38);
      ctx.fillStyle = '#565664';
      ctx.fillRect(px + 8, py + 30, TILE - 16, 10);
      ctx.fillStyle = '#3c3c47';
      var bricks = [[14, 48, 26, 12], [46, 48, 30, 12], [24, 66, 30, 12], [58, 66, 22, 12]];
      bricks.forEach(function (b) { ctx.fillRect(px + b[0], py + b[1], b[2], b[3]); });
      // broken column
      ctx.fillStyle = '#60606e';
      ctx.fillRect(px + 16 + hash(x, y, 3) * 40, py + 8, 13, 26);
      ctx.fillStyle = '#71717f';
      ctx.fillRect(px + 13 + hash(x, y, 3) * 40, py + 4, 19, 7);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2;
      ctx.strokeRect(px + 8, py + 30, TILE - 16, TILE - 38);
    }

    function drawWater(px, py, x, y, time) {
      ctx.strokeStyle = 'rgba(110,180,230,0.4)';
      ctx.lineWidth = 2.5; ctx.lineCap = 'round';
      for (var row = 0; row < 3; row++) {
        var wy = py + 24 + row * 24;
        var off = Math.sin(time / 700 + x * 1.7 + row * 2.1) * 6;
        ctx.beginPath();
        ctx.moveTo(px + 14 + off, wy);
        ctx.quadraticCurveTo(px + 32 + off, wy - 7, px + 50 + off, wy);
        ctx.quadraticCurveTo(px + 66 + off, wy + 7, px + 82 + off, wy);
        ctx.stroke();
      }
    }

    function drawRubble(px, py, x, y) {
      for (var i = 0; i < 7; i++) {
        var rx = px + 14 + hash(x, y, i + 30) * 64;
        var ry = py + 20 + hash(y, x, i + 40) * 56;
        var rw = 12 + hash(x, y, i + 50) * 18;
        ctx.fillStyle = i % 2 ? '#4c4653' : '#5a5464';
        ctx.beginPath();
        ctx.moveTo(rx, ry); ctx.lineTo(rx + rw, ry - 4);
        ctx.lineTo(rx + rw - 4, ry + 9); ctx.lineTo(rx + 3, ry + 10);
        ctx.closePath(); ctx.fill();
      }
      badge(px, py, '🛡', 'rgba(200,190,220,0.9)');
    }

    function drawVent(px, py, x, y, time) {
      var pulse = 0.5 + 0.5 * Math.sin(time / 340 + x + y);
      var grad = ctx.createRadialGradient(px + 48, py + 52, 4, px + 48, py + 52, 38);
      grad.addColorStop(0, 'rgba(255,214,120,' + (0.75 + pulse * 0.25) + ')');
      grad.addColorStop(0.45, 'rgba(255,110,50,0.65)');
      grad.addColorStop(1, 'rgba(255,80,30,0)');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.ellipse(px + 48, py + 52, 38, 26, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(20,10,8,0.7)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px + 22, py + 58); ctx.lineTo(px + 42, py + 48);
      ctx.lineTo(px + 58, py + 60); ctx.lineTo(px + 76, py + 50);
      ctx.stroke();
      badge(px, py, '🔥', 'rgba(255,170,90,0.95)');
    }

    function badge(px, py, glyph, color) {
      ctx.fillStyle = 'rgba(10,12,18,0.55)';
      ctx.beginPath(); ctx.arc(px + TILE - 14, py + 14, 10, 0, 7); ctx.fill();
      ctx.fillStyle = color;
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(glyph, px + TILE - 14, py + 15);
    }

    /* ---------- overlays ---------- */
    function drawOverlays(state, view, time) {
      var pulse = 0.5 + 0.5 * Math.sin(time / 260);
      // reach objective: the far lantern
      if (state.objective && state.objective.exit) {
        var ex = state.objective.exit;
        ctx.fillStyle = 'rgba(255,196,107,' + (0.22 + pulse * 0.16) + ')';
        ctx.fillRect(ex.x * TILE + 2, ex.y * TILE + 2, TILE - 4, TILE - 4);
        ctx.strokeStyle = '#ffc46b'; ctx.lineWidth = 3.5;
        ctx.strokeRect(ex.x * TILE + 4, ex.y * TILE + 4, TILE - 8, TILE - 8);
        ctx.font = '40px sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('🏮', ex.x * TILE + TILE / 2, ex.y * TILE + TILE / 2 - 4);
        ctx.font = '900 13px sans-serif'; ctx.fillStyle = '#ffd9a0';
        ctx.fillText('EXIT', ex.x * TILE + TILE / 2, ex.y * TILE + TILE - 14);
      }
      // telegraphed intent lines: foe -> its forecast target
      (view.intentLines || []).forEach(function (line) {
        var a = tileCenter(line.x1, line.y1), b = tileCenter(line.x2, line.y2);
        ctx.strokeStyle = line.kind === 'attack' ? 'rgba(255,107,107,0.55)'
          : line.kind === 'blast' ? 'rgba(255,154,60,0.7)'
          : 'rgba(183,140,255,0.55)';
        ctx.lineWidth = line.next ? 3.5 : 2;
        ctx.setLineDash([7, 6]);
        ctx.lineDashOffset = -time / 40;
        ctx.beginPath(); ctx.moveTo(a.px, a.py); ctx.lineTo(b.px, b.py); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = ctx.strokeStyle;
        ctx.beginPath(); ctx.arc(b.px, b.py, line.next ? 7 : 5, 0, 7); ctx.fill();
      });
      if (view.threatTiles) {
        ctx.fillStyle = 'rgba(183,140,255,0.16)';
        view.threatTiles.forEach(function (t) { ctx.fillRect(t.x * TILE + 2, t.y * TILE + 2, TILE - 4, TILE - 4); });
      }
      if (view.reachTiles) {
        view.reachTiles.forEach(function (t) {
          var hovered = view.hover && view.hover.x === t.x && view.hover.y === t.y;
          ctx.fillStyle = hovered ? 'rgba(77,178,255,0.45)' : 'rgba(77,178,255,0.24)';
          ctx.fillRect(t.x * TILE + 2, t.y * TILE + 2, TILE - 4, TILE - 4);
          ctx.strokeStyle = 'rgba(130,205,255,0.75)';
          ctx.lineWidth = hovered ? 3 : 1.6;
          ctx.strokeRect(t.x * TILE + 3, t.y * TILE + 3, TILE - 6, TILE - 6);
          ctx.fillStyle = 'rgba(190,228,255,0.9)';
          ctx.beginPath();
          ctx.arc(t.x * TILE + TILE / 2, t.y * TILE + TILE / 2, hovered ? 6 : 4, 0, 7);
          ctx.fill();
        });
      }
      if (view.pathPreview && view.pathPreview.length) {
        ctx.strokeStyle = 'rgba(255,255,255,0.85)';
        ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.setLineDash([2, 9]);
        ctx.beginPath();
        var sel = view.selected;
        var c0 = tileCenter(sel.x, sel.y);
        ctx.moveTo(c0.px, c0.py);
        view.pathPreview.forEach(function (p) { var c = tileCenter(p.x, p.y); ctx.lineTo(c.px, c.py); });
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (view.blastPreview) {
        view.blastPreview.forEach(function (t) {
          ctx.fillStyle = 'rgba(255,110,50,' + (0.3 + pulse * 0.18) + ')';
          ctx.fillRect(t.x * TILE + 2, t.y * TILE + 2, TILE - 4, TILE - 4);
          ctx.strokeStyle = 'rgba(255,170,90,0.9)'; ctx.lineWidth = 2;
          ctx.strokeRect(t.x * TILE + 3, t.y * TILE + 3, TILE - 6, TILE - 6);
        });
      }
      (view.targetRings || []).forEach(function (r) {
        var c = tileCenter(r.x, r.y);
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(c.px, c.py, 34 + pulse * 4, 0, 7);
        ctx.stroke();
        // corner ticks
        ctx.lineWidth = 4;
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) {
          ctx.beginPath();
          ctx.moveTo(c.px + s[0] * 40, c.py + s[1] * 28);
          ctx.lineTo(c.px + s[0] * 40, c.py + s[1] * 40);
          ctx.lineTo(c.px + s[0] * 28, c.py + s[1] * 40);
          ctx.stroke();
        });
      });
      if (view.cursor) {
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([7, 6]);
        ctx.strokeRect(view.cursor.x * TILE + 5, view.cursor.y * TILE + 5, TILE - 10, TILE - 10);
        ctx.setLineDash([]);
      } else if (view.hover && !view.reachTiles) {
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 2;
        ctx.strokeRect(view.hover.x * TILE + 4, view.hover.y * TILE + 4, TILE - 8, TILE - 8);
      }
    }

    /* ---------- units ---------- */
    function drawUnit(unit, view, time) {
      var pos = (view.posOverride && view.posOverride[unit.id]) || unit;
      var c = tileCenter(pos.x, pos.y);
      var bob = unit.alive ? Math.sin(time / 480 + unit.x * 1.3 + unit.y) * 2 : 0;
      var cy = c.py + bob;
      var isPlayer = unit.side === 'player';
      var selected = view.selected && view.selected.id === unit.id;
      var active = view.activeId === unit.id;
      var spent = isPlayer && unit.ap <= 0 && view.phase === 'player';

      // ground shadow + side ring
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.beginPath(); ctx.ellipse(c.px, c.py + 30, 27, 9, 0, 0, 7); ctx.fill();
      if (selected || active) {
        var pulse = 0.5 + 0.5 * Math.sin(time / 220);
        ctx.strokeStyle = isPlayer ? 'rgba(255,196,107,' + (0.65 + pulse * 0.35) + ')' : 'rgba(183,140,255,0.95)';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.ellipse(c.px, c.py + 30, 34 + pulse * 3, 12 + pulse * 1.5, 0, 0, 7); ctx.stroke();
      }

      var R = unit.kind === 'brute' || unit.kind === 'ashlord' ? 31 : 27;
      var grad = ctx.createRadialGradient(c.px - 9, cy - 12, 6, c.px, cy, R + 4);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.25, unit.color);
      grad.addColorStop(1, shade(unit.color, -55));
      ctx.globalAlpha = spent ? 0.62 : 1;
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(c.px, cy, R, 0, 7); ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = isPlayer ? '#7a4a17' : '#3d2566';
      ctx.stroke();
      // inner disc
      ctx.fillStyle = isPlayer ? 'rgba(40,24,8,0.82)' : 'rgba(24,14,44,0.85)';
      ctx.beginPath(); ctx.arc(c.px, cy, R - 8, 0, 7); ctx.fill();

      ctx.fillStyle = '#fff';
      ctx.font = '900 ' + (R - 4) + 'px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(unit.glyph, c.px, cy + 1);
      ctx.globalAlpha = 1;

      // class/foe icon chip
      ctx.font = '19px sans-serif';
      ctx.fillText(unit.icon, c.px + R - 2, cy - R + 4);

      // status icons
      var status = '';
      if (unit.overwatch) status += '👁';
      if (unit.stunned) status += '💫';
      if (unit.status) {
        if (unit.status.burn > 0) status += '🔥';
        if (unit.status.marked > 0) status += '◎';
        if (unit.status.suppressed > 0) status += '▼';
        if (unit.status.challenge > 0) status += '⚑';
      }
      if (status) {
        ctx.font = '19px sans-serif';
        ctx.fillText(status, c.px - R + 2, cy - R + 4);
      }

      // HP bar + numbers
      var bw = 62, bx = c.px - bw / 2, by = c.py + 36;
      ctx.fillStyle = 'rgba(8,10,16,0.78)';
      roundRect(bx - 2, by - 2, bw + 4, 15, 5); ctx.fill();
      var frac = Math.max(0, unit.hp / unit.maxHp);
      ctx.fillStyle = frac > 0.5 ? '#5fd68a' : frac > 0.25 ? '#ffc46b' : '#ff6b6b';
      if (frac > 0) { roundRect(bx, by, bw * frac, 11, 4); ctx.fill(); }
      ctx.fillStyle = '#fff';
      ctx.font = '800 11.5px sans-serif';
      var shield = unit.status && unit.status.shield > 0
        ? ' 🛡' + unit.status.shield : '';
      ctx.fillText(unit.hp + '/' + unit.maxHp + shield, c.px, by + 6);

      // AP pips for wardens
      if (isPlayer && view.phase === 'player') {
        for (var i = 0; i < 2; i++) {
          ctx.fillStyle = i < unit.ap ? '#4db2ff' : 'rgba(255,255,255,0.22)';
          ctx.beginPath();
          ctx.arc(c.px - 9 + i * 18, c.py - 40, 5.5, 0, 7);
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 1.4; ctx.stroke();
        }
      }
      // name label
      ctx.font = '700 13px sans-serif';
      ctx.fillStyle = 'rgba(8,10,16,0.55)';
      var label = unit.name;
      var tw = ctx.measureText(label).width;
      roundRect(c.px - tw / 2 - 6, c.py - 58, tw + 12, 18, 6); ctx.fill();
      ctx.fillStyle = isPlayer ? '#ffd9a0' : '#e2d4ff';
      ctx.fillText(label, c.px, c.py - 48);
    }

    function roundRect(x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    function shade(hex, amt) {
      var n = parseInt(hex.slice(1), 16);
      var r = Math.max(0, Math.min(255, (n >> 16) + amt));
      var g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
      var b = Math.max(0, Math.min(255, (n & 255) + amt));
      return 'rgb(' + r + ',' + g + ',' + b + ')';
    }

    /* ---------- FX ---------- */
    function addFloater(x, y, text, color, big) {
      var c = tileCenter(x, y);
      floaters.push({ px: c.px, py: c.py - 34, text: text, color: color, big: !!big, t0: performance.now() });
    }
    function burst(x, y, color, count, speed) {
      var c = tileCenter(x, y);
      for (var i = 0; i < (count || 14); i++) {
        var a = Math.random() * Math.PI * 2, v = (0.4 + Math.random()) * (speed || 130);
        particles.push({
          px: c.px, py: c.py, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 55,
          color: color, t0: performance.now(), life: 480 + Math.random() * 420,
          size: 2.5 + Math.random() * 4
        });
      }
    }
    function addProjectile(from, to, color, dur) {
      var a = tileCenter(from.x, from.y), b = tileCenter(to.x, to.y);
      projectiles.push({ x0: a.px, y0: a.py - 8, x1: b.px, y1: b.py - 8, color: color, t0: performance.now(), dur: dur || 300 });
    }
    function addFlash(tiles) {
      flashes.push({ tiles: tiles, t0: performance.now() });
    }

    function drawFx(time) {
      flashes = flashes.filter(function (f) { return time - f.t0 < 520; });
      flashes.forEach(function (f) {
        var a = 1 - (time - f.t0) / 520;
        f.tiles.forEach(function (t) {
          ctx.fillStyle = 'rgba(255,140,50,' + (a * 0.55) + ')';
          ctx.fillRect(t.x * TILE + 2, t.y * TILE + 2, TILE - 4, TILE - 4);
        });
      });
      projectiles = projectiles.filter(function (p) { return time - p.t0 < p.dur; });
      projectiles.forEach(function (p) {
        var f = (time - p.t0) / p.dur;
        var px = p.x0 + (p.x1 - p.x0) * f;
        var py = p.y0 + (p.y1 - p.y0) * f - Math.sin(f * Math.PI) * 26;
        ctx.strokeStyle = p.color; ctx.lineWidth = 3.5; ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(px - (p.x1 - p.x0) * 0.07, py - (p.y1 - p.y0) * 0.07 + 4);
        ctx.lineTo(px, py); ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(px, py, 4.5, 0, 7); ctx.fill();
      });
      particles = particles.filter(function (p) { return time - p.t0 < p.life; });
      particles.forEach(function (p) {
        var dt = (time - p.t0) / 1000;
        var px = p.px + p.vx * dt, py = p.py + p.vy * dt + 210 * dt * dt;
        ctx.globalAlpha = 1 - (time - p.t0) / p.life;
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(px, py, p.size, 0, 7); ctx.fill();
      });
      ctx.globalAlpha = 1;
      floaters = floaters.filter(function (f) { return time - f.t0 < 1250; });
      floaters.forEach(function (f) {
        var dt = (time - f.t0) / 1000;
        ctx.globalAlpha = Math.min(1, 2.2 - dt * 1.7);
        ctx.font = '900 ' + (f.big ? 34 : 25) + 'px sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(8,10,16,0.85)';
        var py = f.py - dt * 52;
        ctx.strokeText(f.text, f.px, py);
        ctx.fillStyle = f.color;
        ctx.fillText(f.text, f.px, py);
      });
      ctx.globalAlpha = 1;
    }

    /* ---------- main draw ---------- */
    function draw(state, view) {
      var time = performance.now();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (var y = 0; y < CW.GRID_H; y++)
        for (var x = 0; x < CW.GRID_W; x++) drawTile(state, x, y, time);
      drawOverlays(state, view, time);
      var units = state.units.filter(function (u) { return u.alive; })
        .sort(function (a, b) { return a.y - b.y; });
      units.forEach(function (u) { drawUnit(u, view, time); });
      drawFx(time);
      // soft vignette
      var vg = ctx.createRadialGradient(480, 384, 330, 480, 384, 760);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(0,0,0,0.32)');
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    return {
      draw: draw, addFloater: addFloater, burst: burst,
      addProjectile: addProjectile, addFlash: addFlash, TILE: TILE
    };
  }

  CW.Render = { create: create, TILE: TILE };
})();

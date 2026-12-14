/* Cinderward Tactics — input mapping. Physical input (tap, click, hover,
   keys) is translated here into game actions; main.js decides what they mean.
   One mapping table, shared by mouse, touch and keyboard. */
(function () {
  'use strict';
  var CW = (window.CW = window.CW || {});

  var KEY_ACTIONS = {
    '1': { type: 'selectIndex', index: 0 },
    '2': { type: 'selectIndex', index: 1 },
    '3': { type: 'selectIndex', index: 2 },
    '4': { type: 'selectIndex', index: 3 },
    'Tab': { type: 'selectNext' },
    'e': { type: 'endTurn' }, 'E': { type: 'endTurn' },
    'p': { type: 'pause' }, 'P': { type: 'pause' },
    'm': { type: 'mute' }, 'M': { type: 'mute' },
    'h': { type: 'help' }, 'H': { type: 'help' },
    'Escape': { type: 'cancel' },
    'Enter': { type: 'confirmCursor' },
    ' ': { type: 'confirmCursor' },
    'w': { type: 'cursor', dx: 0, dy: -1 }, 'W': { type: 'cursor', dx: 0, dy: -1 },
    's': { type: 'cursor', dx: 0, dy: 1 }, 'S': { type: 'cursor', dx: 0, dy: 1 },
    'a': { type: 'cursor', dx: -1, dy: 0 }, 'A': { type: 'cursor', dx: -1, dy: 0 },
    'd': { type: 'cursor', dx: 1, dy: 0 }, 'D': { type: 'cursor', dx: 1, dy: 0 },
    'ArrowUp': { type: 'cursor', dx: 0, dy: -1 },
    'ArrowDown': { type: 'cursor', dx: 0, dy: 1 },
    'ArrowLeft': { type: 'cursor', dx: -1, dy: 0 },
    'ArrowRight': { type: 'cursor', dx: 1, dy: 0 },
    'q': { type: 'ability' }, 'Q': { type: 'ability' },
    'c': { type: 'codex' }, 'C': { type: 'codex' },
    'o': { type: 'overwatch' }, 'O': { type: 'overwatch' }
  };

  function tileFromEvent(canvas, ev) {
    var rect = canvas.getBoundingClientRect();
    var px = (ev.clientX - rect.left) / rect.width * canvas.width;
    var py = (ev.clientY - rect.top) / rect.height * canvas.height;
    var x = Math.floor(px / CW.Render.TILE);
    var y = Math.floor(py / CW.Render.TILE);
    if (x < 0 || y < 0 || x >= CW.GRID_W || y >= CW.GRID_H) return null;
    return { x: x, y: y };
  }

  function attach(canvas, handler) {
    canvas.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      var tile = tileFromEvent(canvas, ev);
      if (tile) handler({ type: 'tile', x: tile.x, y: tile.y });
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (ev.pointerType === 'touch') return;
      var tile = tileFromEvent(canvas, ev);
      handler({ type: 'hover', tile: tile });
    });
    canvas.addEventListener('pointerleave', function () {
      handler({ type: 'hover', tile: null });
    });
    window.addEventListener('keydown', function (ev) {
      var action = KEY_ACTIONS[ev.key];
      if (!action) return;
      if (ev.key === 'Tab' || ev.key === ' ' || ev.key.indexOf('Arrow') === 0) ev.preventDefault();
      handler(action);
    });
  }

  CW.Input = { attach: attach, KEY_ACTIONS: KEY_ACTIONS };
})();

/* Cinderward Tactics — static game data: terrain, classes, foes, missions, upgrades.
   Pure data, no logic. The simulation (sim.js) reads everything from here. */
(function () {
  'use strict';
  var CW = (window.CW = window.CW || {});

  CW.GRID_W = 10;
  CW.GRID_H = 8;

  // Terrain legend for mission maps:
  //   . ash plain    T cinder pines (cover)   ^ high ground
  //   # ruin (blocked, blocks sight)          ~ black water (blocked)
  CW.TERRAIN = {
    '.': { name: 'Ash plain',    moveCost: 1, cover: 0,  height: 0, blocked: false, blocksSight: false },
    'T': { name: 'Cinder pines', moveCost: 2, cover: 25, height: 0, blocked: false, blocksSight: false },
    '^': { name: 'High ground',  moveCost: 2, cover: 0,  height: 1, blocked: false, blocksSight: false },
    '#': { name: 'Ruin',         moveCost: 99, cover: 0, height: 0, blocked: true,  blocksSight: true },
    '~': { name: 'Black water',  moveCost: 99, cover: 0,  height: 0, blocked: true,  blocksSight: false }
  };

  // The four wardens. Weapon: dmg [min,max], range [min,max] in tiles (Manhattan),
  // hit = base percent before cover / height / distance modifiers.
  CW.CLASSES = {
    vanguard: {
      name: 'Bram', title: 'Vanguard', glyph: 'V', icon: '🛡', color: '#ffb454',
      hp: 24, move: 4, weapon: { name: 'Oathblade', dmg: [5, 8], range: [1, 1], hit: 88 },
      ability: { id: 'bash', name: 'Shield Bash', desc: 'Melee: 3 dmg and stun 1 turn', cooldown: 3, range: [1, 1] },
      canOverwatch: true,
      blurb: 'Front line. Holds the choke, stuns brutes.'
    },
    ranger: {
      name: 'Sella', title: 'Ranger', glyph: 'R', icon: '🏹', color: '#8fe388',
      hp: 16, move: 5, weapon: { name: 'Longbow', dmg: [4, 7], range: [2, 6], hit: 78 },
      ability: { id: 'pierce', name: 'Piercing Shot', desc: 'Ignores cover, +2 dmg', cooldown: 2, range: [2, 6] },
      canOverwatch: true,
      blurb: 'Long reach. High ground makes her deadly.'
    },
    pyromancer: {
      name: 'Odo', title: 'Pyromancer', glyph: 'P', icon: '🔥', color: '#ff7a59',
      hp: 15, move: 4, weapon: { name: 'Ember Bolt', dmg: [4, 6], range: [1, 5], hit: 76 },
      ability: { id: 'fireball', name: 'Fireball', desc: '3×3 blast, 5 dmg, always hits', cooldown: 2, range: [1, 5] },
      canOverwatch: false,
      blurb: 'Area fire. Punishes clustered foes.'
    },
    mender: {
      name: 'Wren', title: 'Mender', glyph: 'M', icon: '✚', color: '#7ad7ff',
      hp: 17, move: 5, weapon: { name: 'Dawn Smite', dmg: [3, 5], range: [1, 4], hit: 80 },
      ability: { id: 'heal', name: 'Kindle', desc: 'Heal an ally for 7 HP', cooldown: 0, range: [0, 4] },
      canOverwatch: false,
      blurb: 'Keeps the lanterns lit and wardens standing.'
    }
  };
  CW.SQUAD_ORDER = ['vanguard', 'ranger', 'pyromancer', 'mender'];

  // The Ashen Host. ai: 'melee' closes in, 'ranged' keeps distance,
  // 'brute' slams areas, 'wraith' flanks the weakest, 'boss' blasts areas.
  CW.FOES = {
    husk: {
      title: 'Ash Husk', glyph: 'H', icon: '💀', color: '#c9a7ff',
      hp: 11, move: 4, weapon: { name: 'Rust Claws', dmg: [3, 6], range: [1, 1], hit: 74 }, ai: 'melee'
    },
    spitter: {
      title: 'Cinder Spitter', glyph: 'S', icon: '🦎', color: '#a7e8c9',
      hp: 9, move: 4, weapon: { name: 'Ember Spit', dmg: [3, 5], range: [2, 5], hit: 72 }, ai: 'ranged'
    },
    wraith: {
      title: 'Pale Wraith', glyph: 'W', icon: '👻', color: '#e6e2ff',
      hp: 10, move: 6, weapon: { name: 'Grave Touch', dmg: [4, 6], range: [1, 1], hit: 80 }, ai: 'wraith'
    },
    brute: {
      title: 'Slag Brute', glyph: 'B', icon: '👹', color: '#ff9d9d',
      hp: 22, move: 3, weapon: { name: 'Slag Fist', dmg: [5, 8], range: [1, 1], hit: 72 }, ai: 'brute'
    },
    ashlord: {
      title: 'The Ashlord', glyph: 'A', icon: '👑', color: '#ffd76b',
      hp: 36, move: 3, weapon: { name: 'Pyre Blast', dmg: [4, 7], range: [1, 5], hit: 78 }, ai: 'boss'
    }
  };

  // Three campaign missions. Player spawns left, foes right.
  CW.MISSIONS = [
    {
      name: 'Mission 1 · The Ashen Shore',
      objective: 'Drive the Ashen Host off the shore. <b>Use the pines for cover</b> (−25% to be hit) and the ridge for +10% aim.',
      intro: 'Ash falls like grey snow. The shore lanterns are going out one by one — and something is putting them out.',
      map: [
        '....T...T.',
        '..T....#..',
        '....^^....',
        '.T..^^..T.',
        '....^^....',
        '..#....T..',
        '.T...~~...',
        '....T..~~.'
      ],
      squad: [[0, 1], [0, 3], [0, 5], [1, 6]],
      foes: [
        ['husk', 8, 1], ['husk', 9, 4], ['husk', 7, 6],
        ['spitter', 9, 2], ['wraith', 8, 5]
      ]
    },
    {
      name: 'Mission 2 · Ruined Causeway',
      objective: 'Cross the causeway and break the ambush. <b>Ruins block sight</b> — break line of fire, then strike.',
      intro: 'The old causeway is the only road inland. The Host knows it too, and a Slag Brute is waiting in the ruins.',
      map: [
        '..T..##.T.',
        '....T....#',
        '.^^...T...',
        '.^^.~~..T.',
        '....~~....',
        '..T....##.',
        '.#...T....',
        '...T...T..'
      ],
      squad: [[0, 1], [0, 3], [0, 5], [1, 7]],
      foes: [
        ['husk', 7, 0], ['husk', 8, 3], ['husk', 6, 5],
        ['spitter', 9, 2], ['spitter', 9, 6],
        ['wraith', 7, 7], ['brute', 8, 4]
      ]
    },
    {
      name: 'Mission 3 · The Ashlord’s Pyre',
      objective: 'End it. <b>Kill the Ashlord</b> and his court. Watch for his pyre blast — do not cluster.',
      intro: 'At the heart of the ash stands a pyre that never burns down, and the thing that tends it. Light the last lantern.',
      map: [
        '.T..#...T.',
        '....T..#..',
        '..^^...T..',
        '.T.^^.....',
        '....^^.T..',
        '..#....#..',
        '.T..T.....',
        '....T..T..'
      ],
      squad: [[0, 1], [0, 3], [0, 5], [1, 6]],
      foes: [
        ['ashlord', 8, 3],
        ['husk', 7, 1], ['husk', 7, 6],
        ['spitter', 9, 1], ['spitter', 9, 6],
        ['wraith', 6, 4], ['brute', 8, 5]
      ]
    }
  ];

  // Between-mission draft. apply() mutates the campaign bonuses object.
  CW.UPGRADES = [
    { id: 'vitality', icon: '❤️', name: 'Lantern Oil', desc: 'All wardens +4 max HP and heal 4.',
      apply: function (b) { b.maxHp += 4; b.healNow += 4; } },
    { id: 'edge', icon: '⚔️', name: 'Whetstone Rite', desc: 'All weapons +1 damage.',
      apply: function (b) { b.dmg += 1; } },
    { id: 'boots', icon: '🥾', name: 'Ashwalker Boots', desc: 'All wardens +1 move.',
      apply: function (b) { b.move += 1; } },
    { id: 'aim', icon: '🎯', name: 'Clear-Eye Charm', desc: 'All wardens +7% to hit.',
      apply: function (b) { b.hit += 7; } },
    { id: 'rest', icon: '🕯️', name: 'Full Rest', desc: 'Heal the whole squad to full.',
      apply: function (b) { b.fullHeal = true; } },
    { id: 'ward', icon: '🧿', name: 'Cinder Ward', desc: 'Foes are −8% to hit your wardens.',
      apply: function (b) { b.ward += 8; } }
  ];

  CW.freshBonuses = function () {
    return { maxHp: 0, dmg: 0, move: 0, hit: 0, ward: 0, healNow: 0, fullHeal: false };
  };
})();

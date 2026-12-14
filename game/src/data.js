/* Cinderward Tactics v2 — static game data, counted live by the HUD.
   Every number in the counts strip, cover and codex is computed from the
   tables below at runtime (see counts() in main.js) — nothing is hand-typed.
   Pure data, no logic. The simulation (sim.js) reads everything from here.

   Campaign shape: 4 districts x 3 encounters = 12 encounters, each map
   procedurally generated from its district's terrain weights under the
   campaign seed, so layouts vary per run while compositions stay designed. */
(function () {
  'use strict';
  var CW = (window.CW = window.CW || {});

  /* The one-sentence mechanic hook. It is literally true: the intent
     forecast panel runs the same deterministic decision function the enemy
     phase executes (Sim.decideEnemy), so every foe's next shot, blast, mark
     or mend is telegraphed before it happens. */
  CW.HOOK = 'Every foe telegraphs its next shot — break its line, stun it, or take the hit you saw coming.';

  CW.GRID_W = 10;
  CW.GRID_H = 8;

  // Terrain legend for generated maps:
  //   . ash plain    T cinder pines (cover)   ^ high ground
  //   # ruin (blocked, blocks sight)          ~ black water (blocked)
  //   r rubble (light cover)                  v ember vent (burns occupants)
  CW.TERRAIN = {
    '.': { name: 'Ash plain',    moveCost: 1, cover: 0,  height: 0, blocked: false, blocksSight: false },
    'T': { name: 'Cinder pines', moveCost: 2, cover: 25, height: 0, blocked: false, blocksSight: false },
    '^': { name: 'High ground',  moveCost: 2, cover: 0,  height: 1, blocked: false, blocksSight: false },
    'r': { name: 'Rubble',       moveCost: 2, cover: 15, height: 0, blocked: false, blocksSight: false },
    'v': { name: 'Ember vent',   moveCost: 1, cover: 0,  height: 0, blocked: false, blocksSight: false, hazard: 2 },
    '#': { name: 'Ruin',         moveCost: 99, cover: 0, height: 0, blocked: true,  blocksSight: true },
    '~': { name: 'Black water',  moveCost: 99, cover: 0,  height: 0, blocked: true,  blocksSight: false }
  };

  // Status effects that really exist in sim.js. Counted for the codex.
  CW.STATUSES = [
    { id: 'stun',      icon: '💫', name: 'Stun',      desc: 'Loses its next activation.' },
    { id: 'burn',      icon: '🔥', name: 'Burn',      desc: '2 damage at the start of its side’s phase, 2 turns.' },
    { id: 'mark',      icon: '◎',  name: 'Mark',      desc: 'Takes +2 damage from every hit, 2 turns.' },
    { id: 'suppress',  icon: '▼',  name: 'Suppress',  desc: '−25% to hit, 2 turns.' },
    { id: 'shield',    icon: '🛡', name: 'Shield',    desc: 'Absorbs damage before HP until depleted.' },
    { id: 'challenge', icon: '⚑',  name: 'Challenge', desc: 'Foes prefer shooting the challenger, 2 turns.' }
  ];

  /* The four wardens, four abilities each = 16 abilities.
     kind: 'foe' target a foe · 'ally' target a warden · 'tile' target a tile
           'self' fires immediately (may still affect neighbours).
     Weapon: dmg [min,max], range [min,max] in tiles (Manhattan),
     hit = base percent before cover / height / distance modifiers. */
  CW.CLASSES = {
    vanguard: {
      name: 'Bram', title: 'Vanguard', glyph: 'V', icon: '🛡', color: '#ffb454',
      hp: 24, move: 4, weapon: { name: 'Oathblade', dmg: [5, 8], range: [1, 1], hit: 88 },
      canOverwatch: true,
      blurb: 'Front line. Holds the choke, stuns brutes.',
      abilities: [
        { id: 'bash', name: 'Shield Bash', icon: '🛡', kind: 'foe', cooldown: 3, range: [1, 1],
          desc: 'Melee: 3 dmg and stun 1 turn' },
        { id: 'bulwark', name: 'Bulwark', icon: '🧱', kind: 'self', cooldown: 3, range: [0, 0],
          desc: 'Shield 6 to Bram and adjacent wardens' },
        { id: 'challenge', name: 'Challenge', icon: '⚑', kind: 'self', cooldown: 3, range: [0, 0],
          desc: 'Foes within 2 tiles prefer shooting Bram (2 turns)' },
        { id: 'sweep', name: 'Sweeping Arc', icon: '🌪', kind: 'self', cooldown: 3, range: [0, 0],
          desc: '3 dmg to every adjacent foe, always hits' }
      ]
    },
    ranger: {
      name: 'Sella', title: 'Ranger', glyph: 'R', icon: '🏹', color: '#8fe388',
      hp: 16, move: 5, weapon: { name: 'Longbow', dmg: [4, 7], range: [2, 6], hit: 78 },
      canOverwatch: true,
      blurb: 'Long reach. High ground makes her deadly.',
      abilities: [
        { id: 'pierce', name: 'Piercing Shot', icon: '🏹', kind: 'foe', cooldown: 2, range: [2, 6],
          desc: 'Ignores cover, +2 dmg' },
        { id: 'mark', name: 'Mark Prey', icon: '◎', kind: 'foe', cooldown: 2, range: [2, 6],
          desc: 'Mark a foe: +2 dmg taken for 2 turns (always lands)' },
        { id: 'suppress', name: 'Suppressing Fire', icon: '▼', kind: 'foe', cooldown: 3, range: [2, 6],
          desc: '−2 dmg, suppresses: −25% to hit for 2 turns' },
        { id: 'volley', name: 'Arrow Volley', icon: '🎯', kind: 'tile', cooldown: 4, range: [2, 6],
          desc: '3×3 arrows, 3 dmg, always hits' }
      ]
    },
    pyromancer: {
      name: 'Odo', title: 'Pyromancer', glyph: 'P', icon: '🔥', color: '#ff7a59',
      hp: 15, move: 4, weapon: { name: 'Ember Bolt', dmg: [4, 6], range: [1, 5], hit: 76 },
      canOverwatch: false,
      blurb: 'Area fire. Punishes clustered foes.',
      abilities: [
        { id: 'fireball', name: 'Fireball', icon: '🔥', kind: 'tile', cooldown: 2, range: [1, 5],
          desc: '3×3 blast, 5 dmg, always hits' },
        { id: 'ignite', name: 'Ignite', icon: '🕯', kind: 'foe', cooldown: 2, range: [1, 5],
          desc: '2 dmg and burn 2/turn for 2 turns (always lands)' },
        { id: 'embershield', name: 'Ember Shield', icon: '✨', kind: 'ally', cooldown: 2, range: [0, 4],
          desc: 'Shield 5 to a warden' },
        { id: 'backdraft', name: 'Backdraft', icon: '💨', kind: 'tile', cooldown: 3, range: [1, 5],
          desc: '3×3: 2 dmg and foes are pushed 1 tile away' }
      ]
    },
    mender: {
      name: 'Wren', title: 'Mender', glyph: 'M', icon: '✚', color: '#7ad7ff',
      hp: 17, move: 5, weapon: { name: 'Dawn Smite', dmg: [3, 5], range: [1, 4], hit: 80 },
      canOverwatch: false,
      blurb: 'Keeps the lanterns lit and wardens standing.',
      abilities: [
        { id: 'heal', name: 'Kindle', icon: '✚', kind: 'ally', cooldown: 0, range: [0, 4],
          desc: 'Heal an ally for 7 HP' },
        { id: 'ward', name: 'Dawn Ward', icon: '🌅', kind: 'ally', cooldown: 2, range: [0, 4],
          desc: 'Shield 7 to a warden' },
        { id: 'cleanse', name: 'Cleanse', icon: '💧', kind: 'ally', cooldown: 2, range: [0, 4],
          desc: 'Remove burn/mark/suppress/stun, heal 3' },
        { id: 'sanctuary', name: 'Sanctuary', icon: '🏮', kind: 'self', cooldown: 4, range: [0, 0],
          desc: 'All wardens heal 3 and gain shield 3' }
      ]
    }
  };
  CW.SQUAD_ORDER = ['vanguard', 'ranger', 'pyromancer', 'mender'];

  /* The Ashen Host — 9 foe types, 9 AI behaviours.
     ai: melee closes in · ranged keeps distance · wraith flanks the weakest ·
     brute slams areas · boss blasts areas · hunter burns on the bite ·
     marker marks your wardens · support mends/shields allies ·
     guard shrugs off hits behind a shield and suppresses. */
  CW.FOES = {
    husk: {
      title: 'Ash Husk', glyph: 'H', icon: '💀', color: '#c9a7ff',
      hp: 11, move: 4, weapon: { name: 'Rust Claws', dmg: [3, 6], range: [1, 1], hit: 74 }, ai: 'melee',
      blurb: 'Shambling melee. Seeks cover, focus-fires the wounded.'
    },
    spitter: {
      title: 'Cinder Spitter', glyph: 'S', icon: '🦎', color: '#a7e8c9',
      hp: 9, move: 4, weapon: { name: 'Ember Spit', dmg: [3, 5], range: [2, 5], hit: 72 }, ai: 'ranged',
      blurb: 'Keeps its distance and spits from cover.'
    },
    wraith: {
      title: 'Pale Wraith', glyph: 'W', icon: '👻', color: '#e6e2ff',
      hp: 10, move: 6, weapon: { name: 'Grave Touch', dmg: [4, 6], range: [1, 1], hit: 80 }, ai: 'wraith',
      blurb: 'Fast flanker. Hunts your weakest warden.'
    },
    hound: {
      title: 'Slag Hound', glyph: 'D', icon: '🐺', color: '#ffb38a',
      hp: 9, move: 6, weapon: { name: 'Ember Fangs', dmg: [3, 5], range: [1, 1], hit: 78 }, ai: 'hunter',
      blurb: 'Very fast. Its bite sets wardens burning.'
    },
    cultist: {
      title: 'Ember Cultist', glyph: 'C', icon: '🕯', color: '#ffd76b',
      hp: 10, move: 4, weapon: { name: 'Ashen Brand', dmg: [3, 5], range: [2, 5], hit: 74 }, ai: 'marker',
      blurb: 'Marks a warden first — the Host hits marked prey harder.'
    },
    witch: {
      title: 'Ash Witch', glyph: 'X', icon: '🧙', color: '#8fe3d0',
      hp: 10, move: 4, weapon: { name: 'Hex Bolt', dmg: [3, 5], range: [2, 5], hit: 74 }, ai: 'support',
      blurb: 'Mends and shields wounded allies instead of shooting.'
    },
    brute: {
      title: 'Slag Brute', glyph: 'B', icon: '👹', color: '#ff9d9d',
      hp: 22, move: 3, weapon: { name: 'Slag Fist', dmg: [5, 8], range: [1, 1], hit: 72 }, ai: 'brute',
      blurb: 'Slow wall of slag. Slams everything adjacent.'
    },
    revenant: {
      title: 'Iron Revenant', glyph: 'I', icon: '⚔', color: '#b9c6e8',
      hp: 18, move: 3, weapon: { name: 'Grave Halberd', dmg: [4, 7], range: [1, 2], hit: 76 }, ai: 'guard',
      startShield: 6,
      blurb: 'Starts shielded. Its halberd suppresses wardens it hits.'
    },
    ashlord: {
      title: 'The Ashlord', glyph: 'A', icon: '👑', color: '#ffd76b',
      hp: 36, move: 3, weapon: { name: 'Pyre Blast', dmg: [4, 7], range: [1, 5], hit: 78 }, ai: 'boss',
      blurb: 'Tends the pyre. Blasts clustered wardens — do not bunch up.'
    }
  };

  /* Four districts. weights = terrain scatter probabilities per tile for the
     seeded map generator (sim.js generateMap). hpBonus/dmgBonus escalate
     the Host per district; compositions below escalate per encounter. */
  CW.DISTRICTS = [
    { name: 'The Ashen Shore', icon: '🌊', hpBonus: 0, dmgBonus: 0,
      weights: { 'T': 0.13, '^': 0.08, '~': 0.05, '#': 0.03, 'r': 0.03, 'v': 0 },
      blurb: 'Pines and ridge over black water. Learn cover and height.' },
    { name: 'The Ruined Causeway', icon: '🏚', hpBonus: 1, dmgBonus: 0,
      weights: { 'T': 0.08, '^': 0.05, '~': 0.07, '#': 0.10, 'r': 0.09, 'v': 0 },
      blurb: 'Ruins break sight lines; rubble is light cover.' },
    { name: 'The Emberwood', icon: '🌲', hpBonus: 2, dmgBonus: 0,
      weights: { 'T': 0.20, '^': 0.07, '~': 0.03, '#': 0.04, 'r': 0.04, 'v': 0.05 },
      blurb: 'Dense cinder pines and ember vents that burn occupants.' },
    { name: 'The Ashlord’s Pyre', icon: '🔥', hpBonus: 3, dmgBonus: 1,
      weights: { 'T': 0.09, '^': 0.09, '~': 0.02, '#': 0.08, 'r': 0.06, 'v': 0.07 },
      blurb: 'Vents, ruins and the court of the Ashlord himself.' }
  ];

  /* 12 encounters = 4 districts x 3. objective: 'eliminate' kill the Host ·
     'defend' hold the lantern line for holdTurns turns ·
     'reach' get any warden onto the marked exit tile.
     foes = designed composition (spawn tiles are generated, seeded). */
  CW.ENCOUNTERS = [
    // District 1 — The Ashen Shore
    { district: 0, name: 'Landfall', objective: 'eliminate',
      intro: 'Ash falls like grey snow. The shore lanterns are going out one by one — and something is putting them out.',
      objectiveText: 'Drive the Ashen Host off the shore. <b>Use the pines for cover</b> (−25% to be hit) and the ridge for +10% aim. <b>Read the intent forecast</b> — every foe shows its next shot.',
      foes: ['husk', 'husk', 'husk', 'spitter', 'wraith'] },
    { district: 0, name: 'The Drowned Steps', objective: 'reach',
      intro: 'The tide road is the only way inland, and the Host is watching it. Slip one warden through to the far lantern.',
      objectiveText: '<b>Reach the marked exit tile</b> (🏮, right edge) with any warden — or wipe out the Host. Marked wardens take +2 from every hit.',
      foes: ['husk', 'husk', 'spitter', 'hound', 'cultist'] },
    { district: 0, name: 'Lantern Watch', objective: 'defend', holdTurns: 6,
      intro: 'Night comes down like a lid. Hold the lantern line until the dawn bell — six turns.',
      objectiveText: '<b>Hold for 6 turns</b> (or wipe out the Host). Shield, stun and suppress buy time; the forecast tells you who is about to be hit.',
      foes: ['husk', 'husk', 'husk', 'spitter', 'wraith', 'hound'] },
    // District 2 — The Ruined Causeway
    { district: 1, name: 'Broken Arches', objective: 'eliminate',
      intro: 'The old causeway is the only road inland. The Host knows it too, and a Slag Brute is waiting in the ruins.',
      objectiveText: 'Break the ambush. <b>Ruins block sight</b> — break line of fire, then strike. Rubble gives −15% cover.',
      foes: ['husk', 'husk', 'husk', 'spitter', 'spitter', 'wraith', 'brute'] },
    { district: 1, name: 'The Toll Bridge', objective: 'reach',
      intro: 'A cultist toll-keeper brands every traveller. Pay in ash, or run the bridge.',
      objectiveText: '<b>Reach the exit tile</b> (🏮) or clear the bridge. Cultists mark wardens for the Host — cleanse or kill them first.',
      foes: ['husk', 'spitter', 'cultist', 'hound', 'hound', 'wraith'] },
    { district: 1, name: 'Causeway End', objective: 'eliminate',
      intro: 'An Iron Revenant holds the far gate, shield up, halberd ready. It does not tire and it does not blink.',
      objectiveText: 'Kill the gate guard and its escort. <b>Burn and mark ignore the Revenant’s shield maths</b> — mark makes every hit +2.',
      foes: ['revenant', 'husk', 'husk', 'spitter', 'witch', 'hound'] },
    // District 3 — The Emberwood
    { district: 2, name: 'Into the Pines', objective: 'eliminate',
      intro: 'The Emberwood burns without flame. Witches move between the pines, knitting the Host back together.',
      objectiveText: 'Clear the pines. <b>Ash Witches mend and shield allies</b> — the forecast shows who they will save. Ember vents burn anyone standing on them.',
      foes: ['husk', 'husk', 'spitter', 'witch', 'hound', 'wraith', 'cultist'] },
    { district: 2, name: 'The Vent Field', objective: 'defend', holdTurns: 6,
      intro: 'The ground itself is hostile here. Hold the lantern ring while Wren rekindles it — six turns.',
      objectiveText: '<b>Hold for 6 turns</b> or wipe out the Host. Do not end a turn standing on an ember vent (🔥 2 dmg).',
      foes: ['husk', 'husk', 'hound', 'hound', 'spitter', 'witch', 'brute'] },
    { district: 2, name: 'Heart of the Wood', objective: 'reach',
      intro: 'Something old nests at the wood’s heart. You do not need to kill it. You need to get past it.',
      objectiveText: '<b>Reach the exit tile</b> (🏮) or clear the heart. Backdraft pushes foes off the path; Challenge pulls their aim onto Bram.',
      foes: ['brute', 'revenant', 'wraith', 'wraith', 'cultist', 'spitter', 'hound'] },
    // District 4 — The Ashlord’s Pyre
    { district: 3, name: 'The Pyre Road', objective: 'eliminate',
      intro: 'The road to the pyre is paved with the shields of wardens who came before. Their owners still walk it.',
      objectiveText: 'Fight up the pyre road. Revenants suppress on hit (−25% aim) — Cleanse it off, or shoot from high ground to compensate.',
      foes: ['revenant', 'revenant', 'husk', 'cultist', 'witch', 'hound', 'spitter'] },
    { district: 3, name: 'Court of Ash', objective: 'defend', holdTurns: 7,
      intro: 'The Ashlord’s court gathers for the last lighting. Deny them the lantern for seven turns and the rite fails.',
      objectiveText: '<b>Hold for 7 turns</b> or wipe out the court. Sanctuary and Bulwark shields are your clock — spend them late, not early.',
      foes: ['brute', 'revenant', 'witch', 'cultist', 'wraith', 'hound', 'spitter', 'husk'] },
    { district: 3, name: 'The Ashlord’s Pyre', objective: 'eliminate',
      intro: 'At the heart of the ash stands a pyre that never burns down, and the thing that tends it. Light the last lantern.',
      objectiveText: 'End it. <b>Kill the Ashlord</b> and his court. His pyre blast is telegraphed in the forecast — do not cluster where it points.',
      foes: ['ashlord', 'revenant', 'witch', 'cultist', 'wraith', 'brute', 'spitter', 'hound'] }
  ];

  /* Between-encounter draft pool: 12 upgrades (8 squad-wide, 4 class
     signatures). apply() mutates the campaign bonuses object. */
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
      apply: function (b) { b.ward += 8; } },
    { id: 'sigil', icon: '🔆', name: 'Ember Sigil', desc: 'All damaging abilities +1 damage.',
      apply: function (b) { b.abilityPower += 1; } },
    { id: 'aegis', icon: '🛡', name: 'Wardens’ Aegis', desc: 'Wardens start every encounter with shield 4.',
      apply: function (b) { b.startShield += 4; } },
    { id: 'oathplate', icon: '♜', name: 'Oathplate (Bram)', desc: 'Bram +6 max HP; squad heals 6.',
      apply: function (b) { b.perClass.vanguard.maxHp += 6; b.healNow += 6; } },
    { id: 'hawkfeather', icon: '🪶', name: 'Hawkfeather (Sella)', desc: 'Sella +10% to hit.',
      apply: function (b) { b.perClass.ranger.hit += 10; } },
    { id: 'cinderheart', icon: '❤️‍🔥', name: 'Heart of Cinders (Odo)', desc: 'Odo’s damaging abilities +2 damage.',
      apply: function (b) { b.perClass.pyromancer.abilityPower += 2; } },
    { id: 'lanternmother', icon: '🏮', name: 'Lantern Mother (Wren)', desc: 'Wren’s healing +3 HP.',
      apply: function (b) { b.perClass.mender.healBonus += 3; } }
  ];

  CW.freshBonuses = function () {
    var perClass = {};
    CW.SQUAD_ORDER.forEach(function (id) {
      perClass[id] = { maxHp: 0, dmg: 0, hit: 0, abilityPower: 0, healBonus: 0 };
    });
    return { maxHp: 0, dmg: 0, move: 0, hit: 0, ward: 0, healNow: 0,
             fullHeal: false, abilityPower: 0, startShield: 0, perClass: perClass };
  };
})();

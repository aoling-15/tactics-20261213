/* Cinderward Tactics — all sound is synthesized with WebAudio: no assets.
   Music is sparse, higher plucked tones that fade in and out — deliberately
   NO sustained low-frequency hum, drone or held pad root. M mutes everything. */
(function () {
  'use strict';
  var CW = (window.CW = window.CW || {});

  var ctx = null, master = null, muted = false, musicTimer = null, noteIdx = 0;
  var unlocked = false; // no AudioContext before a user gesture (autoplay policy)

  function ensure() {
    if (!unlocked) return false;
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.55;
    master.connect(ctx.destination);
    return true;
  }

  function tone(freq, dur, type, vol, slideTo, delay) {
    if (!ensure()) return;
    var t0 = ctx.currentTime + (delay || 0);
    var osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.12, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }

  function noise(dur, vol, filterFreq, delay) {
    if (!ensure()) return;
    var t0 = ctx.currentTime + (delay || 0);
    var len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = ctx.createBufferSource(); src.buffer = buf;
    var filter = ctx.createBiquadFilter();
    filter.type = 'bandpass'; filter.frequency.value = filterFreq || 1200; filter.Q.value = 0.7;
    var g = ctx.createGain();
    g.gain.setValueAtTime(vol || 0.1, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter); filter.connect(g); g.connect(master);
    src.start(t0);
  }

  var SFX = {
    select: function () { tone(880, 0.09, 'triangle', 0.05); },
    move: function () { noise(0.16, 0.035, 700); tone(392, 0.1, 'triangle', 0.03); },
    bow: function () { noise(0.14, 0.07, 2400); tone(1250, 0.16, 'sine', 0.05, 620); },
    blade: function () { noise(0.12, 0.08, 3200); tone(740, 0.12, 'sawtooth', 0.03, 300); },
    bolt: function () { tone(980, 0.22, 'sawtooth', 0.045, 240); noise(0.18, 0.04, 1600); },
    hit: function () { noise(0.14, 0.11, 500); tone(196, 0.16, 'triangle', 0.1, 130); },
    crit: function () { noise(0.2, 0.13, 700); tone(1318, 0.24, 'triangle', 0.09); tone(1760, 0.3, 'sine', 0.06, null, 0.06); },
    miss: function () { noise(0.18, 0.045, 2800); },
    blast: function () { noise(0.55, 0.16, 320); tone(110, 0.5, 'sine', 0.12, 55); noise(0.3, 0.08, 900, 0.05); },
    heal: function () { tone(1046, 0.32, 'sine', 0.06); tone(1318, 0.4, 'sine', 0.05, null, 0.11); tone(1568, 0.5, 'sine', 0.04, null, 0.22); },
    stun: function () { tone(1568, 0.14, 'square', 0.035); tone(1175, 0.14, 'square', 0.035, null, 0.13); tone(1568, 0.18, 'square', 0.03, null, 0.26); },
    death: function () { tone(523, 0.4, 'triangle', 0.08, 196); noise(0.35, 0.06, 450); },
    overwatch: function () { tone(784, 0.12, 'triangle', 0.05); tone(1046, 0.16, 'triangle', 0.05, null, 0.09); },
    turn: function () { tone(659, 0.16, 'triangle', 0.05); tone(988, 0.22, 'triangle', 0.05, null, 0.12); },
    enemyTurn: function () { tone(587, 0.2, 'triangle', 0.045); tone(440, 0.28, 'triangle', 0.045, null, 0.14); },
    win: function () { [784, 988, 1175, 1568].forEach(function (f, i) { tone(f, 0.5, 'triangle', 0.07, null, i * 0.14); }); },
    lose: function () { [659, 587, 494, 392].forEach(function (f, i) { tone(f, 0.55, 'triangle', 0.06, null, i * 0.17); }); },
    denied: function () { tone(330, 0.13, 'square', 0.03); }
  };

  // Sparse lantern-chime melody: one soft high note every ~2.6s, sometimes a
  // quiet fifth above it. Nothing is ever held; every note decays to silence.
  var SCALE = [880, 1046.5, 1174.7, 1318.5, 1568, 1760];
  function scheduleMusic() {
    if (musicTimer) return;
    var step = function () {
      if (!muted && ctx) {
        noteIdx = (noteIdx + [0, 1, 2, -1, 3][Math.floor(Math.random() * 5)] + SCALE.length) % SCALE.length;
        var f = SCALE[noteIdx];
        tone(f, 1.6, 'sine', 0.028);
        if (Math.random() < 0.35) tone(f * 1.5, 1.3, 'sine', 0.016, null, 0.42);
      }
      musicTimer = setTimeout(step, 2300 + Math.random() * 1400);
    };
    musicTimer = setTimeout(step, 900);
  }

  CW.Audio = {
    unlock: function () { unlocked = true; if (ensure()) scheduleMusic(); },
    play: function (name) { if (SFX[name]) SFX[name](); },
    toggleMute: function () {
      muted = !muted;
      if (master) master.gain.value = muted ? 0 : 0.55;
      return muted;
    },
    isMuted: function () { return muted; }
  };
})();

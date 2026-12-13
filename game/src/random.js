/* Cinderward Tactics — seeded RNG so battles are reproducible and testable. */
(function () {
  'use strict';
  var CW = (window.CW = window.CW || {});

  // mulberry32: tiny, fast, good enough for hit rolls.
  function makeRng(seed) {
    var a = (seed >>> 0) || 1;
    return {
      next: function () {
        a |= 0; a = (a + 0x6d2b79f5) | 0;
        var t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      },
      int: function (lo, hi) { // inclusive both ends
        return lo + Math.floor(this.next() * (hi - lo + 1));
      },
      pick: function (arr) {
        return arr[Math.floor(this.next() * arr.length)];
      },
      chance: function (pct) { // pct = 0..100
        return this.next() * 100 < pct;
      },
      shuffle: function (arr) {
        var out = arr.slice();
        for (var i = out.length - 1; i > 0; i--) {
          var j = Math.floor(this.next() * (i + 1));
          var tmp = out[i]; out[i] = out[j]; out[j] = tmp;
        }
        return out;
      }
    };
  }

  CW.makeRng = makeRng;
  CW.dailySeed = function () {
    var d = new Date();
    return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
  };
})();

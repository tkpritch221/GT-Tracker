/* util.js
 * GT7Util: the few small pure helpers every screen and module shares, so each exists once.
 *   esc(s)    HTML-escape text (&, <, >, " and ')
 *   pick(a)   a random element of a list
 *   money(n)  "12,500 Cr" (a leading minus for a negative amount)
 *   ord(n)    1st, 2nd, 3rd, 4th ...
 *   lengthOf(r, long)  a round's race length (laps, or minutes shown as hours from 60); lengthLabel(r) adds the time of day; trackLabel(r) is the track with that label in brackets
 *   finished(position, points)  the one "counts as raced" rule: a finishing position or points scored
 *   roundDone(season, r)  true when any driver of the season shape has a result for calendar round r (model.settle uses the same rule)
 *   doneRounds(season)    the indices of the rounds that are done
 *   allRaced(season)      true when the season has a calendar and every round is done (not the same as the season being closed)
 *   racesDone(season)     how many rounds are done
 *   raced(driver)         true when the driver has a result in any round
 *   fold(s)   a loose matching key: accents removed, lower case, letters and digits only ("Red Bull" and "red-bull" match)
 *   hash(s)   a small seeded string hash (same text, same number), used for repeatable seeded picks in offers, flavor, license and carryover
 *   parseName(s)         a display string -> {first, initial, last} (each null when unknown): "Hideo Ueda", "H. Ueda", "J.L. Schlesser", "Ji-Min Yun", "Max de Vries", "Senna".
 *                        `initial` is the first initial; only when first is unknown it keeps every scanned initial ("J.L. Schlesser" -> "JL"), for display. The identity key (Core.driverKey) and `last` never carry the extra initials.
 *   driverName(d, mode)  the ONE way a driver is shown: 'short' = initials + last, derived from first when known (a hyphenated first gives one initial per part: "J.L. Schlesser", "J.M. Yun"; else "H. Ueda"),
 *                        else from the stored initial(s); 'full' = "First Last" when first is known, else the short form.
 *                        d is a driver row, any {name} / {first, initial, last} object, or a plain string.
 *   setName(d, v)        writes a name onto a driver row: v is a string (parsed) or {first, initial, last}; keeps the derived `name` in step
 *   learnName(d, s)      upgrades a row's unknown first name from a fuller spelling of the same person ("Hideo Ueda" onto "H. Ueda"); true when it learned something
 * Plain <script> (window.GT7Util) or require()d by node.
 */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory();
  else root.GT7Util = factory();
})(typeof self !== 'undefined' ? self : this, function(){
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s){ return String(s == null ? '' : s).replace(/[&<>"']/g, function(c){ return ESC[c]; }); }
  function pick(a){ return a[Math.floor(Math.random() * a.length)]; }
  function money(n){ return (n < 0 ? '-' : '') + Math.abs(Math.round(n)).toLocaleString('en-US') + ' Cr'; }
  function ord(n){ var s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  function fold(s){ return String(s == null ? '' : s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
  // A small seeded string hash: the same text always gives the same number, so seeded picks (offers, flavor, license teams) repeat.
  function hash(str){ var h = 7; str = String(str); for(var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0; return h; }
  // Surname particles: a name that starts with one is all surname ("van Dijk"); after a first name they stay with the surname ("Max de Vries").
  var PARTICLE = /^(de|del|della|di|da|dos|das|do|du|van|von|der|den|ten|ter|le|la|el|al|bin|ibn|mac|st\.?)$/i;
  var NOBODY = { first: null, initial: null, last: null };
  function cap(w){ return w.charAt(0).toUpperCase(); }
  function parseName(s){
    var t = String(s == null ? '' : s).replace(/\s*\([A-Za-z]{3}\)\s*$/, '').replace(/\s+/g, ' ').trim(), m, w, rest;
    if(!t) return Object.assign({}, NOBODY);
    if(/\d/.test(t)) return { first: null, initial: null, last: t };                       // not a person's name: kept whole
    if((m = t.match(/^((?:[A-Za-z]\.\s*){1,3})(\S.*)$/)) || (m = t.match(/^([A-Za-z])\s+(\S.*)$/)))   // "M. Hakkinen", "J.L. Schlesser" (both initials kept, in `initial` only), "M Hakkinen"
      return { first: null, initial: m[1].replace(/[^A-Za-z]/g, '').toUpperCase(), last: m[2] };
    w = t.split(' ');
    if(w.length === 1 || PARTICLE.test(w[0])) return { first: null, initial: null, last: t };   // "Senna", "van Dijk"
    rest = w.slice(1).join(' ');
    return { first: w[0], initial: cap(w[0]), last: rest };
  }
  function nameOf(d){                                   // the parts of anything name-like, parsing the display string when the parts are absent
    if(typeof d === 'string') return parseName(d);
    if(d && (d.last != null || d.initial != null || d.first != null)) return d;
    return parseName(d && d.name);
  }
  // The initials a name is shown with: one per part of a hyphenated first name, else the first letter; with no first, the stored initial(s).
  function initialsOf(p){
    if(!p.first) return p.initial || '';
    if(/\./.test(p.first)) return cap(p.first.charAt(0));   // an abbreviated first name ("A. J.") keeps the game's single initial
    return p.first.split(/[-\s]+/).filter(Boolean).map(cap).join('');   // a multi-part first name gives one initial per part: Jean-Louis, Hendrik Jaya
  }
  function driverName(d, mode){
    var p = nameOf(d), ini = initialsOf(p);
    if(mode === 'full' && p.first && p.last) return p.first + ' ' + p.last;
    return ini && p.last ? ini.split('').join('.') + '. ' + p.last : p.last || (d && d.name) || '';
  }
  function setName(d, v){
    var p = typeof v === 'string' ? parseName(v) : { first: v.first || null, initial: v.first ? cap(v.first) : v.initial || null, last: v.last || null };
    d.first = p.first; d.initial = p.initial; d.last = p.last;
    d.name = driverName(d, 'full') || (typeof v === 'string' ? v : '');
    return d;
  }
  function learnName(d, s){
    var p = parseName(s), ini = initialsOf(p);
    if(d.first || !p.first || !p.last || fold(p.last) !== fold(d.last) || (d.initial && d.initial !== (d.initial.length > 1 ? ini : p.initial))) return false;   // a scanned "J.L." must match every initial of the fuller name
    setName(d, p);
    return true;
  }
  function lengthOf(r, long){
    if(r.laps) return long ? r.laps + ' laps' : String(r.laps);
    if(!r.minutes) return '';
    return r.minutes >= 60 ? +(r.minutes / 60).toFixed(2) + ' h' : r.minutes + (long ? ' min' : 'm');
  }
  // The short length for a one-line summary: 12L for laps, 3H or 45M for a timed race (no space, no time of day, no multiplier)
  function lengthShort(r){
    if(r.laps) return r.laps + 'L';
    if(!r.minutes) return '';
    return r.minutes >= 60 ? +(r.minutes / 60).toFixed(2) + 'H' : r.minutes + 'M';
  }
  function lengthLabel(r){ return [lengthOf(r, true), [r.tod, r.x > 1 ? 'x' + r.x : ''].filter(Boolean).join(' ')].filter(Boolean).join(' \u00b7 '); }
  // The circuit with its length and time of day in brackets; extra (the Home box's forecast) goes inside the same brackets, after them.
  function trackLabel(r, extra){ var l = [lengthLabel(r), extra].filter(Boolean).join(' \u00b7 '); return (r.track || '') + (l ? ' (' + l + ')' : ''); }
  function finished(position, points){ return position > 0 || points > 0; }
  function roundDone(s, r){ return (s.drivers || []).some(function(d){ return finished((d.positions || [])[r], (d.scores || [])[r]); }); }
  function doneRounds(s){ return (s.calendar || []).map(function(_, r){ return r; }).filter(function(r){ return roundDone(s, r); }); }
  // "Every round is raced" (a season shape with a calendar). Distinct from a season being CLOSED (state 'over', model.isOver), which only
  // happens once End season is pressed: a season can be fully raced and still open.
  function allRaced(s){ var cal = (s && s.calendar) || []; return cal.length > 0 && cal.every(function(_, r){ return roundDone(s, r); }); }
  function racesDone(s){ return doneRounds(s).length; }
  function raced(d){ return (d.scores || []).some(function(x, r){ return finished((d.positions || [])[r], x); }); }
  return { finished: finished, roundDone: roundDone, doneRounds: doneRounds, allRaced: allRaced, racesDone: racesDone, raced: raced, lengthOf: lengthOf, lengthLabel: lengthLabel, lengthShort: lengthShort, trackLabel: trackLabel, esc: esc, pick: pick, money: money, ord: ord, fold: fold, hash: hash,
    parseName: parseName, driverName: driverName, setName: setName, learnName: learnName, MAX_GRID: 20 };
});

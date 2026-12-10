/* flavor.js (window.GT7Flavor): extra inbox voices for the living world. Self-contained; remove this file, its script tag and the
 * one "flavor" hook in world.js to take it out. Local code only, no network. Every pick is seeded, so a reload never rewrites a message.
 *
 *   engineer   a short note from your race engineer after a race, in a tone banded by the result and by places gained or lost
 *   returned   a dry word from the engineer when a driver who left earlier is back on the grid
 *   spotlight  roughly every fourth race, a profile of an in-form driver in your field, else an up-and-comer from another league
 */
(function(root){
  function hash(str){ var h = 7; str = String(str); for(var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0; return h; }
  function sp(seed, a){ return a[hash(seed) % a.length]; }
  // A seeded stand-in for a random pick: the nth call under one base always gives the same answer, so a re-sim or reload keeps the tone.
  function seeded(base){ var n = 0; return function(a){ return a[hash(base + '|' + (n++)) % a.length]; }; }
  // A seeded stand-in for Math.random(): the nth call under one base always gives the same number in [0, 1), so a round's dice (does a rumour
  // fire, who is offered what) come out the same when that round is saved again. The base names the career, season, round and what the dice are for;
  // another round is another base, so nothing is ever ruled out for good. hash() is fine for choosing among a few lines but is far too weak here (a
  // changed last character barely moves it, so neighbouring rounds and successive rolls came out nearly equal), so the hash goes through a
  // 32-bit avalanche mixer (murmur3's finalizer): every bit of the base and the count then moves every bit of the result.
  function mix(h){ h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return h >>> 0; }
  function rng(base){ var seed = hash(base), n = 0; return function(){ return mix((seed + Math.imul(++n, 0x9e3779b1)) >>> 0 ^ hash(base + '#' + n)) / 4294967296; }; }
  var ord = (root.GT7Util || require('./util.js')).ord;

  // Band for a result: win, podium, points, mid, back, none. gain = start minus finish (positive means places made up).
  function band(fin, field){
    if(!fin) return 'none';
    if(fin === 1) return 'win';
    if(fin <= 3) return 'podium';
    if(fin <= Math.ceil(field / 3)) return 'points';
    if(fin <= Math.ceil(field * 2 / 3)) return 'mid';
    return 'back';
  }
  var LINES = {
    win: ['Clean from lights to flag. Whatever you did with the tires, write it down.', 'That is the one the data people will use as the reference lap.', 'Honestly, I have nothing to fix. Do not tell the others I said that.', 'Everything worked today, the car, the strategy and the driver. Let us do it again.'],
    podium: ['A step on the podium and the car held together. I will take that every week.', 'Close enough to the top that the little things matter now. Give me the sector times and I will find them.', 'Good pace. The gap to the front is a tenth here, a tenth there.', 'Standing on the podium suits you. Next goal: the top step.'],
    points: ['Solid, sensible points. Nothing wrong with the car that a better start would not fix.', 'We were where we should be. To go further I need cleaner first laps from you.', 'Decent. Not the result we want, but the right shape of weekend.', 'Points in the bag and the car in one piece. A better qualifying lap and this changes.'],
    mid: ['Midfield again. The car is fine, the lap was not. Send me your braking points.', 'We lost time in traffic and I think we lost more in the first corner. Let us look at it together.', 'Nothing broken, nothing brilliant. We need a plan for qualifying.', 'The pace is in there somewhere. I want to see your tire wear before I say more.'],
    back: ['That was a rough one. Do not overthink it. I will pull the data and we will start again.', 'The car was not happy and, if I am honest, neither were we. Reset, and we try a different setup.', 'Sometimes the weekend just goes away from you. Sleep on it. Tomorrow we find the cause.', 'Tough day. The next race is a clean sheet, and I will make sure the car shows up ready.'],
    none: ['No finish to report. Come back to the garage and we will go through what happened.']
  };
  var MOVE = {
    up: ['You made up %n places from the grid. That is racecraft, and it is not luck.', 'From %s to %f. I am putting that on the wall.'],
    down: ['You gave away %n places from the grid. We need to understand why, because the car was quicker than that.', 'Started %s, finished %f. Something went missing in the race.']
  };
  function engineer(c, st){
    var b = band(c.myFinish, c.field), seed = st.season + '|eng|' + c.r, gain = c.myStart && c.myFinish ? c.myStart - c.myFinish : 0;
    var body = sp(seed + b, LINES[b]);
    if(gain >= 3) body += '\n\n' + sp(seed + 'u', MOVE.up).replace('%n', gain).replace('%s', ord(c.myStart)).replace('%f', ord(c.myFinish));
    else if(gain <= -3) body += '\n\n' + sp(seed + 'd', MOVE.down).replace('%n', -gain).replace('%s', ord(c.myStart)).replace('%f', ord(c.myFinish));
    var subj = { win: 'Winning notes', podium: 'Podium notes', points: 'Points notes', mid: 'Race notes', back: 'Debrief', none: 'Debrief' }[b];
    return { sender: st.eng + ' (Race Engineer)', subject: subj + ': ' + c.track, body: body, type: 'crew_chief' };
  }
  // A returning driver, judged on how they actually raced this round: lit it up (top 3, or ahead of you), solid (top third), or quiet.
  // Tone also follows your reputation: a high one gets a little swagger when they struggle, a low one gets respect. Pronouns come from
  // the driver's biography when it makes them plain, else they/them.
  function returned(c, st, list, R, rep){
    if(!list || !list.length || c.r > 3) return null;
    var pick = null;
    list.forEach(function(x){
      var i = c.s.drivers.findIndex(function(d){ return d.name === x.name; }); if(i < 0) return;
      var fin = c.finishOf(i, c.r); if(fin > 0 && (!pick || fin < pick.fin)) pick = { x: x, fin: fin };
    });
    if(!pick) return null;
    var l = pick.x, fin = pick.fin, P = R && R.pronouns ? R.pronouns(l.name, l.nat) : { s: 'they', o: 'them', p: 'their', is: 'are', has: 'have' };
    var seed = st.season + '|ret|' + l.name, n = l.name, mine = c.myFinish > 0 ? c.myFinish : 99;
    var tier = fin <= 3 || fin < mine ? 'lit' : fin <= Math.ceil(c.field / 3) ? 'solid' : 'quiet', high = (rep || 0) >= 55, low = (rep || 0) < 20;
    var T = {
      lit: [n + ' is back from ' + l.lg + ', and ' + P.s + ' just finished ' + ord(fin) + '. I will say it: I always thought ' + P.s + ' had something in ' + P.o + '.',
        'Look at that: ' + n + ', ' + ord(fin) + ' on the return. Time away clearly did ' + P.o + ' good. Keep an eye on ' + P.o + '.',
        n + ' came back from ' + l.lg + ' and lit the place up, ' + ord(fin) + ' at ' + c.track + '. Credit where it is due.'],
      solid: [n + ' is back after a spell away and finished ' + ord(fin) + ', quietly solid. ' + (P.s.charAt(0).toUpperCase() + P.s.slice(1)) + ' ' + P.has + ' learned things.',
        'Familiar name: ' + n + ', ' + ord(fin) + ' at ' + c.track + '. Nothing flashy, but ' + P.s + ' ' + P.is + ' not here to make up the numbers.'],
      quiet: [n + ' is back on the grid, ' + ord(fin) + ' at ' + c.track + '. Not much to fear yet, though I would not write ' + P.o + ' off.',
        'Remember ' + n + '? Back after time away and finishing ' + ord(fin) + '. ' + (high ? 'Given where you are now, I am not losing sleep.' : low ? 'Do not get comfortable. ' + (P.s.charAt(0).toUpperCase() + P.s.slice(1)) + ' ' + P.has + ' been doing homework.' : 'Rusty, but ' + P.s + ' will get quicker.'),
        n + ' returns from ' + l.lg + ' and starts ' + ord(fin) + '. ' + (high ? 'You can afford to shrug at that for now.' : 'Early days. Watch the next few races.')]
    }[tier];
    var also = list.filter(function(x){ return x.name !== n; }).map(function(x){ return x.name; });
    return { sender: st.eng + ' (Race Engineer)', subject: tier === 'lit' ? 'Back and quick: ' + n : 'Familiar name on the grid', body: sp(seed, T) + (also.length ? '\n\nAlso back: ' + also.join(', ') + '.' : ''), type: 'crew_chief' };
  }
  function first(text){ var m = String(text || '').match(/^.*?[.!?](\s|$)/); return (m ? m[0] : String(text || '')).trim().slice(0, 240); }
  // The up-and-comer: best recent average finish among the other drivers in the field (two or more finishes in the last three).
  function inForm(c){
    var best = null;
    c.s.drivers.forEach(function(d, i){
      if(i === c.me) return;
      var fin = []; for(var k = c.r; k >= 0 && fin.length < 3; k--){ var f = c.finishOf(i, k); if(f > 0) fin.push(f); }
      if(fin.length < 2) return;
      var avg = fin.reduce(function(a, b){ return a + b; }, 0) / fin.length;
      if(avg <= Math.max(3, c.field / 3) && (!best || avg < best.avg)) best = { name: d.name, avg: avg, n: fin.length, last: fin[0] };
    });
    return best;
  }
  function spotlight(c, st, R, pre){
    if(!c.done || c.done % 4 !== 0) return null;
    var seed = st.season + '|spot|' + Math.floor(c.done / 4), outlet = sp(seed + 'o', st.outlets), f = inForm(c), name, body, subj;
    function bio(nm){ var k = R && R.docKey ? R.docKey(nm) : '', e = R && R.SHEET && R.SHEET[k]; return e && e.bio ? first(e.bio) : ''; }
    if(f){
      name = f.name; subj = 'Form guide: ' + name;
      body = name + ' has averaged ' + ord(Math.round(f.avg)) + ' over the last ' + f.n + ' races, most recently ' + ord(f.last) + '. ' + (bio(name) ? bio(name) + ' ' : '') + sp(seed + 'f', ['Pit lane people are starting to say the name unprompted.', 'Worth watching the next time the grid forms up.', 'If this keeps up, ' + name + ' will not be here long.']);
    }else{
      var all = []; Object.keys(pre || {}).forEach(function(lg){ pre[lg].forEach(function(p){ if(bio(p[0])) all.push({ n: p[0], lg: lg }); }); });
      if(!all.length) return null;
      var pk = all[hash(seed + 'p') % all.length]; name = pk.n; subj = 'One to watch: ' + name;
      body = bio(name) + ' ' + sp(seed + 'p2', ['Already turning heads in the ' + pk.lg + ' league.', 'The ' + pk.lg + ' league regulars say this one has something extra.', 'You will hear this name again when the ' + pk.lg + ' league fills up.']);
    }
    return { sender: outlet, subject: subj, body: body, type: 'journalist' };
  }
  var api = { seeded: seeded, rng: rng, hash: hash, band: band, engineer: engineer, returned: returned, spotlight: spotlight, inForm: inForm, first: first };
  root.GT7Flavor = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);

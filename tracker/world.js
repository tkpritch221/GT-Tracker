/* world.js
 * The living-world layer: after every saved round, writes a few in-world
 * messages to the inbox.  Pure procedural text, no model, no network.
 *
 * Voices:
 *   - your own (nameless) team: manager, race engineer, mechanic, analyst, owner, sponsor
 *   - manufacturers: loan / purchase / test-drive offers when you are going well,
 *     and rumours when they court somebody else
 *   - rivals: drivers you keep running into, with a bad relationship
 *   - the press: driver showcases (big charges, win streaks)
 *
 * Inputs it reads: standings, saved positions, locked grid, relationship levels.
 * Career data it keeps (GT7Career): the team name, the sponsor name and the team cast (generated once, kept for the career);
 * the season's `world` flag (what has already fired, so nothing repeats).
 * No em dashes in any generated copy. Spelling follows the sender: the house voice (staff, offices, press) writes the body of an email in Canadian/British
 * (licence, colour, tire); only a clearly American sender would spell otherwise. The app's own labels, buttons, sender names and tags are American
 * (License, color), and so is every stored value (kind 'license').
 * One round never floods the inbox: every generator (here, flavor.js and paddock.js) hands its messages to limit(), which keeps at most
 * ROUND_CAP of them (decisions first, then by a small priority number carried in m._p). The race report and the penalty notice are
 * written by index.html outside this cap and always arrive.
 */
(function(root){
  function A(){ return root.GT7App; }
  var U = root.GT7Util || require('./util.js'), pick = U.pick, ord = U.ord;

  var OUTLETS = ['Paddock Weekly', 'The Apex', 'Pit Lane Report', 'Grid Magazine', 'Slipstream Daily'];
  var PEOPLE = ['Marta Voss', 'Dario Keane', 'Priya Nandakumar', 'Tobias Lindqvist', 'Aoife Brennan', 'Kenji Arai', 'Lucia Ferrante',
    'Omar Haddad', 'Greta Holm', 'Ravi Menon', 'Elena Sokolova', 'Jules Marchetti', 'Nia Okafor', 'Henrik Dalgaard', 'Sam Whitlock', 'Ines Carvalho'];

  // Seeded stand-in for pick(): the same (season, round, tag) always chooses the same line, so a re-sim or reload keeps the tone.
  function seeded(tag, r){ var F = root.GT7Flavor; return F && F.seeded ? F.seeded(A().curSeason + '|' + tag + '|' + r) : pick; }
  // Seeded stand-in for Math.random(): the same (career, season, round, tag) gives the same sequence of rolls, so saving a round again (a corrected
  // finish, a re-sim) does not redraw which extras it brings. Another round is another seed, so a past decision never rules out a later one.
  // A test can pin every roll by setting GT7World.forceRoll to a number (or a function); real play never sets it.
  // `retry` is raised only by the progress jump when it rewinds a league that closed without promotion: the same season would otherwise replay the same
  // dice and miss again, so each try mixes its number into the seed. At 0 (all normal play) the seed text is exactly what it always was.
  function dice(tag, r){
    var F = root.GT7Flavor, a = A(), id = a.model && a.model.activeId ? a.model.activeId() : '', f = api.forceRoll;
    if(f != null) return typeof f === 'function' ? f : function(){ return f; };
    return F && F.rng ? F.rng(id + '|' + a.curSeason + '|' + tag + '|' + r + (api.retry ? '|try' + api.retry : '')) : Math.random;
  }
  var ROUND_CAP = 2;
  // list: a round's candidate messages, oldest-to-newest as generated. Keeps the first `cap` by (has a decision, then m._p, lower first,
  // default 5), in their original order, and strips the transient m._p. Pure apart from that.
  function limit(list, cap){
    cap = cap == null ? ROUND_CAP : cap;
    var ranked = list.map(function(m, i){ return { m: m, i: i, k: (m.act ? 0 : 100) + (m._p == null ? 5 : m._p) }; });
    var keep = {}; ranked.slice().sort(function(a, b){ return a.k - b.k || a.i - b.i; }).slice(0, cap).forEach(function(x){ keep[x.i] = 1; });
    return ranked.filter(function(x){ return keep[x.i]; }).map(function(x){ delete x.m._p; return x.m; });
  }

  function teamName(){ return root.GT7Career.teamName() || 'the team'; }
  function sponsorName(){ return root.GT7Career.sponsorName() || 'our title partner'; }
  // Makers that could court the player now, drawn from the car database: a maker qualifies with at least one car inside the
  // series' PP limit. Makers the player already drives are likelier; so are those with several fitting cars. Pure.
  // ctx: { pp: series limit (0 = none), owned: [car names] }
  function makersFor(cars, ctx){
    ctx = ctx || {}; var lim = ctx.pp || 99999, byMake = {}, ownedMake = {}, own = {};
    (ctx.owned || []).forEach(function(n){ own[String(n).toLowerCase()] = 1; });
    (cars || []).forEach(function(c){
      if(!c.make) return;
      if(own[String(c.name).toLowerCase()]) ownedMake[c.make] = 1;
      if(c.pp && c.pp <= lim) (byMake[c.make] = byMake[c.make] || []).push(c);
    });
    return Object.keys(byMake).map(function(m){
      var w = Math.min(4, byMake[m].length) + (ownedMake[m] ? 4 : 0);
      return { maker: m, cars: byMake[m], w: w };
    }).sort(function(a, b){ return b.w - a.w || a.maker.localeCompare(b.maker); });
  }
  function pickWeighted(list, rnd){
    var tot = list.reduce(function(a, x){ return a + x.w; }, 0), r = (rnd || Math.random)() * tot;
    for(var i = 0; i < list.length; i++){ r -= list[i].w; if(r < 0) return list[i]; }
    return list[list.length - 1];
  }
  function courting(){
    var C = root.GT7Career, D = root.GT7Data; if(!D) return [];
    var se = C && C.curSeries && C.curSeries(), owned = [];
    var g = C && C.player().name && C.garageOf(C.player().name);
    if(g) owned = g.cars.map(function(x){ return x.car; });
    return makersFor(D.cars, { pp: se && +se.pp > 0 ? +se.pp : 0, owned: owned });
  }

  // The same people stay with the team for the whole career.
  function cast(){
    var c = root.GT7Career.teamCast();
    if(c) return c;
    var pool = PEOPLE.slice(), rnd = dice('cast', 0), take = function(){ return pool.splice(Math.floor(rnd() * pool.length), 1)[0]; };
    c = { manager: take(), engineer: take(), mechanic: take(), analyst: take(), owner: take(), press: take() };
    root.GT7Career.setTeamCast(c);
    return c;
  }

  // Season length is optional: a planned round count if you set one, otherwise
  // the season runs until you press "End season" on the Watch page.
  // The league's series count and the series in progress, when a career is running (else null).
  function leagueScope(){
    var C = root.GT7Career; if(!C || !C.active()) return null;
    var lg = C.league();
    return lg ? { n: lg.series.length, k: C.seriesIndex() + 1 } : null;
  }
  function planned(){ return A().model.planned(A().curSeason) || 0; }
  function isOver(){ return A().model.isOver(A().curSeason); }
  function isFinalRound(r){ return isOver() || (planned() > 0 && r + 1 >= planned()); }

  function fired(){ return A().model.flag(A().curSeason, 'world', {}); }
  function setFired(f){ A().model.setFlag(A().curSeason, 'world', f); }

  // ── Round context ────────────────────────────────────────────────────────
  function context(r){
    var s = root.getSeason(), me = A().playerDriverIdx;
    if(me == null || !s.calendar || !s.calendar[r]) return null;
    var grid = A().roundField(r, 'grid') || [];
    var table = s.drivers.map(function(d, i){ return { idx: i, name: d.name, pts: root.getDriverTotal(d) }; })
      .sort(function(a, b){ return b.pts - a.pts; });
    var done = 0; s.calendar.forEach(function(_, k){ if(U.roundDone(s, k)) done++; });
    function finishOf(i, k){ return ((s.drivers[i].positions || [])[k]) || 0; }
    function startOf(i, k){ var g = A().roundField(k, 'grid') || []; var at = g.indexOf(i); return at >= 0 ? at + 1 : 0; }
    var myFinish = finishOf(me, r), myStart = startOf(me, r);
    var recent = []; // my gains over the last rounds, newest first
    for(var k = r; k >= 0 && recent.length < 3; k--){ var f = finishOf(me, k), st = startOf(me, k); if(f && st) recent.push(st - f); }
    return {
      s: s, me: me, r: r, rounds: planned(), done: done, table: table, finishOf: finishOf, startOf: startOf,
      myName: s.drivers[me].name, myFinish: myFinish, myStart: myStart, myRank: table.findIndex(function(t){ return t.idx === me; }) + 1,
      leader: table[0], recent: recent, field: s.drivers.length,
      track: s.calendar[r].track || ('round ' + (r + 1)),
      time: 'Round ' + (r + 1)
    };
  }

  // pri (optional, lower is likelier to survive the per-round cap) rides along as m._p until limit() strips it.
  function msg(sender, subject, body, type, c, pri){
    var m = { sender: sender, subject: subject, body: body, time: c.time, read: false, type: type, season: A().curSeason };
    if(pri != null) m._p = pri;
    return m;
  }

  // ── Team comms (your own nameless team) ──────────────────────────────────
  function teamComms(c, f){
    var out = [], p = cast(), T = teamName(), spons = sponsorName(), pk = seeded('team', c.r);
    if(c.r === 0 && !f.opener){
      f.opener = 1;
      out.push(msg(p.manager + ' (Team Manager)', 'Season briefing',
        'First race done at ' + c.track + '. ' + (leagueScope() ? leagueScope().n + ' series this season, ' : c.rounds ? c.rounds + ' rounds this season, ' : '') + c.field + ' on the grid.\n\n'
        + (c.myFinish ? 'You came away with P' + c.myFinish + '. ' : '')
        + 'We will keep checking where we stand as the season goes. Bring the car home and keep notes.', 'assistant', c, 1));
    }
    if(c.myFinish === 1){
      out.push(msg(p.owner + ' (Team Owner)', pk(['Well done', 'That is how it is done', 'A win']),
        pk(['A win for ' + T + ', and it was yours.', 'I have been telling people about that drive since the flag.', 'Everyone back at base watched that one live.'])
        + '\n\nWhatever you need for the next round, tell ' + p.manager + '.', 'crew_chief', c, 3));
    } else if(c.myFinish > 0 && c.myFinish <= 3){
      out.push(msg(p.press + ' (' + spons + ')', 'Podium at ' + c.track,
        pk(['The podium photographs are already on our channels.', 'The partners are delighted with the result.', 'That result is worth a great deal to us this week.'])
        + '\n\nSee you on the next one.', 'sponsor', c, 4));
    }
    if(c.recent.length === 3 && c.recent.every(function(g){ return g < 0; }) && !f['slump' + c.r]){
      f['slump' + c.r] = 1;
      out.push(msg(p.mechanic + ' (Chief Mechanic)', 'Setup review',
        'Three races in a row you have finished behind where you started. I have gone through the car and found nothing broken, which means it is a setup question or a driving one.\n\n'
        + pk(['Let us try a softer rear next time out.', 'I would like to run a lower final drive and see how it feels.', 'Give me ten minutes of your feedback and we will change the balance.']), 'crew_chief', c, 3));
    }
    var ls = leagueScope(), half = ls ? Math.floor(ls.n / 2) : Math.floor(c.rounds / 2);
    if(ls ? ls.n >= 4 && ls.k === half + 1 && !f.mid : c.rounds >= 4 && c.done === half && !f.mid){
      f.mid = 1;
      var gap = c.leader.idx === c.me ? 0 : c.leader.pts - c.table[c.myRank - 1].pts, fins = [];
      for(var k = 0; k <= c.r; k++){ var fk = c.finishOf(c.me, k); if(fk > 0) fins.push(fk); }
      var avg = fins.length ? Math.round(fins.reduce(function(a, b){ return a + b; }, 0) / fins.length * 10) / 10 : 0;
      out.push(msg(p.manager + ' (Team Manager)', 'Halfway review',
        'Halfway through the season' + (ls ? ', ' + half + ' of ' + ls.n + ' series done' : '') + '. You are ' + ord(c.myRank) + ' in the standings'
        + (gap > 0 ? ', ' + gap + ' points behind ' + c.leader.name + '.' : ', and you lead.')
        + '\n\n' + (gap > 0 ? pk(['That is closeable.', 'It is a long second half.', 'We are in the fight, no more than that.']) : pk(['Now the real pressure starts.', 'Everyone will be coming for you.', 'Protect it.']))
        + (avg ? '\n\n' + p.analyst + ' (Analyst) has run the numbers: an average finish of ' + avg + ' so far.' : ''), 'assistant', c, 2));
    }
    return out;
  }

  // Season wrap-up from the owner. Called when the season ends (planned length reached or End season).
  function finaleMsg(c, f){
    var out = [], p = cast(), T = teamName(), pk = seeded('finale', c.r);
    if(!f.finale){
      f.finale = 1;
      out.push(msg(p.owner + ' (Team Owner)', 'The season',
        'That is the season. You finished ' + ord(c.myRank) + '.\n\n'
        + (c.myRank === 1 ? 'A championship for ' + T + '. I do not have the words.' : pk(['We know what it takes now. Rest, then we come back.', 'There is a lot to build on. I will see you in the new season.', 'Proud of the effort, and hungry for the next one.'])), 'crew_chief', c, 1));
    }
    return out;
  }

  // ── Manufacturers ────────────────────────────────────────────────────────
  function manufacturer(c, f){
    var list = courting(); if(!list.length || c.done < 3) return [];
    var count = f.mfrCount || 0, last = f.mfrLast == null ? -99 : f.mfrLast;
    if(count >= 2 || c.r - last < 4) return [];
    var out = [], pk = seeded('mfr', c.r), rnd = dice('mfr', c.r), mk = pickWeighted(list, rnd), mc = pk(mk.cars), m = { maker: mk.maker, model: mc.name };
    var strong = c.myRank <= 3 || (c.myFinish && c.myFinish <= 3 && c.recent.length && c.recent[0] >= 3);
    if(strong && rnd() < 0.6){
      f.mfrCount = count + 1; f.mfrLast = c.r;
      // Heads-up mail only: the app cannot sell you a car or book a test day, so nothing here is worded as something to accept.
      var model = m.model || 'new car', kind = pk(['purchase', 'test']);
      var body, subject;
      if(kind === 'purchase'){
        subject = m.maker + ' has noticed your results';
        body = m.maker + ' has been following your season, and the ' + model + ' is a car they think would suit you. A word from the sales side, nothing more: if you fancy one, the dealership is in game.';
      } else {
        subject = m.maker + ' on the ' + model;
        body = 'The engineers at ' + m.maker + ' have been watching how you drive, and they would like to see someone who races for results in the ' + model + ' one day. A note of interest, nothing to sign.';
      }
      out.push(msg(m.maker + ' Motorsport', subject, body, 'info', c, 6));
    } else if(c.leader.idx !== c.me && c.leader.pts > 0 && !f['rumour_' + c.leader.name] && rnd() < 0.5){
      f['rumour_' + c.leader.name] = 1; f.mfrLast = c.r;
      out.push(msg('Paddock source', 'Word in the paddock',
        'Hearing that ' + m.maker + ' has approached ' + c.leader.name + ' about the ' + (m.model || 'new car') + '. Nothing signed, but the series leader is clearly being courted.\n\n'
        + pk(['Make of that what you will.', 'Might be worth catching up to them.', 'Keep your eyes open.']), 'insider', c, 6));
    }
    return out;
  }

  // ── Rivals ───────────────────────────────────────────────────────────────
  function rivals(c, f){
    var best = null, pk = seeded('rival', c.r);
    c.s.drivers.forEach(function(d, i){
      if(i === c.me) return;
      var fin = c.finishOf(i, c.r); if(!fin || !c.myFinish || Math.abs(fin - c.myFinish) > 1) return;
      var lvl = root.getRelLevel ? root.getRelLevel(d.name) : null;
      if(lvl == null || lvl > 1) return;
      if(f['rival_' + d.name] != null && c.r - f['rival_' + d.name] < 3) return;
      if(!best || lvl < best.lvl) best = { d: d, fin: fin, lvl: lvl };
    });
    if(!best || dice('rival-roll', c.r)() > 0.7) return [];
    f['rival_' + best.d.name] = c.r;
    var iWon = c.myFinish < best.fin;
    var body = iWon
      ? pk(['Enjoy that one. It will not happen again.', 'You got me at ' + c.track + '. I am keeping count.', 'You were lucky into the last corner. Next time I will not leave the door open.'])
      : pk(['Better luck next time. You will need it.', 'I saw you in my mirrors all race. You never found a way past.', 'That is how you race at ' + c.track + '. Take notes.']);
    return [msg(best.d.name, iWon ? 'Next time' : 'See you out there', body, 'rival', c, 6)];
  }

  // ── Press: driver showcases ──────────────────────────────────────────────
  function showcases(c, f){
    var pk = seeded('press', c.r), outlet = pk(OUTLETS);
    var streak = null;
    c.s.drivers.forEach(function(d, i){
      var n = 0; for(var k = c.r; k >= 0 && c.finishOf(i, k) === 1; k--) n++;
      if(n >= 3 && (!streak || n > streak.n)) streak = { d: d, i: i, n: n };
    });
    if(streak && !f['streak_' + streak.d.name + '_' + streak.n]){
      f['streak_' + streak.d.name + '_' + streak.n] = 1;
      var who = streak.i === c.me ? 'you' : streak.d.name;
      return [msg(outlet, streak.n + ' wins in a row',
        (streak.i === c.me ? 'You have' : streak.d.name + ' has') + ' won ' + streak.n + ' races in a row. ' + pk(['The rest of the grid is running out of answers.', 'Nobody has a plan for ' + who + ' right now.', 'This is turning into a procession.']), 'journalist', c, 4)];
    }
    var charge = null;
    c.s.drivers.forEach(function(d, i){
      if(i === c.me) return;
      var fin = c.finishOf(i, c.r), st = c.startOf(i, c.r); if(!fin || !st) return;
      var g = st - fin; if(g >= 5 && fin <= Math.ceil(c.field / 2) && (!charge || g > charge.g)) charge = { d: d, g: g, st: st, fin: fin };
    });
    if(charge && !f['charge_' + c.r]){
      f['charge_' + c.r] = 1;
      return [msg(outlet, 'Driver of the day: ' + charge.d.name,
        charge.d.name + ' started ' + ord(charge.st) + ' at ' + c.track + ' and finished ' + ord(charge.fin) + ', making up ' + charge.g + ' places. '
        + pk(['The kind of drive that gets noticed in the right offices.', 'Hard to find a better recovery this season.', 'Expect to hear that name more.']), 'journalist', c, 5)];
    }
    return [];
  }

  // flavor hook: a nod to returning drivers and a spotlight every fourth race. The engineer's race note is no longer a message of its
  // own: it closes the race report (engineerNote below), so a race is one mail from the engineer, not two.
  function flavor(c, f){
    var F = root.GT7Flavor; if(!F) return [];
    var p = cast(), st = { season: A().curSeason, eng: p.engineer, outlets: OUTLETS }, out = [], m;
    function add(x, pri){ if(x) out.push(msg(x.sender, x.subject, x.body, x.type, c, pri)); }
    var C = root.GT7Career, ret = A().model.flag(A().curSeason, 'returned', []), key = 'flv' + c.r;
    c.yr = C && C.carryState ? C.carryState().yr + 1 : 1;
    if(!f[key]){
      f[key] = 1;
      if(!f.retNote){ m = F.returned(c, st, ret, root.GT7Rivals, root.GT7Paddock ? root.GT7Paddock.rep() : 0); if(m){ f.retNote = 1; add(m, 5); } }
      if(!f['spot' + Math.floor(c.done / 4)]){ m = F.spotlight(c, st, root.GT7Rivals, root.GT7Carry && root.GT7Carry.PRE); if(m){ f['spot' + Math.floor(c.done / 4)] = 1; add(m, 7); } }
    }
    return out;
  }
  // The engineer's seeded note on round r (tone by result), for the race report to close with. '' when there is nothing to say.
  function engineerNote(r){
    var F = root.GT7Flavor, c = F && !onLicense() ? context(r) : null; if(!c || !c.myFinish) return '';
    return F.engineer(c, { season: A().curSeason, eng: cast().engineer, outlets: OUTLETS }).body;
  }

  // ── Entry points ─────────────────────────────────────────────────────────
  // A license championship is a test with no team behind you: only the license office and the paddock speak there.
  function onLicense(){ return !!(root.GT7Career && root.GT7Career.active() && root.GT7Career.family().away); }
  function afterRound(r){
    var c = context(r); if(!c) return [];
    if(onLicense()) return root.GT7Paddock ? limit(root.GT7Paddock.afterRound(r)) : [];
    var f = fired(), out = teamComms(c, f).concat(isFinalRound(r) ? finaleMsg(c, f) : []).concat(flavor(c, f))
      .concat(rivals(c, f)).concat(manufacturer(c, f)).concat(showcases(c, f));
    if(root.GT7Paddock && root.GT7Career && root.GT7Career.active()) try{ out = out.concat(root.GT7Paddock.afterRound(r)); }catch(e){ console.warn(e); }
    setFired(f);
    return limit(out);
  }

  // End-season button: wrap-up message for the last recorded round.
  function finale(){
    var s = root.getSeason(), last = -1;
    s.calendar.forEach(function(_, k){ if(U.roundDone(s, k)) last = k; });
    var c = last >= 0 ? context(last) : null; if(!c) return;
    var lg = root.GT7Career && root.GT7Career.league();
    if(lg && lg.champ) return;   // a license or Historic season ends in the license office's and the hired team's voices (paddock.js)
    var f = fired(), out = finaleMsg(c, f); setFired(f); out.forEach(function(m){ delete m._p; });
    var inbox = root.getInbox(); out.forEach(function(m){ inbox.unshift(m); }); root.saveInbox(inbox);
    if(document.getElementById('inbox-list')) root.renderInbox();
  }

  // Called when a roster has just been created for a season.
  function seasonStart(){
    var s = root.getSeason(); if(!s.drivers.length) return;
    A().model.setFlag(A().curSeason, 'welcomed', true);   // once per season: a re-scanned roster does not mail it again
    if(onLicense()){ if(root.GT7Paddock) try{ root.GT7Paddock.seasonStart(); }catch(e){ console.warn(e); } return; }
    var p = cast(), T = teamName(), c = { time: 'Pre-season' };
    var inbox = root.getInbox();
    inbox.unshift(msg(p.owner + ' (Team Owner)', 'Welcome to the new season',
      'The roster is set: ' + s.drivers.length + ' drivers on the grid, ' + (leagueScope() ? leagueScope().n + ' series' : (s.calendar || []).length + ' rounds') + ' planned. ' + (T === 'the team' ? 'We' : T)
      + ' go in with one aim: to be better by the last round than we are today.\n\n' + p.manager + ' will brief you before the first race.', 'crew_chief', c));
    root.saveInbox(inbox);
    if(document.getElementById('inbox-list')) root.renderInbox();
    if(root.GT7Paddock && root.GT7Career && root.GT7Career.active()) try{ root.GT7Paddock.seasonStart(); }catch(e){ console.warn(e); }
  }

  var api = root.GT7World = { afterRound: afterRound, finale: finale, planned: planned, isOver: isOver, isFinalRound: isFinalRound, seasonStart: seasonStart, cast: cast, makersFor: makersFor, pickWeighted: pickWeighted, courting: courting, limit: limit, seeded: seeded, dice: dice, forceRoll: null, retry: 0, ROUND_CAP: ROUND_CAP, engineerNote: engineerNote };
})(typeof self !== 'undefined' ? self : this);

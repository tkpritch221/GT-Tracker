/* career.js
 * The Integrale career on top of the season engine: league (= season) schedule from the
 * packaged data, series points, payouts and funds, per-driver garages, the car lineup for
 * the current series, end-series / end-season, and upgrade flavour notes.
 *
 * Nothing is kept here: every fact lives in the career document (SCHEMA.md) and is read and written through GT7App.model.
 *   season row   template_id (the league, or the license championship), kind, parent_season_id (a license's league), lic_seed, state,
 *                final_table, planned_rounds (an override; null means the calendar's length), and run { cars_set, lineup {nameKey: car},
 *                pick, lic_base, hist_base, lic_team, medals }
 *   series row   status: 'finished' or 'skipped' for a series an imported career had already left behind, else 'upcoming'
 *   drivers      one row per person: nationality, status (active or archived), style, notes; their cars are car_ownerships rows
 *   ledger       prizes, spends and extra winnings; race winnings are derived from the recorded finishes
 *   career       player, team and sponsor names, staff cast, progress { leagues_done, stays, yr, archive }, and license_awards rows
 * Requires: scrape-core.js (name keys), gt-data.js (cars, circuits, leagues, payouts), schema.js, model.js.
 */
(function(root){
  var Core = root.GT7Core, Schema = root.GT7Schema, U = root.GT7Util, esc = U.esc, pick = U.pick, money = U.money;
  function D(){ return root.GT7Data; }
  function A(){ return root.GT7App; }
  function M(){ return A().model; }
  function O(){ return root.GT7Model.orm; }
  function $(id){ return document.getElementById(id); }
  function copy(v){ return v == null ? v : JSON.parse(JSON.stringify(v)); }

  // ── Where the facts are ──────────────────────────────────────────────────
  // Reads go to the shared, read-only parsed document; every change is one M().edit on a private copy.
  function cur(){ return A().curSeason; }
  function at(name){ return M().locate(name || cur()); }
  function docOf(name){ var a = at(name); return a && a.doc; }
  function srec(name){ var a = at(name); return a && a.season; }
  function run(name){ var s = srec(name); return s ? s.run : Schema.make.season({}).run; }
  function setRun(name, fn){ M().edit(name || cur(), function(d, s){ fn(s.run); }); }
  function career(name){ var d = docOf(name); return d && d.career; }
  function prog(){ var c = career(); return c ? c.progress : Schema.make.career({}).progress; }

  // ── Mode: the one switch every Integrale-only screen reads ─────────────────
  // A career is either an Integrale career (leagues, licenses, Historic grids by invitation, reputation, sponsors, team offers) or free play (no
  // league: one season at a time, any roster, optionally pre-filled from a Historic grid "preset"). The kind is fixed when the career begins.
  // In free play league() is always null, so everything that needs a league (the toggle, invitations, gates, reputation, the season hand-over) stays
  // off by itself; the screens a free-play season shares (banner, Go Race, funds, inbox, Next up) read immersive().
  function mode(){ var c = career(); return c && c.kind === 'free' ? 'free' : 'integrale'; }
  function integrale(){ return mode() === 'integrale'; }
  function free(){ return mode() === 'free'; }

  // ── Linked seasons: a league season and the one license championship running beside it ───────
  function counts(name){
    var S = A().DATA.seasons[name], d = 0, l = 0; if(!S) return { done: 0, left: 0 };
    (S.calendar || []).forEach(function(_, i){ if(U.roundDone(S, i)) d++; else l++; });
    return { done: d, left: l };
  }
  // The league season (the current one, or the parent of a license or Historic season), the license and the Historic season running beside it (not
  // yet over), and where we are. side is the category of the season on screen: 'league', 'license' or 'historic'. Every category answers under its own
  // id (f.license, f.historic) and as <id>Done once finished; onLicense and onHistoric are read by code that has not moved to f.side yet.
  function family(){
    var a = at(), s = a.season, here = catOfKind(s.kind), away = isSide(s), par = away ? O().find(a.doc.seasons, s.parent_season_id) : null,
      lg = par ? a.doc.seasons.filter(function(y){ return y.kind === 'league'; }).pop() || par : s;   // a license's league is the career's current one: a finished license keeps its old parent
    function running(kind){ var x = a.doc.seasons.filter(function(y){ return y.kind === kind && y.state !== 'over'; })[0]; return x ? x.label : null; }
    // the latest finished season of a kind, kept on view (read-only) after it ends: a category's toggle stays lit and shows it
    function finished(kind){ var x = a.doc.seasons.filter(function(y){ return y.kind === kind && y.state === 'over' && y.final_table; }); x = x[x.length - 1]; return x ? x.label : null; }
    var f = { cur: s.label, league: lg.label, away: away, side: here ? here.id : 'league', lrec: lg.run, onLicense: s.kind === 'license', onHistoric: s.kind === 'historic' };
    SIDE.forEach(function(c){ f[c.id] = running(c.kind); f[c.id + 'Done'] = finished(c.kind); });
    return f;
  }
  // What to race next. Two ways to play (Settings, "Scheduling", Integrale only): 'free' (default) races whichever category the player last picked
  // (league unless picked otherwise; a category with no rounds left hands over to one that has); 'calendar' keeps a schedule and nothing else moves
  // the next race: a license test after every second league race, a Historic round after every fourth (the table above). The league run holds where each
  // last happened (lic_base, hist_base: the league's race count then), so at most one round of each is ever due and the league always runs between.
  function pickMode(){ return root.GT7Prefs.settings.get('pick_mode', 'free') === 'calendar' ? 'calendar' : 'free'; }
  function plan(){
    var f = family(), cal = pickMode() === 'calendar', r = f.lrec, L = counts(f.league), by = {}, total = L.done;
    SIDE.forEach(function(c){ by[c.id] = f[c.id] ? counts(f[c.id]) : null; if(by[c.id]) total += by[c.id].done; });
    function left(id){ return !!(by[id] && by[id].left > 0); }
    function due(c){ return !!(by[c.id] && by[c.id].left > 0 && (L.left === 0 || L.done - (r[c.base] || 0) >= c.every)); }
    var want = (SIDE.filter(due)[0] || CATS[0]).id;
    var pk = r.pick, pt = pk && pk.t, eff = cal ? want : SIDE.some(function(c){ return c.id === pt && left(c.id); }) ? pt : 'league';
    if(!cal && eff === 'league' && L.left === 0) eff = (SIDE.filter(function(c){ return left(c.id); })[0] || CATS[0]).id;
    return { f: f, L: L, K: by.license, H: by.historic, by: by, want: want, eff: eff, target: f[eff], total: total, calendar: cal };
  }
  // Calendar mode's sim preview: the license and Historic rounds a sim of this size would run, in order, read off the schedule without recording anything.
  // mode: a number of rounds, 'series' (the rest of the league series) or 'season' (the rest of the league season, then what the license and Historic still owe).
  function preview(mode){
    var p = plan(), f = p.f, r = f.lrec, Ld = p.L.done, Ll = p.L.left, out = [], total = 0, steps = 0, side = {},
      w = where(f.league), seriesLeft = w ? w.ofRaces - w.race + 1 : Ll, limit = mode === 'series' || mode === 'season' ? 999 : Math.max(1, parseInt(mode, 10) || 1);
    SIDE.forEach(function(c){ var k = p.by[c.id]; if(k) side[c.id] = { c: c, n: k.done, left: k.left, S: A().DATA.seasons[f[c.id]], base: r[c.base] || 0 }; });
    function due(x){ return !!(x && x.left > 0 && (Ll === 0 || Ld - x.base >= x.c.every)); }
    function line(x){
      var row = x.S && x.S.calendar[x.n], t = row && row.track ? U.trackLabel(row) : '';
      return x.c.event + (t ? ': ' + t : '') + (x.S ? ' (round ' + (x.n + 1) + '/' + x.S.calendar.length + ')' : '');
    }
    while(total < limit && out.length < 50){
      var x = SIDE.map(function(c){ return side[c.id]; }).filter(due)[0];
      if(x){ out.push(line(x)); x.n++; x.left--; x.base = Ld; }
      else{ if(Ll === 0 || (mode === 'series' && steps >= seriesLeft)) break; Ld++; Ll--; steps++; }
      total++;
    }
    return out;
  }
  // Calendar mode's made-up dates: day 0 is a Sunday, a league race every Sunday, each other category the given weekday after the league race that is due it
  // (a license test the Tuesday after, a Historic round the Thursday after its own).
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function nextDate(){
    var p = plan(), r = p.f.lrec, c = cat(p.eff), day = c && c.base ? 7 * ((r[c.base] || 0) + c.day[0]) + c.day[1] : 7 * p.L.done;
    var d = new Date(Date.UTC(2026 + (prog().yr || 0), 0, 4) + day * 86400000);
    return DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
  }
  // Calendar mode records only the scheduled round: the next event, in its own season. '' when a round may be recorded.
  function scheduleGate(){
    if(!active() || pickMode() !== 'calendar') return '';
    var p = plan();
    return p.target !== cur() ? 'Next up: ' + cat(p.eff).event + ' (' + nextDate() + '). Calendar mode keeps the schedule.' : '';
  }
  // A license or Historic round raced restarts its cadence from the league's race count now.
  function noteRound(){
    var f = family(), c = cat(f.side), k = c && c.base; if(!k) return;
    setRun(f.league, function(r){ r[k] = counts(f.league).done; });
  }
  function setPick(t){ var f = family(), p = plan(); setRun(f.league, function(r){ r.pick = { t: t, at: p.total }; }); }
  // A running license or Historic season moves with the player to the next league season. The children are found by their parent record, not
  // through family(): by now the current season is already the new league, whose family has no license yet.
  function adoptLicense(prev, next){
    var pr = srec(prev); if(!pr || prev === next) return;
    M().edit(next, function(d, s){
      var kids = d.seasons.filter(function(x){ return isSide(x) && x.parent_season_id === pr.id && x.state !== 'over'; });
      kids.forEach(function(k){ k.parent_season_id = s.id; });   // the new league counts its races from none, as its cadence does
    });
  }
  // ── Categories: League, License, Historic are three instances of one concept ──────────────────────
  // Every category is a season of the career that can be selected, with the same lifecycle everywhere (Home, Standings, Races): 'none' (not started:
  // its start box), 'running' (its season is the screen) and 'done' (the last finished season: its summary, then the way on). The state lives on the
  // season records, so visiting another category never resets it. What differs is data, and it all lives in this one table:
  //   id      the category's name everywhere in the app (plan().eff, the toggle, a pick)
  //   kind    the season row's kind as saved ('league', 'license', 'historic'); a save from before schema version 4 said 'licence' and is migrated on load
  //   base    the league run's key for where this category last raced (the league's race count then); the league has none
  //   every   the league races between this category's rounds in calendar mode (a license test after 2, a Historic round after 4)
  //   day     calendar mode's made-up weekday for it: [weeks after base, day of week offset]
  //   event   what the next race is called; label, idle: the toggle button's text running and before it has started
  //   offered whether its toggle shows before a season of it exists
  //   next    the button text once its season is finished (the way on); tier   the key of its accent color, null for the league's own
  var CATS = [
    { id: 'league', kind: 'league', label: 'League', idle: 'League', event: 'League race', next: 'Choose the next league', tier: null, offered: function(){ return true; } },
    { id: 'license', kind: 'license', label: 'License', idle: 'Apply now', event: 'License test', next: 'Apply for another license', tier: 'license', base: 'lic_base', every: 2, day: [1, 2], offered: function(){ return openLicenses().length > 0; } },
    { id: 'historic', kind: 'historic', label: 'Historic', idle: 'Historic', event: 'Historic round', next: 'Race another Historic grid', tier: 'HIST', base: 'hist_base', every: 4, day: [3, 4], offered: function(){ return histAnyOpen(); } }
  ];
  var SIDE = CATS.filter(function(c){ return c.base; });   // the categories that run beside the league, in the order calendar mode serves them
  function cat(id){ return CATS.filter(function(c){ return c.id === id; })[0] || null; }
  function catOfKind(kind){ return CATS.filter(function(c){ return c.kind === kind; })[0] || null; }
  // A season row that runs beside a league (a license or Historic season) rather than being one.
  function isSide(s){ var c = catOfKind(s.kind); return !!(c && c.base); }
  function categories(){
    var f = family();
    return CATS.map(function(c){
      var running = c.id === 'league' ? f.league : f[c.id], season = running || f[c.id + 'Done'] || null,
        state = !season ? 'none' : running && !completed(season) ? 'running' : 'done';
      return { id: c.id, kind: c.kind, label: c.label, idle: c.idle, season: season, state: state, shown: state !== 'none' || c.offered() };
    });
  }
  // License tier -> { champ, place, title, season, t } for the licenses this career has earned.
  function licenses(){
    var d = docOf(), out = {};
    d.license_awards.forEach(function(a){ var se = O().find(d.seasons, a.season_id); out[a.tier_id] = { champ: a.championship_id, place: a.place, title: a.title, season: se ? se.label : null, t: a.at }; });
    return out;
  }
  // Licenses that can be entered now: prerequisites earned, not yet earned, with a race list, and none already running. An open tier (Historic) is entered from its own panel.
  function eligibleLicenses(){
    var have = licenses();
    return D().licenses.tiers.filter(function(t){ return t.needs.every(function(n){ return have[n]; }) && !have[t.id] && !t.open && Lic().inTier(t.id).length; });
  }
  function openLicenses(){ return family().license ? [] : eligibleLicenses(); }

  // ── Historic grids: what opens them ──────────────────────────────────────
  // Gates live in D.licenses.leagueGates under the grid's id (historic-data.js): rep, after (any of these leagues finished and promoted out of),
  // needs (license tiers earned), region. An Integrale career gets a grid by invitation once its gate is met (paddock.js) and keeps it for good
  // (progress.hist_open: grid id -> the team that invited the player, or true); settings can open every grid early; free play is not gated.
  function histGrids(){ return D().licenses.championships.filter(function(c){ return c.tier === 'HIST' && Lic().champ(c.id).races.length; }); }
  function histGate(id){
    var g = D().licenses.leagueGates[id] || { after: [], needs: [], rep: 0 }, have = licenses(), pg = prog(), rep = root.GT7Paddock ? root.GT7Paddock.rep() : 0;
    var miss = [];
    if(rep < g.rep) miss.push('reputation ' + g.rep);
    if(g.after && g.after.length && !g.after.some(function(n){ return pg.leagues_done.indexOf(n) >= 0; })) miss.push(g.after.join(' or ') + ' League finished');
    (g.needs || []).forEach(function(n){ if(!have[n]) miss.push(Lic().tier(n).name + ' license'); });
    return { id: id, rule: g, rep: rep, missing: miss, met: !miss.length, far: !miss.length && rep >= g.rep + 25 };
  }
  function histInvited(){ return prog().hist_inv || {}; }
  function histSeen(){ return prog().hist_seen || {}; }
  function noteHistSeen(id, season){ M().edit(cur(), function(d){ var pg = d.career.progress; pg.hist_seen = Object.assign({}, pg.hist_seen); pg.hist_seen[id] = season; }); }
  function noteHistInvite(id){ M().edit(cur(), function(d){ var pg = d.career.progress; pg.hist_inv = Object.assign({}, pg.hist_inv); pg.hist_inv[id] = (pg.hist_inv[id] || 0) + 1; }); }
  function histOpenAll(){ var c = career(); return !c || c.kind !== 'integrale' || !!root.GT7Prefs.settings.get('hist_open_all', false); }
  function histOpenMap(){ return prog().hist_open || {}; }
  function histUnlocked(id){ return histOpenAll() || id in histOpenMap(); }
  function histAnyOpen(){ return histGrids().some(function(c){ return histUnlocked(c.id); }); }   // the Historic toggle only exists once a grid is open
  function unlockHist(id, team){
    M().edit(cur(), function(d){ var pg = d.career.progress; pg.hist_open = Object.assign({}, pg.hist_open); if(!(id in pg.hist_open)) pg.hist_open[id] = team || true; });
  }
  // The grids to invite the player to now, in the order they open; with a region, the grid of the player's own region comes first among equals.
  function histInvitable(nat){
    var reg = Lic().regionsFor(nat)[0];
    return histGrids().map(function(c){ return histGate(c.id); }).filter(function(g){ return g.met && !histUnlocked(g.id); })
      .sort(function(a, b){ return a.rule.rep - b.rule.rep || (b.rule.region === reg) - (a.rule.region === reg); });
  }
  // The leagues the player has finished and may enter again by choice (loop leagues), and the leagues they have been promoted into.
  // The league before this one in the progression (the one whose gate lists it as opening this league), '' for the first.
  function priorLeague(name){ var a = [].concat((D().licenses.leagueGates[name] || {}).after || []); return a.filter(function(n){ return leagueNames().indexOf(n) >= 0; })[0] || ''; }
  function leaguesDone(){ return (prog().leagues_done || []).slice(); }
  function openLeagues(){
    var done = prog().leagues_done || [], g = D().licenses.leagueGates;
    return leagueNames().filter(function(n){ return g[n] && g[n].loop && (done.indexOf(n) >= 0 || [].concat(g[n].after || []).some(function(a){ return done.indexOf(a) >= 0; })); });
  }
  // The next league: opens once the current one is finished in the promoted places and its licenses are earned.
  function nextLeagueGate(){
    var lg = family().league, l = leagueOf(lg), have = licenses();
    if(!l || l.champ) return null;
    var over = M().isOver(lg), promoted = prog().leagues_done.indexOf(l.name) >= 0;
    var opts = nextLeagueNames(l.name).map(function(n){
      var g = D().licenses.leagueGates[n] || { needs: [] };
      var miss = g.needs.filter(function(t){ return !have[t]; }).map(function(t){ return Lic().tier(t).name; });
      return { name: n, missing: miss, open: over && promoted && !miss.length };
    });
    var first = opts[0], loop = !!(D().licenses.leagueGates[l.name] || {}).loop;
    // After a finish, every league that is open to re-enter is shown at once: this one again (a loop league, win or lose), the ones it
    // promotes into, and the other open leagues the player has earned the way into. A forced league (not a loop) only repeats on a miss.
    var also = !over ? [] : openLeagues().filter(function(n){ return n !== l.name && !opts.some(function(o){ return o.name === n; }); })
      .map(function(n){ var g = D().licenses.leagueGates[n] || { needs: [] }, miss = (g.needs || []).filter(function(t){ return !have[t]; }).map(function(t){ return Lic().tier(t).name; }); return { name: n, missing: miss, open: !miss.length }; });
    return { league: l.name, season: lg, finished: over, promoted: promoted, options: opts, loop: loop, also: also,
      next: first ? first.name : '', missing: first ? first.missing : [], open: !!(first && first.open) };
  }

  // ── Driver facts ─────────────────────────────────────────────────────────
  function drvByKey(doc, key){ return doc.drivers.filter(function(d){ return d.name_key === key; })[0] || null; }
  function drvRow(doc, name){ return drvByKey(doc, Core.driverKey(name)); }
  function natOf(name){ var d = docOf(), r = d && drvRow(d, name); return r && r.nationality || ''; }
  function setNat(name, nat){ M().edit(cur(), function(d){ O().driverNamed(d, name, {}).nationality = nat || null; }); }

  // ── Reference data ───────────────────────────────────────────────────────
  // A car by name. A name from before the car list was renamed (an old save, a pasted garage) resolves through D().carAliases to the same car.
  var carIndex = null;
  function carInfo(name){
    if(!carIndex){ carIndex = {}; D().cars.forEach(function(c){ carIndex[c.name.toLowerCase()] = c; }); }
    var k = String(name || '').toLowerCase(), al = D().carAliases;
    if(carIndex[k]) return carIndex[k];
    if(al) for(var old in al) if(old.toLowerCase() === k) return carIndex[al[old].toLowerCase()] || null;
    return null;
  }
  function canon(car){ var i = carInfo(car); return i ? i.name : String(car || '').trim(); }
  function leagueNames(){ return D().leagues.map(function(l){ return l.name; }); }
  function Lic(){ return root.GT7License; }
  // The league (or the license's one-series pseudo league) a season row runs.
  function leagueFor(s){
    if(!s || !s.template_id) return null;
    if(isSide(s)) return Lic().pseudoLeague(s.template_id, s.lic_seed, s.lic_nat);
    return D().leagues.filter(function(l){ return l.name === s.template_id; })[0] || null;
  }
  function leagueOf(name){ return leagueFor(srec(name)); }
  // ── Free-play series ─────────────────────────────────────────────────────
  // A free-play career is one long season. Each series the player starts is a record { code, preset, seat, races } on race_settings.free_series
  // (code 'S<n>', named the preset's championship, else "Series <n>" with n counting every series started, presets included; preset a Historic grid id or null; seat the grid row the player took; races how many rounds it holds), and its
  // rounds carry that code in `series`. A preset only pre-fills roster, names, countries, calendar and race-length options; it starts no mode, gate
  // or invitation. A save from before series reads its one preset as a single series whose code is the preset id.
  function freeSeries(name){
    var sr = srec(name), rs = sr && sr.race_settings || {}, id;
    if(!sr || !free()) return [];
    if(rs.free_series) return rs.free_series;
    id = rs.preset || (isSide(sr) && sr.template_id) || null;
    return id && Lic().champ(id) ? [{ code: id, preset: id, seat: rs.preset_seat != null ? rs.preset_seat : null }] : [];
  }
  // The series being raced: the one holding the first unraced round, else the last.
  function freeNow(name){
    name = name || cur();
    var list = freeSeries(name), S = A().DATA.seasons[name], cal = S && S.calendar || [], i = cal.findIndex(function(_, k){ return !U.roundDone(S, k); }), code = (cal[i < 0 ? cal.length - 1 : i] || {}).series;
    return list.filter(function(x){ return x.code === code; })[0] || list[list.length - 1] || null;
  }
  function presetOf(name){ var f = freeNow(name), id = f && f.preset; return id && Lic().champ(id) ? id : null; }
  function presetLeague(name){ var id = presetOf(name); return id ? Lic().pseudoLeague(id, '') : null; }
  function presetSeries(){ var f = freeNow(cur()); return f && f.preset ? seriesByCode(f.code) : null; }
  // The seat of the grid the player took in the series on screen; the grid's last seat until chosen.
  function presetSeat(name){
    var id = presetOf(name), g = id && Lic().champ(id), n = g ? g.grid.length : 0, k = freeNow(name) && freeNow(name).seat;
    return k != null && k >= 0 && k < n ? k : n - 1;
  }
  // How many races a preset holds at its default length: the number a new series of it starts with.
  function presetRaces(id){
    var se = id && Lic().champ(id) ? Lic().pseudoLeague(id, '').series[0] : null;
    return se ? expandRaces(se, { len: se.defLen || 0, per: 0 }).length : 0;
  }
  // The rows of a series: a preset's expanded races, always its own count; a blank series has none here, its rounds are added by the app.
  function freeRows(rec){
    var se = rec.preset ? seriesByCode(rec.code) : null;
    return (se ? expandRaces(se, seriesOpts(rec.code)) : []).map(function(r){ return { track: r.track, series: rec.code, laps: r.laps, minutes: r.minutes, tod: r.tod, x: r.x, wx: r.wx }; });
  }
  // Begin a series: its record is stored (a save with untagged rounds first gives them Series 1) and returned.
  function addFreeSeries(preset, seat, races){
    var list = copy(freeSeries(cur())), S = root.getSeason(), code;
    if(!list.length && S.calendar.length){ list.push({ code: 'S1', preset: null, seat: null, races: S.calendar.length }); S.calendar.forEach(function(c){ c.series = 'S1'; }); }
    code = 'S' + (list.length + 1);
    list.push({ code: code, preset: preset || null, seat: preset ? seat : null, races: races });
    M().edit(cur(), function(d, sr){ sr.race_settings = copy(sr.race_settings) || {}; sr.race_settings.free_series = list; delete sr.race_settings.preset; delete sr.race_settings.preset_seat; });
    return list[list.length - 1];
  }
  // The leagues a finished league opens (a branch has several), read from each league's gate.
  function nextLeagueNames(name){
    var g = D().licenses.leagueGates;
    return leagueNames().filter(function(n){ return g[n] && g[n].after && [].concat(g[n].after).indexOf(name) >= 0; });
  }

  // ── Current league / series ──────────────────────────────────────────────
  // What a season is called on screen: the championship for a license, "<league> League" for a league, else its own name.
  function titleOf(name){ var l = leagueOf(name); return l ? (l.champ ? l.title : l.name + ' League') : name; }
  function league(){ return integrale() ? leagueOf(cur()) : null; }
  // The career's own league (a license season counts as the league it runs under): its name, race count and whether every league is done.
  function careerLeague(){
    var lg = leagueOf(family().league); if(!lg) return null;
    var g = D().licenses.leagueGates[lg.name] || {};
    return { name: lg.name, races: lg.series.reduce(function(a, se){ return a + (se.races || []).length; }, 0), loop: !!g.loop };
  }
  // The current series is where the first unraced round is (the last round's series once all are raced; the league's first before a calendar exists).
  function seriesIdx(S, l){
    var cal = (S && S.calendar) || [], r = cal.findIndex(function(_, i){ return !U.roundDone(S, i); });
    if(r < 0) r = cal.length - 1;
    return r < 0 ? 0 : Math.max(0, l.series.findIndex(function(se){ return se.code === baseCode(cal[r].series); }));
  }
  function curSeries(){
    var l = league(), f = !l && freeNow(cur());
    if(!l) return f ? seriesByCode(f.code) : null;
    var S = root.getSeason(), se = l.series[seriesIdx(S, l)], cal = (S && S.calendar) || [], r = cal.findIndex(function(_, i){ return !U.roundDone(S, i); });
    if(r < 0) r = cal.length - 1;
    return se && cal[r] && cal[r].series !== se.code && baseCode(cal[r].series) === se.code ? seriesByCode(cal[r].series) : se;   // a re-entered run reads as its own series
  }
  // Codes of the series rows an imported career had already left behind, with the given status ('finished' or 'skipped'; both when omitted).
  function behindCodes(status){
    var a = at(); if(!a) return [];
    return a.doc.series.filter(function(x){ return x.season_id === a.season.id && (status ? x.status === status : x.status === 'finished' || x.status === 'skipped'); }).map(function(x){ return x.template_id; });
  }
  // Where a season stands: its series (k of N) and the next race inside it (j of M), for the Home and Races banners.
  function where(name){
    var l = leagueOf(name), S = A().DATA.seasons[name];
    if(!l || !S) return null;
    var k = seriesIdx(S, l), se = l.series[k], rr = [], runCode = null, at0 = (S.calendar || []).findIndex(function(_, i){ return !U.roundDone(S, i); });
    runCode = (S.calendar[at0 < 0 ? S.calendar.length - 1 : at0] || {}).series;
    if(!runCode || baseCode(runCode) !== se.code) runCode = se.code;
    (S.calendar || []).forEach(function(cal, i){ if(cal.series === runCode) rr.push(i); });
    var left = rr.filter(function(i){ return !U.roundDone(S, i); });
    var cal = left.length ? S.calendar[left[0]] : null;
    return { series: k + 1, ofSeries: l.series.length, seriesName: se.name, race: rr.length - left.length + (left.length ? 1 : 0), ofRaces: rr.length, track: cal ? cal.track : '', len: cal ? U.lengthShort(cal) : '', one: !!l.champ };
  }
  // How many different cars the player's garage holds (the Home banner's Garage tile).
  function carCount(){
    var S = root.getSeason(), ci = A().playerDriverIdx, nm = S && ci != null && S.drivers[ci] ? S.drivers[ci].name : player().name;
    var g = nm && garageOf(nm);
    return g ? g.cars.map(function(x){ return x.car; }).filter(function(v, i, a){ return a.indexOf(v) === i; }).length : 0;
  }
  // A re-entered series (IMSA, WEC, Super GT) runs under its own code, the series code plus "~2", "~3" and so on, so each run has its own rounds, table and
  // pill. baseCode is the series code the run came from; every lookup of a series' own data (rules, races, rows) reads it.
  function baseCode(code){ return String(code || '').replace(/~\d+$/, ''); }
  function runNo(code){ var m = /~(\d+)$/.exec(code || ''); return m ? +m[1] : 1; }
  function seriesByCode(code){
    var base = baseCode(code);
    if(base !== code){ var b = seriesByCode(base); return b ? Object.assign({}, b, { code: code, name: b.name + ' (run ' + runNo(code) + ')' }) : null; }
    var found = null, fi = freeSeries(cur()).findIndex(function(x){ return x.code === code; }), fr = fi >= 0 && freeSeries(cur())[fi];
    if(fr) return Object.assign({ races: [] }, fr.preset ? Lic().pseudoLeague(fr.preset, '').series[0] : {}, { code: code, name: fr.preset ? Lic().champ(fr.preset).name : 'Series ' + (fi + 1), short: fr.preset ? Lic().champ(fr.preset).short || '' : '' });
    if(Lic() && Lic().champ(code)) return Lic().pseudoLeague(code, '').series[0];
    D().leagues.forEach(function(l){ l.series.forEach(function(s){ if(s.code === code) found = s; }); });
    return found;
  }
  // The Races pills: the league's series in the league's own order (the calendar is reordered when a series is chosen, so it cannot give the order);
  // free play's series in the order they were started, which nothing reorders. Only series that have a round on the calendar.
  function seriesCodes(){
    var cal = (root.getSeason() || {}).calendar || [], l = league(), codes = [];
    cal.forEach(function(c){ if(c.series && codes.indexOf(c.series) < 0) codes.push(c.series); });
    if(free()) return freeSeries(cur()).map(function(x){ return x.code; }).filter(function(c){ return codes.indexOf(c) >= 0; });
    if(!l || l.champ) return l ? codes : [];
    var out = []; l.series.forEach(function(se){ codes.filter(function(c){ return baseCode(c) === se.code; }).sort(function(a, b){ return runNo(a) - runNo(b); }).forEach(function(c){ out.push(c); }); });
    return out;
  }
  // The starting slot Integrale scripts for a series' opening race ("Start 5th of 8th", "Start 4th/10", "Start 6th first race", a licence's start.pos),
  // or 0 for none. One reading for leagues and licences: the rule is the series' own text, the same words the restriction shows.
  function scriptedStart(se){
    if(!se) return 0;
    var t = [se.conditions, se.note].filter(Boolean).join(' ; '), m = /\b(?:start|begin)\s+(\d+)(?:st|nd|rd|th)?\b/i.exec(t);
    return m ? +m[1] : 0;
  }
  // The slot the player is scripted to start in for round r, or 0: only the first race of the series carries it.
  function scriptedStartFor(r){
    var s = root.getSeason(), c = s && s.calendar && s.calendar[r], se, rr;
    if(!c || !c.series || !integrale()) return 0;
    se = seriesByCode(c.series); rr = seriesRounds(c.series);
    return rr.length && rr[0] === r ? scriptedStart(se) : 0;
  }
  function seriesRounds(code){
    var out = []; ((root.getSeason() || {}).calendar || []).forEach(function(c, r){ if(c.series === code) out.push(r); });
    return out;
  }
  // ── Series standings: one view for both modes ──────────────────────────────────────────────────
  // A season holds series (a league's, or a free-play career's own, both resolved by curSeries and seriesRounds). The standings, Leader box and profile
  // line all read the series on view: the current one unless a pill picked another, with its own rounds, points and ranking. A season with no series
  // (a plain tracker season) has no view and its standings count every raced round.
  var viewed = null, viewedFor = null;
  function viewSeries(code){ viewed = code; }
  function seriesView(){
    var S = root.getSeason(), cs = curSeries(); if(!S || !cs) return null;
    var codes = seriesCodes().filter(function(c){ return c === cs.code || seriesRounds(c).some(function(r){ return U.roundDone(S, r); }); });
    if(viewedFor !== cs.code){ viewed = null; viewedFor = cs.code; }   // a newer current series resets the view to it
    var shown = codes.indexOf(viewed) >= 0 ? viewed : cs.code;
    return { codes: codes, cur: cs.code, shown: shown, rounds: seriesRounds(shown) };
  }
  function pointsIn(idx, rounds){
    var d = root.getSeason().drivers[idx];
    return d ? rounds.reduce(function(a, r){ return a + (d.scores[r] || 0); }, 0) : 0;
  }
  // series points first, season points second, the roster order last; for the series on view (qualifying asks for the current one)
  function ranking(code){
    var s = root.getSeason(), rounds = seriesRounds(code || (curSeries() || {}).code);
    return s.drivers.map(function(d, i){
      return { idx: i, series: pointsIn(i, rounds), total: root.getDriverTotal(d) };
    }).sort(function(a, b){ return b.series - a.series || b.total - a.total || a.idx - b.idx; });
  }

  // How long a race runs: laps, else minutes (a race's own, or its championship's). Long form for the Races page, short for Home.
  // A timed race of an hour or more is shown in hours ("6 h", "2.5 h", "24 h"), a shorter one in minutes.

  // ── Per-series race options ──────────────────────────────────────────────
  // Picked once per series, kept on the season's race_settings.seriesOpts[code] = { len, per }:
  // len is a length tier applied to every race (the league series' lists are read from the front, the first being the default; a Historic grid,
  // `se.lens` = 4, is read from the end: Short, Medium, Long, Real, with Real last and `se.defLen` (Medium) the default); per is races per
  // circuit (1 to the series' perCircuit, 0 for all of them). `v: 2` marks a stored choice made on the four tiers.
  function lenList(r){ return r.alt || r.altMin || null; }
  function lenCount(se){
    var n = (se.races || []).reduce(function(m, r){ var a = lenList(r); return a ? Math.max(m, a.length) : m; }, 0);
    return se.lens && n ? se.lens : n;
  }
  // The index of a tier in one race's list: from the front for a league series, from the end for a four-tier grid (a race that lacks a Short answers to it with its Medium).
  function lenIndex(se, list, tier){ return se.lens ? Math.max(0, Math.min(list.length - 1, list.length - se.lens + tier)) : Math.min(tier, list.length - 1); }
  // Only series that carry a choice get controls.
  function hasChoice(se){ return !!se && (lenCount(se) > 1 || se.perCircuit > 1); }
  function lenLabels(n, se){
    var base = se && se.lens ? ['Short', 'Medium', 'Long', 'Real'] : n === 2 ? ['Short', 'Long'] : ['Short', 'Medium', 'Long', 'Longer'], out = [], i;
    for(i = 0; i < n; i++) out.push(base[i] || 'Length ' + (i + 1));
    return out;
  }
  function seriesOpts(code){
    var sr = srec(), o = sr && sr.race_settings && sr.race_settings.seriesOpts && sr.race_settings.seriesOpts[code] || {}, se = seriesByCode(code) || {}, len;
    // a Historic choice saved on the old three lengths (Short, Medium, Long) sits one tier higher on the four
    len = o.len == null ? se.defLen || 0 : se.lens && o.v !== 2 ? (o.len | 0) + 1 : o.len | 0;
    return { len: len, per: o.per > 0 ? o.per | 0 : 0 };
  }
  // The races of a series after the options: length picked from each race's list, and per races kept at each circuit
  // (rd groups the legs): 1 keeps the series' `single` leg, 1 < per < legs the first per legs, per >= legs all of them.
  function expandRaces(se, o){
    var races = se.races || [], out = [];
    races.forEach(function(r, i){
      var key = r.rd != null ? r.rd : i, legs = races.filter(function(x, j){ return (x.rd != null ? x.rd : j) === key; }),
        pos = legs.indexOf(r), per = o.per > 0 ? o.per : legs.length,
        keep = per >= legs.length || (per === 1 ? pos === (se.single === 'last' ? legs.length - 1 : 0) : pos < per),
        c = { track: r.track, laps: r.laps, minutes: r.minutes, tod: r.tod, x: r.x, wx: r.wx, rd: r.rd, leg: r.leg }, list = lenList(r), v;
      if(!keep) return;
      if(list && list.length > 1){
        v = list[lenIndex(se, list, o.len)];
        if(r.altKey === 'minutes' || (r.alt == null && r.altMin)) c.minutes = v; else c.laps = v;
      }
      out.push(c);
    });
    return out;
  }
  // Chosen length / default length of a calendar round, read back from the series data so it needs no extra stored field.
  function lenRatio(cal){
    var se = cal && seriesByCode(cal.series), v = cal && (cal.laps || cal.minutes), r, list, hit;
    if(!se || !v) return 1;
    r = (se.races || []).filter(function(x){ var a = lenList(x); return x.track === cal.track && a && a.indexOf(v) >= 0; })[0];
    list = r && lenList(r); hit = list && list[lenIndex(se, list, se.defLen || 0)];
    return hit ? v / hit : 1;
  }
  function setSeriesOpts(code, patch){
    var sr = srec(), cur0 = seriesOpts(code), o = { len: cur0.len, per: cur0.per, v: 2 }, k;
    for(k in patch) o[k] = patch[k];
    M().edit(cur(), function(d, s){
      s.race_settings = s.race_settings || {};
      s.race_settings.seriesOpts = copy(s.race_settings.seriesOpts) || {};
      s.race_settings.seriesOpts[code] = o;
    });
    if(free()) rebuildSeries(code); else populateCalendar();   // false once a round is scored: the options then stay as picked for the record
    A().resetCaches(); root.saveState(); refresh();
  }
  // A free-play series is locked by its own scored rounds only; a league season's calendar is built once, so any scored round locks it.
  function optsLocked(code){
    var s = root.getSeason();
    return !s || (free() ? seriesRounds(code).some(function(r){ return U.roundDone(s, r); }) : U.doneRounds(s).length > 0);
  }
  // The controls for a series that has a choice, as inline pieces for the Races box; empty otherwise.
  function optsHtml(se){
    if(!hasChoice(se)) return '';
    var o = seriesOpts(se.code), n = lenCount(se), lock = optsLocked(se.code) ? ' disabled' : '', q = "'" + se.code + "'", h = '';
    if(n > 1) h += '<label>Race length <select' + lock + ' onchange="GT7Career.setSeriesOpts(' + q + ', { len: +this.value })">' +
      lenLabels(n, se).map(function(t, i){ return '<option value="' + i + '"' + (i === o.len ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select></label> ';
    if(se.perCircuit > 1) h += '<label>Races per circuit <select' + lock + ' onchange="GT7Career.setSeriesOpts(' + q + ', { per: +this.value })">' +
      Array.apply(null, Array(se.perCircuit)).map(function(x, i){ return '<option value="' + (i + 1) + '"' + (i + 1 === (o.per || se.perCircuit) ? ' selected' : '') + '>' + (i + 1) + '</option>'; }).join('') + '</select></label> ';
    return h + (lock ? ' <span class="gtw-dim">Locked once a round of this series is scored.</span>' : '');
  }

  // Fill the calendar with the league's races once the roster exists. A free-play series is built when it starts (rebuildSeries).
  function populateCalendar(){
    var l = league(), s = root.getSeason();
    if(!l || !s) return false;
    if(U.doneRounds(s).length) return false;
    var cal = [], behind = behindCodes();
    l.series.forEach(function(se){
      if(behind.indexOf(se.code) >= 0) return;   // series already behind you are not on the calendar
      expandRaces(se, seriesOpts(se.code)).forEach(function(race){
        cal.push({ round: cal.length + 1, track: race.track,
          series: se.code, laps: race.laps, minutes: race.minutes, tod: race.tod, x: race.x, wx: race.wx });
      });
    });
    s.calendar = cal;
    s.drivers.forEach(function(d){ while(d.scores.length < cal.length) d.scores.push(0); d.scores.length = cal.length; });
    return true;
  }
  // A free-play series again from its options, while none of its rounds is scored (the others keep their place).
  function rebuildSeries(code){
    var s = root.getSeason(), rr = seriesRounds(code), rec = freeSeries(cur()).filter(function(x){ return x.code === code; })[0];
    if(!s || !rec || !rec.preset || !rr.length || rr.some(function(r){ return U.roundDone(s, r); })) return false;
    s.calendar = s.calendar.slice(0, rr[0]).concat(freeRows(rec), s.calendar.slice(rr[rr.length - 1] + 1));
    s.calendar.forEach(function(c, i){ c.round = i + 1; });
    return true;
  }

  // ── Payouts and funds ────────────────────────────────────────────────────
  // Purse model (all constants here): a race's winner takes
  //   LEAGUE_BASE[league] x depth (1.0 at a league's first series, 1.6 at its last) x lap factor
  // (leagues past Expert skip this and use their series' own first-place purse, see winPurse)
  // where the lap factor is sqrt(laps / 8) held between 0.6 and 2. Each place below the winner takes
  // 62% of the one above (never below the league floor, see FLOOR), and the paid depth is 4 to 8 places, fixed per race, so the cut-off moves.
  var LEAGUE_BASE = { Beginner: 10000, National: 22000, Professional: 45000, Expert: 90000 };
  var DECAY = 0.62;
  // A paid place never falls below a share of its league's base, so a short late-league race still pays something real (leagues past Expert use the Expert base;
  // license series have no floor). A Professional P5 may still pay less than a Beginner win: that is intended.
  var FLOOR = { 1: 0.6, 2: 0.4, 3: 0.25 }, FLOOR_REST = 0.12;
  function seriesCtx(code){
    var out = null, lc = Lic() && Lic().champ(code);
    if(lc) return { license: true, tier: lc.tier };
    code = baseCode(code);
    D().leagues.forEach(function(l){ l.series.forEach(function(se, i){ if(se.code === code) out = { league: l.name, i: i, n: l.series.length, se: se }; }); });
    return out;
  }
  function paidPlaces(cal, field){
    var h = 7, str = (cal.series || '') + '|' + (cal.round || '') + '|' + (cal.track || '');
    for(var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return Math.min(4 + h % 5, Math.max(1, field - 1));
  }
  // Free play has no money at all (no purses, bank or funds); payoutFor and purse return nothing there.
  function winPurse(cal){
    var x = cal && seriesCtx(cal.series); if(!x) return 0;
    var k = lenRatio(cal), lap = Math.min(2, Math.max(0.6, Math.sqrt((cal.laps ? cal.laps / k : 8) / 8)));   // lap factor at the default length, then scaled by the chosen length
    if(x.license) return Lic().raceWinCr(x.tier) * lap * k;
    // Leagues past Expert have no base: their series carry a milestone first-place purse (payout[0] x scalar), already sized to the race length
    // (a race may carry `pay`, a multiplier on that purse, for the odd short race in a series of longer ones)
    if(!LEAGUE_BASE[x.league] && x.se && x.se.payout && x.se.payout[0]){
      var rc = (x.se.races || []).filter(function(r){ return r.track === cal.track && r.pay; })[0];
      return x.se.payout[0] * D().payoutScalar * k * (rc ? rc.pay : 1);
    }
    var depth = 1 + 0.6 * (x.n > 1 ? x.i / (x.n - 1) : 0);
    return (LEAGUE_BASE[x.league] || 10000) * depth * lap * k;
  }
  function payoutFor(cal, pos, field){
    pos = parseInt(pos, 10); if(free() || !cal || !(pos >= 1) || pos > paidPlaces(cal, field)) return 0;
    var x = seriesCtx(cal.series), raw = winPurse(cal) * Math.pow(DECAY, pos - 1),
      fl = x && x.league ? (LEAGUE_BASE[x.league] || LEAGUE_BASE.Expert) * (FLOOR[pos] || FLOOR_REST) : 0;
    return Math.round(Math.max(raw, fl) / 100) * 100;
  }
  function purse(ri){
    var s = root.getSeason(), cal = s && s.calendar[ri]; if(free() || !cal || !cal.series) return null;
    var k = paidPlaces(cal, s.drivers.length), ladder = [];
    for(var p = 1; p <= k; p++) ladder.push(payoutFor(cal, p, s.drivers.length));
    return { win: ladder[0], places: k, ladder: ladder };
  }
  // The player: the in-game name the scan looks for, and a nationality code. They belong to the career.
  function player(){
    var c = career(), p = c ? c.player : {};
    return { name: p.name || '', nat: p.nationality || '', bio: p.bio || '' };
  }
  function setPlayer(p){
    M().edit(cur(), function(d){
      if(p.name != null){ var pd; d.career.player.name = p.name; pd = O().playerDriver(d); root.GT7Util.setName(pd, p.name); pd.name_key = Core.driverKey(p.name); }
      if(p.nat != null) d.career.player.nationality = p.nat || null;
      if(p.bio != null) d.career.player.bio = String(p.bio).trim() || null;
    });
    if(p.name != null) docOf().seasons.forEach(function(sr){   // the screens' copy of the roster follows the rename
      var S = A().DATA.seasons[sr.label], i = M().playerSlot(sr.label);
      if(S && i != null && S.drivers[i]) S.drivers[i].name = p.name;
    });
  }
  // The player's team is the one on their seat in the season on screen; the sponsor is the one they have a deal with now, else the last one that paid.
  function teamName(){
    var S = root.getSeason && root.getSeason(), i = A().playerDriverIdx;
    return S && i != null && S.drivers[i] ? S.drivers[i].team || '' : '';
  }
  function sponsorName(){
    var rows = docOf().deals.filter(function(x){ return x.kind === 'sponsor' && (x.status === 'active' || x.status === 'done'); });
    var now = rows.filter(function(x){ return x.status === 'active'; }), pool = now.length ? now : rows, last = pool[pool.length - 1];
    return last ? last.terms.sponsor : '';
  }
  // The generated staff belong to the career.
  function teamCast(){ return copy(career().team_cast); }
  function setTeamCast(c){ M().edit(cur(), function(d){ d.career.team_cast = copy(c) || null; }); }
  function funds(){
    return docOf().ledger.reduce(function(a, l){ return a + (l.void ? 0 : l.amount_cr); }, 0);
  }
  // A ledger line can be voided instead of deleted: rows the app writes itself (a round's purse, a car's tires for a series) are rewritten or
  // re-created from the results, so a deleted one would come back; a voided one stays put, counts for nothing and can be restored.
  var showVoided = false, openCar = null;   // openCar: the one garage car whose details are open ('key|index')
  function voidEntry(id, on){
    M().edit(cur(), function(d){ d.ledger.forEach(function(l){ if(l.id === id) l.void = !!on; }); });
    refresh();
  }
  function toggleVoided(){ showVoided = !showVoided; refresh(); }
  function ledgerPush(d, s, kind, label, amount){
    d.ledger.push(Schema.make.ledgerEntry({ career_id: d.career.id, kind: kind, amount_cr: amount, label: label, season_id: s.id }));
  }
  function spend(){
    var a = $('gtc-amt'), n = $('gtc-note'), v = parseFloat(a && a.value);
    if(!(v > 0)) return;
    M().edit(cur(), function(d, s){ ledgerPush(d, s, 'spend', (n && n.value.trim()) || 'Spent in game', -Math.round(v)); });
    refresh();
  }
  // A one-off money entry from another module (a sponsor bonus, a donation): positive adds, negative subtracts.
  function bankEntry(label, amount){
    M().edit(cur(), function(d, s){ ledgerPush(d, s, amount < 0 ? 'spend' : 'extra_winnings', label, Math.round(amount)); });
  }
  function addFunds(){
    var a = $('gtc-amt'), n = $('gtc-note'), v = parseFloat(a && a.value);
    if(!(v > 0)) return;
    M().edit(cur(), function(d, s){ ledgerPush(d, s, 'extra_winnings', (n && n.value.trim()) || 'Extra winnings', Math.round(v)); });
    refresh();
  }

  // ── Garages ──────────────────────────────────────────────────────────────
  // A driver is a row of the career; their cars are car_ownerships rows (a catalogue id, or a label for a car the catalogue lacks).
  function carName(o){ return o.car_label != null ? o.car_label : (D().cars.filter(function(c){ return c.id === o.car_id; })[0] || {}).name || ''; }
  function carsOf(doc, d){ return d ? doc.car_ownerships.filter(function(o){ return o.driver_id === d.id && (o.status === 'owned' || o.status === 'loan'); }) : []; }
  // How many series this car has been entered in, and its recorded damage: both read from the ledger, never stored.
  function entriesOf(doc, o){ return doc.ledger.filter(function(l){ return l.kind === 'series_entry' && l.car_ownership_id === o.id; }).length; }
  function damageOf(doc, o){
    return doc.incidents.filter(function(x){ return x.car_ownership_id === o.id; }).map(function(x){
      var l = doc.ledger.filter(function(y){ return y.incident_id === x.id; })[0];
      return { id: x.id, severity: x.severity, cost: l ? -l.amount_cr : 0 };
    });
  }
  function upgradesOf(doc, o){
    return doc.ledger.filter(function(l){ return l.kind === 'upgrade' && l.car_ownership_id === o.id; }).map(function(l){ return { id: l.id, label: l.label, cost: -l.amount_cr }; });
  }
  function lineOf(doc, o){
    var se = O().find(doc.seasons, o.seen_season_id);
    var info = carInfo(carName(o));
    return { id: o.id, paid: o.price_cr, entries: entriesOf(doc, o), damage: damageOf(doc, o), upgrades: upgradesOf(doc, o), make: info ? info.make || '' : '', added: o.added_at != null ? o.added_at : doc.car_ownerships.indexOf(o), seasonOrd: se ? se.ordinal : -1, car: carName(o), series: o.series_code, seriesName: o.series_name, season: se ? se.label : null, icon: o.icon, seriesIcons: o.series_icons || null, pp: o.pp_override, tire: o.tire_override, loan: o.status === 'loan' };
  }
  function garageOfRow(doc, d){
    return d ? { name: d.name, archived: d.status === 'archived', style: d.style, notes: d.notes, cars: carsOf(doc, d).map(function(o){ return lineOf(doc, o); }) } : null;
  }
  function garageOf(name){ var d = docOf(); return d && garageOfRow(d, drvRow(d, name)); }
  function garageByKey(key){ var d = docOf(); return d && garageOfRow(d, drvByKey(d, key)); }
  // Each garage line carries the order it was added in (a time stamp that only ever grows), so a car added by hand with no series still sits in its place among the series-tagged ones.
  var lastAdded = 0;
  function newOwnership(d, driver, car, season){
    lastAdded = Math.max(lastAdded + 1, Date.now());
    var info = carInfo(car), o = Schema.make.carOwnership({ career_id: d.career.id, added_at: lastAdded, driver_id: driver.id, car_id: info ? info.id : null, car_label: info ? null : canon(car),
      acquired_season_id: season ? season.id : null, seen_season_id: season ? season.id : null });
    d.car_ownerships.push(o);
    return o;
  }
  // Every line a driver holds of one car, oldest first. A rival keeps one line per car; the player can hold any number (each purchase is its own car).
  function copiesOf(d, driver, car){
    var c = canon(car);
    return carsOf(d, driver).filter(function(o){ return carName(o) === c; });
  }
  function ownerOf(d, driver, car){ return copiesOf(d, driver, car).pop() || null; }   // the newest line of the car
  // The driver's line for a car is brought up to the series it was just seen in: its PP limit, and RH tires where the series calls for them
  // (unless the car's own tire is already a racing compound).
  function tireFor(o, se){
    var t = (carInfo(carName(o)) || {}).tire || '';
    return se && se.tire === 'RH' && !se.tireMax && !/^R/.test(t) ? 'RH' : t;
  }
  function fitToSeries(o, se){
    if(!se) return;
    if(+se.pp > 0) o.pp_override = Math.round(se.pp);   // a numeric limit only: "stock" leaves the car's own PP
    if(se.tire === 'RH' && !se.tireMax && tireFor(o, se) === 'RH') o.tire_override = 'RH';
  }
  // The player's car goes into a series: its tires are one ledger row, written once per car and series (the season's series row is the key).
  function chargeEntry(d, sr, o, se){
    var row = se && d.series.filter(function(x){ return x.season_id === sr.id && x.template_id === se.code; })[0], cost = row && Schema.seriesEntryCost(tireFor(o, se));
    if(!cost || d.ledger.some(function(l){ return l.kind === 'series_entry' && l.car_ownership_id === o.id && l.series_id === row.id; })) return;
    d.ledger.push(Schema.make.ledgerEntry({ career_id: d.career.id, kind: 'series_entry', amount_cr: -cost, label: 'Tires for ' + se.name + ' (' + carName(o) + ')',
      season_id: sr.id, series_id: row.id, car_ownership_id: o.id, source: 'auto' }));
  }
  // The garage car's Damage control: an incident, and its repair charge as a ledger row linked to it. Removing the incident removes the row.
  function logDamage(key, i, home){
    var el = $('gtc-dmg-' + i), sev = el && el.value || 'moderate';
    editCar(key, i, function(d, o, dr, sr){
      var inc = Schema.make.incident({ career_id: d.career.id, car_ownership_id: o.id, at: Date.now(), severity: sev }),
        price = o.price_cr != null ? o.price_cr : (carInfo(carName(o)) || {}).price, cost = price != null ? Schema.damageCost(price, sev) : 0;
      d.incidents.push(inc);
      if(cost) d.ledger.push(Schema.make.ledgerEntry({ career_id: d.career.id, kind: 'repair', amount_cr: -cost, label: 'Repair (' + sev + '): ' + carName(o),
        season_id: sr.id, car_ownership_id: o.id, incident_id: inc.id, source: 'auto' }));
    });
    refreshCards();
  }
  // An upgrade is any amount typed, charged to the car; the line sits in the ledger linked to it (Funds shows it, removing it gives the money back).
  function logUpgrade(key, i, home){
    var a = $('gtc-upg-amt-' + i), n = $('gtc-upg-lbl-' + i), amt = Math.round(parseFloat(a && a.value)), note = n && n.value.trim() || '';
    if(!(amt > 0)) return;
    editCar(key, i, function(d, o, dr, sr){
      d.ledger.push(Schema.make.ledgerEntry({ career_id: d.career.id, kind: 'upgrade', amount_cr: -amt, label: 'Upgrade: ' + carName(o) + (note ? ' (' + note + ')' : ''),
        season_id: sr.id, car_ownership_id: o.id, source: 'manual' }));
    });
    refreshCards();
  }
  function removeUpgrade(id){
    M().edit(cur(), function(d){ d.ledger = d.ledger.filter(function(l){ return l.id !== id; }); });
    refreshCards();
  }
  function removeDamage(id){
    M().edit(cur(), function(d){
      d.incidents = d.incidents.filter(function(x){ return x.id !== id; });
      d.ledger = d.ledger.filter(function(l){ return l.incident_id !== id; });
    });
    refreshCards();
  }
  // d: the document being edited, sr: its season in play.
  function addToGarage(d, sr, name, car, se, icon){
    if(!car) return;
    var lg = leagueFor(sr); if(lg && lg.champ) return;   // a license or Historic grid supplies a fixed car to drive, not to keep; only the prize car (endSeason) is garaged
    var driver = O().driverNamed(d, name, {}), o = lineFor(d, sr, driver, car);
    if(!o){
      if(copiesOf(d, driver, car).length) return;   // several copies and the player in none: this scan waits for their choice (copiesAsk), it never adds another
      o = newOwnership(d, driver, car, sr);
    }
    if(driver.id === d.career.player_driver_id) putIn(sr, Core.driverKey(name), o);
    o.series_code = se ? se.code : ''; o.series_name = se ? se.name : ''; o.seen_season_id = sr.id;
    if(icon) o.icon = icon;
    if(se){ o.series_icons = Object.assign({}, o.series_icons); o.series_icons[se.code] = icon || o.series_icons[se.code] || o.icon || ''; }   // each series keeps the picture its own scan gave; a series never scanned has no entry
    fitToSeries(o, se);
    if(driver.id === d.career.player_driver_id) chargeEntry(d, sr, o, se);
    driver.status = 'active';
  }
  // The garage line a scan of this car belongs to. A rival has one line per car. The player may hold several copies: the one they are in if it is that car,
  // else their only copy, else null. A null with several copies held is never written to: the scan waits for the player's choice (copiesAsk, chooseCopy).
  function lineFor(d, sr, driver, car){
    var copies = copiesOf(d, driver, car);
    if(driver.id !== d.career.player_driver_id || copies.length < 2) return copies[0] || null;
    var here = inLine(d, sr, Core.driverKey(driver.name));
    return here && copies.indexOf(here) >= 0 ? here : null;   // several copies and in none of them: nothing is updated until the player chooses (copiesAsk)
  }
  // The player's scanned car when they hold two or more copies of it and are in none of them: [{ id, label }] for the dialog, else []. Rows are scan rows ({ name, car }).
  function copiesAsk(rows){
    var d = docOf(), s = root.getSeason(), sr = srec(), me = A().playerDriverIdx, nm = me != null && s.drivers[me] && s.drivers[me].name;
    if(!d || !sr || !nm) return [];
    var row = rows.filter(function(r){ return r.car && driverIdx(r.name) === me; })[0]; if(!row) return [];
    var driver = drvRow(d, nm), copies = driver ? copiesOf(d, driver, row.car) : [], here = driver && inLine(d, sr, Core.driverKey(nm));
    if(copies.length < 2 || (here && copies.indexOf(here) >= 0)) return [];
    return copies.map(function(o){ return { id: o.id, car: carName(o), label: copyLabel(d, o) }; });
  }
  // How one copy is told from another on screen: what was paid, when it came, and where it was last seen.
  function copyLabel(d, o){
    var info = carInfo(carName(o)), paid = o.price_cr != null ? o.price_cr : (info || {}).price, n = copiesOf(d, { id: o.driver_id }, carName(o)).indexOf(o) + 1;
    return 'Copy ' + n + (paid != null ? ' \u00b7 paid ' + money(paid) : '') + (o.series_name ? ' \u00b7 last in ' + o.series_name : '');
  }
  // The player says which copy a scan is (or which copy they are in): that line is the one the next scan updates.
  function chooseCopy(id){
    var s = root.getSeason(), me = A().playerDriverIdx, nm = me != null && s.drivers[me] && s.drivers[me].name; if(!nm) return false;
    var ok = false;
    M().edit(cur(), function(d, sr){
      var o = d.car_ownerships.filter(function(x){ return x.id === id; })[0]; if(!o) return;
      putIn(sr, Core.driverKey(nm), o); sr.run.lineup[Core.driverKey(nm)] = carName(o); ok = true;
    });
    return ok;
  }
  // The car a grid gives a driver is in their garage as soon as the grid is: one line per car per driver, and a scan of the same car finds that line and
  // adds the picture rather than another. This writes nothing a scan would (no series, picture or tire), and the player's seat is left out: the player
  // brings their own car (a license loans theirs, loanLicenseCar). Whether a scan has been seen is the series row's business (noteScanned), not the garage's.
  function garageExpected(d, name, car, sr){
    if(!car) return;
    var driver = O().driverNamed(d, name, {});
    if(driver.id === d.career.player_driver_id) return;
    if(!ownerOf(d, driver, car)) newOwnership(d, driver, car, sr);
    driver.status = 'active';
  }
  // A scan is a fact about a series and a driver, the same in every kind of career: the series row lists the drivers a Race Settings scan has read.
  // Garaging a car is separate (a license or Historic grid garages nothing). noteScanned is the only writer; gridScan and scanTag the only readers.
  function seriesRow(d, sr, se){ return se && d.series.filter(function(x){ return x.season_id === sr.id && (x.template_id || '') === se.code; })[0] || null; }
  function noteScanned(d, sr, se, names){
    var row = seriesRow(d, sr, se); if(!row) return;
    names.forEach(function(n){ var k = Core.driverKey(n); if(row.scanned.indexOf(k) < 0) row.scanned.push(k); });
  }
  // The roster index a scanned name belongs to, or -1.
  function driverIdx(name){
    return Core.findDriver(root.getSeason().drivers, name, 0.8);
  }
  // Scanned rows that belong to nobody on the roster.
  function unmatched(rows){ return rows.filter(function(row){ return driverIdx(row.name) < 0; }); }
  // Every Change Grid Order scan outside grid setup: each matched driver's car line takes the new series, PP and tire; the lineup is not
  // touched. Icons are only written by a deliberate re-pull (opt.icons with opt.only = {key, car}: one car); a plain
  // scan, or one taken after a race, never changes a saved icon.
  function noteCars(rows, opt){
    var s = root.getSeason(), se = curSeries();
    M().edit(cur(), function(d, sr){
      noteScanned(d, sr, se, rows.map(function(row){ var i = driverIdx(row.name); return i < 0 ? '' : s.drivers[i].name; }).filter(Boolean));
      rows.forEach(function(row){
        var i = driverIdx(row.name);
        if(i < 0) return;
        var nm = s.drivers[i].name, only = opt && opt.icons && opt.only;
        // A re-pull of one car goes by the driver's place in the list, not by the car's name: that name is what the scan could not read
        // in the first place (a hand-typed car), so it is taken from the garage line, whatever the row says.
        if(only && Core.driverKey(nm) === only.key && row.icon){ addToGarage(d, sr, nm, only.car, se, row.icon); return; }
        if(!row.car) return;
        addToGarage(d, sr, nm, row.car, se, opt && opt.icons && !only ? row.icon : null);
      });
    });
  }
  // Ask for a re-pull of one car's icon: the next Change Grid Order scan replaces it. The car is a driver's garage row.
  function repullIcons(key, i){
    var g = garageByKey(key), x = g && g.cars[i];
    if(x && root.GT7Bridge) root.GT7Bridge.armIconRepull({ key: key, car: x.car });
  }
  // A driver's name changes (a placeholder seat gets its scanned name): the car they are lined up in follows.
  function renameDriver(from, to){
    setRun(null, function(r){
      var a = Core.driverKey(from), b = Core.driverKey(to);
      if(r.lineup[a] !== undefined){ r.lineup[b] = r.lineup[a]; delete r.lineup[a]; }
    });
  }
  // The garage line a driver is in, when they have chosen one (a player holding two copies of a car): the ownership id kept beside the lineup. null when none.
  function inLine(d, sr, key){
    var id = sr.run.in_line && sr.run.in_line[key];
    return id && d.car_ownerships.filter(function(o){ return o.id === id && (o.status === 'owned' || o.status === 'loan'); })[0] || null;
  }
  function putIn(sr, key, o){ sr.run.in_line = sr.run.in_line || {}; if(o) sr.run.in_line[key] = o.id; else delete sr.run.in_line[key]; }
  // The id of the garage line the driver in this roster place is in, or '' when they have not chosen one (the car's name alone says it then).
  function inLineId(idx){
    var dr = root.getSeason().drivers[idx], d = docOf(), sr = srec(), o = dr && d && sr && inLine(d, sr, Core.driverKey(dr.name));
    return o ? o.id : '';
  }
  function lineupCar(idx){
    var dr = root.getSeason().drivers[idx]; if(!dr) return '';
    var k = Core.driverKey(dr.name), l = run().lineup[k];
    if(l) return l;
    // no car lined up for this driver: their latest garage car
    var g = garageByKey(k); return g && g.cars.length ? g.cars[g.cars.length - 1].car : '';
  }
  // Hand edit of one driver's garage: the box lists the car names, saving keeps the entry of any car still listed and adds the new ones.
  function garageCars(name){
    var g = garageOf(name); return g ? g.cars.map(function(x){ return x.car; }) : [];
  }
  // The player's cars on loan, with the series each is lent for: [{ car, series }].
  function loanedCars(){
    var me = A().playerDriverIdx, s = root.getSeason(), d = docOf();
    if(!d || me == null || !s.drivers[me]) return [];
    var drv = drvRow(d, s.drivers[me].name);
    return carsOf(d, drv).filter(function(o){ return o.status === 'loan'; }).map(function(o){ return { car: carName(o), series: o.series_code }; });
  }
  function setGarageCars(name, list){
    var want = [];
    list.forEach(function(t){ t = canon(t); if(t && want.indexOf(t) < 0) want.push(t); });
    M().edit(cur(), function(d, sr){
      var driver = O().driverNamed(d, name, {}), have = carsOf(d, driver);
      have.forEach(function(o){ if(want.indexOf(carName(o)) < 0) O().dropOwnership(d, o.id); });
      want.forEach(function(t){ if(!ownerOf(d, driver, t)) newOwnership(d, driver, t, sr); });
      driver.status = 'active';
    });
  }
  function needsCars(){
    var s = root.getSeason(); if(!s || !s.drivers.length) return false;
    return !!league() && !run().cars_set;
  }
  // Apply scraped (name, car) pairs to the roster; every name has been matched or added by then.
  function acceptCars(rows){
    var s = root.getSeason(), se = curSeries();
    M().edit(cur(), function(d, sr){
      noteScanned(d, sr, se, rows.map(function(row){ var i = driverIdx(row.name); return i < 0 ? '' : s.drivers[i].name; }).filter(Boolean));
      rows.forEach(function(row){
        var i = driverIdx(row.name); if(i < 0) return;
        var nm = s.drivers[i].name;
        if(row.car){ sr.run.lineup[Core.driverKey(nm)] = canon(row.car); addToGarage(d, sr, nm, row.car, se, row.icon); }
        else O().driverNamed(d, nm, {}).status = 'active';
      });
      sr.run.cars_set = true;
    });
  }
  // The player picks one of their own garage cars for the series on screen: it becomes their lined-up car, with the series' PP and tire fitted and the
  // series' picture left as it was (a scan of the Race Settings list is still to come, and replaces whatever it reads). Only the player's line changes: the
  // grid is NOT marked as scanned, so the scan prompt stays. A car the data says does not fit the rule is accepted all the same.
  function useCar(car, lineId){
    var s = root.getSeason(), se = curSeries(), me = A().playerDriverIdx, nm = me != null && s.drivers[me] && s.drivers[me].name, c = canon(car);
    if(!nm || !se || !c || garageCars(nm).indexOf(c) < 0) return false;
    M().edit(cur(), function(d, sr){
      var driver = O().driverNamed(d, nm, {}), copies = copiesOf(d, driver, c), here = inLine(d, sr, Core.driverKey(nm)),
        o = copies.filter(function(x){ return x.id === lineId; })[0] || (here && copies.indexOf(here) >= 0 ? here : copies[copies.length - 1]);   // a chosen copy, else the one already in, else the newest
      sr.run.lineup[Core.driverKey(nm)] = c; putIn(sr, Core.driverKey(nm), o);
      addToGarage(d, sr, nm, c, se, o.icon || null);
    });
    refreshCards();
    return true;
  }
  // The player buys a car for the series on screen (a car they already own can be bought again, and the new copy is its own garage line): it joins their garage, the price paid leaves the funds as one ledger line linked to the car, and it is
  // lined up like any pick from the garage (useCar). price: what was paid; the car's list price when none is given (a used-dealer deal is a typed number).
  function buyCar(car, price){
    var s = root.getSeason(), me = A().playerDriverIdx, nm = me != null && s.drivers[me] && s.drivers[me].name, c = canon(car), info = carInfo(c),
      paid = Math.round(price != null && price !== '' ? +price : (info || {}).price);
    if(!nm || !info || !(paid >= 0)) return false;
    var bought = null;
    M().edit(cur(), function(d, sr){
      var o = newOwnership(d, O().driverNamed(d, nm, {}), c, sr);   // each purchase is its own car, even a second copy of one the player already owns
      chargePurchase(d, sr, o, paid);
      bought = o.id;
    });
    return useCar(c, bought);
  }
  // A licence season lends the player their car: it is entered in the garage as a loan for this series and clears when the season closes (dropLoans). The seat names it
  // (a team's car) or the series does (one model); a series that only names a class waits for the player's pick in the rules pop-up. Historic and league seasons never loan.
  // The pick can change until a race of the season is recorded, then it is locked in.
  function licenseCarLocked(){ var s = root.getSeason(); return !!(s && s.calendar.some(function(_, r){ return U.roundDone(s, r); })); }
  function loanLicenseCar(car){
    var l = league(), s = root.getSeason(), se = curSeries(), me = A().playerDriverIdx, nm = me != null && s.drivers[me] && s.drivers[me].name, c = canon(car);
    if(!l || !l.license || !se || !nm || !c || licenseCarLocked()) return false;
    M().edit(cur(), function(d, sr){
      var driver = O().driverNamed(d, nm, {});
      carsOf(d, driver).forEach(function(o){ if(o.status === 'loan' && o.series_code === se.code && carName(o) !== c) O().dropOwnership(d, o.id); });   // a different pick replaces the earlier loan
      if(!ownerOf(d, driver, c)){ var o = newOwnership(d, driver, c, sr); o.status = 'loan'; o.acquired_via = 'loan'; o.series_code = se.code; o.series_name = se.name; }
      sr.run.lineup[Core.driverKey(nm)] = c;
    });
    refreshCards();
    return true;
  }
  // Roster created: every driver on it gets a row (returning archived drivers come back). Someone who is no longer on the roster and
  // never raced (a misread name, say) loses their cars; someone who raced and left stays archived. A car a row arrives with (a grid's own)
  // is only the car that driver is expected to bring: it is lined up, and only a scan (acceptCars, noteCars) records one, which is what
  // turns the grid from "awaiting scan" to scanned. The same rule as prefillGrid, whatever kind of career the roster belongs to.
  function rosterCreated(rows){
    var s = root.getSeason();
    M().edit(cur(), function(d, sr){
      var present = {};
      s.drivers.forEach(function(x){ present[Core.driverKey(x.name)] = true; O().driverNamed(d, x.name, {}).status = 'active'; });
      d.drivers.forEach(function(dr){
        if(present[dr.name_key] || dr.id === d.career.player_driver_id) return;
        var raced = d.season_entries.some(function(e){ return e.driver_id === dr.id && d.results.some(function(r){ return r.entry_id === e.id && r.position; }); });
        if(raced) dr.status = 'archived';
        else d.car_ownerships.filter(function(o){ return o.driver_id === dr.id; }).forEach(function(o){ O().dropOwnership(d, o.id); });
      });
      (rows || []).forEach(function(row){
        if(!row.car) return;
        var k = Core.driverKey(row.name);
        s.drivers.forEach(function(x){
          if(Core.similarity(k, Core.driverKey(x.name)) >= 0.8){ sr.run.lineup[Core.driverKey(x.name)] = canon(row.car); garageExpected(d, x.name, row.car, sr); }
        });
      });
    });
  }
  // Whether a scan has reached this driver for a series, from the series row (see noteScanned). Shown beside their name as the car's picture, a tick
  // when the picture was not captured, or an amber \"awaiting scan\" while the grid is only expected.
  // code: the series on screen (Standings' pill), cur: whether it is the series being raced. A series shows only what its own scan saved: nothing when it
  // was simmed without one (the amber \"awaiting scan\" belongs to the current series alone).
  function scanTag(name, code, isCur){
    if(!active() && !free()) return '';
    var d = docOf(), sr = srec(), se = code ? seriesByCode(code) : curSeries(), row = d && sr && seriesRow(d, sr, se),
      seen = !!(row && row.scanned.indexOf(Core.driverKey(name)) >= 0), g = garageOf(name), cars = g ? g.cars : [], line, icon;
    if(!seen){
      if(code && !isCur) return '';
      return ' <span class=\"gtw-tag est\" title=\"Expected from the grid; a scan of the Race Settings list confirms this driver\">awaiting scan</span>';
    }
    line = se && cars.filter(function(x){ return x.seriesIcons ? se.code in x.seriesIcons : x.series === se.code && x.season === cur(); }).pop();
    icon = line && (line.seriesIcons && se ? line.seriesIcons[se.code] : line.icon);
    return icon && root.GT7Icons ? ' ' + root.GT7Icons.img(icon) : ' <span style=\"color:var(--green)\" title=\"Seen in the scan\">\u2713</span>';
  }
  // How many of the roster a scan has read for the series being raced (what the Grid chip reads). The same for every kind of career.
  function gridScan(){
    var s = root.getSeason(), se = curSeries(), d = docOf(), sr = srec(), row = d && sr && seriesRow(d, sr, se), n = 0;
    if(!s || !se) return { have: 0, of: 0, code: '' };
    s.drivers.forEach(function(x){ if(row && row.scanned.indexOf(Core.driverKey(x.name)) >= 0) n++; });
    return { have: n, of: s.drivers.length, code: se.code };
  }
  // One edit of a garage car by its place in the driver's list (what the screens show); fn(document, ownership, driver).
  function editCar(key, i, fn){
    M().edit(cur(), function(d, sr){ var dr = drvByKey(d, key), o = carsOf(d, dr)[i]; if(o) fn(d, o, dr, sr); });
  }
  // Open or close one car's details in place: only the rows change, so the list keeps its scroll position. One car is open at a time.
  function toggleCar(key, i){
    var k = key + '|' + i, was = openCar; openCar = was === k ? null : k;
    var doc = root.document; if(!doc) return;
    [was, openCar].forEach(function(id){
      if(!id) return;
      var on = id === openCar, row = doc.querySelector('tr[data-car-detail="' + id + '"]'), link = doc.querySelector('a[data-car="' + id + '"]');
      if(row) row.style.display = on ? '' : 'none';
      if(link){ link.setAttribute('aria-expanded', on); var arrow = link.querySelector('.gtw-arrow'); if(arrow) arrow.textContent = on ? '\u25be ' : '\u25b8 '; }   // only the arrow changes, never the car's name
    });
  }
  function removeGarageCar(key, i, home){
    openCar = null;
    var sn = cur();
    editCar(key, i, function(d, o){
      var name = carName(o), dr = drvByKey(d, key);
      O().dropOwnership(d, o.id);
      if(!carsOf(d, dr).some(function(x){ return carName(x) === name; })){
        var sr = d.seasons.filter(function(x){ return x.label === sn; })[0];
        if(sr && sr.run.lineup[key] === name) delete sr.run.lineup[key];
      }
    });
    refreshCards();
  }
  // A series by what was typed: its name or its code, case and spacing aside.
  function findSeries(text){
    var t = norm(text); if(!t) return null;
    var all = D().leagues.reduce(function(a, l){ return a.concat(l.series); }, []);
    return all.filter(function(x){ return norm(x.name) === t || norm(x.code) === t; })[0] || null;
  }
  // Hand-edit a garage car's PP, tire or series (upgrades change both); blank goes back to the catalogue value.
  function setCarSpec(key, i, home, field, v){
    v = String(v).trim();
    editCar(key, i, function(d, o){
      if(field === 'pp'){ var n = parseInt(v, 10); o.pp_override = v === '' || !(n >= 0) ? null : n; }
      else if(field === 'series'){
        // typed text is matched against the app's series names (or codes); empty clears the series; text that matches nothing changes nothing
        if(v === ''){ o.series_code = ''; o.series_name = ''; }
        else{ var se = findSeries(v); if(se){ o.series_code = se.code; o.series_name = se.name; } }
      }
      else o.tire_override = v === '' ? null : v.toUpperCase();
    });
  }
  // The list shows "Make Model" (Ferrari 296 GT3 '23) so typing a make narrows it; the car itself is stored under its own name (296 GT3 '23).
  // A maker already in the name (Mercedes-AMG GT3 '20, Red Bull X2019) is not repeated.
  function makeModel(c){ var m = c.make || ''; return !m || c.name.toLowerCase().indexOf(m.toLowerCase()) === 0 ? c.name : m + ' ' + c.name; }
  function carFromLabel(v){
    var k = String(v || '').trim().toLowerCase(), hit = D().cars.filter(function(c){ return makeModel(c).toLowerCase() === k; })[0];
    return hit ? hit.name : String(v || '').trim();
  }
  // home: the player's garage on Home, whose price box says what was paid (empty: free, nothing is expensed). A rival's garage on Standings has no price: expenses are not tracked for rivals.
  function addGarageCar(key, home){
    var el = $(home ? 'gtc-addcar-h' : 'gtc-addcar'), v = el && carFromLabel(el.value), pe = home && $('gtc-addprice-h'), paid = pe && pe.value !== '' ? Math.round(+pe.value) : 0;
    if(!v) return;
    if(!(paid >= 0)){ if(root.showToast) root.showToast('Enter the price you paid, or leave it empty', 'var(--amber)'); return; }
    M().edit(cur(), function(d, sr){
      var dr = drvByKey(d, key); if(!dr) return;
      var o = newOwnership(d, dr, v, sr);
      o.series_name = 'added by hand';
      if(paid > 0) chargePurchase(d, sr, o, paid);
    });
    refreshCards();
  }
  // One purchase: the car line records what was paid and the ledger takes the same amount, linked to the car. Buying in the pop-up and adding a car by hand both end here.
  function chargePurchase(d, sr, o, paid){
    o.acquired_via = 'bought'; o.price_cr = paid;
    d.ledger.push(Schema.make.ledgerEntry({ career_id: d.career.id, kind: 'purchase', amount_cr: -paid, label: 'Bought ' + carName(o), season_id: sr.id,
      car_ownership_id: o.id, source: 'manual' }));
  }
  // Hand-edit a driver's style line; blank goes back to the generated one.
  function setStyle(key, v){
    M().edit(cur(), function(d){ var dr = drvByKey(d, key); if(dr) dr.style = String(v).trim() || null; });
  }
  function clearNotes(key){
    M().edit(cur(), function(d){ var dr = drvByKey(d, key); if(dr) dr.notes = []; });
    refreshCards();
  }

  // A car the player gets outside the game's own flow (a manufacturer loan): into their garage list.
  // With a series code the car is on loan for that series only: it leaves the garage when the series ends (dropLoans).
  function giveCar(car, note, loanSeries){
    var me = A().playerDriverIdx, s = root.getSeason(); if(me == null || !s.drivers[me]) return;
    var se = curSeries();
    M().edit(cur(), function(d, sr){
      var o = newOwnership(d, O().driverNamed(d, s.drivers[me].name, {}), car, sr);
      o.series_code = loanSeries || (se ? se.code : ''); o.series_name = note;
      if(loanSeries){ o.status = 'loan'; o.acquired_via = 'loan'; }
    });
  }
  function dropLoans(d){ d.car_ownerships.forEach(function(o){ if(o.status === 'loan') o.status = 'ended'; }); }
  function addNote(name, text){
    M().edit(cur(), function(d){
      var dr = O().driverNamed(d, name, {});
      dr.notes = dr.notes.concat({ t: Date.now(), text: text }).slice(-30);
    });
  }

  // ── End series / end season ──────────────────────────────────────────────
  // Races finished before this app tracked them (an imported career's finished series), for the "x of y" count.
  function priorRaces(){
    return behindCodes('finished').reduce(function(n, code){ var se = seriesByCode(code); return n + (se ? se.races.length : 0); }, 0);
  }
  // Moves the season on to another series: the cars are asked for again, and loans end. Every rival who already has a car in their own garage that fits the
  // series is lined up in it (prefillGrid), so the grid is not empty before the scan; the scan then confirms or replaces each one.
  function enterSeries(){
    M().edit(cur(), function(d, sr){ sr.run.cars_set = false; sr.run.lineup = {}; dropLoans(d); });
    prefillGrid();
  }
  // A stable number from a name, so a tie between equally good cars is settled the same way every time.
  function nameHash(s){ var h = 0, i; for(i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; }
  // The car a rival is expected to bring to a series: of the cars in their own garage that the series rules allow, the one nearest its PP limit
  // (a series with no number takes the strongest), ties settled by a hash of the driver and car so the pick never changes between repaints. null when
  // nothing in the garage fits.
  function expectedCar(cars, se, key){
    var F = root.GT7Fit, db = D().cars.filter(function(c){ return cars.indexOf(c.name) >= 0; });
    if(!F || !se || !db.length) return null;
    var o = F.options(db, se, []), pool = o.fit.concat(o.tune);
    if(!pool.length) return null;
    var limit = +se.pp > 0 ? Math.round(se.pp) : 0;
    pool.sort(function(a, b){
      var da = limit ? Math.abs(a.car.pp - limit) : -a.car.pp, db2 = limit ? Math.abs(b.car.pp - limit) : -b.car.pp;
      return da - db2 || nameHash(key + a.car.name) - nameHash(key + b.car.name);
    });
    return pool[0].car.name;
  }
  // Lines up each rival in the car their own garage says they would bring. This only sets the lineup: no series entry is written, so the grid still reads
  // "awaiting scan" until a scan confirms it (same car: the picture is added; another fitting car or a new one: the scan records that).
  function prefillGrid(){
    var s = root.getSeason(), se = curSeries(), me = A().playerDriverIdx, l = league();
    if(!s || !se || !l || l.champ) return;
    var picks = {};
    s.drivers.forEach(function(drv, i){
      if(i === me) return;
      var g = garageOf(drv.name), names = g ? g.cars.map(function(x){ return x.car; }) : [], key = Core.driverKey(drv.name), car = names.length ? expectedCar(names, se, key) : null;
      if(car) picks[key] = car;
    });
    if(Object.keys(picks).length) setRun(null, function(r){ Object.keys(picks).forEach(function(k){ r.lineup[k] = picks[k]; }); });
  }
  // IMSA, WEC and Super GT can be entered again once finished, in another class and/or team: their rounds are appended to the season's calendar
  // under the same series code (the table keeps adding up), and the roster is seated afresh. Anything else is run once.
  var REENTRY = ['SISCG1G', 'SWECG1G', 'SSG'];
  function canReenter(code){ var se = seriesByCode(code); return !!(se && se.grid && REENTRY.indexOf(baseCode(code)) >= 0); }
  // The next run's code: the series code with the first free "~n" (the first run keeps the plain code).
  function nextRunCode(code){
    var base = baseCode(code), used = {}, n = 2;
    ((root.getSeason() || {}).calendar || []).forEach(function(c){ if(baseCode(c.series) === base) used[c.series] = 1; });
    while(used[base + '~' + n]) n++;
    return base + '~' + n;
  }
  function reenterSeries(code){
    var l = league(), s = root.getSeason(), se = seriesByCode(code);
    if(!l || !s || !se || !canReenter(code) || seriesRounds(code).some(function(x){ return !U.roundDone(s, x); })) return false;
    var run = nextRunCode(code);
    var add = expandRaces(se, seriesOpts(code)).map(function(race){ return { round: 0, track: race.track, series: run, laps: race.laps, minutes: race.minutes, tod: race.tod, x: race.x, wx: race.wx }; });
    s.calendar = s.calendar.concat(add); s.calendar.forEach(function(cal, i){ cal.round = i + 1; });
    s.drivers.forEach(function(d){ while(d.scores.length < s.calendar.length) d.scores.push(0); });
    if(M().isOver(cur())) M().setOver(cur(), false);
    enterSeries(); A().resetCaches(); root.saveState(); refresh();
    return true;
  }
  function otherSeriesLeft(s, code){ return s.calendar.some(function(c, i){ return c.series !== code && !U.roundDone(s, i); }); }
  // Hands the season over to the series now current: the cars are asked for again and the series office writes.
  function handOver(){
    enterSeries();
    var nx = curSeries(), bulk = root.GT7Bridge && root.GT7Bridge.isBulk && root.GT7Bridge.isBulk();
    if(nx && nx.grid && root.GT7Bridge && root.GT7Bridge.seriesRoster) root.GT7Bridge.seriesRoster(nx);   // a series with its own drivers (the seasonal leagues) swaps the roster in
    if(bulk) return nx;   // a quiet run moves to the next series without the 'Next up' mail
    var inbox = root.getInbox();
    inbox.unshift({ sender: 'Series office', subject: 'Next up: ' + nx.name,
      body: nx.name + ': ' + (nx.restriction || 'open entry') + factsOf(nx).map(function(f){ return ', ' + f; }).join('') + '.' + (nx.detail ? '\n\n' + nx.detail : nx.cars && nx.cars.length > 1 ? '\n\nEligible cars: ' + nx.cars.join('; ') + '.' : '') + '\n\n' + nx.races.length + ' races. Set your cars in game, then scan the Race Settings list with the watcher.',
      time: 'Between series', read: false, type: 'crew_chief', season: A().curSeason, act: { t: 'grid' } });
    root.saveInbox(inbox);
    return nx;
  }
  // Racing has started in the current series: it must be finished (or ended) before another is picked.
  function seriesLocked(){
    var s = root.getSeason(), se = curSeries();
    return !!(s && se && seriesRounds(se.code).some(function(r){ return U.roundDone(s, r); }));
  }
  // Whether the Races page may switch to this series: a league career, not the current one, nothing raced yet in the current one and no round of it started
  // (Start pressed): a started race stays the race in play, and a pill then only shows the other series.
  function canSwitchTo(code){
    var l = league(), s = root.getSeason(), se = curSeries();
    return !!(l && s && !l.champ && se && se.code !== code && !seriesLocked() && !seriesRounds(se.code).some(function(r){ return root.roundStarted && root.roundStarted(r); }) &&
      seriesRounds(code).some(function(r){ return !U.roundDone(s, r); }));
  }
  // Free play: a series the player has just started is the one raced next. Its rounds go to the front of the unraced calendar, ahead of any rounds an
  // earlier series still has (those keep their order after it); rounds already raced stay where they are.
  function raceNext(code){
    var s = root.getSeason(); if(!s || !free()) return false;
    var lastDone = -1; s.calendar.forEach(function(_, i){ if(U.roundDone(s, i)) lastDone = i; });
    var tail = s.calendar.map(function(c, i){ return i; }).slice(lastDone + 1), first = tail.filter(function(i){ return s.calendar[i].series === code; }), rest = tail.filter(function(i){ return s.calendar[i].series !== code; });
    if(!first.length || !rest.length) return false;   // nothing to reorder: it is already next, or has no rounds
    var order = s.calendar.map(function(c, i){ return i; }).slice(0, lastDone + 1).concat(first, rest);
    s.calendar = order.map(function(i){ return s.calendar[i]; });
    s.drivers.forEach(function(d){
      d.scores = order.map(function(i){ return d.scores[i] || 0; });
      if(Array.isArray(d.positions)) d.positions = order.map(function(i){ return d.positions[i] || 0; });
    });
    s.calendar.forEach(function(c, i){ c.round = i + 1; });
    return true;
  }
  // Jump to any series with rounds left: its rounds move to the front of the unraced calendar and the cars are asked for again.
  function chooseSeries(code){
    var l = league(), s = root.getSeason(), k, tail, first, rest;
    if(!l || !s || l.champ) return false;
    k = l.series.findIndex(function(x){ return x.code === baseCode(code); });
    if(k < 0 || (curSeries() || {}).code === code) return false;
    if(seriesLocked()){ root.showToast('Finish or end the current series first.', 'var(--amber)'); return false; }
    var lastDone = -1; s.calendar.forEach(function(_, i){ if(U.roundDone(s, i)) lastDone = i; });
    tail = s.calendar.map(function(cal, i){ return i; }).slice(lastDone + 1);
    first = tail.filter(function(i){ return s.calendar[i].series === code; });
    rest = tail.filter(function(i){ return s.calendar[i].series !== code; });
    if(!first.length){ root.showToast('That series has no rounds left on the calendar.', 'var(--amber)'); return false; }
    var order = s.calendar.map(function(cal, i){ return i; }).slice(0, lastDone + 1).concat(first, rest);
    s.calendar = order.map(function(i){ return s.calendar[i]; });
    s.drivers.forEach(function(d){
      d.scores = order.map(function(i){ return d.scores[i] || 0; });
      if(Array.isArray(d.positions)) d.positions = order.map(function(i){ return d.positions[i] || 0; });
    });
    s.calendar.forEach(function(cal, i){ cal.round = i + 1; });
    enterSeries();
    A().resetCaches(); root.saveState(); refresh();
    root.showToast('Now in ' + seriesByCode(code).name + '. Set your cars and scan the Race Settings list.');
    return true;
  }
  // After a round is first saved (raced or simulated): when it was the last one of its series, the next series takes over, or the season closes.
  function advance(r, wasDone){
    var l = league(), s = root.getSeason(); if(!l || !s || wasDone || !s.calendar[r]) return;
    var code = s.calendar[r].series;
    if(seriesRounds(code).some(function(x){ return !U.roundDone(s, x); })) return;
    if(otherSeriesLeft(s, code)){ handOver(); A().resetCaches(); root.saveState(); }
    else if(U.allRaced(s) && !M().isOver(cur()) && root.GT7Bridge && !holdsClose(code)) root.GT7Bridge.endSeason();
  }
  // A re-enterable series that is the season's last holds the close-out so the player can race it again (a quiet run never waits). The player's
  // "Finish the season" is stored on the season (run.finish) and releases it.
  function holdsClose(code){
    var bulk = root.GT7Bridge && root.GT7Bridge.isBulk && root.GT7Bridge.isBulk();
    return !bulk && canReenter(code) && !run().finish;
  }
  function holdSeason(v){ setRun(null, function(r){ r.finish = !v; }); }
  // Manual skip: abandon what is left of the series.
  function endSeries(){
    var l = league(), se = curSeries(), s = root.getSeason();
    if(!l || !se) return;
    if(!otherSeriesLeft(s, se.code)){ root.showToast('That was the last series.', 'var(--amber)'); return; }
    var left = seriesRounds(se.code).filter(function(x){ return !U.roundDone(s, x); }).length;
    if(!root.confirm('Skip the rest of "' + se.name + '"?' + (left ? ' Its ' + left + ' unraced round(s) are dropped.' : '') + ' The next series starts with a fresh Race Settings scan to pick up the cars.')) return;
    for(var k = s.calendar.length - 1; k >= 0; k--){
      if(s.calendar[k].series !== se.code || U.roundDone(s, k)) continue;
      s.calendar.splice(k, 1); s.drivers.forEach(function(d){ d.scores.splice(k, 1); if(Array.isArray(d.positions)) d.positions.splice(k, 1); });
    }
    s.calendar.forEach(function(cal, i){ cal.round = i + 1; });
    var nx = handOver();
    A().resetCaches(); root.saveState(); refresh();
    root.showToast('Series skipped. Next: ' + nx.name);
  }

  // Closes the season in play: its final table, who is archived, the prize money, the league or license earned. Returns what happened.
  function endSeason(promote){
    var s = root.getSeason(), a = at(), sr = a.season, l = league(), lic = l && l.champ ? Lic().champ(l.champ) : null, real = l && !l.champ,
      par = O().find(a.doc.seasons, sr.parent_season_id), pg = a.doc.career.progress, me = A().playerDriverIdx;
    var order = s.drivers.map(function(d, i){
      return { idx: i, name: d.name, pts: root.getDriverTotal(d) };
    }).sort(function(x, y){ return y.pts - x.pts || x.idx - y.idx; });
    var keep = order.slice(0, promote).map(function(e){ return Core.driverKey(e.name); });
    var fin = { at: Date.now(), league: sr.template_id, promoted: promote, table: order.map(function(e, i){ return { pos: i + 1, name: e.name, pts: e.pts, promoted: i < promote }; }) };
    var yr = pg.yr, archive = null;
    if(real && root.GT7Carry){   // carry hook: note who was left behind so they can find their form and return
      yr = (pg.yr || 0) + 1;
      archive = root.GT7Carry.archiveAdd(pg.archive, fin.table, player().name, l.name, yr, natOf);
    }
    var place = order.map(function(e){ return e.idx; }).indexOf(me) + 1;
    var table = l && D().prizes[l.name], prize = table && table[place] || 0;
    var res = { place: place, prize: prize }, award = null, stays = null, bonus = 0, reward = null, bonusLabel = '';
    if(par) res.parent = par.label;
    if(real && place > 0 && place <= promote) res.leagueDone = true;
    if(lic){
      var tr = Lic().tier(lic.tier), passed = place > 0 && place <= tr.passTop, title = place === 1;
      res.license = { tier: lic.tier, champ: lic.id, passTop: tr.passTop, passed: passed, title: title, open: !!tr.open };
      if(passed){
        if(!tr.open){   // a Historic podium pays the bonus but earns no license and opens no team's offer
          award = { tier_id: lic.tier, championship_id: lic.id, place: place, title: title };
          // the team may ask the driver to move up with it (a standing invitation for the tiers this license opens)
          var found = Lic().continuity(lic.tier, sr.run.lic_team, place, title, root.GT7Paddock ? root.GT7Paddock.rep() : 0, player().nat, (sr.lic_seed || '') + '|' + lic.id);
          stays = (found || []).map(function(x){ return { team: x.team, tier: x.tier, champ: x.champ, from: lic.tier }; });
          if(found) res.license.stay = found;
          res.license.team = sr.run.lic_team || '';
        }
        // The championship pays a round total (the tier bonus, +20% for the title). Race purses are paid as you go,
        // and the license payment tops the total up to that figure.
        var target = Math.round(Lic().bonusCr(lic.tier) * (title ? 1.2 : 1) / 1000) * 1000,
          earned = a.doc.ledger.reduce(function(n, l){ return n + (l.kind === 'race_payout' && l.season_id === sr.id && !l.void ? l.amount_cr : 0); }, 0);
        bonus = Math.max(0, target - earned); res.prize += bonus; res.total = target;
        bonusLabel = tr.name + (tr.open ? ' podium' : ' license earned') + ' (P' + place + '): ' + money(target) + ' in all';
      }
      if(title && lic.reward){
        var rc = D().cars.filter(function(x){ return x.id === lic.reward; })[0];
        if(rc){ res.license.car = rc.name; reward = { car: rc.name, series: lic.id, name: lic.name + ' title' }; }
      }
    }
    M().edit(cur(), function(d, x){
      var p = d.career.progress;
      dropLoans(d);
      x.final_table = fin;
      order.forEach(function(e){ if(keep.indexOf(Core.driverKey(e.name)) < 0){ var dr = drvRow(d, e.name); if(dr) dr.status = 'archived'; } });
      if(archive){ p.yr = yr; p.archive = archive; }
      if(prize) ledgerPush(d, x, 'prize', l.name + ' League, finished P' + place, prize);
      if(par) O().find(d.seasons, par.id).run.pick = null;
      if(res.leagueDone && p.leagues_done.indexOf(l.name) < 0) p.leagues_done.push(l.name);
      if(award){
        d.license_awards = d.license_awards.filter(function(w){ return w.tier_id !== award.tier_id; })
          .concat(Object.assign({ id: Schema.newId(), career_id: d.career.id, season_id: x.id, at: Date.now() }, award));
        p.stays = p.stays.filter(function(w){ return w.from !== award.tier_id; }).concat(stays);
      }
      if(bonusLabel) ledgerPush(d, x, 'license_bonus', bonusLabel, bonus);
      if(reward){
        var o = newOwnership(d, O().playerDriver(d), reward.car, x);
        o.series_code = reward.series; o.series_name = reward.name; o.acquired_via = 'prize';
      }
    });
    return res;
  }

  // ── UI: Home banner pieces ────────────────────────────────────────────────
  // Where the player is: series, next race, purse, and what still needs setting up. Empty in free play.
  // The next race for the Home player box: its series and place in it, the circuit, the series rules (restriction, PP limit, tires) and, in a league,
  // the forecast. Free play has no forecast. Null when there is no next race to show.
  // A series' restriction as html: a series with an eligible-car list or a longer rule text (detail) shows it as a link that opens its rules dialog (GT7Bridge.showRules).
  function restrictionHtml(se){
    if(!se || !se.restriction) return '';
    // Every series with a rule, a car list or detail opens the pop-up, one car or fifty; the label still names one or two cars and counts a longer list.
    var many = se.cars && se.cars.length > 2, ruled = se.rule && se.rule.length && root.GT7Fit;
    if(!se.detail && !se.cars && !ruled && !se.classes) return esc(se.restriction);
    var label = many && /^(Specific Car List|Homologation Special)$/.test(se.restriction) ? se.restriction + ' (' + se.cars.length + ' cars)' : se.restriction;
    return '<a href="#" class="gtw-rule" title="Click for the full rules" onclick="GT7Bridge.showRules(\'' + esc(se.code) + '\'); return false">' + esc(label) + '</a>';
  }
  // How a series' facts read, in one place: PP is a limit or "stock" (cars as delivered), tire is the compound (a ceiling when tireMax), conditions is the rest.
  // The car a fixed grid gives you, as a link that opens the series' rules pop-up (its rules, benchmark PP and the cars that fit), as a league's restriction does
  function carLinkHtml(se, car){
    return '<a href="#" class="gtw-rule" title="Click for the full rules" onclick="GT7Bridge.showRules(\'' + esc(se.code) + '\'); return false">' + esc(car) + '</a>';
  }
  function ppText(se){ return se && se.pp === 'stock' ? 'PP: stock' : se && se.pp ? 'PP limit ' + se.pp : ''; }
  function tireText(se){ return se && se.tire ? se.tire + (se.tireMax ? ' tires max' : ' tires') : ''; }
  // A Historic grid with classes runs each at its own PP (advice only, the game sets it): the class benchmarks, in the rules pop-up.
  function classText(se){ return se && se.classes ? se.classes.map(function(k){ return k.name + ' ' + k.pp + ' PP'; }).join(' \u00b7 ') : ''; }
  function factsOf(se){ return se ? [ppText(se), tireText(se), se.conditions || ''].filter(Boolean) : []; }
  function rulesOf(se){
    var r = [];
    if(se){ if(se.restriction) r.push(restrictionHtml(se)); factsOf(se).forEach(function(f){ r.push(esc(f)); }); }   // the note often names the tire itself, so it is not said twice
    return r;
  }
  // What a season with no round left reads as under its name: a season that is over says so (its result is in the Completed box), and a series
  // finished mid-season is waiting on the next one. Never 'ready to close out' once the season has closed.
  function endLine(name){ return completed(name) ? 'Season complete' : 'Series complete'; }
  function nextInfo(){
    var s = root.getSeason(), l, se, w, cal, rr, nxt, wx;
    if(!s || !s.drivers.length) return null;
    if(l = league()){
      se = curSeries(); w = where(cur()); if(!w || !se) return null;
      rr = seriesRounds(se.code); nxt = rr.filter(function(x){ return !U.roundDone(s, x); })[0]; cal = nxt != null ? s.calendar[nxt] : null;
      wx = cal && root.GT7Weather ? root.GT7Weather.forecast(cal.wx, cal.track) : null;
      // A league is its own season name over its numbered series; a license or Historic season is one series that carries the championship's name, so the line
      // above it is the tier ("Tier 2 Closed-Wheel", "Historic") and the "series 1/1" is dropped.
      var one = !!l.champ, l0 = one ? esc((Lic().tier(l.tier) || {}).name || '') : esc(titleOf(cur()));
      return { l0: l0, l1: one ? esc(w.seriesName) : 'Series ' + w.series + '/' + w.ofSeries + ' \u00b7 ' + esc(w.seriesName),
        l2: cal ? 'Race ' + w.race + '/' + w.ofRaces + ' \u00b7 ' + esc(U.trackLabel(cal, wx ? 'Weather ' + wx.pairs : '')) : endLine(cur()),
        rules: rulesOf(se).concat(one && !rulesOf(se).length && lineupCar(A().playerDriverIdx) ? [carLinkHtml(se, lineupCar(A().playerDriverIdx))] : []), wx: '',
        fit: one || needsCars() ? fitStripHtml(se) : '' };   // the cars of yours that fit, one click from being your car: a league while its grid waits for a scan, and a licence or Historic season whenever it has a rule
    }
    if(free()){
      w = freeWhere(); if(!w) return null; se = w.cal.series && seriesByCode(w.cal.series); 
      return { l0: '', l1: esc(w.series), l2: 'Race ' + w.n + '/' + w.of + ' \u00b7 ' + (w.cal.track ? esc(U.trackLabel(w.cal)) : 'track to be set'), rules: rulesOf(se), wx: '' };
    }
    return null;
  }
  // Free play's next race: its series (by name), its place in that series and the round.
  function freeWhere(name){
    var S = A().DATA.seasons[name || cur()], i = S ? S.calendar.findIndex(function(_, k){ return !U.roundDone(S, k); }) : -1, cal = i >= 0 ? S.calendar[i] : null, se = cal && cal.series && seriesByCode(cal.series), rr;
    if(!cal) return null;
    rr = se ? seriesRounds(se.code) : [];
    return { cal: cal, series: se ? se.name : 'Free play', n: se ? rr.indexOf(i) + 1 : i + 1, of: se ? rr.length : S.calendar.length };
  }
  // Free play's "Next up": the series being raced, its rules and race count, and the garage; the scan fills the grid. No money here.
  function freeNextHtml(){
    var w = freeWhere(), se = w && presetSeries();
    return '<div class="card gtw-card"><div class="card-title">Next up: ' + esc(w ? w.series : 'Free play') + '</div><div class="gtw-dim">' +
      (se ? [restrictionHtml(se)].concat(factsOf(se).map(esc)).filter(Boolean).concat(w.of + ' races').join(' \u00b7 ') : 'No preset: the scan fills the field.') + (w && w.cal.track ? (se ? ', next at ' : ' Next at ') + esc(w.cal.track) : '') + '</div>' +
      '<div class="gtw-dim" style="margin-top:4px">' + carCount() + ' cars in your garage</div></div>';
  }
  // On the unscanned-grid card: the player's own garage cars that fit the series, each one click from being their car, and the car they are lined up in now.
  // Shows nothing when the series has no rule, nothing in the garage fits, or the garage is empty (a rule only advises: any car can still be scanned in).
  function fitStripHtml(se){
    var me = player().name, F = root.GT7Fit, B = root.GT7Bridge;
    if(!se || !se.rule || !F || !B || !B.fitListHtml || !me) return '';
    var mine = garageCars(me), db = {};
    D().cars.forEach(function(c){ db[c.name] = c; });
    var now = lineupCar(A().playerDriverIdx), list = B.fitListHtml(se, mine, db, { full: false });   // only your own cars here; the pop-up carries the full list
    if(!list && !now) return '';   // the car in use is worth saying on its own; a list with nothing to offer adds nothing
    return '<div style="margin-top:10px">' + (now ? '<div class="gtw-dim">Currently driving: <b>' + esc(now) + '</b></div>' : '') + list + '</div>';
  }
  function gridHtml(){
    var l = league(), se = curSeries(); if(!l && free()) return freeNextHtml(); if(!l || !se || l.champ) return '';
    var d = docOf(), me = player().name, rows = [], first = se.races && se.races[0], mine = {};
    d.seasons.forEach(function(sr){ if(sr.kind === 'league') mine[sr.id] = 1; });   // a Historic or license field is not this league's grid
    d.drivers.forEach(function(x){
      if(x.status === 'archived' || x.id === d.career.player_driver_id || Core.driverKey(me) === x.name_key) return;
      if(d.season_entries.some(function(e){ return e.driver_id === x.id && mine[e.season_id]; })) rows.push(garageOfRow(d, x));
    });
    rows.sort(function(a, b){ return a.name.localeCompare(b.name); });
    return '<div class="card gtw-card"><div class="card-title">Next up: ' + esc(se.name) + '</div>' +
      '<div class="gtw-dim">' + esc(l.name) + ' League, series ' + (seriesIdx(root.getSeason(), l) + 1) + ' of ' + l.series.length + (se.restriction ? ' · ' + restrictionHtml(se) : '') +
      factsOf(se).map(function(f){ return ' · ' + esc(f); }).join('') + ' · ' + se.races.length + ' races' +
      (first ? ', first at ' + esc(first.track) : '') + '</div>' +
      '<div class="gtw-dim" style="margin-top:4px">Funds ' + esc(money(funds())) + (root.GT7Paddock ? ' · Reputation ' + root.GT7Paddock.rep() : '') + ' · ' + carCount() + ' cars in your garage</div>' +
      fitStripHtml(se) +
      '<div style="margin-top:10px"><b>The grid</b> (' + (rows.length + 1) + ' drivers' + (rows.length ? '' : ' so far') + ')</div>' +
      '<div class="gtw-dim" style="margin:4px 0 8px">Set these drivers up in GT7\'s Race Settings, then scan the list. The scan checks the field and fills in their garages.</div>' +
      '<ol style="margin:0 0 0 20px;padding:0"><li><b>' + esc(me || 'You') + '</b></li>' + rows.map(function(g){
        return '<li>' + esc(g.name) + ' <span class="gtw-dim">' + (g.cars.length ? g.cars.length + (g.cars.length === 1 ? ' car' : ' cars') : 'no cars recorded') + '</span></li>';
      }).join('') + '</ol></div>';
  }
  // The funds dialog: balance, add or subtract with a note, recent entries.
  var LEDGER_LINES = 50;   // newest first; the list scrolls (.gtw-ledger), so it can hold many
  function fundsHtml(){
    var all = docOf().ledger.map(function(l, i){ return { l: l, i: i }; }).sort(function(x, y){ return (y.l.at || 0) - (x.l.at || 0) || y.i - x.i; }).map(function(e){ return e.l; }), voided = all.filter(function(l){ return l.void; }),
      shown = (showVoided ? all : all.filter(function(l){ return !l.void; })).slice(0, LEDGER_LINES);
    var rows = shown.map(function(l){
      var amt = '<span style="color:var(--' + (l.amount_cr < 0 ? 'red' : 'green') + ',inherit)">' + esc(money(l.amount_cr)) + '</span>';
      return '<div class="gtw-row" style="justify-content:space-between;gap:8px;' + (l.void ? 'opacity:.5;text-decoration:line-through' : '') + '">' +
        '<span style="flex:1">' + esc(l.label || l.kind) + '</span>' + amt +
        (l.void ? ' <button class="btn-ghost" title="Count this line again" onclick="GT7Career.voidEntry(\'' + l.id + '\', false)">Restore</button>'
                : ' <button class="btn-ghost" title="Remove this line from your funds" aria-label="Remove" onclick="GT7Career.voidEntry(\'' + l.id + '\', true)">&times;</button>') + '</div>';
    }).join('');
    return '<div class="card-title">Funds</div><div class="gth-stats"><div class="gth-stat"><b>' + esc(money(funds())) + '</b><span>Balance</span></div></div>' +
      '<div class="gtw-row"><input id="gtc-amt" type="number" min="0" placeholder="amount" style="width:100px"> <input id="gtc-note" placeholder="note (e.g. bought a Supra)" size="24">' +
      ' <button class="btn-ghost" onclick="GT7Career.spend()">Subtract</button> <button class="btn-ghost" onclick="GT7Career.addFunds()">Add</button></div>' +
      (rows ? '<div class="gtw-ledger">' + rows + '</div>' : '<div class="gtw-dim">No entries yet.</div>') +
      (voided.length ? '<div class="gtw-dim"><a href="#" onclick="GT7Career.toggleVoided();return false">' + (showVoided ? 'Hide' : 'Show') + ' removed lines (' + voided.length + ')</a></div>' : '') +
      '<div class="gtw-dim">Race winnings are added automatically from your recorded finishes. Enter what you spend in game here. Removing a line takes it out of your funds; Restore brings it back.</div>';
  }
  // League race podiums across this career (license seasons are tracked by their own results): { gold: wins, silver: seconds, bronze: thirds }.
  function cups(){
    var out = { gold: 0, silver: 0, bronze: 0 };
    docOf().seasons.forEach(function(sr){
      var S = A().DATA.seasons[sr.label]; if(!S || sr.kind !== 'league') return;
      var m = sr.run.medals;
      if(m){ out.gold += m.gold || 0; out.silver += m.silver || 0; out.bronze += m.bronze || 0; }   // imported record
      var me = M().playerSlot(sr.label), d = me != null && S.drivers[me];
      (d && d.positions || []).forEach(function(p){ if(p === 1) out.gold++; else if(p === 2) out.silver++; else if(p === 3) out.bronze++; });
    });
    return out;
  }

  // A season that is over (closed, or every round raced), read-only: its final table, the player's place and points, and the purses and prizes it
  // paid. null while it is still running. The Races tab's Completed box and the category toggles read this.
  function completed(name){
    name = name || cur();
    var a = at(name), S = a && A().DATA.seasons[name]; if(!a || !S) return null;
    if(!M().isOver(name) && !U.allRaced(S)) return null;
    var sr = a.season, me = M().playerSlot(name), mykey = Core.driverKey(player().name), table;
    if(sr.final_table) table = sr.final_table.table.map(function(t){ return { pos: t.pos, name: t.name, pts: t.pts, promoted: !!t.promoted }; });
    else table = S.drivers.map(function(d, i){ return { idx: i, name: d.name, pts: root.getDriverTotal(d) }; }).sort(function(x, y){ return y.pts - x.pts || x.idx - y.idx; }).map(function(e, i){ return { pos: i + 1, name: e.name, pts: e.pts, promoted: false }; });
    var mine = table.filter(function(t, i){ return Core.driverKey(t.name) === mykey || (me != null && S.drivers[me] && Core.driverKey(S.drivers[me].name) === Core.driverKey(t.name)); })[0] || null;
    var purse = a.doc.ledger.reduce(function(n, l){ return n + (l.season_id === sr.id && !l.void && /^(race_payout|prize|license_bonus)$/.test(l.kind) ? l.amount_cr : 0); }, 0);
    return { season: name, kind: sr.kind, title: titleOf(name), table: table, mine: mine, place: mine ? mine.pos : 0, pts: mine ? mine.pts : 0, purse: free() ? null : purse, rounds: S.calendar.length, closed: M().isOver(name) };
  }

  // standings table helpers (index.html renderStandings)
  function active(){ return !!league(); }

  // ── UI: lineup cell on the Races page ────────────────────────────────────
  // Portrait from /portraits when the driver has one (portraits-data.js lists them), else initials in a neutral badge.
  function portraitHtml(key, name){
    var box = 'width:96px;height:96px;border-radius:6px;border:1px solid var(--border2);flex:none;',
      ini = String(name || '?').replace(/\([^)]*\)/g, '').trim().split(/\s+/).map(function(w){ return w.charAt(0); }).slice(0, 2).join('').toUpperCase(),
      badge = '<div style="' + box + 'background:var(--bg4);color:var(--muted);display:flex;align-items:center;justify-content:center;font-size:26px;font-family:var(--font-display)">' + esc(ini) + '</div>';
    if(!(root.GT7Portraits && root.GT7Portraits.indexOf(key) >= 0)) return badge;
    // a file that fails to load (folder not copied, server) falls back to the badge instead of a blank box
    return '<img src="portraits/' + key + '.jpg" alt="" style="' + box + 'object-fit:cover" onerror="console.warn(\'portrait failed: \' + this.src); this.outerHTML = this.dataset.badge" data-badge="' + esc(badge) + '">';
  }
  // What the profile card hands the biography lookup: the driver row's name parts (so a first name on file reaches the title and bio), whether this
  // is a real person, and their team. A real person with nothing on file reads N/A; anyone else gets the generated text. Real is decided by who the
  // driver IS, never by how the season was entered: the row's own `real` flag, a Historic or license field (an Integrale season of either kind, or
  // a free-play season pre-filled from a Historic preset), but never the player or the game's own placeholder seats.
  function whoOf(F, e){
    var dr = drvByKey(docOf(), e.key) || {}, real = !e.me && !(Lic() && Lic().isPlaceholder(e.name)) && (F.kind !== 'league' || !!dr.real);
    return { first: dr.first || null, initial: dr.initial || null, last: dr.last || null, real: real, team: e.team };
  }
  function rivalProfile(F, e, cars){ return root.GT7Rivals.profile(e.name, e.nat, cars || [], D(), whoOf(F, e)); }
  // A grid of real drivers (a preset or championship field) teaches the career's driver rows what it knows: that they are real people, and their first names
  // when it has them, so the profile card shows "First Last" and never a generated bio.
  function learnNames(rows){
    var d = docOf(); if(!d || !rows) return;
    var upd = rows.filter(function(r){ var x = r && r.name && drvRow(d, r.name); return x && ((r.real && !x.real) || (r.first && r.last && !x.first)); });
    if(upd.length) M().edit(cur(), function(doc){ upd.forEach(function(r){
      var x = drvRow(doc, r.name); if(!x) return;
      if(r.real) x.real = true;
      if(r.first && r.last && !x.first) U.setName(x, { first: r.first, last: r.last });
    }); });
    syncNames();
  }
  // How a driver is shown everywhere: "First Last" when the career's driver row knows the first name (GT7Util.driverName, full), else the name as given.
  function displayName(name){
    var d = docOf(), r = d && name && drvRow(d, name);
    return r && r.first && r.last ? U.driverName(r, 'full') : name;
  }
  // The screens' copy of every season's roster follows the driver rows' names (the identity key is the same, only the shown spelling grows).
  function syncNames(){
    var d = docOf(); if(!d) return;
    d.seasons.forEach(function(sr){
      var S = A().DATA.seasons[sr.label];
      if(S) S.drivers.forEach(function(x){ var n = displayName(x.name); if(n && n !== x.name) x.name = n; });
    });
  }
  // The profile of every driver of a season, by driver key (what the profile card shows).
  function profilesOf(name){
    var F = fieldOf(name || cur()), d = docOf(), out = {};
    if(F) F.list.forEach(function(e){ var g = garageOfRow(d, drvByKey(d, e.key)); out[e.key] = rivalProfile(F, e, g ? g.cars : []); });
    return out;
  }
  // Races page: the car this driver runs, read-only. A license names its car; a league series uses the car scanned for the lineup.
  function carCell(idx){
    var l = league(); if(!l) return '';
    var se = l.champ ? null : curSeries(), drv = root.getSeason().drivers[idx], cars = ((drv && garageOf(drv.name)) || {}).cars || [];
    // A league series shows what its own scan saved. A car or picture left from the series before is not this grid (it reads as awaiting scan).
    if(se){
      var row = seriesRow(docOf(), srec(), se), seen = !!(row && drv && row.scanned.indexOf(Core.driverKey(drv.name)) >= 0),
        mine = seen && cars.filter(function(x){ return x.seriesIcons ? se.code in x.seriesIcons : x.series === se.code && x.season === cur(); }).pop();
      if(!mine){
        var exp = lineupCar(idx), ei = exp && carInfo(exp);   // the car this rival is expected to bring (prefillGrid), still waiting on the scan
        return '<div style="margin-top:3px;font-size:11px">' + (exp ? esc(exp) + (ei ? ' <span style="color:var(--dim)">PP ' + ei.pp + '</span> ' : ' ') : '') + '<span class="gtw-tag est" title="Expected from the league; a scan of the Race Settings list confirms this driver">awaiting scan</span></div>';
      }
      var icn = mine.seriesIcons ? mine.seriesIcons[se.code] : mine.icon, nm = mine.car, inf = carInfo(nm);
      return '<div style="margin-top:3px;font-size:11px">' + (root.GT7Icons && icn ? root.GT7Icons.img(icn) : '') + esc(nm) + (inf ? ' <span style="color:var(--dim)">PP ' + inf.pp + (inf.tire ? ' · ' + esc(inf.tire) : '') + '</span>' : '') + '</div>';
    }
    var cur_ = l.champ && Lic().champ(l.champ).car || lineupCar(idx), info = cur_ && carInfo(cur_);
    if(!cur_) return '<div class="gtw-dim">No car recorded yet</div>';
    var line = cars.filter(function(x){ return x.car === cur_; })[0];
    return '<div style="margin-top:3px;font-size:11px">' + (root.GT7Icons && line ? root.GT7Icons.img(line.icon) : '') + esc(cur_) + (info ? ' <span style="color:var(--dim)">PP ' + info.pp + (info.tire ? ' · ' + esc(info.tire) : '') + '</span>' : '') + '</div>';
  }
  // ── UI: the driver profile card on Standings, and the Home "My Garage" card ─────────
  // Standings shows the field of the season on screen (curSeason). The leaderboard row picked there is `selected` (a driver key); its card sits beside the
  // leaderboard. Garages belong to the career, so the same driver shows the same cars wherever they are read.
  var selected = null;
  var FLAGS = { MCO: 'MC', USA: 'US', JPN: 'JP', DEU: 'DE', GER: 'DE', ITA: 'IT', FRA: 'FR', GBR: 'GB', ENG: 'GB', BRA: 'BR', AUS: 'AU', ESP: 'ES', NLD: 'NL', MEX: 'MX', IRL: 'IE', CAN: 'CA', KOR: 'KR', CHN: 'CN',
    SWE: 'SE', FIN: 'FI', BEL: 'BE', CHE: 'CH', AUT: 'AT', CZE: 'CZ', POL: 'PL', PRT: 'PT', ARG: 'AR', NZL: 'NZ', ZAF: 'ZA', DNK: 'DK', NOR: 'NO', GRC: 'GR', TUR: 'TR', UKR: 'UA', HKG: 'HK', THA: 'TH', IND: 'IN', CYP: 'CY',
    COL: 'CO', PER: 'PE', CHL: 'CL', HUN: 'HU', RUS: 'RU', TWN: 'TW', SGP: 'SG', IDN: 'ID', PHL: 'PH', MYS: 'MY', LBN: 'LB', HRV: 'HR' };
  function flagOf(nat){
    var f = FLAGS[String(nat || '').toUpperCase()];
    return f ? String.fromCodePoint(127397 + f.charCodeAt(0), 127397 + f.charCodeAt(1)) : '';
  }
  // One path for every change to garage data made from a card: the profile card and Home redraw.
  function refreshCards(){ renderProfile(); if(root.GT7Bridge) root.GT7Bridge.renderHome(); }

  // The season's drivers, best first: season points (what the Standings tab shows), then roster order.
  function fieldOf(name){
    var S = A().DATA.seasons[name]; if(!S) return null;
    var t = srec(name), l = leagueFor(t) || presetLeague(name), me = M().playerSlot(name), lc = l && l.champ ? Lic().champ(l.champ) : null;
    var list = S.drivers.map(function(d, i){
      return { idx: i, key: Core.driverKey(d.name), name: d.name, team: d.team || '', nat: natOf(d.name), me: i === me, row: lc ? Lic().rowOf(lc.id, d.name) : null, total: root.getDriverTotal(d) };
    }).sort(function(a, b){ return b.total - a.total || a.idx - b.idx; });
    list.forEach(function(e, i){ e.pos = i + 1; });
    return { season: name, list: list, kind: l && l.historic ? 'historic' : lc ? 'license' : 'league', teams: lc && lc.teams || null };
  }
  // The driver the card shows: the one picked while they are still in the field, else you, else the leader.
  function shown(F){
    var e = F.list.filter(function(x){ return x.key === selected; })[0] || F.list.filter(function(x){ return x.me; })[0] || F.list[0];
    selected = e.key; return e;
  }
  // The season-driver index of the card's driver (Standings highlights that row); -1 when there is no field.
  function selectedIdx(){ var F = fieldOf(cur()); return F && F.list.length ? shown(F).idx : -1; }
  // A leaderboard row was clicked: idx is the driver's place in the season roster.
  function selectDriver(idx){
    var S = A().DATA.seasons[cur()], d = S && S.drivers[idx]; if(!d) return;
    selected = Core.driverKey(d.name); root.renderStandings();
  }

  // PP, tire and a rival's style read as plain text; a double-click (or Enter on the focused value) swaps in an input.
  function specCell(key, i, home, field, v){
    return '<span class="gtc-spec" tabindex="0" title="Double-click to edit (or press Enter)" data-key="' + esc(key) + '" data-i="' + i + '" data-home="' + home + '" data-field="' + field + '" data-v="' + esc(v) + '">' + specText(field, v) + '</span>';
  }
  // An empty style is still a visible target: a dotted, dim 'add style…' with a pencil, so a new career's rivals can be given one.
  function specText(field, v){
    if(v) return esc(v);
    return field === 'style' ? '<span style="color:var(--muted);border-bottom:1px dotted var(--muted);font-style:italic;cursor:text">add style\u2026 \u270e</span>' : '–';
  }
  function editSpec(el){
    if(el.firstChild && el.firstChild.tagName === 'INPUT') return;
    var d = el.dataset, pp = d.field === 'pp', inp = document.createElement('input'), done = false;
    if(d.field === 'style') inp.style.cssText = 'width:min(420px,70vw)';
    else if(d.field === 'series'){ inp.setAttribute('list', 'gtc-series'); inp.placeholder = 'series name (blank clears)'; inp.style.cssText = 'width:230px'; }
    else if(pp){ inp.type = 'number'; inp.min = 0; inp.max = 1500; inp.style.width = '64px'; }
    else{ inp.maxLength = 3; inp.size = 3; inp.style.cssText = 'width:44px;text-transform:uppercase'; }
    inp.value = d.v;
    function finish(save){
      if(done) return; done = true;
      if(save && inp.value !== d.v){
        if(d.field === 'style') setStyle(d.key, inp.value); else setCarSpec(d.key, +d.i, d.home === 'true', d.field, inp.value);
        refreshCards();
      }
      else el.innerHTML = specText(d.field, d.v);
    }
    inp.onblur = function(){ finish(true); };
    inp.onchange = function(){ finish(true); };
    inp.onkeydown = function(e){
      if(e.key === 'Enter'){ finish(true); } else if(e.key === 'Escape'){ finish(false); el.focus(); }
    };
    el.textContent = ''; el.appendChild(inp); inp.focus(); inp.select();
  }
  // A car's PP and tire when none was set by hand: the PP limit of the series it raced in, else the car's own; the car's default tire.
  function inferredSpec(x){
    var info = carInfo(x.car), se = x.series ? seriesByCode(x.series) : null;
    return { pp: se && +se.pp > 0 ? Math.round(se.pp) : info ? info.pp : '', tire: info && info.tire || '' };
  }
  // Row action icons (inline SVG, drawn in the current text color): rescan a car's icon, delete a car.
  var IC_RESCAN = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.9-3M4 5v3.5h3.5"/><path d="M4 13a8 8 0 0 0 14.9 3M20 19v-3.5h-3.5"/></svg>',
    IC_DELETE = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
  // Garage sorting: a click on a header sorts by it, again reverses. Series sorts in the order the series were met (the season, then the order added),
  // so hand-added cars with no series come first and keep their own order. Row actions keep each car's own place in the driver's list.
  var garageSort = { col: '', dir: 1 };
  function sortGarage(col){
    garageSort = garageSort.col === col ? { col: col, dir: -garageSort.dir } : { col: col, dir: 1 };
    refreshCards();
  }
  function sortedCars(cars){
    var items = cars.map(function(x, i){ return { x: x, i: i }; }), c = garageSort.col; if(!c) return items;
    function val(it){
      var x = it.x, dflt = inferredSpec(x);
      return c === 'car' ? x.car.toLowerCase() : c === 'make' ? (x.make || '').toLowerCase() : c === 'pp' ? +(x.pp != null ? x.pp : dflt.pp) || 0 :
        c === 'tire' ? String(x.tire != null ? x.tire : dflt.tire).toLowerCase() : [(x.seriesName || x.series) ? 1 : 0, x.seasonOrd, x.added];
    }
    function cmp(a, b){
      var p = val(a), q = val(b);
      if(Array.isArray(p)){ for(var k = 0; k < p.length; k++) if(p[k] !== q[k]) return p[k] < q[k] ? -1 : 1; return 0; }
      return p < q ? -1 : p > q ? 1 : 0;
    }
    return items.sort(function(a, b){ return garageSort.dir * cmp(a, b) || a.i - b.i; });
  }
  function sortTh(col, label){
    var on = garageSort.col === col;
    return '<th><a href="#" class="gtw-sortth" title="Sort by ' + label.toLowerCase() + '" onclick="GT7Career.sortGarage(\'' + col + '\'); return false;">' + label + (on ? (garageSort.dir > 0 ? ' &#9650;' : ' &#9660;') : '') + '</a></th>';
  }
  // A garage car that does not fit the current series' rule (home garage only), with the reason on hover. Advice: nothing is blocked, and a car the
  // data cannot judge, or a series with no rule, says nothing.
  function misfit(x, home){
    var se = home ? curSeries() : null, F = root.GT7Fit, info = se && se.rule && carInfo(x.car);
    if(!F || !info || F.fits(info, se.rule) !== false) return '';
    return ' <span class="gtw-tag est" title="' + esc(se.name + ': ' + F.why(info, se.rule)) + '">not for this series</span>';
  }
  // A garage car whose PP is above the current series' limit (home garage only): the car cannot enter as it stands.
  function overPP(x, dflt, home){
    var se = home ? curSeries() : null, pp = +(x.pp != null ? x.pp : dflt.pp) || 0;
    return se && +se.pp > 0 && pp > Math.round(se.pp) ? ' <span class="gtw-tag est" title="' + pp + ' PP is over this series\' limit of ' + Math.round(se.pp) + '">over PP</span>' : '';
  }
  function carsTable(g, key, home, inUse, inId){
    var cars = g ? g.cars : [], h = home ? 'true' : 'false';
    // The player's own garage: click a car's name to open its entries, damage and upgrade expenses. One car is open at a time.
    function detail(x, i, open){
      var info = carInfo(x.car), price = info && info.price;
      return '<tr data-car-detail="' + key + '|' + i + '"' + (open ? '' : ' style="display:none"') + '><td colspan="6"><div class="gtw-dim">Entered in ' + x.entries + ' series' + (x.paid != null ? ' · paid ' + esc(money(x.paid)) : '') + (price ? ' · list price ' + esc(money(price)) : '') + '</div>' +
        x.damage.map(function(m){ return '<div class="gtw-dim">' + esc(m.severity) + ' damage' + (m.cost ? ', ' + esc(money(m.cost)) : '') + ' <a href="#" onclick="GT7Career.removeDamage(\'' + m.id + '\'); return false;" title="Remove this incident and its repair charge">×</a></div>'; }).join('') +
        '<div class="gtw-row"><select id="gtc-dmg-' + i + '"><option value="minor">minor (10% of list)</option><option value="moderate" selected>moderate (25%)</option><option value="wreck">wreck (50%)</option></select> ' +
        '<button class="btn-ghost" onclick="GT7Career.logDamage(\'' + key + '\', ' + i + ')">Log damage</button></div>' +
        x.upgrades.map(function(u){ return '<div class="gtw-dim">Upgrade ' + esc(money(u.cost)) + (u.label ? ' · ' + esc(u.label.replace(/^Upgrade: [^(]*\(?|\)$/g, '')) : '') + ' <a href="#" onclick="GT7Career.removeUpgrade(\'' + u.id + '\'); return false;" title="Remove this upgrade and give the money back">×</a></div>'; }).join('') +
        '<div class="gtw-row"><input id="gtc-upg-amt-' + i + '" type="number" min="1" step="1" placeholder="Upgrade cost" style="width:120px"> <input id="gtc-upg-lbl-' + i + '" placeholder="What (optional)" size="22"> ' +
        '<button class="btn-ghost" onclick="GT7Career.logUpgrade(\'' + key + '\', ' + i + ')">Log upgrade</button></div></td></tr>';
    }
    function name(x, i){
      if(!home) return esc(x.car);
      var open = openCar === key + '|' + i;
      return '<a href="#" class="gtw-carname" data-car="' + key + '|' + i + '" aria-expanded="' + open + '" title="Show details" onclick="GT7Career.toggleCar(\'' + key + '\', ' + i + '); return false;"><span class="gtw-arrow">' + (open ? '&#9662; ' : '&#9656; ') + '</span>' + esc(x.car) + '</a>';
    }
    return '<div class="gtw-carscroll"><table class="gtw-table"><thead><tr>' + sortTh('car', 'Car') + sortTh('make', 'Make') + (home ? sortTh('pp', 'PP') + sortTh('tire', 'Tire') + sortTh('series', 'Series') : '') + '<th></th></tr></thead><tbody>' +
      (cars.length ? sortedCars(cars).map(function(it){
        var x = it.x, i = it.i, dflt = inferredSpec(x);
        return '<tr><td>' + (root.GT7Icons ? root.GT7Icons.img(x.icon) : '') + name(x, i) + ((inId ? x.id === inId : x.car === inUse) ? ' <span class="gtw-tag est">in use</span>' : '') + overPP(x, dflt, home) + misfit(x, home) + '</td>' +
          '<td>' + esc(x.make) + '</td>' +
          (home ? '<td>' + specCell(key, i, home, 'pp', x.pp != null ? x.pp : dflt.pp) + '</td>' +
          '<td>' + specCell(key, i, home, 'tire', x.tire != null ? x.tire : dflt.tire) + '</td><td>' + specCell(key, i, home, 'series', x.seriesName || x.series || '') + '</td>' : '') +
          '<td class="gtw-acts"><button type="button" class="gtw-ibtn" onclick="GT7Career.repullIcons(\'' + key + '\', ' + i + '); return false;" title="Re-pull this car\'s icon on the next grid scan" aria-label="Rescan icon">' + IC_RESCAN + '</button><button type="button" class="gtw-ibtn del" onclick="GT7Career.removeCar(\'' + key + '\', ' + i + ', ' + h + '); return false;" title="Remove this car" aria-label="Remove car">' + IC_DELETE + '</button></td></tr>' + (home ? detail(x, i, openCar === key + '|' + i) : '');
      }).join('') : '<tr><td colspan="' + (home ? 6 : 3) + '" class="gtw-dim">No cars recorded.</td></tr>') + '</tbody></table><datalist id="gtc-series">' + D().leagues.reduce(function(a, l){ return a.concat(l.series); }, []).map(function(x){ return '<option value="' + esc(x.name) + '">'; }).join('') + '</datalist></div>';
  }
  // The player's garage on Home also asks what was paid: picking a car fills in its list price, and an empty box adds it for free. A rival's garage has no price box.
  function listPriceFor(label){
    var k = String(label || '').trim().toLowerCase(), hit = D().cars.filter(function(c){ return makeModel(c).toLowerCase() === k; })[0];
    return hit && hit.price ? Math.round(hit.price) : '';
  }
  function addCarRow(key, home){
    var id = home ? 'gtc-addcar-h' : 'gtc-addcar';
    return '<div class="gtw-row"><input id="' + id + '" list="gtc-cars" placeholder="Add a car: type a make or model" size="34"' +
      (home ? ' oninput="var p=document.getElementById(\'gtc-addprice-h\'); if(p) p.value=GT7Career.listPriceFor(this.value)"' : '') + '><datalist id="gtc-cars">' +
      D().cars.map(function(x){ return '<option value="' + esc(makeModel(x)) + '">'; }).join('') + '</datalist>' +
      (home ? ' <input class="gtw-price" id="gtc-addprice-h" type="number" min="0" placeholder="Price paid" aria-label="Price in credits" title="What you paid. Starts at the car\'s list price; clear it to add the car for free. Type a different price for a UCD or Legend-dealer purchase.">' : '') +
      ' <button class="btn-ghost" onclick="GT7Career.addCar(\'' + key + '\', ' + (home ? 'true' : 'false') + ')">Add</button></div>';
  }
  // The make a driver favours: the one they have 2+ cars of, else unknown.
  function favMake(p){ return p.favors ? p.favors.make : ''; }
  function prefLines(p){
    var h = '<div><b>Favorite make</b> ' + (favMake(p) ? esc(favMake(p)) + ' <span class="gtw-dim">(' + p.favors.n + ' of ' + p.carCount + ' scanned car' + (p.carCount === 1 ? '' : 's') + ')</span>' : 'unknown') + '</div>';
    if(p.tally.length > 1 || (p.tally.length === 1 && !p.favors)) h += '<div class="gtw-dim">Seen so far: ' + p.tally.map(function(t){ return esc(t.make) + ' ' + t.n; }).join(', ') + '</div>';
    return h;
  }

  // The relationship face beside a rival's name (click it to see or nudge the level); none for you or a driver not yet met.
  function relTag(e){
    var face = !e.me && root.relEmoji ? root.relEmoji(e.name) : '';
    return face ? root.buildRelEmoji(e.name, face) : '';
  }
  // The selected driver's card: bio and portrait (yours is a click-to-write story), the car in use, style, favorite make, and the garage with its editing.
  // Your story reads as plain text; a double-click opens it for editing and leaving the box saves it. The garage is folded away until opened.
  var bioEditing = false;
  function editBio(){ bioEditing = true; renderProfile(); var t = $('rival-bio'); if(t) t.focus(); }
  function saveBio(v){ bioEditing = false; setPlayer({ bio: v }); renderProfile(); }
  function renderProfile(){
    var host = $('rival-profile'); if(!host) return;
    var F = fieldOf(cur());
    if(!F || !F.list.length){ host.innerHTML = ''; return; }
    var d = docOf(), e = shown(F), g = garageOfRow(d, drvByKey(d, e.key)), p = rivalProfile(F, e, g ? g.cars : []), inUse = run(F.season).lineup[e.key], tm = F.teams && F.teams[e.team];
    var sv = seriesView(), pos = sv ? ranking(sv.shown).findIndex(function(x){ return x.idx === e.idx; }) + 1 : e.pos,
      pts = sv ? pointsIn(e.idx, sv.rounds) : e.total;   // the standings' own ranking; the card never names a series
    host.innerHTML = '<div class="card gtw-card"><div class="card-title">' + esc(flagOf(e.nat)) + ' ' + esc(p.full) + (e.me ? ' (you)' : '') + relTag(e) + '</div>' +
      '<div class="gth-sub">' + [e.team ? esc(e.team) : '', 'P' + pos + ' · ' + pts + ' pts', e.nat ? esc(e.nat) : '', e.row ? '#' + e.row.no + (e.row.year ? ' (' + e.row.year + ' entry)' : '') : ''].filter(Boolean).join(' · ') + '</div>' +
      '<div style="display:flex;gap:14px;align-items:flex-start;margin:8px 0">' + portraitHtml(p.portrait || (p.source === 'bio' ? p.key : ''), e.name) + '<div style="flex:1;min-width:0" class="gtw-biobox">' +
        (e.me ? (bioEditing ? '<textarea id="rival-bio" rows="5" style="width:100%;box-sizing:border-box;line-height:1.5;background:var(--bg3);color:var(--text);border:1px solid var(--border2);border-radius:6px;padding:6px" onblur="GT7Career.saveBio(this.value)">' + esc(player().bio) + '</textarea>'
          : '<p title="Double-click to edit" ondblclick="GT7Career.editBio()" style="margin:0;line-height:1.5;white-space:pre-line;cursor:text' + (player().bio ? '' : ';color:var(--muted);font-style:italic') + '">' + esc(player().bio || 'Double-click to write your story\u2026') + '</p>')
          : '<p style="margin:0;line-height:1.5;white-space:pre-line">' + esc(p.bio) + '</p>') +
        (p.teamBlurb ? '<p class="gtw-dim" style="margin:6px 0 0">' + esc(p.teamBlurb) + '</p>' : '') + '</div></div>' +
      (F.kind !== 'league' && inUse ? '<div class="gtw-dim"><b>Car</b>: ' + esc(inUse) + (tm ? ' · ' + esc(tm.engine) + (tm.nose ? ' · ' + (tm.nose === 'stock' ? 'stock nose' : 'nose ' + esc(tm.nose)) : '') + (tm.swap ? ' · engine swap' : '') : '') + '</div>' : '') +
      ((((g && g.style) || p.style) || !e.me) ? '<div class="gtw-dim"><b>Style</b>: ' + specCell(e.key, 0, false, 'style', (g && g.style) || p.style || '') + '</div>' : '') + prefLines(p) +
      '<div class="gtw-garage"><div class="gtw-garage-h"><b>Garage</b> \u00b7 ' + (g ? g.cars.length : 0) + ((g ? g.cars.length : 0) === 1 ? ' car' : ' cars') + '</div>' + carsTable(g, e.key, false, inUse) +
      addCarRow(e.key, false) + '</div>' +
      (g && g.notes.length ? '<div class="gtw-dim"><b>Upgrade notes</b> (for mirroring in game) <a href="#" onclick="GT7Career.clearNotes(\'' + e.key + '\'); return false;">clear</a><br>' +
        g.notes.slice().reverse().map(function(n){ return esc(n.text); }).join('<br>') + '</div>' : '') + '</div>';
  }

  // Past seasons, for the player box on Home: a dropdown of every finished season (league, license, Historic or free play), one at a time, with its final
  // table. The promoted column belongs to a league season of an Integrale career only (the one place anyone is promoted).
  var pastPick = '';
  function pickPast(label){ pastPick = label || ''; if(root.GT7Bridge) root.GT7Bridge.renderHome(); }
  function pastSeasonsHtml(){
    var snaps = docOf().seasons.filter(function(x){ return x.state === 'over'; }).map(function(x){ return completed(x.label); }).filter(Boolean);
    if(!snaps.length) return '';
    var sel = snaps.filter(function(x){ return x.season === pastPick; })[0], h =
      '<div class="gtw-row"><label>Past seasons <select onchange="GT7Career.pickPast(this.value)"><option value="">Choose a season</option>' + snaps.map(function(x){
        return '<option value="' + esc(x.season) + '"' + (x === sel ? ' selected' : '') + '>' + esc(x.season) + '</option>'; }).join('') + '</select></label></div>';
    if(!sel) return '<div class="gtw-past">' + h + '</div>';
    var promo = sel.kind === 'league' && integrale();
    return '<div class="gtw-past">' + h + '<table class="gtw-table"><thead><tr><th>Pos</th><th>Driver</th><th>Pts</th>' + (promo ? '<th></th>' : '') + '</tr></thead><tbody>' +
      sel.table.map(function(t){
        return '<tr' + (sel.mine && t.pos === sel.mine.pos && t.name === sel.mine.name ? ' style="font-weight:700"' : '') + '><td>' + t.pos + '</td><td>' + esc(t.name) + '</td><td>' + t.pts + '</td>' + (promo ? '<td>' + (t.promoted ? 'promoted' : '') + '</td>' : '') + '</tr>'; }).join('') + '</tbody></table></div>';
  }

  // ── Condense: let go of finished seasons you no longer need to look at ─────────────────────────────────────────────
  // A finished season carries every round, result, grid and mail it ever had. Condensing drops those seasons and keeps the career: funds and their
  // ledger, the garage, licenses, reputation, leagues finished, the year and the carry-over of drivers all live on the career, not on a season.
  // What stays: any season still being raced, and the newest finished season of each kind (a category's toggle shows it, read-only). What goes with
  // a dropped season: its rounds, results, standings table, mail and rivalries. Going back in Season progress can no longer reach it.
  function condensable(){
    var d = docOf(), s = srec(), keep = {}, out;
    if(!d) return [];
    ['league', 'license', 'historic'].concat(d.seasons.map(function(x){ return x.kind; })).forEach(function(k){
      var last = d.seasons.filter(function(x){ return x.kind === k && x.state === 'over'; }).sort(byOrdinal).pop();
      if(last) keep[last.id] = true;
    });
    out = d.seasons.filter(function(x){ return x.state === 'over' && !keep[x.id] && x.id !== s.id; }).sort(byOrdinal);
    return out.map(function(x){ return { label: x.label, title: titleOf(x.label), rounds: d.rounds.filter(function(r){ return r.season_id === x.id && r.status === 'done'; }).length }; });
  }
  function condense(labels){
    var ok = condensable().map(function(x){ return x.label; }), pick = (labels || []).filter(function(l){ return ok.indexOf(l) >= 0; });
    if(!pick.length){ root.showToast('Nothing to clear.', 'var(--amber)'); return 0; }
    root.saveState();
    M().remove(pick, true); pick.forEach(root.dropSeasonScreens);   // true: the purses those seasons paid stay in the funds
    if(pastPick && pick.indexOf(pastPick) >= 0) pastPick = '';
    root.loadSeasons(); A().resetCaches(); root.saveState(); refresh();
    root.showToast(pick.length + ' past season' + (pick.length === 1 ? '' : 's') + ' cleared. Funds, licenses, garage and progress are untouched.');
    if(root.GT7Bridge) root.GT7Bridge.render();
    return pick.length;
  }
  var _condensePick = {};
  function condenseToggle(label, on){ if(on) _condensePick[label] = true; else delete _condensePick[label]; }
  function condenseChosen(){
    var ok = condensable().map(function(x){ return x.label; }), chosen = Object.keys(_condensePick).filter(function(l){ return ok.indexOf(l) >= 0; });
    if(!chosen.length){ root.showToast('Tick the seasons to clear first.', 'var(--amber)'); return 0; }
    if(!root.confirm('Clear ' + chosen.length + ' past season' + (chosen.length === 1 ? '' : 's') + '?\n\nTheir rounds, results, standings and mail are removed for good, and Season progress can no longer go back to them. Your funds, licenses, garage and progress stay. Export a backup first if you might want them.')) return 0;
    _condensePick = {};
    return condense(chosen);
  }
  function condenseSelectAll(on){
    _condensePick = {};
    if(on) condensable().forEach(function(x){ _condensePick[x.label] = true; });
    if(root.GT7Bridge) root.GT7Bridge.render();
  }
  // The Storage card's part: pick seasons to clear, or clear them all. Nothing here unless there is something to clear.
  function condenseHtml(){
    var list = condensable();
    if(!list.length) return '<div class="gtw-row"><span class="gtw-dim">Past seasons: nothing to clear yet. A finished season can be cleared here once a newer one is on the board.</span></div>';
    return '<div class="gtw-row"><b>Past seasons</b> <span class="gtw-dim">Clear the ones you no longer need. Funds, licenses, garage and progress stay.</span></div>' +
      '<div class="gtw-past-pick">' + list.map(function(x){
        return '<label class="gtw-row"><input type="checkbox"' + (_condensePick[x.label] ? ' checked' : '') + ' onchange="GT7Career.condenseToggle(\'' + esc(x.label).replace(/'/g, "\\'") + '\', this.checked)"> ' + esc(x.title) + ' <span class="gtw-dim">' + esc(x.label === x.title ? '' : x.label) + ' · ' + x.rounds + ' round' + (x.rounds === 1 ? '' : 's') + '</span></label>'; }).join('') + '</div>' +
      '<div class="gtw-row"><label><input type="checkbox"' + (list.every(function(x){ return _condensePick[x.label]; }) ? ' checked' : '') + ' onchange="GT7Career.condenseSelectAll(this.checked)"> Select all</label> <button class="btn-ghost" onclick="GT7Career.condenseChosen()">Clear ticked seasons</button>' +
      '<span class="gtw-dim">Export a backup first if you might want them back.</span></div>';
  }

  // Home tab card: the player's own cars, add/remove.
  function garageCardHtml(){
    var S = root.getSeason(), ci = A().playerDriverIdx;
    if(!S || ci == null || !S.drivers[ci]) return '';
    var key = Core.driverKey(S.drivers[ci].name), g = garageByKey(key);
    return '<div class="card gtw-card"><div class="card-title">My Garage</div>' +
      '<div class="gth-sub">' + (league() && league().champ ? 'Required car for this ' + (league().license ? 'license' : 'grid') : 'Car for this series') + '</div>' + carCell(ci) +
      carsTable(g, key, true, lineupCar(ci), inLineId(ci)) + addCarRow(key, true) + '</div>';
  }

  // ── Season progress: jump to any point on the career's path ───────────────────────────────────────
  // A point is "k rounds raced" in one season. The path is the career's league seasons in order (free play: its one season), then the leagues the
  // latest one opens. Going back reopens and unwinds what came after; going forward is the sim (bridge.js fastForward). `now` marks where the career
  // stands: the latest league season at the rounds raced so far.
  function byOrdinal(a, b){ return a.ordinal - b.ordinal; }
  function path(){
    var d = docOf(), list = free() ? [srec()] : d.seasons.filter(function(s){ return s.kind === 'league'; }).sort(byOrdinal), out = [], seen = {}, lg, nx;
    list.forEach(function(s, i){
      var S = A().DATA.seasons[s.label], cal = S ? S.calendar : [], done = counts(s.label).done, last = i === list.length - 1, title = free() ? s.label : titleOf(s.label) + (s.state === 'over' ? ' (closed)' : '');
      for(var k = 0; k <= cal.length; k++){
        var c = cal[k - 1], se = c && integrale() && seriesByCode(c.series);
        out.push({ season: s.label, k: k, group: title, now: last && k === done, back: !last || k < done,
          label: k ? 'After round ' + k + ' · ' + U.trackLabel(c) + (se ? ' (' + se.name + ')' : '') : 'Not started' });
      }
    });
    lg = integrale() && list.length && leagueOf(list[list.length - 1].label);
    while(lg && (nx = nextLeagueNames(lg.name)[0]) && !seen[nx]){ seen[nx] = 1; out.push({ league: nx, k: 0, group: nx + ' League', label: 'Start of ' + nx + ' League', back: false }); lg = { name: nx }; }
    return free() ? out.filter(function(x){ return x.back; }) : out;
  }
  // What going back to k rounds raced in a season undoes, read from the career document without changing it: the rounds cleared, the seasons dropped
  // (later leagues, and license and Historic seasons begun after the point: each keeps the league's race count it began at), the closed leagues
  // reopened or dropped, and the money and reputation that follow from them.
  function rewindPlan(label, k){
    var d = docOf(label), x = srec(label), all = d.seasons.slice().sort(byOrdinal), leagues = all.filter(function(s){ return s.kind === 'league'; });
    function origin(c){ var o = null; leagues.forEach(function(l){ if(l.ordinal < c.ordinal) o = l; }); return o; }
    var later = free() ? [] : leagues.filter(function(l){ return l.ordinal > x.ordinal; }),
      kids = free() ? [] : all.filter(function(c){
        var o = c.kind !== 'league' && origin(c);
        return o && (o.ordinal > x.ordinal || (o === x && (c.run[catOfKind(c.kind).base] || 0) > k));
      }),
      gone = later.concat(kids), goneIds = gone.map(function(s){ return s.id; }),
      closed = (x.state === 'over' ? [x] : []).concat(later.filter(function(s){ return s.state === 'over'; })),
      rounds = d.rounds.filter(function(r){ return r.season_id === x.id; }).sort(byOrdinal),
      cleared = rounds.slice(k).filter(function(r){ return r.status === 'done'; }).map(function(r){ return r.id; }),
      doomed = d.rounds.filter(function(r){ return goneIds.indexOf(r.season_id) >= 0; }).map(function(r){ return r.id; }),
      ev = d.reputation_events, first = ev.findIndex(function(e){ return cleared.indexOf(e.round_id) >= 0 || goneIds.indexOf(e.season_id) >= 0; }),
      voids = d.ledger.filter(function(l){
        return !l.void && ((l.kind === 'prize' || l.kind === 'license_bonus') && closed.concat(gone).some(function(s){ return s.id === l.season_id; }) ||
          cleared.indexOf(l.round_id) >= 0 && l.kind !== 'race_payout' && l.source !== 'manual');
      }),
      purses = d.ledger.filter(function(l){ return !l.void && l.kind === 'race_payout' && (cleared.indexOf(l.round_id) >= 0 || doomed.indexOf(l.round_id) >= 0); });
    return { label: label, k: k, cleared: cleared, gone: gone.map(function(s){ return s.label; }), goneIds: goneIds, closed: closed, reopen: x.state === 'over',
      voids: voids.map(function(l){ return l.id; }), funds: purses.concat(voids).reduce(function(n, l){ return n + l.amount_cr; }, 0),
      rep: first < 0 ? null : first ? ev[first - 1].value_after : Math.max(0, ev[first].value_after - ev[first].delta),
      repGap: cleared.length > 0 && ev.some(function(e){ return e.season_id === x.id && e.round_id == null; }) };
  }
  function rewindTo(label, k){
    var p = rewindPlan(label, k), me = Core.driverKey(player().name), tables = p.closed.map(function(s){ return s.final_table; }).filter(Boolean);
    root.saveState();
    M().edit(label, function(d, x){
      var pg = d.career.progress, lost = d.license_awards.filter(function(w){ return p.goneIds.indexOf(w.season_id) >= 0; });
      d.ledger.forEach(function(l){ if(p.voids.indexOf(l.id) >= 0) l.void = true; });
      d.ledger = d.ledger.filter(function(l){ return !(l.kind === 'race_payout' && p.cleared.indexOf(l.round_id) >= 0); });
      d.results = d.results.filter(function(r){ return p.cleared.indexOf(r.round_id) < 0; });
      d.rounds.forEach(function(r){ if(p.cleared.indexOf(r.id) >= 0){ r.status = 'upcoming'; r.grid = []; } });
      d.license_awards = d.license_awards.filter(function(w){ return lost.indexOf(w) < 0; });
      pg.stays = (pg.stays || []).filter(function(w){ return !lost.some(function(a){ return a.tier_id === w.from; }); });
      if(p.rep != null){ d.reputation.value = p.rep; d.reputation.updated_at = Date.now(); }
      d.reputation_events = d.reputation_events.filter(function(e){ return p.cleared.indexOf(e.round_id) < 0 && p.goneIds.indexOf(e.season_id) < 0; });
      if(p.closed.length){   // the closes being undone: the year, the carry-over archive, the leagues finished, the drivers left behind
        pg.yr = Math.max(0, (pg.yr || 0) - p.closed.length);
        pg.archive = (pg.archive || []).filter(function(e){ return e.yr <= pg.yr; });
        pg.leagues_done = pg.leagues_done.filter(function(n){
          return !p.closed.some(function(s){ return s.template_id === n; }) || d.seasons.some(function(s){
            return s.template_id === n && s.state === 'over' && !p.closed.some(function(c){ return c.id === s.id; }) && p.goneIds.indexOf(s.id) < 0 && s.final_table && s.final_table.table.some(function(t){ return t.promoted && Core.driverKey(t.name) === me; });
          });
        });
        tables.forEach(function(f){ f.table.forEach(function(t){
          var row = !t.promoted && drvRow(d, t.name);
          if(row && !pg.archive.some(function(e){ return Core.driverKey(e.name) === row.name_key; })) row.status = 'active';
        }); });
      }
      SIDE.map(function(c){ return c.base; }).forEach(function(f){
        x.run[f] = d.seasons.filter(function(c){ return c.parent_season_id === x.id && c.run[f] && p.goneIds.indexOf(c.id) < 0; }).reduce(function(m, c){ return Math.max(m, Math.min(c.run[f], k)); }, 0);
      });
      x.run.pick = null; x.ended_at = null; x.final_table = null;
      x.state = d.rounds.some(function(r){ return r.season_id === x.id && r.status === 'done'; }) ? 'active' : 'setup';
    });
    if(p.gone.length){ M().remove(p.gone); p.gone.forEach(root.dropSeasonScreens); }
    M().setCurrent(label);
    root.loadSeasons(); root.changeSeason(label);
    A().resetCaches(); root.saveState(); refresh();
    return p;
  }

  // The license tier to enter next for the league that follows: the earliest one the next league's gate still asks for whose own prerequisites are met.
  function neededTier(){
    var l = leagueOf(family().league), n = l && nextLeagueNames(l.name)[0], g = n && D().licenses.leagueGates[n], have = licenses(),
      miss = g && (g.needs || []).filter(function(t){ return !have[t]; })[0];
    function first(t){ var pre = Lic().tier(t).needs.filter(function(x){ return !have[x]; })[0]; return pre ? first(pre) : t; }
    return miss ? first(miss) : null;
  }
  // Free play, Edit Career: the series being raced can be ended early (its unraced rounds are dropped) or have its raced rounds cleared to be raced again.
  // The two buttons are always there; with no series to act on they say so. There is no jumping around a career here, which an Integrale career has.
  function endFreeSeries(){
    var s = root.getSeason(), se = free() && s && curSeries(), left, done;
    if(!se){ root.showToast('There is no series running.', 'var(--amber)'); return false; }
    left = seriesRounds(se.code).filter(function(x){ return !U.roundDone(s, x); });
    if(!left.length){ root.showToast(se.name + ' has no unraced rounds left to drop.', 'var(--amber)'); return false; }
    done = seriesRounds(se.code).length - left.length;
    if(!root.confirm('End "' + se.name + '" here? Its ' + left.length + ' unraced round' + (left.length === 1 ? '' : 's') + ' are dropped and the ' + done + ' raced round' + (done === 1 ? '' : 's') + ' stay.')) return false;
    for(var k = s.calendar.length - 1; k >= 0; k--){
      if(s.calendar[k].series !== se.code || U.roundDone(s, k)) continue;
      s.calendar.splice(k, 1); s.drivers.forEach(function(d){ d.scores.splice(k, 1); if(Array.isArray(d.positions)) d.positions.splice(k, 1); });
    }
    s.calendar.forEach(function(cal, i){ cal.round = i + 1; });
    A().model.setPlanned(cur(), s.calendar.length);
    A().resetCaches(); root.saveState(); refresh();
    root.showToast(se.name + ' ended with ' + done + ' round' + (done === 1 ? '' : 's') + ' raced.');
    return true;
  }
  function undoFreeSeries(){
    var s = root.getSeason(), se = free() && s && curSeries(), mine, raced;
    if(!se){ root.showToast('There is no series running.', 'var(--amber)'); return false; }
    mine = seriesRounds(se.code); raced = mine.filter(function(x){ return U.roundDone(s, x); });
    if(!raced.length){ root.showToast(se.name + ' has no raced rounds to undo.', 'var(--amber)'); return false; }
    if(!root.confirm('Clear the ' + raced.length + ' raced round' + (raced.length === 1 ? '' : 's') + ' of "' + se.name + '"? Their results are removed and the series can be raced again from its first round. Mail already sent stays.')) return false;
    root.saveState();
    M().edit(cur(), function(d, x){
      var ids = d.rounds.filter(function(r){ return r.season_id === x.id; }).sort(byOrdinal).filter(function(r, i){ return raced.indexOf(i) >= 0 && r.status === 'done'; }).map(function(r){ return r.id; });
      d.results = d.results.filter(function(r){ return ids.indexOf(r.round_id) < 0; });
      d.ledger = d.ledger.filter(function(l){ return ids.indexOf(l.round_id) < 0; });
      d.reputation_events = d.reputation_events.filter(function(e){ return ids.indexOf(e.round_id) < 0; });
      d.rounds.forEach(function(r){ if(ids.indexOf(r.id) >= 0){ r.status = 'upcoming'; r.grid = []; } });
      x.state = d.rounds.some(function(r){ return r.season_id === x.id && r.status === 'done'; }) ? 'active' : 'setup';
    });
    root.loadSeasons(); A().resetCaches(); root.saveState(); refresh();
    root.showToast(raced.length + ' round' + (raced.length === 1 ? '' : 's') + ' of ' + se.name + ' cleared.');
    return true;
  }
  // The Edit Career card: one picker of every point on the path, the current one marked (an Integrale career); free play gets the series buttons instead.
  function progressHtml(){
    if(free()) return '<button class="btn" onclick="GT7Career.endFreeSeries()" title="Drop the rounds of this series that have not been raced">End this series</button> <button class="btn-ghost" onclick="GT7Career.undoFreeSeries()" title="Clear the raced rounds of this series so it can be raced again">Undo this series\' races</button>';
    var pts = path(), group = null, h = '';
    if(!pts.length) return '<div class="gtw-dim">Nothing to go back to yet.</div>';
    pts.forEach(function(x, i){
      if(x.group !== group){ h += (group === null ? '' : '</optgroup>') + '<optgroup label="' + esc(x.group) + '">'; group = x.group; }
      h += '<option value="' + i + '"' + (x.now ? ' selected' : '') + '>' + esc(x.label) + (x.now ? '  ← you are here' : '') + '</option>';
    });
    return '<select class="roster-input" id="progress-point" style="flex:1">' + h + '</optgroup></select> <button class="btn" onclick="GT7Bridge.jump(+document.getElementById(\'progress-point\').value)">Go to this point</button>';
  }
  function refresh(){ if(root.GT7Bridge) GT7Bridge.refreshApp(); }   // the one redraw lives in bridge.js

  document.addEventListener('dblclick', function(e){ var el = e.target.closest && e.target.closest('.gtc-spec'); if(el) editSpec(el); });
  document.addEventListener('keydown', function(e){ if(e.key === 'Enter' && e.target.classList && e.target.classList.contains('gtc-spec')){ e.preventDefault(); editSpec(e.target); } });

  root.GT7Career = { lengthOf: U.lengthOf, lenLabels: lenLabels, league: league, careerLeague: careerLeague, titleOf: titleOf, leagueNames: leagueNames, nextLeagueNames: nextLeagueNames, leagueOf: leagueOf, adoptLicense: adoptLicense, categories: categories, cat: cat, catOfKind: catOfKind,
    path: path, neededTier: neededTier, progressHtml: progressHtml, endFreeSeries: endFreeSeries, undoFreeSeries: undoFreeSeries, rewindPlan: rewindPlan, rewindTo: rewindTo,
    garageOf: garageOf, player: player, setPlayer: setPlayer, teamName: teamName, sponsorName: sponsorName, teamCast: teamCast, setTeamCast: setTeamCast,
    mode: mode, integrale: integrale, free: free, immersive: function(){ return free() || active(); }, presetOf: presetOf, presetSeries: presetSeries, presetSeat: presetSeat, presetRaces: presetRaces, freeWhere: freeWhere, freeSeries: freeSeries, freeNow: freeNow, freeRows: freeRows, addFreeSeries: addFreeSeries, completed: completed, profilesOf: profilesOf, fieldOf: fieldOf, learnNames: learnNames, displayName: displayName, syncNames: syncNames,
    where: where, carCount: carCount, populateCalendar: populateCalendar, active: active, seriesRounds: seriesRounds, seriesCodes: seriesCodes, seriesByCode: seriesByCode, baseCode: baseCode, runNo: runNo, nextRunCode: nextRunCode, curSeries: curSeries, seriesIndex: function(){ var l = league(); return l ? seriesIdx(root.getSeason(), l) : 0; },
    pointsIn: pointsIn, seriesView: seriesView, viewSeries: viewSeries, ranking: ranking, 
    funds: funds, voidEntry: voidEntry, toggleVoided: toggleVoided, payoutFor: payoutFor, bankEntry: bankEntry, spend: spend, addFunds: addFunds, purse: purse,
    setNat: setNat, natOf: natOf, scanTag: scanTag, gridScan: gridScan, needsCars: needsCars, acceptCars: acceptCars, noteCars: noteCars, repullIcons: repullIcons, logDamage: logDamage, removeDamage: removeDamage, setCarSpec: setCarSpec, logUpgrade: logUpgrade, removeUpgrade: removeUpgrade, sortGarage: sortGarage, renameDriver: renameDriver, unmatched: unmatched, rosterCreated: rosterCreated,
    lineupCar: lineupCar, carInfo: carInfo, carCell: carCell, preview: preview, nextInfo: nextInfo, endLine: endLine, fundsHtml: fundsHtml, cups: cups, garageHtml: garageCardHtml, pastSeasonsHtml: pastSeasonsHtml, pickPast: pickPast, condensable: condensable, condense: condense, condenseToggle: condenseToggle, condenseChosen: condenseChosen, condenseSelectAll: condenseSelectAll, condenseHtml: condenseHtml,
    renderProfile: renderProfile, editBio: editBio, saveBio: saveBio, selectDriver: selectDriver, selectedIdx: selectedIdx, removeCar: removeGarageCar, toggleCar: toggleCar, addCar: addGarageCar, listPriceFor: listPriceFor, clearNotes: clearNotes,
    loanLicenseCar: loanLicenseCar, buyCar: buyCar, copiesAsk: copiesAsk, chooseCopy: chooseCopy, copiesOf: function(name, car){ var d = docOf(), dr = d && drvRow(d, name); return dr ? copiesOf(d, dr, car).length : 0; }, licenseCarLocked: licenseCarLocked, scriptedStart: scriptedStart, scriptedStartFor: scriptedStartFor, priorRaces: priorRaces, chooseSeries: chooseSeries, canSwitchTo: canSwitchTo, raceNext: raceNext, classText: classText, gridHtml: gridHtml, garageCars: garageCars, useCar: useCar, factsOf: factsOf, restrictionHtml: restrictionHtml, loanedCars: loanedCars, setGarageCars: setGarageCars,
    advance: advance, setSeriesOpts: setSeriesOpts, winPurse: winPurse, seriesOpts: seriesOpts, expandRaces: expandRaces, hasChoice: hasChoice, optsHtml: optsHtml, endSeries: endSeries, endSeason: endSeason, addNote: addNote, giveCar: giveCar, refresh: refresh,
    licenses: licenses, histGrids: histGrids, histGate: histGate, histUnlocked: histUnlocked, histAnyOpen: histAnyOpen, histOpenMap: histOpenMap, histOpenAll: histOpenAll, unlockHist: unlockHist, histInvitable: histInvitable, histInvited: histInvited, noteHistInvite: noteHistInvite, family: family, plan: plan, pickMode: pickMode, nextDate: nextDate, scheduleGate: scheduleGate, noteRound: noteRound, setPick: setPick, openLicenses: openLicenses, eligibleLicenses: eligibleLicenses, nextLeagueGate: nextLeagueGate, openLeagues: openLeagues, histSeen: histSeen, noteHistSeen: noteHistSeen, canReenter: canReenter, holdSeason: holdSeason, reenterSeries: reenterSeries, priorLeague: priorLeague, leaguesDone: leaguesDone, openLeagues: openLeagues, counts: counts,
    carryState: function(){ var p = prog(); return { archive: p.archive, yr: p.yr }; }, setArchive: function(a){ M().edit(cur(), function(d){ d.career.progress.archive = a; }); },
    snapshotOf: function(n){ var s = srec(n); return s && s.final_table; }, stays: function(){ return prog().stays; },
    defaultPromote: function(){ var l = league(); if(l && l.champ) return Lic().tier(l.tier).passTop; return l ? D().places[leagueNames().indexOf(l.name)] || 5 : 5; }
  };
})(typeof self !== 'undefined' ? self : this);

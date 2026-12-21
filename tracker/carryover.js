/* carryover.js (window.GT7Carry): who is on the grid when a new league season starts. Self-contained; remove this file,
 * its script tag and the "carry" hooks in bridge.js / career.js to take the feature out.
 *
 *   PRE       each league's own fixed drivers (the ones the league sheet names for it). Where a name is also listed in an earlier league
 *             it is left out here: that driver only appears when they were promoted.
 *   SEATS     leagues whose grid is team seats (Formula S and X): a fixed first driver, an open second seat, and a sub who stays only if
 *             nobody takes the seat. Promoted drivers are placed into the open seats before anything else is resolved.
 *   teamsOf   a league's teams, best first (SEATS, or the first series' grid for the leagues that name their own drivers)
 *   GATES     promotion shape per league: how many are promoted, whether the finish is forced or open (re-entry by choice), and `jump`: the
 *             league a champion may skip ahead to (one super-promotion seat, see offers.js).
 *   build     promoted drivers from the finished league, plus archived drivers who "found their form" and returned,
 *             plus the league's pre-saved drivers, cut to the league's field size. The player is listed first. Pure; same inputs, same roster.
 *   archive   drivers who missed promotion are noted with the league they left and the career year; each later year
 *             they have a chance to reappear in a higher league. The roll is seeded, so it never changes on reload.
 */
(function(root){
  var PRE = {
    "Beginner": [["Hideo Ueda", "JPN"], ["Solomiya Levchenko", "UKR"], ["Jason Wrightfield", "USA"], ["Fynn Lehr", "DEU"], ["Steven Bennett", "GBR"], ["Nathan Choi", "HKG"], ["Lotte Berkhout", "NLD"]],
    "National": [["Ewa Dunajska", "POL"], ["Kyriakos Andreou", "CYP"], ["Benjamin Murphy", "IRL"], ["Jacqueline Gowers", "GBR"], ["Maximillián Procházka", "CZE"]],
    "Professional": [["Enrico Mazzini", "ITA"], ["Hlengiwe Mahlangu", "AUS"], ["Rafael Nascimento", "BRA"], ["Dimitris Michaelides", "GRC"], ["Frankie Stephenson", "USA"], ["Yves Poirier", "FRA"], ["Kōgen Inoue", "JPN"], ["Esteban Guerrero", "MEX"]],
    "Expert": [["Mirco Pietri", "ITA"], ["Emile Hernandez", "USA"], ["Masaharu Ide", "JPN"], ["Fernando Aguilar", "ESP"], ["Leonard Yuen", "HKG"], ["Hugo Meyer", "DEU"], ["Jack Armfield", "GBR"], ["Thomas Kuiper", "NLD"]],
    "Endurance": [["Gürsel Şahin", "TUR"], ["Edgar Gutierrez", "MEX"], ["Vincent Bonheur", "FRA"], ["Niamh Connelly", "IRL"], ["Sudhir Achari", "IND"], ["Yair López", "ARG"], ["Ji-Min Yun", "KOR"], ["Alberto Ruggiero", "ITA"], ["Lourenço Silveira", "PRT"], ["Sam Lee", "SGP"], ["Matej Blažević", "HRV"], ["Pedro Nogueira", "BRA"], ["Geir Thomassen", "NOR"]],
    "Elite": [["Dustin Krauss", "DEU"], ["Justin Webley", "GBR"], ["Alejandro Bahamondes", "CHL"], ["Cyril Carmont", "FRA"], ["Andrew Fan", "HKG"], ["Amato Ruggiero", "ITA"], ["Georges Mercier", "CAN"], ["Kidlat Folayang", "PHL"], ["Ihor Amasov", "UKR"], ["Feng Xiaonan", "CHN"], ["Behram Osman", "TUR"], ["Jordan Mobley", "USA"], ["Martin Nielsen", "DNK"], ["Enrique Puelles", "PER"]]
  };
  // Team-seat leagues: [team, fixed first driver, open seat's sub (stays only when nobody takes the seat), tier]. tier 'top' teams take the
  // champion; 'rest' teams take the other promoted finishers. Seats are listed in grid order. 'lead' marks the seat the champion lands in by default.
  var SEATS = {
    "Formula S": [
      ["SIE Yamauchi", ["Solomiya Levchenko", "UKR"], ["Kazunori Yamauchi", "JPN"], "top", "lead"],
      ["505 Kunos", ["Renan da Silva", "BRA"], ["Karun Chandhok", "IND"], "top"],
      ["Spear Point", ["Kamon Tribudarak", "USA"], ["Berto Enríquez", "ESP"], "top"],
      ["Iron Dames", ["Jamie Chadwick", "GBR"], ["Megan Gilkes", "CAN"], "fixed"],
      ["Pritchard", ["Robbe Waffel", "NLD"], ["Yves Poirier", "FRA"], "rest"],
      ["NISMO", ["Kahurangi Parata", "NZD"], ["Michael Krumm", "DEU"], "rest"],
      ["Bugatti", ["Junaidi Saad", "MYS"], ["Lino Maurin", "CHE"], "rest"],
      ["Ford Performance", ["Hlengiwe Mahlangu", "AUS"], ["Marino Franchitti", "GBR"], "rest"],
      ["Mancini", ["Masaharu Ide", "JPN"], ["Ben Collins", "GBR"], "rest"],
      ["Alfa Romeo", ["Kate MacKenzie", "USA"], ["Brenton Livingstone", "AUS"], "rest"]
    ],
    "Formula X": [
      ["SIE Yamauchi", ["Takuma Miyazono", "JPN"], ["Mikail Hızal", "DEU"], "top"],
      ["Microsoft Greenawalt-Cadillac", ["Maria Rossi", "ITA"], ["Manon Pireaux", "FRA"], "top"],
      ["Nichols GP", ["Nick Heidfeld", "DEU"], ["Eimear Delaney", "IRL"], "top", "lead"],
      ["BMW", ["Sakchai Khamkaeo", "GBR"], ["Mick Schumacher", "DEU"], "top"],
      ["Gordon Murray", ["Sebastian Vettel", "DEU"], ["Jolyon Palmer", "GBR"], "top"],
      ["Pritchard", ["Kimi Räikkönen", "FIN"], null, "rest"],
      ["Delta Mark", ["Stoffel Vandoorne", "BEL"], null, "rest"],
      ["Spear Point", ["Nico Prost", "FRA"], null, "rest"],
      ["Andreas", ["Charlie Martin", "GBR"], null, "rest"],
      ["Ariel", ["Anthony Davidson", "GBR"], null, "rest"]
    ]
  };
  // How a finished league lets the player on. promote: places that go on; field: cars on the grid; from: where the promoted come from.
  // open: the season can be run again by choice (win or lose); otherwise finishing pushes onward or forces a replay.
  var GATES = {
    "Beginner":     { promote: 5, field: 8 },
    "National":     { promote: 6, field: 10 },
    "Professional": { promote: 8, field: 14 },
    "Expert":       { promote: 7, field: 16 },
    "Endurance":    { promote: 6, field: 20 },
    "Elite":        { promote: 4, field: 20 },
    "Formula S":    { promote: 6, field: 20, open: true, jump: "Formula 1" },
    "Formula X":    { promote: 5, field: 20, open: true },
    "Formula 1":    { promote: 5, field: 20, open: true },
    "Endurance Seasonals": { promote: 10, field: 20, open: true, jump: "Formula X" },
    "Elite Seasonals":     { promote: 10, field: 20, open: true, jump: "Formula 1" }
  };
  // How many of the previous league's finishers a league takes in (the promoted placeholders in its grid).
  var TAKES = { "National": 5, "Professional": 6, "Expert": 8, "Endurance": 7, "Formula S": 7, "Elite": 6, "Formula X": 6 };
  var hash = (root.GT7Util || require('./util.js')).hash;
  var key = (root.GT7Util || require('./util.js')).fold;

  // Formula S and X: promoted drivers go into the open seats first, then the rest is resolved (a sub whose seat is taken drops out).
  // finishers: promoted drivers in finishing order [{name, nat, from}] (index 0 is the champion, or the player when the player is the champion
  // and picks). pick: the team the player chose for their seat ('' for the default). woman: Iron Dames' seat is open only to a woman.
  // Returns { rows: [{name, nat, team, from}], seats: [{team, slot2}] } in grid order (first drivers, then second seats).
  function seatGrid(league, finishers, me, pick, woman){
    var seats = SEATS[league]; if(!seats) return null;
    var open = seats.filter(function(s){ return s[3] !== 'fixed' || woman; });
    var order = finishers.slice();
    var meRow = order.filter(function(f){ return key(f.name) === key(me); })[0];
    var taken = {}, fill = {};
    function put(team, f){ if(f && !taken[key(f.name)] && !fill[team]){ fill[team] = f; taken[key(f.name)] = 1; return true; } return false; }
    // the player takes the chosen team's seat; a champion who is not the player takes the default lead seat
    if(meRow){
      var want = pick && open.filter(function(s){ return s[0] === pick; })[0];
      if(want) put(want[0], meRow);
    }
    var lead = seats.filter(function(s){ return s[4]; })[0];
    // whoever is next in line takes the lead seat if it is free (the champion by default; the runner-up when the player moved elsewhere)
    order.forEach(function(f){ if(lead && !fill[lead[0]] && !taken[key(f.name)]) put(lead[0], f); });
    // the rest go to the lower teams in order, then any seat still open
    var rest = open.filter(function(s){ return s[3] === 'rest'; }), others = open.filter(function(s){ return s[3] !== 'rest'; });
    order.forEach(function(f){
      if(taken[key(f.name)]) return;
      var s = rest.filter(function(x){ return !fill[x[0]]; })[0] || others.filter(function(x){ return !fill[x[0]] && x[0] !== (lead && lead[0]); })[0];
      if(s) put(s[0], f);
    });
    var rows = [];
    seats.forEach(function(s){ rows.push({ name: s[1][0], nat: s[1][1], team: s[0], from: 'saved' }); });
    seats.forEach(function(s){
      var f = fill[s[0]];
      if(f) rows.push({ name: f.name, nat: f.nat || '', team: s[0], from: f.from || 'promoted' });
      else if(s[2]) rows.push({ name: s[2][0], nat: s[2][1], team: s[0], from: 'saved' });
    });
    return { rows: rows, seats: seats.map(function(s){ return { team: s[0], slot2: fill[s[0]] ? fill[s[0]].name : s[2] ? s[2][0] : '' }; }) };
  }

  // opts: { table [{name, promoted}], me, toLeague, leagues [names in order], archive [{name, nat, lg, yr}], yr, seed, natOf(name) }
  // Returns { rows [{name, nat, from}], archive (what is left), returned [names] }.
  function build(o){
    var seen = {}, rows = [], returned = [], info = [], rest = [], to = o.leagues.indexOf(o.toLeague), dropped = [];
    var field = (GATES[o.toLeague] || {}).field || 0, pre = PRE[o.toLeague] || [], fixed = {};
    pre.forEach(function(p){ fixed[key(p[0])] = 1; });
    function add(name, nat, from){ var k = key(name); if(!name || seen[k]) return false; seen[k] = 1; rows.push({ name: name, nat: nat || '', from: from }); return true; }
    // the league takes only as many promoted finishers as its grid has seats for: the least-fit (the lowest placed) are peeled off first, and
    // when that is the player they get no drive in the higher league (their name is in `dropped`, and the grid is built without them)
    var promoted = (o.table || []).filter(function(t){ return t.promoted; }), take = TAKES[o.toLeague];
    var room = field ? Math.max(0, field - pre.length) : promoted.length, cap = Math.min(promoted.length, take != null ? take : promoted.length, room);
    var kept = promoted.slice(0, cap), meKept = kept.some(function(t){ return key(t.name) === key(o.me); });
    if(meKept || !promoted.some(function(t){ return key(t.name) === key(o.me); })) add(o.me, '', 'player');
    promoted.forEach(function(t, i){
      if(i < cap){ if(key(t.name) !== key(o.me)) add(t.name, o.natOf ? o.natOf(t.name) : '', 'promoted'); } else dropped.push(t.name);
    });
    (o.archive || []).forEach(function(e){
      var li = o.leagues.indexOf(e.lg), back = returned.length < 3 && !seen[key(e.name)] && !fixed[key(e.name)] && to > li && o.yr - e.yr >= 2 &&
        rows.length + pre.length < (field || 99) && hash(o.seed + '|' + e.name + '|' + o.yr) % 100 < 25;
      if(back){ add(e.name, e.nat, 'returned'); returned.push(e.name); info.push({ name: e.name, lg: e.lg, yr: e.yr }); } else rest.push(e);
    });
    pre.forEach(function(p){ add(p[0], p[1], 'saved'); });
    return { rows: rows, archive: rest, returned: returned, info: info, dropped: dropped };
  }
  // Fold a finished season's non-promoted drivers into the archive (once per driver; a returning driver is replaced).
  function archiveAdd(archive, table, me, lg, yr, natOf){
    var out = (archive || []).slice();
    (table || []).forEach(function(t){
      if(t.promoted || key(t.name) === key(me)) return;
      out = out.filter(function(e){ return key(e.name) !== key(t.name); });
      out.push({ name: t.name, nat: natOf ? natOf(t.name) : '', lg: lg, yr: yr });
    });
    return out;
  }
  // The teams of a league, best first: a team-seat league lists them in SEATS; a league whose series name their own drivers lists the teams of its
  // first series' grid, in grid order. [] for a league with neither (its seats are not by team). `leagues` is GT7Data.leagues.
  function teamsOf(league, leagues){
    if(SEATS[league]) return SEATS[league].map(function(s){ return s[0]; });
    var l = (leagues || []).filter(function(x){ return x.name === league; })[0], first = l && l.series && l.series[0], out = [];
    ((first && first.grid) || []).forEach(function(g){ if(g.team && out.indexOf(g.team) < 0) out.push(g.team); });
    return out.length > 1 ? out : [];   // one "team" (Elite Seasonals' Super Formula Shootout) is a field, not seats
  }
  var api = { PRE: PRE, SEATS: SEATS, GATES: GATES, TAKES: TAKES, build: build, archiveAdd: archiveAdd, seatGrid: seatGrid, teamsOf: teamsOf };
  root.GT7Carry = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);

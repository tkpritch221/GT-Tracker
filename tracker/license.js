/* license.js
 * License careers: each license championship (GT7Data.licenses) is run as a one-series "league" by the
 * existing career engine. This file holds the pure rules around that: which championships a player's country
 * can enter, the 20-car team grid, and the team offers that reputation unlocks. No storage, no DOM.
 *
 *   region      from the player's country code; a region with no championship at a tier falls back to its second region
 *   team rank   position of the team's first appearance in the championship's grid (first listed = best)
 *   team offer  a team reaches out when reputation >= REP_TOP x (1 - rank / (teams - 1)); the bottom team always does
 * Requires: gt-data.js, util.js.
 */
(function(root){
  var PREFIX = 'LIC:', REP_TOP = 45;
  function D(){ return root.GT7Data || (typeof window !== 'undefined' && window.GT7Data); }
  function L(){ return D().licenses; }

  var AM = 'USA CAN MEX BRA ARG CHL COL PER VEN URY'.split(' ');
  var AP = 'KOR CHN HKG TWN SGP THA IDN PHL MYS IND AUS NZL VNM'.split(' ');
  // [primary, fallback] regions for a country code
  function regionsFor(nat){
    nat = String(nat || '').toUpperCase();
    if(nat === 'JPN') return ['JP', 'AP'];
    if(AM.indexOf(nat) >= 0) return ['AM', 'EU'];
    if(AP.indexOf(nat) >= 0) return ['AP', 'JP'];
    return ['EU', 'AM'];
  }

  function champ(id){ return L().championships.filter(function(c){ return c.id === id; })[0] || null; }
  function tier(id){ return L().tiers.filter(function(t){ return t.id === id; })[0] || null; }
  function playable(c){ return !!(c && c.races && c.races.length && !c.needsSource); }
  function inTier(tierId){ return L().championships.filter(function(c){ return c.tier === tierId && playable(c); }); }

  // Championships of a tier the player's country can enter.
  function optionsFor(tierId, nat){
    var all = inTier(tierId), regs = regionsFor(nat), out;
    if(all.length && all.every(function(c){ return !c.region; })) return all;
    for(var i = 0; i < regs.length; i++){
      out = all.filter(function(c){ return !c.region || c.region === regs[i]; });
      if(out.length) return out;
    }
    return all.slice(0, 1);
  }

  // The country code a circuit sits in (the circuit table names countries in full), so a race in the player's own country can be found.
  var CIRCUIT_NAT = { USA: 'USA', 'United Kingdom': 'GBR', France: 'FRA', Italy: 'ITA', Japan: 'JPN', Spain: 'ESP', Switzerland: 'CHE', Croatia: 'HRV', Brazil: 'BRA',
    Canada: 'CAN', Australia: 'AUS', Germany: 'DEU', Austria: 'AUT', Belgium: 'BEL' };
  function homeOf(track){
    var cs = (D().circuits || []).filter(function(x){ return x.track === track || x.layout === track; })[0];
    return cs ? CIRCUIT_NAT[cs.country] || '' : '';
  }

  // The cars a championship takes, as the same fit rule a league series carries (fit.js), so the pop-up and the Home hop-in list work one way for every kind of season.
  // A fixed-car licence names its car as the sheet words it ("Stock Gr.4", "Porsche 911 GT3 RS '22", "F3-Spec Super Formula SF23"): a group or a model, resolved against the
  // car list. A Historic grid takes the cars its own rows drive. Null when nothing can be said (the kart is not in a list of road cars, say).
  var CAR_RULES = [
    { re: /^Stock Gr\.4$/, rule: [{ f: 'grp', 'in': ['Gr.4'] }] },
    { re: /^F3-Spec Super Formula/, rule: [{ f: 'name', re: '^SF19 Super Formula' }] },   // Formula 3 runs the SF19 pair, never the SF23 (the sheet's wording says SF23; the licence document says SF19)
    { re: /Super Formula SF23/, rule: [{ f: 'name', re: '^SF23 Super Formula' }] },
    { re: /Racing Kart$/, rule: [{ f: 'name', is: ['Racing Kart 125 Shifter'] }] },
    { re: /^Porsche 911 GT3 RS \(992\) '22$/, rule: [{ f: 'name', is: ["911 GT3 RS (992) '22"] }] },
    { re: /^Porsche 911 GT3 RS '22$/, rule: [{ f: 'name', is: ["911 GT3 RS (992) '22"] }] },
    { re: /^Renault Clio '16$/, rule: [{ f: 'name', is: ["Clio R.S. 220 Trophy '16"] }] },
    { re: /^Toyota Yaris '20$/, rule: [{ f: 'name', re: '^GR Yaris RZ .*\'20$' }] },
    { re: /^Mazda Roadster '22$/, rule: [{ f: 'name', is: ["Roadster NR-A (ND) '22"] }] },
    { re: /^Red Bull X2014 Junior$/, rule: [{ f: 'name', is: ['Red Bull X2014 Junior'] }] }
  ];
  function carRule(c){
    var i, cars = [];
    if(c.car){ for(i = 0; i < CAR_RULES.length; i++) if(CAR_RULES[i].re.test(c.car)) return CAR_RULES[i].rule; return null; }
    (c.grid || []).forEach(function(g){ if(g.car && cars.indexOf(g.car) < 0) cars.push(g.car); });
    return cars.length ? [{ f: 'name', is: cars }] : null;
  }

  // The car a championship lends with no pick needed: the one car its fit rule allows, else ''. (A class such as Gr.4 or the Super Formula pair asks the player to pick.)
  function lentCar(c){
    var rule = carRule(c), cars = (D().cars || []).filter(function(x){ return rule && rule.every(function(t){ return t.is ? t.is.indexOf(x[t.f]) >= 0 : t.re ? new RegExp(t.re).test(x[t.f]) : t['in'] ? t['in'].indexOf(x[t.f]) >= 0 : true; }); });
    return cars.length === 1 ? cars[0].name : '';
  }
  // The career engine's view of a championship: one league with one series.
  function pseudoLeague(id, seed, nat){
    nat = String(nat || '').toUpperCase();
    var c = champ(id); if(!c) return null;
    var races = c.races;
    if(c.pick && c.pick < races.length){   // "pick N of M": N races chosen from the list, stable per career, favouring the player's own country, then their region
      var home = races.filter(function(r){ return nat && homeOf(r.track) === nat; }), reg = races.filter(function(r){ return nat && r.region === regionsFor(nat)[0]; }),
        any = races.filter(function(r){ return !r.region; }), pool = home.length ? home : reg.length ? reg : any.length ? any : races;
      races = pool.map(function(r){ return { r: r, h: hash(seed + '|' + races.indexOf(r)) }; }).sort(function(a, b){ return a.h - b.h; }).slice(0, c.pick).map(function(x){ return x.r; });
      if(races.length < c.pick) races = pool.concat(c.races.filter(function(r){ return pool.indexOf(r) < 0; })).slice(0, c.pick);
    }
    var hist = !!(tier(c.tier) || {}).open;   // a Historic championship runs with the league rules; only a license is a test
    return { name: PREFIX + id, title: c.name, license: !hist, historic: hist, champ: id, tier: c.tier,
      series: [{ code: id, name: c.name, restriction: c.car ? 'Car: ' + c.car : (c.rules && c.rules.restriction) || '', pp: (c.rules && c.rules.pp) || null, note: c.startNote || '', payout: null,
        tire: (c.rules && c.rules.tire) || undefined, tireMax: (c.rules && c.rules.tireMax) || undefined, conditions: (c.rules && c.rules.conditions) || undefined, detail: (c.rules && c.rules.detail) || undefined,
        rule: carRule(c) || undefined, setup: c.setup || undefined, classes: c.classes || null, perCircuit: c.perCircuit || 1, single: c.single || null, lens: c.lens || 0, defLen: c.defLen || 0,
        races: races.map(function(r){ return { track: r.track, laps: r.laps, minutes: r.minutes || c.minutes || null, tod: r.tod, wx: 'Random', rd: r.rd, leg: r.leg, alt: r.alt || null, altKey: r.altKey || null }; }) }] };
  }

  // Cr: what the tier's license bonus is worth, and what a race winner takes (a twentieth of it).
  function bonusCr(tierId){ var t = tier(tierId); return t ? Math.round(t.bonus * D().payoutScalar / 100) * 100 : 0; }
  function raceWinCr(tierId){ return Math.round(bonusCr(tierId) / 20 / 100) * 100; }

  // ── Grid and teams ───────────────────────────────────────────────────────
  var hash = (root.GT7Util || require('./util.js')).hash;
  function teamsOf(c){
    var out = [];
    (c.grid || []).forEach(function(g){ if(out.indexOf(g.team) < 0) out.push(g.team); });
    return out;
  }
  function minRep(rank, n){ return n > 1 ? Math.round(REP_TOP * (1 - rank / (n - 1))) : 0; }
  function eligibleTeams(c, rep){
    var teams = teamsOf(c), n = teams.length;
    return teams.map(function(t, i){ return { team: t, champ: c.id, rank: i, need: minRep(i, n) }; })
      .filter(function(o){ return rep >= o.need; });
  }
  // The seat that is always open to a new entrant: the lowest-ranked team of the player's own championship.
  function openEntry(tierId, nat){
    var c = optionsFor(tierId, nat)[0]; if(!c) return null;
    var teams = teamsOf(c);
    return { champ: c.id, team: teams.length ? teams[teams.length - 1] : '' };
  }
  // Offers for a new license career: up to 3 from the player's own championships, plus 1 (2 once reputation is 35+)
  // from other regions' championships of the same tier. Best teams first. Same inputs, same offers.
  function offersFor(tierId, nat, rep, seed){
    var local = optionsFor(tierId, nat), others = inTier(tierId).filter(function(c){ return local.indexOf(c) < 0; });
    function take(pool, k, salt){
      return pool.map(function(o){ return { o: o, h: hash(seed + '|' + salt + '|' + o.champ + '|' + o.team) }; })
        .sort(function(a, b){ return a.h - b.h; }).slice(0, k).map(function(x){ return x.o; });
    }
    var lp = [], op = [];
    local.forEach(function(c){ lp = lp.concat(eligibleTeams(c, rep)); });
    others.forEach(function(c){ op = op.concat(eligibleTeams(c, rep)); });
    var out = take(lp, 3, 'l').map(function(o){ return Object.assign({ home: true }, o); })
      .concat(take(op, rep >= 35 ? 2 : 1, 'o').map(function(o){ return Object.assign({ home: false }, o); }));
    return out.sort(function(a, b){ return a.rank / (teamsOf(champ(a.champ)).length || 1) - b.rank / (teamsOf(champ(b.champ)).length || 1); });
  }

  // The fixed field of a championship, ready to become a roster. Sheet-named drivers keep their seats; a sheet seat with no driver is empty and only fills if the player takes it. A championship with no sheet grid has
  // seats called "Game-generated A", "B" and so on, as the game does not name them (letters, because the roster keys names without digits). The player takes an unnamed seat in the chosen
  // team (else the team's last seat, the sheet's "your team" seat, or the sheet's starting slot when there is no grid). A fixed field (Historic) names the
  // grid row the player takes (seat), and each row can carry its own car.
  // Returns [{ name, team, nat, car, isMe }] in grid order.
  // ── Staying together ─────────────────────────────────────────────────────
  // Teams that already field entries in more than one championship are never bumped to make room.
  function multiEntry(){
    var seen = {}, out = {};
    L().championships.forEach(function(c){ teamsOf(c).forEach(function(t){ if(seen[t] && seen[t] !== c.id) out[t] = 1; seen[t] = seen[t] || c.id; }); });
    return out;
  }
  // After a pass, a team may ask the driver to move up with it. Odds: title 25%, top 3 15%, any other pass 5%, scaled by
  // reputation (x0.6 at 0 up to x1.4 at 100). Returns null, or { team, tier, champ } for the next tier(s) this license opens.
  function continuity(tierId, team, place, title, rep, nat, seed){
    if(!team) return null;
    var base = title ? 0.25 : place <= 3 ? 0.15 : 0.05, p = Math.min(0.4, base * (0.6 + 0.8 * Math.max(0, Math.min(100, rep)) / 100));
    if(hash(seed + '|stay|' + tierId + '|' + place) % 1000 >= p * 1000) return null;
    var next = L().tiers.filter(function(t){ return t.needs.indexOf(tierId) >= 0; });
    var out = next.map(function(t){ var o = optionsFor(t.id, nat)[0]; return o ? { team: team, tier: t.id, champ: o.id } : null; }).filter(Boolean);
    return out.length ? out : null;
  }
  // The guest team takes the place of the lowest-ranked team in the grid (seats and drivers stay, the team name changes).
  function withGuest(c, guest){
    var grid = (c.grid || []).map(function(g){ return Object.assign({}, g); });
    if(!grid.length || !guest || grid.some(function(g){ return g.team === guest; })) return grid;
    var multi = multiEntry(), teams = teamsOf(c), out = null;
    for(var i = teams.length - 1; i >= 0 && !out; i--) if(!multi[teams[i]]) out = teams[i];
    if(out) grid.forEach(function(g){ if(g.team === out) g.team = guest; });
    return grid;
  }

  // The game's name field holds 16 characters: a longer "F. Lastname" is written without its space ("D.Tjiptobiantoro"),
  // and if that still does not fit, as the surname alone.
  function asShown(name){
    if(!name || name.length <= 16) return name;
    var tight = name.replace(' ', '');
    return tight.length <= 16 ? tight : name.replace(/^\S+\s+/, '');
  }
  // The grid row a named driver sits in (null for the player, who took a seat, or a championship with no grid).
  function rowOf(id, name){
    var c = champ(id); return c && c.grid && c.grid.filter(function(g){ return asShown(g.name) === name || !!(g.first && g.last && g.first + ' ' + g.last === name); })[0] || null;
  }
  // A championship whose sheet leaves the player's own team to be named (a seat marked "your team"): that team's placeholder name, else ''.
  function ownTeam(id){
    var c = champ(id), g = c && c.grid ? c.grid.filter(function(x){ return x.seat; })[0] : null;
    return g ? g.team : '';
  }
  // The name given to a seat the game does not name; a scan replaces it with the name read.
  var PLACEHOLDER = 'Game-generated', PLACEHOLDER_RE = new RegExp('^' + PLACEHOLDER + ' [A-Z]$');
  function isPlaceholder(name){ return PLACEHOLDER_RE.test(name || ''); }
  function buildField(champId, me, myTeam, seed, guest, seat){
    var c = champ(champId); if(!c) return [];
    if(guest && seat == null && c.grid && c.grid.length) c = Object.assign({}, c, { grid: withGuest(c, guest) });
    var n = (c.start && c.start.of) || 20;
    var grid = c.grid && c.grid.length ? c.grid : Array.apply(null, Array(n)).map(function(){ return {}; });
    var mine = seat == null ? -1 : seat, i;
    if(mine < 0 && myTeam) for(i = 0; i < grid.length; i++) if(grid[i].team === myTeam && (mine < 0 || !grid[i].name || grid[mine].name)) mine = i;
    if(mine < 0) for(i = 0; i < grid.length; i++) if(grid[i].seat) mine = i;
    if(mine < 0) mine = c.grid ? grid.length - 1 : Math.max(0, Math.min(n, (c.start && c.start.pos) || n) - 1);
    return grid.map(function(g, k){
      var name = asShown(g.name), nat = g.nat || '';
      if(k === mine){ return { name: me, team: g.team || me, nat: '', car: g.car || c.car || '', isMe: true }; }
      if(!name){
        if(c.grid && c.grid.length) return null;   // a sheet seat with no driver is empty unless the player takes it
        name = PLACEHOLDER + ' ' + String.fromCharCode(65 + k % 26);
      }
      return { name: name, team: g.team || name, nat: nat, car: g.car || c.car || '', isMe: false };
    }).filter(Boolean);
  }

  var api = { lentCar: lentCar, PREFIX: PREFIX, regionsFor: regionsFor, champ: champ, tier: tier, inTier: inTier, optionsFor: optionsFor, openEntry: openEntry,
    pseudoLeague: pseudoLeague, bonusCr: bonusCr, raceWinCr: raceWinCr,
    hash: hash, teamsOf: teamsOf, minRep: minRep, offersFor: offersFor, buildField: buildField, isPlaceholder: isPlaceholder, ownTeam: ownTeam, rowOf: rowOf, asShown: asShown, continuity: continuity, withGuest: withGuest, multiEntry: multiEntry };
  root.GT7License = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);

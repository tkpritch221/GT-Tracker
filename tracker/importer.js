/* importer.js
 * Brings a progress file ("gt7-import", version 1) into the new storage as one fresh career. Pure apart from commit,
 * which writes through Store. Three steps: parse (checks the file, reports problems with their path, e.g. garage[1].car),
 * preview (plain-language summary, writes nothing), and commit (one new career, saved once).
 *
 * File shape: { format:'gt7-import', version:1, bank:{opening}, garage:[{car, price, upgrades, damageIncidents, seriesEntered, prize?}],
 *   licenses:['T4C'] ("licences" is read too), progress:{league, completedSeries:[codes], landing?:code}, rivals:['Name (USA)'], standings:[{name:'Full Name (USA)', points}], reputation, player?:{name, nationality} }
 * standings is each driver's points from before the app tracked results; they count in the season standings with the points raced since.
 * No transaction history: the opening balance is the money the player has now, so damage and tire costs already paid are
 * recorded as counts on the cars (incidents, series_entered_count) and carry no ledger rows (SCHEMA.md 7.1).
 * Requires: schema.js (hashId), scrape-core.js (name keys), store.js (only for commit).
 */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory(require('./schema.js'), require('./scrape-core.js'), require('./util.js'));
  else root.GT7Importer = factory(root.GT7Schema, root.GT7Core, root.GT7Util);
})(typeof self !== 'undefined' ? self : this, function(S, Core, U){
  var FORMAT = 'gt7-import', VERSION = 1, hashId = S.hashId, norm = U.fold, money = U.money;

  function isCr(v){ return typeof v === 'number' && isFinite(v) && v >= 0 && Math.floor(v) === v; }
  function plural(n, one, many){ return n + ' ' + (n === 1 ? one : many); }

  function carLookup(ref){
    var exact = {}, loose = {};
    (ref.cars || []).forEach(function(c){ exact[c.name] = c; if(!loose[norm(c.name)]) loose[norm(c.name)] = c; });
    // a name from before the car list was renamed (the owner's progress file) still finds its car
    var old = {}; Object.keys(ref.carAliases || {}).forEach(function(k){ old[norm(k)] = exact[ref.carAliases[k]] || null; });
    return function(name){ return exact[name] || loose[norm(name)] || old[norm(name)] || null; };
  }

  // ── Parse ────────────────────────────────────────────────────────────────
  // Returns { errors, warnings, plan }. plan is null when there are errors.
  function parse(obj, ref){
    var errors = [], warnings = [], find = carLookup(ref), plan, p;
    function bad(path, msg){ errors.push(path + ': ' + msg); }
    if(!obj || typeof obj !== 'object' || Array.isArray(obj)) return { errors: ['file: this is not a progress file'], warnings: warnings, plan: null };
    if(obj.format !== FORMAT) bad('format', 'expected "' + FORMAT + '"');
    if(obj.version !== VERSION) bad('version', 'this app reads version ' + VERSION + ' only');
    if(!obj.bank || !isCr(obj.bank.opening)) bad('bank.opening', 'needs a whole number of credits, zero or more');
    if(!Array.isArray(obj.garage)) bad('garage', 'needs a list of cars');
    // the file key was "licences" for the first progress files; both spellings are read
    if(obj.licenses == null && obj.licences != null) obj.licenses = obj.licences;
    if(obj.licenses != null && !Array.isArray(obj.licenses)) bad('licenses', 'needs a list');
    if(obj.rivals != null && !Array.isArray(obj.rivals)) bad('rivals', 'needs a list of names');
    if(obj.standings != null && !Array.isArray(obj.standings)) bad('standings', 'needs a list of drivers and their points');
    if(!obj.progress || typeof obj.progress !== 'object') bad('progress', 'needs a league and the series finished');
    if(obj.medals != null && !['gold', 'silver', 'bronze'].every(function(k){ return obj.medals[k] == null || isCr(obj.medals[k]); })) bad('medals', 'needs whole numbers for gold, silver and bronze');
    if(obj.reputation != null && !(typeof obj.reputation === 'number' && obj.reputation >= 0 && obj.reputation <= 100)) bad('reputation', 'needs a number from 0 to 100');
    if(errors.length) return { errors: errors, warnings: warnings, plan: null };

    plan = { import_id: hashId(FORMAT, VERSION, JSON.stringify(obj)), opening: obj.bank.opening, garage: [], licenses: [], rivals: [], standings: [],
      reputation: obj.reputation == null ? 0 : obj.reputation, medals: { gold: (obj.medals || {}).gold || 0, silver: (obj.medals || {}).silver || 0, bronze: (obj.medals || {}).bronze || 0 }, player: { name: '', nationality: null }, progress: null };
    if(obj.player){
      if(typeof obj.player.name !== 'string') bad('player.name', 'needs a name');
      else plan.player = { name: obj.player.name, nationality: obj.player.nationality || null };
    }
    var seen = {};
    obj.garage.forEach(function(g, i){
      var at = 'garage[' + i + ']', hit, tire, price;
      if(!g || typeof g.car !== 'string' || !g.car){ bad(at + '.car', 'needs a car name'); return; }
      ['price', 'upgrades', 'damageIncidents', 'seriesEntered'].forEach(function(f){
        if(g[f] != null && !isCr(g[f])) bad(at + '.' + f, 'needs a whole number, zero or more');
      });
      hit = find(g.car);
      if(!hit) warnings.push('"' + g.car + '" is not in the car list. It will be kept by name, with no tire cost worked out.');
      if(seen[norm(g.car)]) warnings.push('"' + g.car + '" appears twice in the garage.');
      seen[norm(g.car)] = true;
      price = g.price != null ? g.price : hit ? hit.price : null;
      if(price == null) warnings.push('"' + g.car + '" has no price, so its damage cost is counted as zero.');
      tire = hit ? hit.tire : null;
      plan.garage.push({ car: g.car, car_id: hit ? hit.id : null, name: hit ? hit.name : g.car, price: price, upgrades: g.upgrades || 0,
        incidents: g.damageIncidents || 0, series: g.seriesEntered || 0, tire: tire, prize: !!g.prize });
    });
    (obj.licenses || []).forEach(function(t, i){
      if(!((ref.licenses || {}).tiers || []).some(function(x){ return x.id === t; })) bad('licenses[' + i + ']', '"' + t + '" is not a license level');
      else if(plan.licenses.indexOf(t) < 0) plan.licenses.push(t);
    });
    (obj.rivals || []).forEach(function(r, i){
      var m = typeof r === 'string' && /^\s*(.+?)\s*(?:\(([A-Za-z]{2,3})\))?\s*$/.exec(r);
      if(!m) { bad('rivals[' + i + ']', 'needs a name'); return; }
      plan.rivals.push({ name: m[1], nationality: m[2] ? m[2].toUpperCase() : null });
    });
    var scored = {};
    (obj.standings || []).forEach(function(r, i){
      var at = 'standings[' + i + ']', m = r && typeof r.name === 'string' && /^\s*(.+?)\s*(?:\(([A-Za-z]{2,3})\))?\s*$/.exec(r.name), name = m && m[1];
      if(!m){ bad(at + '.name', 'needs a name'); return; }
      if(!isCr(r.points)){ bad(at + '.points', 'needs a whole number, zero or more'); return; }
      if(scored[norm(name)]) warnings.push('"' + name + '" appears twice in the standings. The first one was used.');
      else { scored[norm(name)] = true; plan.standings.push({ name: name, nationality: m[2] ? m[2].toUpperCase() : (r.nationality || null), points: r.points }); }
    });
    p = obj.progress;
    var lg = (ref.leagues || []).filter(function(l){ return l.name === p.league; })[0];
    if(!lg) bad('progress.league', '"' + p.league + '" is not a league');
    else {
      var codes = lg.series.map(function(s){ return s.code; }), done = [], k;
      (p.completedSeries || []).forEach(function(c, i){
        if(codes.indexOf(c) < 0) warnings.push('Series "' + c + '" is not in the ' + lg.name + ' league, so it was ignored.');
        else if(done.indexOf(c) < 0) done.push(c);
      });
      if(p.landing != null && codes.indexOf(p.landing) < 0) bad('progress.landing', '"' + p.landing + '" is not a series in ' + lg.name);
      else {
        k = p.landing != null ? codes.indexOf(p.landing) : codes.findIndex(function(c){ return done.indexOf(c) < 0; });
        if(k < 0) warnings.push('Every ' + lg.name + ' series is marked finished, so the league is shown as its last series.');
        var passed = codes.slice(0, k < 0 ? codes.length : k).filter(function(c){ return done.indexOf(c) < 0; });
        passed.forEach(function(c){ warnings.push('"' + lg.series[codes.indexOf(c)].name + '" comes before your starting point but is not marked finished. It is treated as passed over.'); });
        plan.progress = { league: lg.name, completed: done, landing: k < 0 ? codes.length - 1 : k, passed: passed };
      }
    }
    if(errors.length) return { errors: errors, warnings: warnings, plan: null };
    return { errors: errors, warnings: warnings, plan: plan };
  }

  // The money already inside the opening balance.
  function figures(plan){
    var f = { cars: plan.garage.length, price: 0, upgrades: 0, damage: 0, tires: 0, incidents: 0, entries: 0 };
    plan.garage.forEach(function(g){
      f.price += g.prize ? 0 : g.price || 0; f.upgrades += g.upgrades;
      f.incidents += g.incidents; f.entries += g.series;
      if(g.price != null) f.damage += S.damageCost(g.price, 'minor', g.incidents);
      f.tires += S.seriesEntryCost(g.tire, g.series) || 0;
    });
    f.spent = f.price + f.upgrades + f.damage + f.tires;
    return f;
  }

  // ── Preview ──────────────────────────────────────────────────────────────
  function preview(plan, ref, warnings){
    var f = figures(plan), lg = (ref.leagues || []).filter(function(l){ return l.name === plan.progress.league; })[0], lines = [], where;
    where = lg.series[plan.progress.landing];
    lines.push('Starting balance: ' + money(plan.opening));
    lines.push('Garage: ' + plural(f.cars, 'car', 'cars') + ', bought for ' + money(f.price) + ' with ' + money(f.upgrades) + ' of upgrades. ' +
      'Damage (' + plural(f.incidents, 'incident', 'incidents') + ', ' + money(f.damage) + ') and tires (' + plural(f.entries, 'series entry', 'series entries') + ', ' + money(f.tires) +
      ') are counted on the cars. They are already paid for in the starting balance.');
    plan.garage.forEach(function(g){ lines.push('  ' + g.name + (g.car_id == null ? ' (not in the car list)' : '')); });
    lines.push('Licenses: ' + (plan.licenses.length ? plan.licenses.join(', ') : 'none'));
    lines.push('League: ' + plan.progress.league + '. You start at series ' + (plan.progress.landing + 1) + ' of ' + lg.series.length + ', ' + where.name + ', round 1.');
    lines.push('Already finished: ' + plural(plan.progress.completed.length, 'series', 'series') + ' in this league' + (plan.progress.passed.length ? ', plus ' + plan.progress.passed.length + ' passed over' : '') + '. Earlier leagues are marked done.');
    lines.push('Rivals: ' + plan.rivals.length);
    if(plan.standings.length) lines.push('Standings: starting points for ' + plural(plan.standings.length, 'driver', 'drivers') + ', led by ' +
      plan.standings.reduce(function(a, b){ return b.points > a.points ? b : a; }).name + '. They count with the points you race from here.');
    lines.push('Reputation: ' + plan.reputation);
    if(plan.medals.gold + plan.medals.silver + plan.medals.bronze) lines.push('Podiums so far: ' + plan.medals.gold + ' wins, ' + plan.medals.silver + ' seconds, ' + plan.medals.bronze + ' thirds');
    (warnings || []).forEach(function(w){ lines.push('Heads up: ' + w); });
    return { lines: lines, text: lines.join('\n'), figures: f };
  }

  // ── Build ────────────────────────────────────────────────────────────────
  // The new career document. o: { now }
  function build(plan, ref, o){
    o = o || {};
    var now = o.now || Date.now(), cid = hashId('career', 'import', plan.import_id), lg = ref.leagues.filter(function(l){ return l.name === plan.progress.league; })[0];
    var career = S.make.career({ id: cid, name: o.name || 'Imported career', created_at: now, last_played_at: now, kind: 'integrale',
      player: { name: plan.player.name, nationality: plan.player.nationality } });
    career.imported = { import_id: plan.import_id, at: now };
    var doc = S.createDoc(career), pkey = Core.driverKey(plan.player.name), label = plan.progress.league + ' League', i;
    career.progress.leagues_done = ref.leagues.map(function(l){ return l.name; }).slice(0, ref.leagues.map(function(l){ return l.name; }).indexOf(lg.name));

    // Opening balance
    var open = S.make.ledgerEntry({ id: hashId(cid, 'opening'), career_id: cid, at: now, kind: 'opening_balance', amount_cr: plan.opening,
      label: 'Opening balance', source: 'import' });
    doc.ledger.push(open); career.opening = { ledger_entry_id: open.id };

    // Season and series
    var season = S.make.season({ id: hashId(cid, 'season', label), career_id: cid, ordinal: 0, label: label, kind: 'league', template_id: lg.name,
      state: 'active', points_table: (ref.points || []).slice(), created_at: now, last_played_at: now });
    season.run.medals = { gold: plan.medals.gold, silver: plan.medals.silver, bronze: plan.medals.bronze };   // podiums from before the app tracked results
    doc.seasons.push(season);
    lg.series.forEach(function(se, k){
      var status = plan.progress.completed.indexOf(se.code) >= 0 ? 'finished' : k < plan.progress.landing ? 'skipped' : 'upcoming';
      var row = S.make.series({ id: hashId(cid, season.id, 'series', se.code), season_id: season.id, ordinal: k, template_id: se.code,
        name: se.name, restriction: se.restriction || null, status: status });
      doc.series.push(row);
      // A finished or skipped series keeps its row but no rounds; the app counts a finished one's races as already done.
      if(status === 'finished' || status === 'skipped') return;
      se.races.forEach(function(r, j){
        doc.rounds.push(S.make.round({ id: hashId(cid, season.id, 'round', se.code, j), series_id: row.id, season_id: season.id, ordinal: doc.rounds.length + 1,
          track: r.track,
          laps: r.laps || null, minutes: r.minutes || null, tod: r.tod || null, forecast: r.wx || null, status: 'upcoming', source: 'import' }));
      });
    });
    career.progress.current_season_id = season.id;

    // Player and garage
    var player = U.setName(S.make.driver({ id: hashId(cid, 'driver', 'player'), career_id: cid, name_key: pkey, nationality: plan.player.nationality }), plan.player.name || '');
    if(plan.player.name){ doc.drivers.push(player); career.player_driver_id = player.id; }
    plan.garage.forEach(function(g, j){
      var own = S.make.carOwnership({ id: hashId(cid, 'car', j, g.car), career_id: cid, driver_id: plan.player.name ? player.id : null,
        car_id: g.car_id, car_label: g.car_id == null ? g.car : null, price_cr: g.price,
        acquired_via: g.prize ? 'prize' : 'import', acquired_season_id: season.id, status: 'owned' });
      doc.car_ownerships.push(own);
      for(i = 0; i < g.incidents; i++)
        doc.incidents.push(S.make.incident({ id: hashId(cid, 'incident', j, i), career_id: cid, car_ownership_id: own.id, at: now, severity: 'minor' }));
    });
    plan.licenses.forEach(function(t){
      doc.license_awards.push({ id: hashId(cid, 'award', t), career_id: cid, tier_id: t, championship_id: null, season_id: null, place: null, title: false, at: now });
    });
    // Everyone the file names becomes a driver. The standings put them on the season with the points they bring.
    var byKey = {};
    byKey[pkey] = player;
    function driverFor(name, nationality){
      var k = Core.driverKey(name), d = byKey[k];
      if(!d){
        d = byKey[k] = U.setName(S.make.driver({ id: hashId(cid, 'driver', k), career_id: cid, name_key: k, nationality: nationality }), name);
        doc.drivers.push(d);
      } else { if(!d.nationality && nationality) d.nationality = nationality; U.learnName(d, name); }
      return d;
    }
    plan.rivals.forEach(function(r){ driverFor(r.name, r.nationality); });
    plan.standings.forEach(function(r, slot){
      var d = driverFor(r.name, r.nationality), team = S.make.team({ id: hashId(cid, 'team', d.name_key), career_id: cid, name: d.name });
      doc.teams.push(team); season.teams.push({ team_id: team.id, tier: null, sponsor: null });
      doc.season_entries.push(S.make.seasonEntry({ id: hashId(cid, season.id, 'entry', d.id), season_id: season.id, driver_id: d.id, team_id: team.id,
        slot: slot, start_points: r.points }));   // points from before the app tracked results
    });
    doc.reputation.value = plan.reputation; doc.reputation.updated_at = now;
    doc.reputation_events.push({ id: hashId(cid, 'rep'), career_id: cid, at: now, delta: plan.reputation, why: 'Imported starting value', value_after: plan.reputation, season_id: null, round_id: null });
    return doc;
  }

  // ── Commit ──────────────────────────────────────────────────────
  function importedIds(store){
    var out = {};
    store.index().forEach(function(c){ var d = store.load(c.id); if(d.career.imported) out[d.career.imported.import_id] = c.id; });
    return out;
  }
  // Saves the plan as a new career and makes it the current one. The same file cannot be committed twice.
  function commit(store, plan, ref, o){
    var doc, err;
    if(importedIds(store)[plan.import_id]){ err = new Error('This file has already been imported.'); err.code = 'Duplicate'; throw err; }
    doc = build(plan, ref, o);
    store.save(doc.career.id, doc);
    store.setCurrent(doc.career.id);
    return doc.career.id;
  }
  return { FORMAT: FORMAT, VERSION: VERSION, parse: parse, preview: preview, build: build, commit: commit, };
});

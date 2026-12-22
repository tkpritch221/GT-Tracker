/* model.js
 * GT7Model: the app's one way to read and write career data. It speaks the career documents (SCHEMA.md) directly through Store;
 * there are no gt_* keys, no translator and no second copy of anything.
 *
 * Two layers in this file:
 *   orm      pure functions over a document: turn a season's rows into the roster/teams/calendar shape the screens draw from, and apply
 *            an edited roster/teams/calendar back onto the rows. This is the one place the in-memory season shape meets the tables.
 *   make(store) -> model   the storage-bound API: find a season by its label across the careers, read facts, and change them with
 *            one validated Store write per change.
 *
 * Season data shape (what the screens hold):
 *   { drivers: [{name, team, scores[], positions[], start?}], teams: [{name, tier, sponsor, teamClass?}], calendar: [{series, round, track,
 *     laps, minutes, tod, wx, auto?}] }      scores/positions are indexed by calendar position; `auto` marks a placeholder round
 * Rounds keep their identity when the calendar is edited (rows are matched by content, then by position), so a round's grid, weather
 * roll, goal and penalties stay attached when other rounds are added or removed. A roster seat is matched by name, so results follow a
 * driver when the roster is reordered. Round fields are addressed by calendar position.
 *
 * Plain <script> (window.GT7Model) or require()d by node tests. Requires schema.js and scrape-core.js (name keys).
 */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory(require('./schema.js'), require('./scrape-core.js'), require('./util.js'));
  else root.GT7Model = factory(root.GT7Schema, root.GT7Core, root.GT7Util);
})(typeof self !== 'undefined' ? self : this, function(S, Core, U){
  var CAL_FIELDS = ['laps', 'minutes', 'tod', 'x'];

  function find(list, id){ return id == null ? null : list.filter(function(x){ return x.id === id; })[0] || null; }
  function pos(n){ n = Number(n); return n > 0 ? n : 0; }
  function ids(list){ var o = {}; list.forEach(function(x){ o[x.id] = true; }); return o; }
  function worth(s, p){ return p ? s.points_table[p - 1] || 0 : 0; }

  // ── A season's rows, gathered once ───────────────────────────────────────
  function viewOf(doc, s){
    var entries = doc.season_entries.filter(function(e){ return e.season_id === s.id; }).sort(function(a, b){ return a.slot - b.slot; }),
      rounds = doc.rounds.filter(function(r){ return r.season_id === s.id; }).sort(function(a, b){ return a.ordinal - b.ordinal; }), res = {};
    doc.results.forEach(function(r){ (res[r.round_id] = res[r.round_id] || {})[r.entry_id] = r; });
    return { doc: doc, s: s, entries: entries, rounds: rounds, res: res };
  }
  function teamName(doc, id){ var t = find(doc.teams, id); return t ? t.name : ''; }
  function driverOf(v, e){ return find(v.doc.drivers, e.driver_id); }
  function cellOf(v, e, r){
    var row = v.res[r.id] && v.res[r.id][e.id], p = row ? pos(row.position) : 0;
    return { row: row, pos: p, score: !row ? 0 : row.points_override != null ? row.points_override : worth(v.s, p) };
  }

  // ── Rows -> the season shape ─────────────────────────────────────────────
  function calendarRow(v, r){
    var se = find(v.doc.series, r.series_id), row = { series: se && se.template_id || '', round: r.ordinal, track: r.track };
    CAL_FIELDS.forEach(function(f){ if(r[f] != null) row[f] = r[f]; });
    if(r.forecast != null) row.wx = r.forecast;
    if(r.source === 'auto') row.auto = true;
    return row;
  }
  function readSeason(doc, s){
    var v = viewOf(doc, s);
    return {
      drivers: v.entries.map(function(e){
        var cells = v.rounds.map(function(r){ return cellOf(v, e, r); }), d = driverOf(v, e),
          o = { name: d ? d.name : '', team: teamName(doc, e.team_id), scores: cells.map(function(c){ return c.score; }), positions: cells.map(function(c){ return c.pos; }) };
        if(e.start_points) o.start = e.start_points;
        if(d && d.real) o.real = true;
        return o;
      }),
      teams: s.teams.map(function(t){ var o = { name: teamName(doc, t.team_id), tier: t.tier || 5, sponsor: t.sponsor || '' }; if(t.team_class) o.teamClass = t.team_class; return o; }),
      calendar: v.rounds.map(function(r){ return calendarRow(v, r); })
    };
  }

  // ── The season shape -> rows ─────────────────────────────────────────────
  function teamNamed(doc, name){
    var key = U.fold(name), t = doc.teams.filter(function(x){ return U.fold(x.name) === key; })[0];
    if(!t){ t = S.make.team({ career_id: doc.career.id, name: name }); doc.teams.push(t); }
    return t;
  }
  function playerDriver(doc){
    var d = find(doc.drivers, doc.career.player_driver_id);
    if(!d){
      d = S.make.driver({ career_id: doc.career.id, name_key: Core.driverKey(doc.career.player.name), nationality: doc.career.player.nationality || null });
      U.setName(d, doc.career.player.name);
      doc.drivers.push(d); doc.career.player_driver_id = d.id;
    }
    return d;
  }
  // The driver for a roster name that no other seat of the season uses: the player's own row for the player's name, else a driver of
  // that name already in the pool, else a new one. extra: {real} from a roster row that knows the person is real (historic and license grids).
  function driverNamed(doc, name, used, extra){
    var key = Core.driverKey(name), pn = doc.career.player.name, d;
    if(pn && key === Core.driverKey(pn)) return playerDriver(doc);
    d = doc.drivers.filter(function(x){ return x.name_key === key && !used[x.id] && x.id !== doc.career.player_driver_id; })[0];
    if(!d){
      d = S.make.driver({ career_id: doc.career.id, name_key: key });
      U.setName(d, name);
      doc.drivers.push(d);
    } else U.learnName(d, name);
    if(extra && extra.real) d.real = true;
    return d;
  }

  // keepMoney: a round dropped only to forget it (Condense), not undone: its purse stays on the ledger, linked to nothing
  function dropRound(doc, r, keepMoney){
    doc.results = doc.results.filter(function(x){ return x.round_id !== r.id; });
    if(!keepMoney) doc.ledger = doc.ledger.filter(function(l){ return !(l.kind === 'race_payout' && l.round_id === r.id); });
    doc.ledger.concat(doc.incidents, doc.reputation_events, doc.messages).forEach(function(x){ if(x.round_id === r.id) x.round_id = null; });
    doc.rounds = doc.rounds.filter(function(x){ return x !== r; });
  }
  function dropEntries(doc, s, gone){
    var set = ids(gone);
    doc.results = doc.results.filter(function(x){ return !set[x.entry_id]; });
    doc.season_entries = doc.season_entries.filter(function(e){ return !set[e.id]; });
    doc.rounds.forEach(function(r){
      if(r.season_id !== s.id) return;
      r.grid = r.grid.filter(function(g){ return !set[g.entry_id]; }).map(function(g, j){ return { entry_id: g.entry_id, slot: j + 1 }; });
    });
  }

  // Calendar rows against rounds: unchanged rows keep their round; a row edited in place takes the round at its position; the rest
  // are added or removed.
  function applyCalendar(doc, s, cal){
    var old = doc.rounds.filter(function(r){ return r.season_id === s.id; }).sort(function(a, b){ return a.ordinal - b.ordinal; }), from = 0, hit = [], used = {};
    function sig(a){ return [a.series || '', a.track || '', a.laps || '', a.minutes || '', a.tod || '', a.wx || ''].join('\u0001'); }
    function roundSig(r){ var se = find(doc.series, r.series_id); return sig({ series: se && se.template_id, track: r.track, laps: r.laps, minutes: r.minutes, tod: r.tod, wx: r.forecast }); }
    cal.forEach(function(row, i){
      var k, sg = sig(row);
      for(k = from; k < old.length; k++) if(!used[old[k].id] && roundSig(old[k]) === sg){ hit[i] = old[k]; used[old[k].id] = true; from = k + 1; return; }
    });
    cal.forEach(function(row, i){ if(!hit[i] && old[i] && !used[old[i].id]){ hit[i] = old[i]; used[old[i].id] = true; } });
    old.forEach(function(r){ if(!used[r.id]) dropRound(doc, r); });
    cal.forEach(function(row, i){
      var code = row.series || '', se = doc.series.filter(function(x){ return x.season_id === s.id && (x.template_id || '') === code; })[0], r = hit[i];
      if(!se){
        se = S.make.series({ season_id: s.id, ordinal: doc.series.filter(function(x){ return x.season_id === s.id; }).length,
          template_id: code || null, name: code || s.label });
        doc.series.push(se);
      }
      if(!r){ r = S.make.round({ season_id: s.id }); doc.rounds.push(r); }
      r.series_id = se.id; r.ordinal = i + 1; r.track = row.track || '';
      CAL_FIELDS.forEach(function(f){ r[f] = row[f] || null; });
      r.forecast = row.wx || null;
      r.source = row.auto ? 'auto' : r.source === 'auto' ? 'manual' : r.source;
    });
  }

  // The roster against the entries: same slot and name, then same name; unmatched names add a driver and an entry, unmatched entries go.
  function applyRoster(doc, s, roster){
    var v = viewOf(doc, s), match = [], taken = {}, seen = {}, gone, used;
    roster.forEach(function(d){
      if(seen[Core.driverKey(d.name)]) throw new Error('season "' + s.label + '" lists the driver "' + d.name + '" twice');
      seen[Core.driverKey(d.name)] = true;
    });
    roster.forEach(function(d, i){
      var e = v.entries[i], x = e && driverOf(v, e);
      if(x && Core.driverKey(x.name) === Core.driverKey(d.name)){ match[i] = e; taken[e.id] = true; }
    });
    roster.forEach(function(d, i){
      if(match[i]) return;
      var e = v.entries.filter(function(y){ var x = driverOf(v, y); return !taken[y.id] && x && Core.driverKey(x.name) === Core.driverKey(d.name); })[0];
      if(e){ match[i] = e; taken[e.id] = true; }
    });
    gone = v.entries.filter(function(e){ return !taken[e.id]; });
    dropEntries(doc, s, gone);
    used = {};
    doc.season_entries.forEach(function(e){ if(e.season_id === s.id) used[e.driver_id] = true; });
    roster.forEach(function(d, i){
      var e = match[i], drv, team = d.team ? teamNamed(doc, d.team) : null;
      if(!e){
        drv = driverNamed(doc, d.name, used, d);
        used[drv.id] = true;
        e = S.make.seasonEntry({ season_id: s.id, driver_id: drv.id });
        doc.season_entries.push(e); match[i] = e;
      } else if(d.real){ drv = find(doc.drivers, e.driver_id); if(drv && drv.id !== doc.career.player_driver_id) drv.real = true; }
      e.slot = i; e.team_id = team ? team.id : null; e.start_points = d.start || 0;
    });
  }

  // One entry's result for a round: written when it carries a finish or points, else only updated where a row exists.
  function setCell(v, e, r, p, sc){
    var row = v.res[r.id] && v.res[r.id][e.id];
    if(!row){
      if(!p && !sc) return;
      row = S.make.result({ round_id: r.id, entry_id: e.id });
      v.doc.results.push(row); (v.res[r.id] = v.res[r.id] || {})[e.id] = row;
    }
    row.position = p || null; row.status = p ? 'finished' : 'dns';
    row.points_override = sc !== worth(v.s, p) ? sc : null;
  }

  // A round is done when any entry has a finish or points; every entry then has a result row, and an undone round has none.
  // The player's purse for a round is one ledger row, replaced each time the round is scored and gone when the round is undone.
  function settle(doc, s, payout){
    var v = viewOf(doc, s), any = false, me = v.entries.filter(function(e){ return e.driver_id === doc.career.player_driver_id; })[0];
    v.rounds.forEach(function(r){
      var rows = v.res[r.id] || {}, done = Object.keys(rows).some(function(id){ return U.finished(rows[id].position, rows[id].points_override); }), cr;
      var was = doc.ledger.filter(function(l){ return l.kind === 'race_payout' && l.round_id === r.id; })[0];   // a voided purse stays voided when the round is scored again
      doc.ledger = doc.ledger.filter(function(l){ return !(l.kind === 'race_payout' && l.round_id === r.id); });
      cr = done && me && rows[me.id] && payout ? payout(calendarRow(v, r), rows[me.id].position, v.entries.length) : 0;
      if(cr > 0) doc.ledger.push(S.make.ledgerEntry({ career_id: doc.career.id, kind: 'race_payout', amount_cr: cr, label: 'Race purse: P' + rows[me.id].position + ' at ' + (r.track || 'round ' + r.ordinal), season_id: s.id, round_id: r.id, source: 'auto', void: !!(was && was.void) }));
      if(done){
        r.status = 'done';
        v.entries.forEach(function(e){
          if(rows[e.id]) return;
          rows[e.id] = S.make.result({ round_id: r.id, entry_id: e.id, status: 'dns' });
          doc.results.push(rows[e.id]);
        });
      } else {
        if(r.status === 'done') r.status = 'upcoming';
        if(Object.keys(rows).length) doc.results = doc.results.filter(function(x){ return x.round_id !== r.id; });
      }
      any = any || done;
    });
    if(s.state !== 'over') s.state = any ? 'active' : 'setup';
  }

  // Teams listed on the season, in order, with this season's tier, sponsor and class.
  function applyTeams(doc, s, teams){
    s.teams = teams.map(function(t){
      return { team_id: teamNamed(doc, t.name).id, tier: t.tier != null ? t.tier : null, sponsor: t.sponsor || null, team_class: t.teamClass || null };
    });
  }

  // Everything a season owns goes with it. Money, cars and licenses earned stay with the career and lose only their link to the season.
  function dropSeason(doc, s, keepMoney){
    var sid = s.id;
    doc.rounds.filter(function(r){ return r.season_id === sid; }).forEach(function(r){ dropRound(doc, r, keepMoney); });
    doc.season_entries = doc.season_entries.filter(function(e){ return e.season_id !== sid; });
    doc.series = doc.series.filter(function(x){ return x.season_id !== sid; });
    ['messages', 'relationships', 'reputation_events', 'deals'].forEach(function(t){ doc[t] = doc[t].filter(function(x){ return x.season_id !== sid; }); });
    doc.ledger.concat(doc.license_awards).forEach(function(x){ if(x.season_id === sid) x.season_id = null; });
    doc.car_ownerships.forEach(function(c){ ['acquired_season_id', 'seen_season_id'].forEach(function(f){ if(c[f] === sid) c[f] = null; }); });
    doc.seasons.forEach(function(x){ if(x.parent_season_id === sid) x.parent_season_id = null; });
    if(doc.career.progress.current_season_id === sid) doc.career.progress.current_season_id = null;
    doc.seasons = doc.seasons.filter(function(x){ return x !== s; });
  }
  // Back to a blank slate: no results, no round fields, no story, a setup state. The roster, teams and calendar stay as they are.
  function clearSeason(doc, s){
    var v = viewOf(doc, s), sid = s.id;
    doc.results = doc.results.filter(function(x){ return !v.rounds.some(function(r){ return r.id === x.round_id; }); });
    v.rounds.forEach(function(r){
      r.status = 'upcoming'; r.grid = []; r.weather_roll = null; r.goal = null; r.field_penalty = null;
      r.reverse_grid = false; r.team_orders = false;
    });
    doc.ledger = doc.ledger.filter(function(l){ return !(l.kind === 'race_payout' && v.rounds.some(function(r){ return r.id === l.round_id; })); });
    ['messages', 'relationships', 'reputation_events', 'deals'].forEach(function(t){ doc[t] = doc[t].filter(function(x){ return x.season_id !== sid; }); });
    s.flags = {}; s.state = 'setup'; s.ended_at = null; s.final_table = null;
  }

  // A car goes from the garage for good: what only existed because of it goes too, and money or results that mention it let go.
  function dropOwnership(doc, id){
    doc.car_ownerships = doc.car_ownerships.filter(function(x){ return x.id !== id; });
    doc.incidents = doc.incidents.filter(function(x){ return x.car_ownership_id !== id; });
    doc.ledger.concat(doc.deals).forEach(function(x){ if(x.car_ownership_id === id) x.car_ownership_id = null; });
    doc.ledger.forEach(function(l){ if(l.incident_id && !doc.incidents.some(function(x){ return x.id === l.incident_id; })) l.incident_id = null; });
  }
  // A driver nobody refers to any more goes: someone with no seat, no car, no relationship, no hand-set facts and not archived or the player.
  function pruneDrivers(doc){
    var used = {};
    doc.season_entries.forEach(function(e){ used[e.driver_id] = true; });
    doc.car_ownerships.concat(doc.relationships).forEach(function(x){ used[x.driver_id] = true; });
    doc.drivers = doc.drivers.filter(function(d){
      return used[d.id] || d.id === doc.career.player_driver_id || d.status === 'archived' || d.rating_override != null || d.style || d.notes.length;
    });
  }

  function applySeason(doc, s, data, payout){
    var roster = data.drivers || [], teams = data.teams || [], cal = data.calendar || [], v;
    if(!Array.isArray(roster) || !Array.isArray(teams) || !Array.isArray(cal)) throw new Error('season "' + s.label + '" has no roster, teams or calendar lists');
    applyTeams(doc, s, teams);
    applyCalendar(doc, s, cal);
    applyRoster(doc, s, roster);
    v = viewOf(doc, s);
    roster.forEach(function(d, i){
      ['scores', 'positions'].forEach(function(f){
        (d[f] || []).slice(v.rounds.length).forEach(function(x){ if(pos(x)) throw new Error('season "' + s.label + '": ' + d.name + ' has ' + f + ' beyond the calendar'); });
      });
      v.rounds.forEach(function(r, ri){ setCell(v, v.entries[i], r, pos((d.positions || [])[ri]), pos((d.scores || [])[ri])); });
    });
    settle(doc, s, payout);
    pruneDrivers(doc);
  }

  // What a season keeps of the shape the screens hold: the same projection readSeason returns, so an unchanged season compares equal
  // and is not rewritten. Lists are padded to the calendar length, never cut, so results beyond the calendar still reach applySeason.
  function persisted(data){
    var cal = data.calendar || [], n = cal.length;
    function fill(a){ var o = (a || []).map(function(x){ return Number(x) || 0; }); while(o.length < n) o.push(0); return o; }
    return {
      drivers: (data.drivers || []).map(function(d){
        var o = { name: d.name || '', team: d.team || '', scores: fill(d.scores), positions: fill(d.positions).map(pos) };
        if(d.start) o.start = d.start;
        return o;
      }),
      teams: (data.teams || []).map(function(t){ var o = { name: t.name || '', tier: t.tier || 5, sponsor: t.sponsor || '' }; if(t.teamClass) o.teamClass = t.teamClass; return o; }),
      calendar: cal.map(function(r, i){
        var o = { series: r.series || '', round: i + 1, track: r.track || '' };
        CAL_FIELDS.forEach(function(f){ if(r[f]) o[f] = r[f]; });
        if(r.wx) o.wx = r.wx;
        if(r.auto) o.auto = true;
        return o;
      })
    };
  }
  function eq(a, b){
    var ka, kb;
    if(a === b) return true;
    if(!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    ka = Object.keys(a); kb = Object.keys(b);
    return ka.length === kb.length && ka.every(function(k){ return eq(a[k], b[k]); });
  }

  // ── Round fields, addressed by calendar position ─────────────────────────
  // A grid is a list of roster positions in the screens and entry ids in the rows; the pole holder is its first slot.
  function roundAt(v, i){ return v.rounds[i] || null; }
  function roundField(v, i, field){
    var r = roundAt(v, i), g;
    if(!r) return null;
    switch(field){
      case 'goal': return r.goal;
      case 'field_penalty': return r.field_penalty;
      case 'reverse_grid': return !!r.reverse_grid;
      case 'team_orders': return !!r.team_orders;
      case 'weather_roll': return r.weather_roll;
      case 'grid':
        g = r.grid.map(function(x){ return v.entries.indexOf(find(v.entries, x.entry_id)); });
        return g.length ? g : null;
      default: throw new Error('no round field "' + field + '"');
    }
  }
  function setRoundField(v, i, field, value){
    var r = roundAt(v, i), g;
    if(!r) throw new Error('season "' + v.s.label + '" has no round at position ' + i);
    switch(field){
      case 'goal': r.goal = value || null; break;
      case 'field_penalty': r.field_penalty = value || null; break;
      case 'reverse_grid': r.reverse_grid = !!value; break;
      case 'team_orders': r.team_orders = !!value; break;
      case 'weather_roll':
        if(value != null && isNaN(value)) throw new Error('weather roll "' + value + '" is not a number');
        r.weather_roll = value == null ? null : Number(value); break;
      case 'grid':
        g = value || [];
        if(g.length && (g.length !== v.entries.length || !g.every(function(x, j){ return Number.isInteger(x) && x >= 0 && x < g.length && g.indexOf(x) === j; })))
          throw new Error('grid is not a permutation of the roster');
        r.grid = g.map(function(x, j){ return { entry_id: v.entries[x].id, slot: j + 1 }; });
        break;
      default: throw new Error('no round field "' + field + '"');
    }
  }

  var orm = { dropSeason: dropSeason, clearSeason: clearSeason, readSeason: readSeason, applySeason: applySeason, roundField: roundField, setRoundField: setRoundField, viewOf: viewOf,
    teamNamed: teamNamed, playerDriver: playerDriver, driverNamed: driverNamed, dropOwnership: dropOwnership, find: find };

  // ── The storage-bound model ──────────────────────────────────────────────
  function make(store, payout){
    var views = {};

    // A shared, read-only parsed copy of a stored document, re-parsed only when its text changed. Callers must not modify it.
    function docs(){
      var out = [];
      store.index().forEach(function(c){
        var raw;
        try{
          raw = store.raw(c.id);
          if(!views[c.id] || views[c.id].raw !== raw) views[c.id] = { raw: raw, doc: store.load(c.id) };
          out.push(views[c.id].doc);
        }catch(e){ if(e && (e.name === 'Unsupported' || e.name === 'NotFound')) throw e; delete views[c.id]; }   // a career that cannot be read is left out, not fatal; it stays stored (see store.unreadable)
      });
      return out;
    }
    // A season label is unique only within its career, so every label lookup addresses the active career.
    function activeDoc(){
      var all = docs(), cur = store.current();
      return all.filter(function(d){ return d.career.id === cur; })[0] || all[0] || null;
    }
    function locate(label){
      var d = activeDoc(), s = d && d.seasons.filter(function(x){ return x.label === label; })[0];
      return s ? { doc: d, season: s } : null;
    }
    function inOrder(doc){ return doc.seasons.slice().sort(function(a, b){ return a.ordinal - b.ordinal; }); }
    function need(label){
      var at = locate(label);
      if(!at) throw new Error('no season named "' + label + '"');
      return at;
    }
    // One validated write: fn(doc, season) edits a private copy of the document that holds the season.
    function edit(label, fn){
      var at = need(label);
      store.update(at.doc.career.id, function(doc){ fn(doc, doc.seasons.filter(function(x){ return x.id === at.season.id; })[0]); return doc; });
    }
    function editCareer(id, fn){ store.update(id, function(doc){ fn(doc); return doc; }); }

    // A season's gathered rows for a read: kept for as long as the parsed document it was gathered from is the one in use (docs() hands back the same object until
    // the stored text changes, or while a batch holds one). Reads only; an edit works on its own private copy and gathers its own view.
    var seen = null, seenView = {};
    function readView(at){
      if(seen !== at.doc){ seen = at.doc; seenView = {}; }
      return seenView[at.season.id] || (seenView[at.season.id] = viewOf(at.doc, at.season));
    }
    function copy(v){ return v == null ? v : JSON.parse(JSON.stringify(v)); }
    function played(doc, s){ return viewOf(doc, s).rounds.some(function(r){ return r.status === 'done'; }); }

    return {
      store: store, docs: docs, locate: locate, edit: edit, editCareer: editCareer,
      // Many changes to the active career, one write: every edit inside fn works on one held copy of the document and is stored once when fn ends
      // (nothing at all is stored if fn throws). A long run of simulated rounds uses this so the career is not re-checked and re-saved per edit.
      batch: function(fn){ var d = activeDoc(); return d ? store.batch([d.career.id], fn) : fn(); },
      // The active career's season labels, in order.
      labels: function(){ var d = activeDoc(); return d ? inOrder(d).map(function(s){ return s.label; }) : []; },
      // One summary per career for the Seasons page: id, name (its first season), the season it is in, and that season's figures.
      careers: function(){
        return docs().map(function(d){
          var all = inOrder(d), now = find(d.seasons, d.career.progress.current_season_id) || all[0], v = viewOf(d, now);
          return { id: d.career.id, name: all[0].label, now: now.label, seasons: all.map(function(x){ return x.label; }), races: v.rounds.length, drivers: v.entries.length,
            done: v.rounds.filter(function(r){ return r.status === 'done'; }).length, lastPlayed: now.last_played_at || 0 };
        });
      },
      activeId: function(){ var d = activeDoc(); return d ? d.career.id : null; },
      setCareer: function(id){ store.setCurrent(id); },
      removeCareer: function(id){ store.remove(id); },
      renameCareer: function(id, to){
        editCareer(id, function(doc){
          if(doc.seasons.some(function(x){ return x.label === to; })) throw new Error('a season called "' + to + '" already exists');
          inOrder(doc)[0].label = to;
        });
      },
      has: function(label){ return !!locate(label); },
      // The career's finished seasons, newest first: [{ label, ordinal, ended_at, table: [{pos, name, pts}] or null }]. The table is the one saved when the
      // season was closed (final_table); a season that was only raced out has none yet.
      finished: function(){
        var d = activeDoc(); if(!d) return [];
        return d.seasons.filter(function(x){ return x.state === 'over'; })
          .sort(function(a, b){ return (b.ended_at || 0) - (a.ended_at || 0) || b.ordinal - a.ordinal; })
          .map(function(x){ return { label: x.label, ordinal: x.ordinal, ended_at: x.ended_at, table: x.final_table && x.final_table.table ? x.final_table.table.map(function(t){ return { pos: t.pos, name: t.name, pts: t.pts }; }) : null }; });
      },
      // The season's id: stable when the season is renamed, so screen state keyed by it survives a rename (null when the label is unknown)
      idOf: function(label){ var at = locate(label); return at ? at.season.id : null; },
      // The player moves from the seat they sit in to another seat of the same season: the seat they leave takes `leftName` back (the driver who
      // had it), and the seat they take becomes the player's. A result belongs to its seat (the entry), so each seat keeps its points and finishes;
      // the player inherits the seat they take and nobody gets two rows. Returns false when either seat cannot be found.
      swapSeat: function(label, toSlot, leftName){
        var ok = false;
        edit(label, function(doc, s){
          var v = viewOf(doc, s), me = doc.career.player_driver_id, from = v.entries.filter(function(e){ return e.driver_id === me; })[0], to = v.entries[toSlot];
          if(!from || !to || from === to) return;
          var used = {}; v.entries.forEach(function(e){ used[e.driver_id] = true; });
          var back = driverNamed(doc, leftName, used, { real: true }), out = to.driver_id;
          from.driver_id = back.id; to.driver_id = me; ok = out !== me;
        });
        return ok;
      },
      // Where the player sits in a season's roster (the screens' index), found by the career's player driver; null when they have no seat.
      playerSlot: function(label){
        var at = locate(label), i = at ? viewOf(at.doc, at.season).entries.map(function(e){ return e.driver_id; }).indexOf(at.doc.career.player_driver_id) : -1;
        return i < 0 ? null : i;
      },

      // ── seasons and careers ──
      // The season in play: the current career's current season, else the first season there is.
      current: function(){
        var doc = activeDoc(), s;
        if(!doc) return null;
        s = find(doc.seasons, doc.career.progress.current_season_id) || doc.seasons[0];
        return s ? s.label : null;
      },
      setCurrent: function(label){
        var at = need(label);
        if(at.doc.career.progress.current_season_id !== at.season.id) editCareer(at.doc.career.id, function(doc){ doc.career.progress.current_season_id = at.season.id; });
      },
      // A new career holding one empty season. props: career fields (name, kind, player, ...); opts: season fields.
      addCareer: function(label, props, opts){
        var doc, s;
        doc = S.createDoc(props || {});
        s = S.make.season(Object.assign({ career_id: doc.career.id, label: label, ordinal: 0 }, opts || {}));
        doc.seasons.push(s);
        doc.career.progress.current_season_id = s.id;
        store.save(doc.career.id, doc);
        store.setCurrent(doc.career.id);
        return doc.career.id;
      },
      // A new empty season at the end of the career that holds `beside`. opts: season fields (kind, template_id, points_table, race_settings, ...);
      // opts.parent is a season label whose id becomes parent_season_id.
      addSeason: function(label, beside, opts){
        var at = need(beside), fields = Object.assign({}, opts || {}), par;
        if(at.doc.seasons.some(function(x){ return x.label === label; })) throw new Error('a season called "' + label + '" already exists');
        if(fields.parent){ par = need(fields.parent); delete fields.parent; fields.parent_season_id = par.season.id; }
        edit(beside, function(doc){
          var next = doc.seasons.reduce(function(m, x){ return Math.max(m, x.ordinal); }, -1) + 1;
          doc.seasons.push(S.make.season(Object.assign({ career_id: doc.career.id, label: label, ordinal: next }, fields)));
        });
      },
      rename: function(from, to){
        if(from === to) return;
        if(need(from).doc.seasons.some(function(x){ return x.label === to; })) throw new Error('a season called "' + to + '" already exists');
        edit(from, function(doc, s){ s.label = to; });
      },
      // Removes the seasons; a career left with none is removed too. keepMoney: the purses those seasons paid stay on the ledger (Condense).
      remove: function(labels, keepMoney){
        var by = {};
        labels.forEach(function(l){ var at = need(l); (by[at.doc.career.id] = by[at.doc.career.id] || []).push(l); });
        Object.keys(by).forEach(function(id){
          var doc = store.load(id);
          by[id].forEach(function(l){ dropSeason(doc, doc.seasons.filter(function(x){ return x.label === l; })[0], keepMoney); });
          if(doc.seasons.length){ store.save(id, doc); } else { store.remove(id); }
        });
      },
      // The career's first season: the one that names it.
      rootOf: function(label){
        var at = need(label);
        return inOrder(at.doc)[0].label;
      },
      // A copy of the career record that holds the season (kind, player, names).
      career: function(label){ return copy(need(label).doc.career); },
      reset: function(label){ edit(label, clearSeason); },

      // ── the season's rows as the screens' season shape ──
      read: function(label){ var at = need(label); return readSeason(at.doc, at.season); },
      write: function(label, data){ edit(label, function(doc, s){ applySeason(doc, s, data, payout); }); },
      // Saves every listed season whose data changed: { label: data }. One write per career document.
      writeAll: function(all){
        var byCareer = {};
        Object.keys(all).forEach(function(label){
          var at = need(label);
          if(eq(readSeason(at.doc, at.season), persisted(all[label]))) return;
          (byCareer[at.doc.career.id] = byCareer[at.doc.career.id] || []).push(label);
        });
        Object.keys(byCareer).forEach(function(id){
          editCareer(id, function(doc){
            byCareer[id].forEach(function(label){ applySeason(doc, doc.seasons.filter(function(x){ return x.label === label; })[0], all[label], payout); });
          });
        });
      },

      // ── round fields, by calendar position ──
      roundIds: function(label){ var at = need(label); return readView(at).rounds.map(function(r){ return r.id; }); },
      field: function(label, i, name){ var at = need(label); return copy(roundField(readView(at), i, name)); },
      setField: function(label, i, name, value){ edit(label, function(doc, s){ setRoundField(viewOf(doc, s), i, name, value); }); },

      // ── season facts ──
      points: function(label){ return need(label).season.points_table.slice(); },
      // A new table pays from now on: every result already recorded under the old table keeps the points it earned.
      setPoints: function(label, table){
        if(eq(need(label).season.points_table, table)) return;
        edit(label, function(doc, s){
          var old = s.points_table, mine = viewOf(doc, s).rounds.map(function(r){ return r.id; });
          if(!eq(old, table)) doc.results.forEach(function(x){
            var was;
            if(mine.indexOf(x.round_id) < 0 || x.points_override !== null) return;
            was = x.position ? old[x.position - 1] || 0 : 0;
            if(was !== (x.position ? table[x.position - 1] || 0 : 0)) x.points_override = was;
          });
          s.points_table = table.slice();
        });
      },
      raceSettings: function(label){ return copy(need(label).season.race_settings); },
      setRaceSettings: function(label, rs){ edit(label, function(doc, s){ s.race_settings = copy(rs); }); },
      // The season's length in rounds: the player's own plan if set, else the calendar's length for a league or license season, else 0 (open).
      planned: function(label){
        var a = need(label), s = a.season;
        return s.planned_rounds || (s.template_id ? a.doc.rounds.filter(function(r){ return r.season_id === s.id; }).length : 0);
      },
      setPlanned: function(label, n){ edit(label, function(doc, s){ s.planned_rounds = n > 0 ? n : null; }); },
      isOver: function(label){ return need(label).season.state === 'over'; },
      // Ending stamps the time; reopening goes back to active when a round has been raced, else setup.
      setOver: function(label, on){
        edit(label, function(doc, s){
          s.state = on ? 'over' : played(doc, s) ? 'active' : 'setup';
          s.ended_at = on ? Date.now() : null;
        });
      },
      // ── the inbox: messages are career-level rows; screens hold two newest-first lists ──
      // A screen message is { id?, sender, subject, body, time, type, read, season, act }; `season` is a season label.
      // setMessages replaces the career's whole inbox with the two lists; a message that carries an id keeps its row.
      messages: function(label){
        var at = need(label), out = { live: [], archive: [] };
        at.doc.messages.forEach(function(m){
          var se = find(at.doc.seasons, m.season_id);
          (m.archived ? out.archive : out.live).push({ id: m.id, sender: m.sender, subject: m.subject, body: m.body, time: m.time, type: m.type,
            read: m.read, pinned: !!m.pinned, season: se ? se.label : null, act: copy(m.act) });
        });
        return out;
      },
      setMessages: function(label, lists){
        edit(label, function(doc){
          var old = {}, rows = [];
          doc.messages.forEach(function(m){ old[m.id] = m; });
          [['live', false], ['archive', true]].forEach(function(l){
            (lists[l[0]] || []).forEach(function(m){
              var se = m.season == null ? null : doc.seasons.filter(function(x){ return x.label === m.season; })[0], row = m.id && old[m.id] || S.make.message({ career_id: doc.career.id });
              Object.assign(row, { season_id: se ? se.id : null, sender: m.sender, subject: m.subject, body: m.body, time: m.time == null ? null : m.time,
                type: m.type || null, read: !!m.read, pinned: !!m.pinned, archived: l[1], act: copy(m.act) || null });
              rows.push(row);
            });
          });
          doc.messages = rows;
        });
      },

      // ── how a driver feels about the player, per season (0..4); null until set ──
      relation: function(label, name){
        var at = need(label), key = Core.driverKey(name), d = at.doc.drivers.filter(function(x){ return x.name_key === key; })[0],
          r = d && at.doc.relationships.filter(function(x){ return x.driver_id === d.id && x.season_id === at.season.id; })[0];
        return r ? r.value : null;
      },
      setRelation: function(label, name, value){
        edit(label, function(doc, s){
          var key = Core.driverKey(name), d = doc.drivers.filter(function(x){ return x.name_key === key; })[0], r;
          if(!d) throw new Error('"' + name + '" is not a driver of this career');
          r = doc.relationships.filter(function(x){ return x.driver_id === d.id && x.season_id === s.id; })[0];
          if(!r){ r = S.make.relationship({ career_id: doc.career.id, driver_id: d.id, season_id: s.id }); doc.relationships.push(r); }
          r.value = value;
        });
      },

      // ── hand-set driver ratings (name -> rating or grade), for the career that holds the season ──
      ratingOverrides: function(label){
        var o = {};
        need(label).doc.drivers.forEach(function(d){ if(d.rating_override != null) o[d.name] = d.rating_override; });
        return o;
      },
      setRatingOverride: function(label, name, value){
        edit(label, function(doc){
          var key = Core.driverKey(name), d = doc.drivers.filter(function(x){ return x.name_key === key; })[0];
          if(!d) throw new Error('"' + name + '" is not a driver of this career');
          d.rating_override = value == null ? null : value;
        });
      },

      touch: function(label){ edit(label, function(doc, s){ s.last_played_at = doc.career.last_played_at = Date.now(); }); },
      // One-shot story flags (celebrated, offers generated, ...): name -> any JSON value.
      flag: function(label, name, fallback){ var f = need(label).season.flags; return Object.prototype.hasOwnProperty.call(f, name) ? copy(f[name]) : fallback; },
      setFlag: function(label, name, value){
        edit(label, function(doc, s){ if(value === null || value === undefined) delete s.flags[name]; else s.flags[name] = copy(value); });
      }
    };
  }

  return { make: make, orm: orm };
});

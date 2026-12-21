/* schema.js
 * Pure data-model helpers for the versioned career document (see SCHEMA.md): id helper, record
 * constructors, validate(doc), tire-code helper and the two money rules (series entry, damage).
 * No DOM, no storage, no wiring into the app: plain <script> (window.GT7Schema) or require()d by node tests.
 */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory(require('./util.js'));
  else root.GT7Schema = factory(root.GT7Util);
})(typeof self !== 'undefined' ? self : this, function(U){
  // Version 6: a series row keeps `scanned`, the drivers a Race Settings scan has read for it (STEPS[5] gives older series an empty list). Version 5: the Historic grids' ids follow their new names (STEPS[4], HIST_IDS). Version 4: one stored word changed its spelling (STEPS[3], now a no-op). Version 3: car names follow the car list's current spelling (STEPS[2]).
  // Version 2: a driver row carries first / initial / last / real. migrate() lifts an older document.
  var VERSION = 6;
  // The early-game balance knob: tire sets charged each time the player enters a series with a car (SCHEMA.md 7.4). Raise it to make entries dearer.
  var ENTRY_SETS = 1;
  var TIRE_PRICE = { comfort: { hard: 2500, medium: 3000, soft: 3500 }, sport: { hard: 4500, medium: 5000, soft: 5500 },
    racing: { hard: 20000, medium: 28000, soft: 36000 } };
  var DAMAGE_PCT = { minor: 0.10, moderate: 0.25, wreck: 0.50 };   // share of the car's list price; minor is the owner sheet's flat 10%
  var CLASSES = { C: 'comfort', S: 'sport', R: 'racing' }, COMPOUNDS = { H: 'hard', M: 'medium', S: 'soft' };

  function newId(){ return 's_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
  // A stable id from the parts it is made of (the same parts always give the same id), for rows an import writes.
  function hashId(){
    var s = JSON.stringify([].slice.call(arguments)), h1 = 0xdeadbeef, h2 = 0x41c6ce57, c, i;
    for(i = 0; i < s.length; i++){ c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 'm_' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  // ── Tires and money ──────────────────────────────────────────────────────
  // 'SH' -> {class:'sport', compound:'hard'}; null for a missing or unknown code.
  function tire(code){
    var c = CLASSES[String(code || '').charAt(0)], m = COMPOUNDS[String(code || '').charAt(1)];
    return c && m && String(code).length === 2 ? { 'class': c, compound: m } : null;
  }
  // t is a catalogue code or an already-split {class, compound} (a per-series override); null when unknown.
  function tireSetPrice(t){
    if(typeof t === 'string' || t == null) t = tire(t);
    return t && TIRE_PRICE[t['class']] && TIRE_PRICE[t['class']][t.compound] || null;
  }
  function seriesEntryCost(t, series){
    var p = tireSetPrice(t);
    return p == null ? null : ENTRY_SETS * p * (series == null ? 1 : series);
  }
  function damageCost(price, severity, incidents){
    return Math.round(price * (DAMAGE_PCT[severity || 'moderate'] || 0) * (incidents == null ? 1 : incidents));
  }

  // ── Record constructors ──────────────────────────────────────────────────
  // Each takes a props object that overrides the defaults; every record gets a fresh id.
  function maker(defaults){
    return function(props){
      var r = { id: newId() }, d = defaults(), k;
      for(k in d) r[k] = d[k];
      for(k in props) r[k] = props[k];
      return r;
    };
  }
  var make = {
    career: maker(function(){ var t = Date.now(); return { name: '', created_at: t, last_played_at: t, kind: 'integrale',
      player: { name: '', nationality: null }, player_driver_id: null, team_cast: null,
      progress: { leagues_done: [], current_season_id: null, stays: [], yr: 0, archive: [] }, opening: null }; }),
    // name is the display string, always derived from first/initial/last by GT7Util.setName; real marks a real person (a historic or license grid), whose bio is never invented
    driver: maker(function(){ return { career_id: null, name: '', first: null, initial: null, last: null, real: false, name_key: null, nationality: null,
      rating_override: null, status: 'active', style: null, notes: [] }; }),
    team: maker(function(){ return { career_id: null, name: '' }; }),
    season: maker(function(){ var t = Date.now(); return { career_id: null, ordinal: 0, label: '', kind: 'league', template_id: null,
      parent_season_id: null, state: 'setup', points_table: [], race_settings: {}, lic_seed: null, lic_nat: null, final_table: null,
      run: { cars_set: false, lineup: {}, in_line: {}, pick: null, lic_base: 0, hist_base: 0, lic_team: '', medals: null, finish: false },
      teams: [], planned_rounds: null, paddock_state: { fired: {}, pkg_at: null, cool: 0, media_cool: 0, loan_at: null, invited: {}, challenge: null }, flags: {}, created_at: t, ended_at: null, last_played_at: t }; }),
    series: maker(function(){ return { season_id: null, ordinal: 0, template_id: null, name: '',
      restriction: null, status: 'upcoming', scanned: [] }; }),
    round: maker(function(){ return { series_id: null, season_id: null, ordinal: 0, track: '',
      laps: null, minutes: null, tod: null, x: null, forecast: null, weather_roll: null, grid: [], reverse_grid: false,
      team_orders: false, field_penalty: null, goal: null, status: 'upcoming', source: 'manual' }; }),
    seasonEntry: maker(function(){ return { season_id: null, driver_id: null, team_id: null, slot: 0, start_points: 0 }; }),
    result: maker(function(){ return { round_id: null, entry_id: null, position: null, status: 'finished', points_override: null }; }),
    carOwnership: maker(function(){ return { career_id: null, driver_id: null, car_id: null, car_label: null, price_cr: null, added_at: null,
      acquired_via: 'manual', acquired_season_id: null, seen_season_id: null, status: 'owned',
      series_code: '', series_name: '', series_icons: {}, icon: null, pp_override: null, tire_override: null, notes: [] }; }),
    incident: maker(function(){ return { career_id: null, car_ownership_id: null, round_id: null, at: null, severity: 'moderate',
      note: null }; }),
    message: maker(function(){ return { career_id: null, season_id: null, round_id: null, at: Date.now(), sender: '', subject: '', body: '',
      time: null, type: null, read: false, archived: false, pinned: false, act: null }; }),
    deal: maker(function(){ return { career_id: null, season_id: null, kind: 'sponsor', status: 'offered', terms: {}, car_ownership_id: null,
      created_at: Date.now(), resolved_at: null }; }),
    relationship: maker(function(){ return { career_id: null, driver_id: null, season_id: null, value: 2 }; }),
    ledgerEntry: maker(function(){ return { career_id: null, at: Date.now(), kind: 'adjustment', amount_cr: 0, label: '',
      season_id: null, series_id: null, round_id: null, car_ownership_id: null, incident_id: null, deal_id: null, source: 'manual', void: false }; })
  };

  // A new empty document around a career record (a props object or an already-built record).
  function createDoc(careerProps){
    var career = careerProps && careerProps.id ? careerProps : make.career(careerProps || {});
    return { schema_version: VERSION, career: career, drivers: [], teams: [], seasons: [], series: [], rounds: [],
      season_entries: [], results: [], car_ownerships: [], incidents: [], ledger: [], reputation_events: [], messages: [],
      relationships: [], deals: [], license_awards: [],
      reputation: { career_id: career.id, value: 0, updated_at: career.created_at } };
  }

  // ── Migration ────────────────────────────────────────────────────────────
  // Each step lifts a document one version, in place. A step never rewrites what it cannot read: a name that does not parse stays whole in `last`
  // and every existing display `name` is kept exactly as saved.
  // The five Historic grids whose ids changed with their names (HIST-JGTC and HIST-F1 kept theirs).
  var HIST_IDS = { 'HIST-LM1': 'HIST-WSC', 'HIST-LM2': 'HIST-FGT', 'HIST-GA1': 'HIST-GRA', 'HIST-GA2': 'HIST-DTM', 'HIST-NASCAR': 'HIST-NSCR' };
  var STEPS = {
    1: function(doc){   // 1 -> 2: the driver's name split into parts, and the real-person flag
      var real = {}, license = {};
      (doc.seasons || []).forEach(function(s){ if(s.kind === 'license') license[s.id] = true; });
      (doc.season_entries || []).forEach(function(e){ if(license[e.season_id]) real[e.driver_id] = true; });
      (doc.drivers || []).forEach(function(d){
        var p = U.parseName(d.name);
        d.first = p.first; d.initial = p.initial; d.last = p.last;
        d.real = !!real[d.id] && d.id !== doc.career.player_driver_id && !/^Game-generated [A-Z]$/.test(d.name || '');
      });
    },
    2: function(doc, ref){   // 2 -> 3: the car list was renamed; a car named in the document (a lineup, a loan offer, a car outside the list) takes the new name
      var al = (ref && ref.carAliases) || {}, byName = {}, rename = function(n){ return Object.prototype.hasOwnProperty.call(al, n) ? al[n] : n; };
      (ref && ref.cars || []).forEach(function(c){ byName[c.name] = c; });
      (doc.seasons || []).forEach(function(se){
        var l = se.run && se.run.lineup; if(l) Object.keys(l).forEach(function(k){ l[k] = rename(l[k]); });
      });
      (doc.deals || []).forEach(function(x){ if(x.terms && typeof x.terms.car === 'string') x.terms.car = rename(x.terms.car); });
      // a car kept by label because the old list lacked it: now listed under its new name, so it moves to the catalogue id (the label rule: exactly one of the two)
      (doc.car_ownerships || []).forEach(function(o){
        if(o.car_label == null) return;
        var n = rename(o.car_label), hit = byName[n];
        if(hit){ o.car_id = hit.id; o.car_label = null; } else o.car_label = n;
      });
    },
    3: function(){},   // 3 -> 4: the spelling of one stored word changed; no file in that format is left, so the step does nothing (version numbers stay continuous)
    4: function(doc){   // 4 -> 5: five Historic grids took ids that match their names; every place a save keeps a grid id takes the new one
      var id = function(v){ return Object.prototype.hasOwnProperty.call(HIST_IDS, v) ? HIST_IDS[v] : v; };
      var keys = function(o){ var out = {}; Object.keys(o || {}).forEach(function(k){ out[id(k)] = o[k]; }); return out; };
      (doc.seasons || []).forEach(function(s){
        s.template_id = id(s.template_id);
        if(s.final_table && s.final_table.league) s.final_table.league = id(s.final_table.league);
        var rs = s.race_settings; if(!rs) return;
        if(rs.preset) rs.preset = id(rs.preset);
        (rs.free_series || []).forEach(function(f){ if(f.preset) f.preset = id(f.preset); if(f.code) f.code = id(f.code); });
        var ps = s.paddock_state; if(ps){ ps.fired = (function(o){ var out = {}; Object.keys(o || {}).forEach(function(k){ var m = /^(hd:)(.+)$/.exec(k); out[m ? m[1] + id(m[2]) : k] = o[k]; }); return out; })(ps.fired); ps.invited = keys(ps.invited); }
      });
      (doc.series || []).forEach(function(x){ x.template_id = id(x.template_id); if(Object.prototype.hasOwnProperty.call(HIST_IDS, x.name)) x.name = HIST_IDS[x.name]; });   // a Historic series was named by its grid id
      var pg = doc.career && doc.career.progress; if(pg){ if(pg.hist_open) pg.hist_open = keys(pg.hist_open); if(pg.hist_inv) pg.hist_inv = keys(pg.hist_inv); if(pg.hist_seen) pg.hist_seen = keys(pg.hist_seen); }
      (doc.messages || []).forEach(function(m){ if(m.act && m.act.id) m.act.id = id(m.act.id); });
    },
    5: function(doc){   // 5 -> 6: each series row gains the list of drivers a scan has read; no earlier scan is carried over (a grid is scanned again once)
      (doc.series || []).forEach(function(x){ if(!Array.isArray(x.scanned)) x.scanned = []; });
    }
  };
  // Lifts doc (any older version) to VERSION in place and returns it; a newer or unknown version is left for the caller to refuse.
  // ref (optional): the reference data, { cars, carAliases }; the steps that rename things read it.
  function migrate(doc, ref){
    while(doc && typeof doc.schema_version === 'number' && doc.schema_version < VERSION && STEPS[doc.schema_version]){
      STEPS[doc.schema_version](doc, ref);
      doc.schema_version++;
    }
    return doc;
  }

  // ── Validation ───────────────────────────────────────────────────────────
  // table -> { field: target table } for foreign keys; 'list.field' reaches into a list of objects.
  var FK = {
    drivers: { career_id: 'career' }, teams: { career_id: 'career' },
    seasons: { career_id: 'career', parent_season_id: 'seasons' },
    series: { season_id: 'seasons' },
    rounds: { series_id: 'series', season_id: 'seasons', 'grid.entry_id': 'season_entries' },
    season_entries: { season_id: 'seasons', driver_id: 'drivers', team_id: 'teams' },
    results: { round_id: 'rounds', entry_id: 'season_entries' },
    car_ownerships: { career_id: 'career', driver_id: 'drivers', acquired_season_id: 'seasons', seen_season_id: 'seasons' },
    incidents: { career_id: 'career', car_ownership_id: 'car_ownerships', round_id: 'rounds' },
    ledger: { career_id: 'career', season_id: 'seasons', series_id: 'series', round_id: 'rounds', car_ownership_id: 'car_ownerships',
      incident_id: 'incidents', deal_id: 'deals' },
    reputation_events: { career_id: 'career', season_id: 'seasons', round_id: 'rounds' },
    messages: { career_id: 'career', season_id: 'seasons', round_id: 'rounds' },
    relationships: { career_id: 'career', driver_id: 'drivers', season_id: 'seasons' },
    deals: { career_id: 'career', season_id: 'seasons', car_ownership_id: 'car_ownerships' },
    license_awards: { career_id: 'career', season_id: 'seasons' }
  };
  // Composite keys that must be unique within a table.
  var UNIQUE = { season_entries: ['season_id', 'driver_id'], results: ['round_id', 'entry_id'],
    relationships: ['driver_id', 'season_id'] };

  // Returns a list of problem strings; empty means the document is sound.
  function validate(doc){
    var errs = [], ids = { career: {} }, t, i, spec;
    if(!doc || typeof doc !== 'object') return ['document is not an object'];
    if(doc.schema_version !== VERSION) errs.push('unsupported schema_version ' + doc.schema_version);
    if(!doc.career || !doc.career.id) return errs.concat('career record missing');
    ids.career[doc.career.id] = true;
    for(t in FK){
      ids[t] = {};
      if(!Array.isArray(doc[t])){ errs.push(t + ' is not a list'); continue; }
      doc[t].forEach(function(r){
        if(!r.id) errs.push(t + ': record without id');
        else if(ids[t][r.id]) errs.push(t + ': duplicate id ' + r.id);
        else ids[t][r.id] = true;
      });
    }
    function check(t, r, path, target, v){
      if(v != null && !ids[target][v]) errs.push(t + ' ' + r.id + ': ' + path + ' -> missing ' + target + ' ' + v);
    }
    for(t in FK){
      if(!Array.isArray(doc[t])) continue;
      spec = FK[t];
      doc[t].forEach(function(r){
        var path, p;
        for(path in spec){
          p = path.split('.');
          if(p.length === 1) check(t, r, path, spec[path], r[path]);
          else (r[p[0]] || []).forEach(function(x){ check(t, r, path, spec[path], x[p[1]]); });
        }
        if(r.career_id != null && r.career_id !== doc.career.id) errs.push(t + ' ' + r.id + ': belongs to another career');
      });
      if(UNIQUE[t]){
        var seen = {};
        doc[t].forEach(function(r){
          var k = UNIQUE[t].map(function(f){ return r[f]; }).join('|');
          if(seen[k]) errs.push(t + ': duplicate ' + UNIQUE[t].join('+') + ' ' + k);
          seen[k] = true;
        });
      }
    }
    if(doc.career.player_driver_id != null && !ids.drivers[doc.career.player_driver_id])
      errs.push('career: player_driver_id -> missing driver ' + doc.career.player_driver_id);
    (doc.car_ownerships || []).forEach(function(c){
      if((c.car_id == null) === (c.car_label == null)) errs.push('car_ownerships ' + c.id + ': exactly one of car_id or car_label');
    });
    if(!doc.reputation || doc.reputation.career_id !== doc.career.id) errs.push('reputation missing or for another career');
    return errs;
  }

  return {
    VERSION: VERSION, ENTRY_SETS: ENTRY_SETS, TIRE_PRICE: TIRE_PRICE, DAMAGE_PCT: DAMAGE_PCT,
    newId: newId, hashId: hashId, make: make, createDoc: createDoc, migrate: migrate, validate: validate,
    tire: tire, tireSetPrice: tireSetPrice, seriesEntryCost: seriesEntryCost, damageCost: damageCost
  };
});

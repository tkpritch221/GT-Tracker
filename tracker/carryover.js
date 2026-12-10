/* carryover.js (window.GT7Carry): who is on the grid when a new league season starts. Self-contained; remove this file,
 * its script tag and the "carry" hooks in bridge.js / career.js to take the feature out.
 *
 *   PRE       drivers saved in the career sheet for each league (they appear when the player reaches that league)
 *   build     promoted drivers from the finished league, plus archived drivers who "found their form" and returned,
 *             plus the league's pre-saved drivers. The player is listed first. Pure; same inputs, same roster.
 *   archive   drivers who missed promotion are noted with the league they left and the career year; each later year
 *             they have a chance to reappear in a higher league. The roll is seeded, so it never changes on reload.
 */
(function(root){
  var PRE = {"Beginner": [["Hideo Ueda", "JPN"], ["Lotte Berkhout", "NLD"], ["Solomiya Levchenko", "UKR"], ["Nathan Choi", "HKG"], ["Jason Wrightfield", "USA"], ["Steven Bennett", "GBR"], ["Fynn Lehr", "DEU"]], "National": [["Ewa Dunajska", "POL"], ["Kyriakos Andreou", "CYP"], ["Benjamin Murphy", "IRL"], ["Fynn Lehr", "DEU"], ["Steven Bennett", "GBR"], ["Nathan Choi", "HKG"], ["Lotte Berkhout", "NLD"], ["Jacqueline Gowers", "GBR"], ["Maximillián Procházka", "CZE"]], "Professional": [["Enrico Mazzini", "ITA"], ["Hlengiwe Mahlangu", "AUS"], ["Rafael Nascimento", "BRA"], ["Benjamin Murphy", "IRL"], ["Lotte Berkhout", "NLD"], ["Fynn Lehr", "DEU"], ["Kyriakos Andreou", "CYP"], ["Maximillián Procházka", "CZE"], ["Yves Poirier", "FRA"], ["Kōgen Inoue", "JPN"], ["Frankie Stephenson", "USA"], ["Esteban Guerrero", "MEX"], ["Dimitris Michaelides", "GRC"]], "Expert": [["Emile Hernandez", "USA"], ["Masaharu Ide", "JPN"], ["Jack Armfield", "GBR"], ["Fernando Aguilar", "ESP"], ["Leonard Yuen", "HKG"], ["Hugo Meyer", "DEU"], ["Mirco Pietri", "ITA"], ["Thomas Kuiper", "NED"]]};
  function hash(str){ var h = 7; str = String(str); for(var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0; return h; }
  var key = (root.GT7Util || require('./util.js')).fold;

  // opts: { table [{name, promoted}], me, toLeague, leagues [names in order], archive [{name, nat, lg, yr}], yr, seed, natOf(name) }
  // Returns { rows [{name, nat, from}], archive (what is left), returned [names] }.
  function build(o){
    var seen = {}, rows = [], returned = [], info = [], rest = [], to = o.leagues.indexOf(o.toLeague);
    function add(name, nat, from){ var k = key(name); if(!name || seen[k]) return; seen[k] = 1; rows.push({ name: name, nat: nat || '', from: from }); }
    add(o.me, '', 'player');
    (o.table || []).forEach(function(t){ if(t.promoted) add(t.name, o.natOf ? o.natOf(t.name) : '', 'promoted'); });
    (o.archive || []).forEach(function(e){
      var li = o.leagues.indexOf(e.lg), back = returned.length < 3 && !seen[key(e.name)] && to > li && o.yr - e.yr >= 2 &&
        hash(o.seed + '|' + e.name + '|' + o.yr) % 100 < 25;
      if(back){ add(e.name, e.nat, 'returned'); returned.push(e.name); info.push({ name: e.name, lg: e.lg, yr: e.yr }); } else rest.push(e);
    });
    (PRE[o.toLeague] || []).forEach(function(p){ add(p[0], p[1], 'saved'); });
    return { rows: rows, archive: rest, returned: returned, info: info };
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
  var api = { PRE: PRE, build: build, archiveAdd: archiveAdd };
  root.GT7Carry = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);

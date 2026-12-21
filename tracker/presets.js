/* presets.js
 * GT7Presets: the player's own free-play presets, kept on the machine and shared by every career. A preset is a name, a roster (the drivers, with
 * their team and country where the roster has them) and, when the player chose to keep them, the circuits and race lengths of its calendar.
 *   list()                        every preset, newest first: { id, name, drivers: [{name, team, nat}], circuits: null | [{track, laps, minutes}], saved_at }
 *   get(id)  save(name, drivers, circuits)   remove(id)
 *   exportFile() / parseFile(text)  one small JSON file out and in; parseFile returns the presets it holds (never writes)
 *   merge(list, onClash)          adds presets from a file; a name already held is replaced only when onClash(name) says yes
 *   backupPart() / restoreBackup(part)   the section a backup file carries beside its careers
 * Held in the settings bag (GT7Prefs.settings 'free_presets'), so no career document changes. No network, no server: the files go through the same
 * download and file picker the backup uses. Plain <script> (window.GT7Presets) or require()d by node tests.
 */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory(require('./prefs.js')(typeof localStorage !== 'undefined' ? localStorage : null), require('./schema.js'));
  else root.GT7Presets = factory(root.GT7Prefs, root.GT7Schema);
})(typeof self !== 'undefined' ? self : this, function(Prefs, Schema){
  var KEY = 'free_presets', FORMAT = 'gt7-presets', MAX = 40, MAX_DRIVERS = 60, MAX_ROUNDS = 40;

  function text(v, n){ return String(v == null ? '' : v).trim().slice(0, n || 80); }
  function whole(v){ var n = parseInt(v, 10); return n > 0 && n < 100000 ? n : null; }
  // One preset as it is kept: only the fields below, so a hand-edited or newer file cannot carry anything else in.
  function clean(p){
    var drivers = (p && Array.isArray(p.drivers) ? p.drivers : []).slice(0, MAX_DRIVERS).map(function(d){
      return { name: text(d && d.name), team: text(d && d.team), nat: text(d && d.nat, 4) };
    }).filter(function(d){ return d.name; });
    var circuits = p && Array.isArray(p.circuits) ? p.circuits.slice(0, MAX_ROUNDS).map(function(c){
      var o = { track: text(c && c.track, 120) }, laps = whole(c && c.laps), min = whole(c && c.minutes);
      if(laps) o.laps = laps; else if(min) o.minutes = min;
      return o;
    }).filter(function(c){ return c.track; }) : null;
    var name = text(p && p.name);
    if(!name || !drivers.length) return null;
    return { id: text(p && p.id, 40) || (Schema ? Schema.newId() : 'p_' + Math.random().toString(36).slice(2, 10)), name: name, drivers: drivers,
      circuits: circuits && circuits.length ? circuits : null, saved_at: whole(p && p.saved_at) || Date.now() };
  }
  function read(){ var v = Prefs.settings.get(KEY, []); return (Array.isArray(v) ? v : []).map(clean).filter(Boolean); }
  function write(list){ Prefs.settings.set(KEY, list.length ? list.slice(0, MAX) : null); }

  function list(){ return read().sort(function(a, b){ return b.saved_at - a.saved_at; }); }
  function get(id){ return read().filter(function(p){ return p.id === id; })[0] || null; }
  // A name already held is replaced (same name, newer roster); otherwise the preset is added. Returns the stored preset, or null when it has no name or no drivers.
  function save(name, drivers, circuits){
    var p = clean({ name: name, drivers: drivers, circuits: circuits, saved_at: Date.now() }), all = read(), at;
    if(!p) return null;
    at = all.findIndex(function(x){ return x.name.toLowerCase() === p.name.toLowerCase(); });
    if(at >= 0){ p.id = all[at].id; all[at] = p; } else all.unshift(p);
    write(all);
    return p;
  }
  function remove(id){ write(read().filter(function(p){ return p.id !== id; })); }

  function exportFile(){ return JSON.stringify({ format: FORMAT, version: 1, presets: list() }, null, 2); }
  // The presets a file holds; throws a plain sentence when it is not a presets file.
  function parseFile(txt){
    var o;
    try{ o = JSON.parse(txt); }catch(e){ throw new Error('That file could not be read as JSON.'); }
    if(!o || o.format !== FORMAT || !Array.isArray(o.presets)) throw new Error('This does not look like a GT Tracker presets file.');
    return o.presets.map(clean).filter(Boolean);
  }
  function merge(incoming, onClash){
    var all = read(), added = 0, replaced = 0;
    incoming.forEach(function(p){
      var at = all.findIndex(function(x){ return x.name.toLowerCase() === p.name.toLowerCase(); });
      if(at < 0){ all.push(p); added++; }
      else if(onClash && onClash(p.name)){ p.id = all[at].id; all[at] = p; replaced++; }
    });
    write(all);
    return { added: added, replaced: replaced };
  }
  // The backup file carries the presets beside the careers; restoring a backup replaces what is held, like it does for careers.
  function backupPart(){ return list(); }
  function restoreBackup(part){ write(Array.isArray(part) ? part.map(clean).filter(Boolean) : []); }

  return { FORMAT: FORMAT, list: list, get: get, save: save, remove: remove, exportFile: exportFile, parseFile: parseFile, merge: merge, backupPart: backupPart, restoreBackup: restoreBackup };
});

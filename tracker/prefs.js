/* prefs.js
 * GT7Prefs: everything the app remembers that is not career data, in three separate bags on the native storage.
 *   settings   gt2_settings        one JSON object of named values (theme, rabbit_mode, autoapply, ...): cosmetics and preferences
 *   cache      gt2_cache_<name>    one JSON value per cache; droppable and rebuilt on demand
 *   ui         gt2_transient       one JSON object of short-lived screen state (a scanned grid waiting for confirmation, which
 *                                  briefings were dismissed); never part of a career document
 * Each bag has get(name, fallback), set(name, value) and remove(name); ui also has removeWhere(test) to drop a season's entries.
 * Values are stored as real JSON values, never as text to be parsed again. Setting a value to undefined or null removes it.
 *   make(storage) -> { settings, cache, ui }      storage needs getItem, setItem, removeItem
 * Plain <script> (window.GT7Prefs, already made over localStorage) or require()d by node tests.
 */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory();
  else root.GT7Prefs = factory()(typeof localStorage !== 'undefined' ? localStorage : null);
})(typeof self !== 'undefined' ? self : this, function(){
  var SETTINGS_KEY = 'gt2_settings', UI_KEY = 'gt2_transient', CACHE_PREFIX = 'gt2_cache_';

  function has(o, k){ return Object.prototype.hasOwnProperty.call(o, k); }

  return function make(storage){
    function read(key){
      var raw = storage.getItem(key), v;
      if(raw === null) return null;
      try{ v = JSON.parse(raw); }catch(e){ return null; }
      return v;
    }
    function write(key, v){
      if(v === null || v === undefined) storage.removeItem(key); else storage.setItem(key, JSON.stringify(v));
    }

    // A named-value bag held as one object under a single key.
    function bag(key){
      function load(){ var o = read(key); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; }
      function save(o){ write(key, Object.keys(o).length ? o : null); }
      return {
        get: function(name, fallback){ var o = load(); return has(o, name) ? o[name] : fallback; },
        set: function(name, value){
          var o = load();
          if(value === null || value === undefined) delete o[name]; else o[name] = value;
          save(o);
        },
        remove: function(name){ var o = load(); delete o[name]; save(o); },
        removeWhere: function(test){
          var o = load();
          Object.keys(o).forEach(function(n){ if(test(n)) delete o[n]; });
          save(o);
        }
      };
    }

    // The ui bag is kept per career: season labels, a scanned grid and the setup step only mean something inside one career.
    // scopeBy(fn) names the active career (fn() -> id); every key is then stored as '<id>::<name>'. Without a scope names stay bare.
    var raw = bag(UI_KEY), scopeFn = null, SEP = '::', MARK = '__scoped';
    function pre(){ var id = scopeFn && scopeFn(); return id ? id + SEP : ''; }
    function mine(n){ var p = pre(); return p ? n.indexOf(p) === 0 : n.indexOf(SEP) < 0; }
    function bare(n){ var p = pre(); return p ? n.slice(p.length) : n; }
    var ui = {
      scopeBy: function(fn){ scopeFn = fn; },
      get: function(name, fallback){ return raw.get(pre() + name, fallback); },
      set: function(name, value){ raw.set(pre() + name, value); },
      remove: function(name){ raw.remove(pre() + name); },
      // Drops this career's entries whose (bare) name passes the test; other careers are never touched.
      removeWhere: function(test){ raw.removeWhere(function(n){ return n !== MARK && mine(n) && test(bare(n)); }); },
      removeCareer: function(id){ raw.removeWhere(function(n){ return n.indexOf(id + SEP) === 0; }); },
      clearAll: function(){ raw.removeWhere(function(){ return true; }); },
      // One-time move of the older, un-prefixed entries: kept for `id` when claim is true (minus the staged/pending grid, which are
      // never carried over), dropped otherwise. Afterwards the bare entries are ignored.
      migrate: function(id, claim){
        if(!id || raw.get(MARK, false)) return false;
        var o = {};
        raw.removeWhere(function(n){ if(n === MARK || n.indexOf(SEP) >= 0) return false; o[n] = raw.get(n); return true; });
        if(claim) Object.keys(o).forEach(function(n){ if(n !== 'staged_grid' && n !== 'pending_grid') raw.set(id + SEP + n, o[n]); });
        raw.set(MARK, true);
        return true;
      }
    };
    return {
      settings: bag(SETTINGS_KEY),
      ui: ui,
      cache: {
        get: function(name, fallback){ var v = read(CACHE_PREFIX + name); return v === null ? fallback : v; },
        set: function(name, value){ write(CACHE_PREFIX + name, value); },
        remove: function(name){ storage.removeItem(CACHE_PREFIX + name); }
      }
    };
  };
});

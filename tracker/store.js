/* store.js
 * Store adapter over the versioned career documents (see SCHEMA.md section 6): one JSON key per career
 * (gt2_career_<id>), kept packed in pieces (pieces.js and squeeze.js: lossless, about a tenth of the size, and a save packs only the pieces that changed), plus an index key (gt2_index) that stays plain. Every multi-key change goes through commit(), which
 * restores the previous values if any write fails, so a quota error never leaves a partial write.
 * The backend is pluggable: { get(key) -> string|null, set(key, string), remove(key) }.
 * localBackend(storage) wraps a Storage object handed in by the caller; memoryBackend() is for tests.
 * No DOM and no global access at load time: plain <script> (window.GT7Store) or require()d by node tests.
 * Calls are synchronous today; callers should still await them so a later async backend can drop in.
 */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory(require('./schema.js'), require('./pieces.js'));
  else root.GT7Store = factory(root.GT7Schema, root.GT7Pieces);
})(typeof self !== 'undefined' ? self : this, function(Schema, Pieces){
  var PREFIX = 'gt2_', INDEX_KEY = PREFIX + 'index', CAREER_PREFIX = PREFIX + 'career_', BEFORE_PREFIX = PREFIX + 'before_v';   // gt2_before_v<N>_<id>: a career as it was stored before its first save by a newer version

  // Errors carry a stable name: NotFound, Unsupported, QuotaExceeded, Invalid, Conflict.
  function fail(name, message, extra){
    var e = new Error(message), k;
    e.name = name;
    for(k in extra) e[k] = extra[k];
    return e;
  }
  // A career is stored as packed pieces. packDoc and readDoc are the plain way in and out (a test, an export); the store itself keeps each career's
  // pieces from its last read or write, so a save packs only what changed.
  function packDoc(doc){ return Pieces.encode(doc, null).text; }
  function readDoc(raw){ return Pieces.decode(raw).doc; }
  function isQuota(e){ return !!e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014); }

  function memoryBackend(initial){
    var data = Object.assign({}, initial);
    return {
      data: data,
      get: function(k){ return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
      set: function(k, v){ data[k] = String(v); },
      remove: function(k){ delete data[k]; },
      keys: function(){ return Object.keys(data); }
    };
  }
  function localBackend(storage){
    return {
      get: function(k){ return storage.getItem(k); },
      set: function(k, v){ storage.setItem(k, v); },
      remove: function(k){ storage.removeItem(k); },
      keys: function(){ var out = [], i; for(i = 0; i < storage.length; i++) out.push(storage.key(i)); return out; }
    };
  }

  // ref (optional): the reference data (GT7Data) a migration step may need, such as the car list's old-name table; it is read when a document is loaded.
  function make(backend, ref, onRefuse){   // onRefuse(err): called when a write is refused (a full browser store), before the error is thrown
    var key = function(id){ return CAREER_PREFIX + id; }, batch = null, known = {}, stamp = {};   // known: career id -> the pieces of its stored text as last read or written; stamp: career id -> { text, version } of that same stored text   // batch: { careerId: { doc, dirty } } while store.batch is running
    function refData(){ return typeof ref === 'function' ? ref() : ref; }

    // Applies [key, string|null] writes in order; on any failure puts every touched key back as it was.
    function commit(writes){
      var done = [];
      try{
        writes.forEach(function(w){
          var prev = backend.get(w[0]);
          if(w[1] === null) backend.remove(w[0]); else backend.set(w[0], w[1]);
          done.push([w[0], prev]);
        });
      }catch(e){
        done.reverse().forEach(function(d){ if(d[1] === null) backend.remove(d[0]); else backend.set(d[0], d[1]); });
        var err = isQuota(e) ? fail('QuotaExceeded', 'storage is full; nothing was written', { cause: e }) : e;
        if(typeof onRefuse === 'function'){ try{ onRefuse(err); }catch(_){} }   // the page tells the player; no write path can fail unseen
        throw err;
      }
    }

    function refuseNewer(version, what){
      if(version > Schema.VERSION)
        throw fail('Unsupported', what + ' has schema_version ' + version + ', this app supports up to ' + Schema.VERSION, { schema_version: version });
    }
    // The stored document, or null when absent. Never hands back a version newer than the app knows.
    function stored(id){
      var raw = backend.get(key(id)), got, doc;
      if(raw === null){ delete known[id]; delete stamp[id]; return null; }
      got = Pieces.decode(raw); doc = got.doc; known[id] = got.known; stamp[id] = { text: raw, version: doc.schema_version };
      refuseNewer(doc.schema_version, 'career ' + id);
      return Schema.migrate(doc, refData());                     // an older document is lifted in memory and written back at its next save
    }
    function readIndex(){
      var raw = backend.get(INDEX_KEY), idx;
      if(raw === null) return { schema_version: Schema.VERSION, current_id: null, careers: [] };
      try{ idx = JSON.parse(raw); }catch(e){ idx = null; }
      if(!idx || !Array.isArray(idx.careers)) return rebuiltIndex();   // a damaged index is never fatal: the list is rebuilt from the careers that can still be read
      refuseNewer(idx.schema_version, 'the index');
      return idx;
    }
    // The index rebuilt from the stored careers that read cleanly (a newer-version career is left out of the list too, and stays stored untouched).
    function rebuiltIndex(){
      var careers = [], k, id, doc;
      for(k = 0; k < backend.keys().length; k++){
        if(backend.keys()[k].indexOf(CAREER_PREFIX) !== 0) continue;
        id = backend.keys()[k].slice(CAREER_PREFIX.length);
        try{ doc = Pieces.decode(backend.get(backend.keys()[k])).doc; }catch(e){ continue; }
        if(doc && doc.career && doc.career.id === id) careers.push({ id: id, name: doc.career.name, last_played_at: doc.career.last_played_at });
      }
      return { schema_version: Schema.VERSION, current_id: careers.length ? careers[0].id : null, careers: careers };
    }
    // Careers that are stored but cannot be read (damaged text), each { id, name, bytes }. They are skipped everywhere else and never deleted by the app on its own.
    function unreadable(){
      var out = [], keys = backend.keys(), k, id, raw;
      for(k = 0; k < keys.length; k++){
        if(keys[k].indexOf(CAREER_PREFIX) !== 0) continue;
        id = keys[k].slice(CAREER_PREFIX.length); raw = backend.get(keys[k]);
        try{ Pieces.decode(raw); }catch(e){ out.push({ id: id, bytes: (keys[k].length + String(raw).length) * 2 }); }
      }
      return out;
    }
    function indexWith(idx, docs){
      var careers = idx.careers.slice();
      docs.forEach(function(d){
        var entry = { id: d.career.id, name: d.career.name, last_played_at: d.career.last_played_at },
          at = careers.findIndex(function(c){ return c.id === entry.id; });
        if(at < 0) careers.push(entry); else careers[at] = entry;
      });
      return { schema_version: Schema.VERSION, current_id: idx.current_id, careers: careers };
    }
    // A validated copy of doc, stamped with the save time unless keepStamp (an import keeps the exported one); the caller's object is never touched.
    function prepare(doc, id, keepStamp){
      var copy, problems;
      if(!doc || typeof doc !== 'object') throw fail('Invalid', 'document is not an object', { problems: [] });
      refuseNewer(doc.schema_version, 'the document');
      copy = Schema.migrate(JSON.parse(JSON.stringify(doc)), refData());
      copy.schema_version = Schema.VERSION;
      copy.saved_at = keepStamp && doc.saved_at != null ? doc.saved_at : Date.now();
      problems = Schema.validate(copy);
      if(!problems.length && id != null && copy.career.id !== id) problems = ['career id ' + copy.career.id + ' does not match ' + id];
      if(problems.length) throw fail('Invalid', 'document refused: ' + problems.slice(0, 3).join('; '), { problems: problems });
      return copy;
    }
    // Writes documents and the index together; refuses to overwrite a stored document of a newer version.
    function write(docs){
      // The first save of a career that is still stored in an older format keeps that stored text, once, beside it: a migration that went wrong is then
      // recoverable, and nothing has to ask the player anything while the app loads. An existing copy is never overwritten (the oldest one is the useful one).
      // The stored career is read once here: it is checked against newer versions, and its version tells whether an old copy is kept.
      var keep = [], fresh = {};
      docs.forEach(function(d){
        var id = d.career.id, raw = backend.get(key(id)), was = null, got;
        if(raw !== null){
          if(stamp[id] && stamp[id].text === raw) was = stamp[id].version;   // this very text was read or written a moment ago: no need to open it again
          else{ got = Pieces.decode(raw); known[id] = got.known; was = got.doc.schema_version; stamp[id] = { text: raw, version: was }; }
          refuseNewer(was, 'career ' + id);
        }else{ delete known[id]; delete stamp[id]; }
        if(was != null && was < Schema.VERSION && backend.get(BEFORE_PREFIX + was + '_' + id) === null) keep.push([BEFORE_PREFIX + was + '_' + id, raw]);
      });
      var texts = {};
      commit(keep.concat(docs.map(function(d){ var e = Pieces.encode(d, known[d.career.id]); fresh[d.career.id] = e.known; texts[d.career.id] = e.text; return [key(d.career.id), e.text]; }))
        .concat([[INDEX_KEY, JSON.stringify(indexWith(readIndex(), docs))]]));
      docs.forEach(function(d){ var id = d.career.id; known[id] = fresh[id]; stamp[id] = { text: texts[id], version: d.schema_version }; });   // only once the write went through
    }
    var store = {
      index: function(){ return readIndex().careers; },
      unreadable: unreadable,
      // Removes one stored career that cannot be read, and its entry in the list. Refuses a career that reads fine, so it can never delete a good one.
      discard: function(id){
        var idx = readIndex(), left = idx.careers.filter(function(c){ return c.id !== id; });
        if(unreadable().every(function(u){ return u.id !== id; })) throw fail('Invalid', 'career ' + id + ' is readable, so it is not discarded', { problems: [] });
        commit([[INDEX_KEY, JSON.stringify({ schema_version: Schema.VERSION, current_id: idx.current_id === id ? (left.length ? left[0].id : null) : idx.current_id, careers: left })], [key(id), null]]);
        delete known[id]; delete stamp[id];
      },
      // The raw stored text of an unreadable career, for a copy the player can keep before removing it.
      rawOf: function(id){ return backend.get(key(id)); },
      current: function(){ return readIndex().current_id; },
      setCurrent: function(id){
        var idx = readIndex();
        if(id !== null && !idx.careers.some(function(c){ return c.id === id; })) throw fail('NotFound', 'no career ' + id);
        idx.current_id = id;
        commit([[INDEX_KEY, JSON.stringify(idx)]]);
      },
      load: function(id){
        if(batch && batch[id]) return batch[id].doc;
        var doc = stored(id);
        if(!doc) throw fail('NotFound', 'no career ' + id);
        return doc;                                              // freshly parsed, so a private copy
      },
      // The stored text of a career document; unchanged text means an unchanged document, so a reader can keep its parsed copy.
      raw: function(id){
        if(batch && batch[id]) return 'held:' + id + ':' + batch[id].n;   // a stand-in the model compares to see whether the held copy changed
        var raw = backend.get(key(id));
        if(raw === null) throw fail('NotFound', 'no career ' + id);
        return raw;
      },
      save: function(id, doc){ write([prepare(doc, id)]); },
      update: function(id, fn){
        var held = batch && batch[id], next = fn(held ? held.doc : store.load(id));
        if(!next) throw fail('Invalid', 'update function must return the changed document', { problems: [] });
        if(held){ held.doc = next; held.dirty = true; held.n++; return; }   // a batch is open: the change waits in memory for the one write at its end
        store.save(id, next);
      },
      // Many changes, one write. While fn runs, reads and edits of the careers named in ids work on one in-memory copy of each document (read fresh from the
      // stored text once, validated once, written once at the end). Nothing is stored until fn finishes; if fn throws, nothing is stored at all.
      // Only the batch's own reads see the held copy; there is no second writer in a single-page app, so no one else can change the stored text meanwhile.
      batch: function(ids, fn){
        var open = {}, out;
        if(batch) return fn();   // already inside a batch: the outer one owns the write
        ids.forEach(function(id){ open[id] = { doc: store.load(id), dirty: false, n: 0 }; });
        batch = open;
        try{ out = fn(); }
        catch(e){ batch = null; throw e; }
        batch = null;
        Object.keys(open).forEach(function(id){ if(open[id].dirty) store.save(id, open[id].doc); });
        return out;
      },
      create: function(seed){
        var doc = Schema.createDoc(seed);
        store.save(doc.career.id, doc);
        return doc.career.id;
      },
      remove: function(id){
        var idx = readIndex(), left = idx.careers.filter(function(c){ return c.id !== id; });
        if(left.length === idx.careers.length && backend.get(key(id)) === null) throw fail('NotFound', 'no career ' + id);
        var gone = [[INDEX_KEY, JSON.stringify({ schema_version: Schema.VERSION, current_id: idx.current_id === id ? null : idx.current_id, careers: left })],
          [key(id), null]];
        // a career that is deleted takes its kept pre-upgrade copies with it (for the formats this app has known)
        for(var v = 1; v < Schema.VERSION; v++) if(backend.get(BEFORE_PREFIX + v + '_' + id) !== null) gone.push([BEFORE_PREFIX + v + '_' + id, null]);
        commit(gone);
        delete known[id]; delete stamp[id];
      },
      // What the app has stored: bytes by career (key and text, as the browser counts them: two bytes a character) and in all. The browser allows a site
      // roughly 5 MB, so this is what a "storage is full" refusal is about.
      usage: function(){
        var idx = readIndex(), total = 0, per = idx.careers.map(function(c){
          var raw = backend.get(key(c.id)) || '', n = (key(c.id).length + raw.length) * 2; total += n;
          return { id: c.id, name: c.name || c.id, bytes: n };
        });
        [INDEX_KEY].forEach(function(k){ var raw = backend.get(k) || ''; total += (k.length + raw.length) * 2; });
        return { total: total, careers: per, limit: 5 * 1024 * 1024 };
      },
      exportAll: function(){
        return { schema_version: Schema.VERSION, careers: store.index().map(function(c){ return store.load(c.id); }) };
      },
      // Adds every career in the payload, or none. Existing ids are refused unless opts.replace is true.
      importAll: function(obj, opts){
        var seen = {}, clashes = [], docs;
        if(!obj || !Array.isArray(obj.careers)) throw fail('Invalid', 'import is not an export object', { problems: [] });
        refuseNewer(obj.schema_version, 'the import');
        docs = obj.careers.map(function(d){ return prepare(d, null, true); });
        docs.forEach(function(d){
          var id = d.career.id;
          if(seen[id]) throw fail('Invalid', 'import lists career ' + id + ' twice', { problems: [] });
          seen[id] = true;
          if(backend.get(key(id)) !== null) clashes.push(id);
        });
        if(clashes.length && !(opts && opts.replace)) throw fail('Conflict', 'ids already present: ' + clashes.join(', '), { ids: clashes });
        write(docs);
        return docs.map(function(d){ return d.career.id; });
      }
    };
    return store;
  }

  return { INDEX_KEY: INDEX_KEY, CAREER_PREFIX: CAREER_PREFIX, BEFORE_PREFIX: BEFORE_PREFIX, packDoc: packDoc, readDoc: readDoc, make: make, memoryBackend: memoryBackend, localBackend: localBackend };
});

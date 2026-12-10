/* files.js
 * GT7Files: getting careers in and out of the app as files. Drives the Storage card on the Settings page.
 *   exportBackup()    downloads every career as one dated JSON file (the Store's export shape)
 *   pickFile(name)    opens a file: a backup replaces what the app holds; a progress file ("gt7-import") opens the importer's preview
 * Needs: store.js, importer.js, and the page's GT7App (the model whose store holds the careers). Plain <script> (window.GT7Files).
 */
(function(win){
  var pending = null, pendingName = '', DIALOG = 'gt-files';

  function store(){ return win.GT7App.model.store; }
  var esc = win.GT7Util.esc;
  function reloadWith(msg){ win.sessionStorage.setItem('gt_reset_toast', msg); win.location.reload(); }
  function flush(){ win.saveState(); }   // what is on screen goes into the documents first

  function exportBackup(){
    var data, a, d = new Date();
    flush();
    data = store().exportAll();
    if(!data.careers.length){ win.alert('There is nothing to export yet.'); return; }
    a = win.document.createElement('a');
    a.href = win.URL.createObjectURL(new win.Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = 'gt_tracker_' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '.json';
    a.click();
    win.URL.revokeObjectURL(a.href);
  }

  // What a backup file holds, in words for the confirm: how many careers, which schema it was written in, and whether this app will update it.
  function describeBackup(obj, version){
    var n = (obj.careers || []).length, v = obj.schema_version;
    return n + (n === 1 ? ' career' : ' careers') + ', saved in format ' + v + (v < version ? ' (older: it will be brought up to format ' + version + ' as it loads)' : '') + '.';
  }
  // A backup file replaces everything the app holds. Anything already here is offered as a backup first, since it is about to be overwritten.
  function restore(obj){
    var s = store(), ids, held = s.index().length;
    if(!win.confirm('Import this backup? It holds ' + describeBackup(obj, win.GT7Schema.VERSION) + '\nYour current data will be replaced.')) return;
    if(held && win.confirm('Save a backup of what is here now before it is replaced?')) exportBackup();
    try{
      ids = s.importAll(obj, { replace: true });
      s.index().forEach(function(c){ if(ids.indexOf(c.id) < 0) s.remove(c.id); });
      s.setCurrent(ids.indexOf(s.current()) >= 0 ? s.current() : ids[0]);
    }catch(e){ win.alert('Import failed: ' + e.message); return; }
    win.GT7Prefs.ui.clearAll();
    reloadWith('Backup imported.');
  }

  // name: what the player already called the career (from the New career form); a progress file then keeps it instead of a default.
  function pickFile(name){
    var inp = win.document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = function(){
      var f = inp.files && inp.files[0], rd;
      if(!f) return;
      rd = new win.FileReader();
      rd.onload = function(){
        var obj;
        try{ obj = JSON.parse(String(rd.result)); }catch(e){ win.alert('That file could not be read as JSON.'); return; }
        if(obj && obj.format === 'gt7-import') previewProgress(obj, name);
        else if(obj && Array.isArray(obj.careers) && typeof obj.schema_version === 'number') restore(obj);
        else win.alert('This does not look like a GT Tracker backup or progress file.');
      };
      rd.readAsText(f);
    };
    inp.click();
  }

  // ── Progress file ──────────────────────────────────────────────────────
  function show(html){
    var o = win.document.getElementById(DIALOG);
    if(!o){
      o = win.document.createElement('div'); o.id = DIALOG;
      o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:99999;display:flex;align-items:center;justify-content:center';
      win.document.body.appendChild(o);
    }
    o.innerHTML = '<div class="card" style="max-width:520px;width:92%;padding:22px">' + html + '</div>';
  }
  function close(){ var o = win.document.getElementById(DIALOG); if(o) o.remove(); }
  function closeRow(){ return '<div class="gtw-actions"><button class="btn-ghost" onclick="GT7Files.close()">Close</button></div>'; }

  function previewProgress(obj, name){
    var r = win.GT7Importer.parse(obj, win.GT7Data), pv;
    if(!r.plan){
      show('<div class="card-title">Import progress</div><div class="gtw-dim">This file has problems, so nothing was imported.</div>' +
        '<div class="gtw-dim" style="white-space:pre-wrap;margin:10px 0">' + esc(r.errors.join('\n')) + '</div>' + closeRow());
      return;
    }
    pending = r.plan; pendingName = name || '';
    pv = win.GT7Importer.preview(r.plan, win.GT7Data, r.warnings);
    show('<div class="card-title">Import progress</div><div class="gtw-dim">This is what the file will set up as a new career. Nothing is saved until you press Import.</div>' +
      '<div id="gt-imp-text" style="white-space:pre-wrap;margin:10px 0;max-height:46vh;overflow:auto">' + esc(pv.text) + '</div>' +
      '<div class="gtw-actions"><button class="btn-ghost" onclick="GT7Files.close()">Cancel</button><button class="btn" id="gt-imp-go" onclick="GT7Files.commitProgress()">Import</button></div>');
  }
  function commitProgress(){
    if(!pending) return;
    flush();
    try{ win.GT7Importer.commit(store(), pending, win.GT7Data, { name: pendingName }); }
    catch(e){ show('<div class="card-title">Import progress</div><div class="gtw-dim">' + esc(e.message) + '</div>' + closeRow()); pending = null; return; }
    pending = null; close();
    try{ win.GT7Prefs.settings.set('theme', 'integrale'); }catch(e){}   // an imported career is an Integrale career
    reloadWith('Progress imported as a new career.');
  }
  // The Storage card on the Settings page.
  function settingsHtml(){
    return '<div class="card gtw-card"><div class="card-title">Storage</div>' +
      '<div class="gtw-row"><button class="btn-ghost" onclick="GT7Files.exportBackup()">Export backup</button>' +
      '<span class="gtw-dim">Saves every career to a file you can keep or move to another computer.</span></div>' +
      '<div class="gtw-row"><button class="btn-ghost" onclick="GT7Files.pickFile()">Import</button>' +
      '<span class="gtw-dim">Restores a backup file, or starts a new career from a progress file (credits, garage, licenses and where you are in the league).</span></div>';
  }

  win.GT7Files = { describeBackup: describeBackup, exportBackup: exportBackup, pickFile: pickFile, close: close, commitProgress: commitProgress, settingsHtml: settingsHtml };
})(window);

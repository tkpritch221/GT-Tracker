/* files.js
 * GT7Files: getting careers in and out of the app as files. Drives the Storage card on the Settings page.
 *   exportBackup()    downloads every career as one dated JSON file (the Store's export shape, plus a presets section when the player has saved presets)
 *   pickFile()        opens a backup file and replaces what the app holds with it
 * Needs: store.js and the page's GT7App (the model whose store holds the careers). Plain <script> (window.GT7Files).
 */
(function(win){
  
  function store(){ return win.GT7App.model.store; }
  var esc = win.GT7Util.esc;
  function reloadWith(msg){ win.sessionStorage.setItem('gt_reset_toast', msg); win.location.reload(); }
  function flush(){ win.saveState(); }   // what is on screen goes into the documents first

  function exportBackup(){
    var data, a, d = new Date();
    flush();
    data = store().exportAll();
    if(!data.careers.length){ win.alert('There is nothing to export yet.'); return; }
    if(win.GT7Presets && win.GT7Presets.list().length) data.presets = win.GT7Presets.backupPart();   // the player's saved free-play presets ride along
    a = win.document.createElement('a');
    a.href = win.URL.createObjectURL(new win.Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = 'gt_tracker_' + d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0') + '.json';
    a.click();
    win.URL.revokeObjectURL(a.href);
  }

  // What a backup file holds, in words for the confirm: how many careers. The file's format is the app's business, never the player's.
  function describeBackup(obj){
    var n = (obj.careers || []).length;
    return n + (n === 1 ? ' career' : ' careers') + '.';
  }
  // What a failed import says to the player: a plain sentence. The store's own messages name file formats and fields, which are not the player's concern.
  function plainFailure(e){
    if(e && e.name === 'Unsupported') return 'This file was saved by a newer version of GT Tracker than this one. Update the app, then import it again. Nothing was changed.';
    if(e && e.name === 'Invalid') return 'This file is damaged or is not a GT Tracker file, so nothing was imported.';
    return 'This file could not be imported, and nothing was changed.';
  }
  // A backup file replaces everything the app holds. Anything already here is offered as a backup first, since it is about to be overwritten.
  function restore(obj){
    var s = store(), ids, held = s.index().length;
    if(!win.confirm('Import this backup? It holds ' + describeBackup(obj) + '\nYour current data will be replaced.')) return;
    if(held && win.confirm('Save a backup of what is here now before it is replaced?')) exportBackup();
    try{
      ids = s.importAll(obj, { replace: true });
      s.index().forEach(function(c){ if(ids.indexOf(c.id) < 0) s.remove(c.id); });
      s.setCurrent(ids.indexOf(s.current()) >= 0 ? s.current() : ids[0]);
      if(win.GT7Presets && obj.presets) win.GT7Presets.restoreBackup(obj.presets);   // a backup without a presets section leaves the player's presets alone
    }catch(e){ win.alert(plainFailure(e)); return; }
    win.GT7Prefs.ui.clearAll();
    reloadWith('Backup imported.');
  }

  function pickFile(){
    var inp = win.document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = function(){
      var f = inp.files && inp.files[0], rd;
      if(!f) return;
      rd = new win.FileReader();
      rd.onload = function(){
        var obj;
        try{ obj = JSON.parse(String(rd.result)); }catch(e){ win.alert('That file could not be read as JSON.'); return; }
        if(obj && Array.isArray(obj.careers) && typeof obj.schema_version === 'number') restore(obj);
        else win.alert('This does not look like a GT Tracker backup.');
      };
      rd.readAsText(f);
    };
    inp.click();
  }

  // How full the browser's store is, in words: the app's careers together against the roughly 5 MB a browser gives a site, and each career's share.
  function usageHtml(){
    var u; try{ u = store().usage(); }catch(e){ return ''; }
    var mb = function(n){ return (n / 1048576).toFixed(1) + ' MB'; }, pct = Math.round(100 * u.total / u.limit), warn = pct >= 80;
    return '<div class="gtw-row"><span' + (warn ? ' style="color:var(--amber)"' : '') + '><b>' + mb(u.total) + '</b> of about ' + mb(u.limit) + ' used (' + pct + '%).' +
      (warn ? ' Nearly full: export a backup, then delete careers you no longer need on the Careers page, or a race will not save.' : '') + '</span></div>' +
      (u.careers.length > 1 ? '<div class="gtw-dim">' + u.careers.map(function(c){ return esc(c.name) + ' ' + mb(c.bytes); }).join(' · ') + '</div>' : '');
  }
  // The Storage card on the Settings page.
  function settingsHtml(){
    return '<div class="card gtw-card"><div class="card-title">Storage</div>' + usageHtml() +
      '<div class="gtw-row"><button class="btn-ghost" onclick="GT7Files.exportBackup()">Export backup</button>' +
      '<span class="gtw-dim">Saves every career to a file you can keep or move to another computer.</span></div>' +
      '<div class="gtw-row"><button class="btn-ghost" onclick="GT7Files.pickFile()">Import</button>' +
      '<span class="gtw-dim">Restores everything from a backup file.</span></div>' +
      (win.GT7Career && win.GT7Career.condenseHtml ? win.GT7Career.condenseHtml() : '') +
      '</div>';
  }

  win.GT7Files = { plainFailure: plainFailure, describeBackup: describeBackup, exportBackup: exportBackup, pickFile: pickFile, settingsHtml: settingsHtml };
})(window);

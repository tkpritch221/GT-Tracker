/* clip.js
 * Records the shared GT7 window to a .webm download so a real session can be replayed offline.
 */
(function(root){
  'use strict';
  var rec = null, chunks = [], t0 = 0, n = 0, tick = null, onChange = function(){};

  function stream(){ var w = root.GT7Bridge && GT7Bridge._state.watcher; return w && w.stream && w.stream(); }
  function pad(x){ return (x < 10 ? '0' : '') + x; }

  function save(){
    var d = new Date(), type = rec.mimeType || 'video/webm';
    var blob = new Blob(chunks, { type: type });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'gt7-clip-' + (++n) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '.webm';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 60000);
  }

  function toggle(){
    if(rec){ rec.stop(); return; }
    var s = stream();
    if(!s){ alert('Start watching first, then record.'); return; }
    var opts = { videoBitsPerSecond: 12000000 };
    ['video/webm;codecs=vp9', 'video/webm'].some(function(m){ if(MediaRecorder.isTypeSupported(m)){ opts.mimeType = m; return true; } });
    chunks = []; rec = new MediaRecorder(s, opts);
    rec.ondataavailable = function(e){ if(e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = function(){ clearInterval(tick); save(); rec = null; onChange(); };
    rec.start(1000); t0 = Date.now();
    tick = setInterval(onChange, 1000);
    onChange();
  }

  root.GT7Clip = {
    toggle: toggle,
    isRecording: function(){ return !!rec; },
    seconds: function(){ return rec ? Math.round((Date.now() - t0) / 1000) : 0; },
    onChange: function(f){ onChange = f; }
  };
})(self);

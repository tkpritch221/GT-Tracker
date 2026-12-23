/* watch.js
 * Browser side of "Watch GT7": captures a window with getDisplayMedia, OCRs the whole frame
 * whenever it changes, and asks Core.findBoard whether a leaderboard is in it. Nothing depends
 * on the capture size, window borders or where the table sits: the text decides. Frames that
 * show a board are merged; when the board goes away (you pressed Next) the result is reported.
 * Requires: the GT Tracker launcher serving this page (its screen reader answers /ocr on the same port), scrape-core.js.
 *
 *   var w = GT7Watch.create({ onStatus, onFrame, onResult, onDiag });
 *   await w.start();            // opens the browser's window picker (one click)
 *   w.stop();
 *
 * cfg.carNames (optional) is the list of car names the game can show; the Race Settings list's car lines are matched to it.
 * cfg.getMe() (optional) names the player, who is the one row the list does not show as a driver.
 * Frames are pulled from the track directly (MediaStreamTrackProcessor) when the
 * browser has it, and ticks come from a Worker, so a background tab keeps working.
 * For tests, w.attachStream(mediaStream) skips the picker.
 */
(function(root){
  var Core = root.GT7Core;
  var SAMPLE_MS = 400;          // how often we look at the frame
  var PX_DELTA = 30;            // a pixel "changed" if its luminance moved more than this (0-255)
  var CHANGED_FRAC = 0.006;     // over 0.6% of pixels changed since the last read = worth reading again
  var IDLE_READ_MS = 3000;      // with nothing on screen to react to, still read this often
  var GONE_READS = 2;           // reads without a board = the screen is closed
  var ORDER_GONE_MS = 8000;     // Change Grid Order: a slow tick-down may dip out of recognition for a moment
  var MAX_W = 1600;             // names read fine at 720p; downscale bigger captures to bound OCR time

  function create(cfg){
    cfg = cfg || {};
    var say = cfg.onStatus || function(){};
    var diag = cfg.onDiag || function(){};
    var matchCar = cfg.carNames && cfg.carNames.length ? Core.carMatcher(cfg.carNames, cfg.carAliases) : null;
    var st = {
      stream: null, video: null, frame: null, vw: 0, vh: 0, canvas: null, ctx: null, tiny: null, tctx: null,
      timerWorker: null, timer: null, busy: false, reader: null, running: false,
      active: false, seenAt: 0, kind: null, flipKind: null, flipCount: 0, goneCount: 0, lastReadTiny: null, lastReadAt: 0,
      merger: null, only: null, venue: '', ocrCount: 0, framesIn: 0, lastFrameAt: 0, ticks: 0, holesFilled: 0, lastRead: null
    };

    // The screen reader is whichever engine the GT Tracker launcher provides on this page's port (Apple Vision on a Mac,
    // the system OCR on Windows). The page only needs the launcher to answer, and says which engine it found.
    async function ensureEngine(){
      var engine = '';
      try{ var r = await fetch('/ocr/ping', { cache: 'no-store' }); if(r.ok) engine = (await r.json()).engine || ''; }catch(e){}
      if(!engine) throw new Error('Watch GT7 needs a screen reader from the GT Tracker launcher. The Mac launcher has one; the Windows launcher does not yet, so on Windows enter grids and results by hand. (On a Mac, open the tracker through the launcher, not as a plain file.)');
      say('Reading the screen with ' + engine + '.');
    }
    // Text lines of a canvas from the launcher's engine: [{text, x0, y0, x1, y1}] in the canvas's own pixels, top to bottom.
    async function readLines(c){
      var blob = await new Promise(function(r){ c.toBlob(r, 'image/jpeg', 0.92); });
      var res = await fetch('/ocr', { method: 'POST', body: blob });
      if(!res.ok) throw new Error('The screen reader answered ' + res.status);
      var j = await res.json();
      if(j.error) throw new Error(j.error);
      return j.lines.sort(function(a, b){ return a.y0 - b.y0 || a.x0 - b.x0; });
    }
    // One line (or a few) of text from a prepared canvas.
    async function readCanvas(c){
      return (await readLines(c)).map(function(l){ return l.text; }).join(' ').trim();
    }

    // ── Frame source ───────────────────────────────────────────────────────
    // A hidden or covered tab stops painting <video>, which would freeze drawImage(video).
    // MediaStreamTrackProcessor hands over frames regardless of painting.
    function src(){ return st.frame || st.video; }
    function srcSize(){
      if(st.frame) return { w: st.frame.displayWidth, h: st.frame.displayHeight };
      return { w: st.video.videoWidth, h: st.video.videoHeight };
    }
    async function pump(track){
      var proc = new root.MediaStreamTrackProcessor({ track: track });
      st.reader = proc.readable.getReader();
      for(;;){
        var r = await st.reader.read();
        if(r.done) break;
        if(st.frame) st.frame.close();
        st.frame = r.value; st.framesIn++; st.lastFrameAt = Date.now();
      }
    }

    // A Worker's timer is not throttled when the tab is in the background.
    function startTimer(){
      try{
        var blob = new Blob(['setInterval(function(){postMessage(1)},' + SAMPLE_MS + ')'], { type: 'text/javascript' });
        st.timerWorker = new Worker(URL.createObjectURL(blob));
        st.timerWorker.onmessage = tick;
      }catch(e){ st.timer = setInterval(tick, SAMPLE_MS); }
    }

    async function attachStream(stream){
      clearCapture();
      st.stream = stream;
      var track = stream.getVideoTracks()[0];
      var v = st.video = document.createElement('video');
      v.muted = true; v.playsInline = true; v.srcObject = stream;
      await v.play();
      if(!v.videoWidth) await new Promise(function(r){ v.onloadedmetadata = r; });
      if(root.MediaStreamTrackProcessor && track){ pump(track).catch(function(e){ console.warn('frame pump ended', e); st.frame = null; }); }
      st.canvas = document.createElement('canvas');
      st.ctx = st.canvas.getContext('2d', { willReadFrequently: true });
      st.snap = document.createElement('canvas');
      st.tiny = document.createElement('canvas'); st.tiny.width = 192; st.tiny.height = 108;
      st.tctx = st.tiny.getContext('2d', { willReadFrequently: true });
      stream.getVideoTracks().forEach(function(t){ t.addEventListener('ended', function(){ stop(); }); });
      await ensureEngine();
      st.running = true;
      startTimer();
      say('Watching. Waiting for a results screen…');
    }

    async function start(){
      var stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 10 }, audio: false });
      return attachStream(stream);
    }

    // Everything a capture leaves behind. A stop or a new stream starts clean, so an old scan limit or a half-open capture cannot make the watcher ignore the next finish screen.
    function clearCapture(){
      st.scanning = false; st.hold = false; st.active = false; st.kind = null; st.goneCount = 0; st.flipKind = null; st.flipCount = 0;
      st.lastReadTiny = null; st.merger = null; st.only = null;
    }
    function stop(){
      clearCapture();
      if(st.timer) clearInterval(st.timer);
      if(st.timerWorker) st.timerWorker.terminate();
      st.timer = st.timerWorker = null; st.running = false;
      if(st.reader) try{ st.reader.cancel(); }catch(e){}
      if(st.frame){ st.frame.close(); st.frame = null; }
      if(st.stream) st.stream.getTracks().forEach(function(t){ t.stop(); });
      st.stream = null;
      say('Stopped.');
    }

    // ── Looking at the frame ───────────────────────────────────────────────
    // Fraction of pixels that changed noticeably. (A mean difference averages
    // away the text changes between two result lists on the same layout.)
    function diff(a, b){
      if(!a || !b) return 1;
      var n = 0; for(var i = 0; i < a.length; i++) if(Math.abs(a[i] - b[i]) > PX_DELTA) n++;
      return n / a.length;
    }
    function grabTiny(){
      st.tctx.drawImage(src(), 0, 0, 192, 108);
      st.tpx = st.tctx.getImageData(0, 0, 192, 108).data;
      var d = st.tpx, out = new Float32Array(192 * 108);
      for(var i = 0; i < out.length; i++) out[i] = 0.299 * d[i*4] + 0.587 * d[i*4+1] + 0.114 * d[i*4+2];
      return out;
    }

    async function ocrFrame(){
      var sz = srcSize(); st.vw = sz.w; st.vh = sz.h;
      var scale = sz.w > MAX_W ? MAX_W / sz.w : 1;
      st.canvas.width = Math.round(sz.w * scale); st.canvas.height = Math.round(sz.h * scale);
      // keep a full-size copy: the screen keeps moving while OCR runs, and the name-strip re-read
      // must look at the same moment the board was read
      st.snap.width = sz.w; st.snap.height = sz.h; st.snap.getContext('2d').drawImage(src(), 0, 0);
      st.ctx.drawImage(st.snap, 0, 0, st.canvas.width, st.canvas.height);
      var k = st.canvas.width / sz.w;                  // the reader gets the full-size snapshot; lines are scaled to the OCR canvas
      var lines = (await readLines(st.snap)).map(function(l){
        return { text: l.text.trim(), bbox: { x0: l.x0 * k, y0: l.y0 * k, x1: l.x1 * k, y1: l.y1 * k } };
      });
      st.ocrCount++;
      return { lines: lines, W: st.canvas.width, H: st.canvas.height };
    }

    // A name the full-frame pass missed: re-read just that strip, enlarged, light-on-dark flipped to
    // dark-on-light, as a single line of text.
    async function readStrip(hole, o){
      var sx = hole.nameBand[0] * st.vw, sw = (hole.nameBand[1] - hole.nameBand[0]) * st.vw;
      var sy = hole.bandY[0] * st.vh, sh = (hole.bandY[1] - hole.bandY[0]) * st.vh;
      var k = Math.min(4, Math.max(1, 72 / sh)), pad = 12, c = document.createElement('canvas');
      c.width = Math.round(sw * k) + pad * 2; c.height = Math.round(sh * k) + pad * 2;
      var g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(st.snap, sx, sy, sw, sh, pad, pad, c.width - pad * 2, c.height - pad * 2);
      var img = g.getImageData(0, 0, c.width, c.height), d = img.data;
      for(var i = 0; i < d.length; i += 4){
        var v = 255 - Math.max(d[i], d[i+1], d[i+2]); d[i] = d[i+1] = d[i+2] = v;
      }
      g.putImageData(img, 0, 0);
      return readCanvas(c);
    }
    // Leaderboard rows whose name the full-frame pass missed are re-read from their strip. The player's row is the one whose name is drawn in a
    // colour (see Core.colourfulRow); it is marked first, so a row that cannot be read as text still comes out as the player, under the name the player typed.
    // A pace car, when ticked, is set aside after the merge (Core.applyRabbit), the same for every scan; the colour test never picks it because only the player is coloured.
    async function fillHoles(board, o){
      var rows = board.rows, me = cfg.getMe && cfg.getMe(), unread = [];
      var box = board.slots.map(function(y){ return { x0: board.nameX, x1: board.nameX + 0.1, y0: y - board.pitch * 0.3, y1: y + board.pitch * 0.3 }; });
      var snap = st.snap.getContext('2d').getImageData(0, 0, st.vw, st.vh), hit = Core.colourfulRow(snap.data, st.vw, st.vh, box), mine = hit >= 0 ? board.slots[hit] : null;
      var isMine = function(y){ return mine !== null && Math.abs(y - mine) < board.pitch * 0.3; };
      for(var i = 0; i < board.holes.length; i++){
        var hole = board.holes[i];
        if(isMine(hole.fy) && me){ rows = Core.rowFromText(hole, me, rows, o.H); st.holesFilled++; continue; }
        var next = Core.rowFromText(hole, await readStrip(hole, o), rows, o.H);
        if(next.length > rows.length){ rows = next; st.holesFilled++; } else unread.push(hole);
      }
      return rows.map(function(r){ return isMine(r.y) ? Object.assign({}, r, { isMe: true, name: me || r.name, key: me ? Core.driverKey(me) : r.key }) : r; });
    }

    // ── Race Settings (Change Grid Order) ──────────────────────────────────────────────────
    // The list is a column of rows on a fixed pitch, each with a white rank badge. The badges give the
    // row slots; each slot's name and car are then taken from the lines read. Returns one read per slot (see
    // Core.parseOrderRow), or null when the badges cannot be found.
    function badgeRuns(L){
      var W = st.vw, H = st.vh, x0 = Math.round(L.badge[0] * W), x1 = Math.max(x0 + 3, Math.round(L.badge[1] * W));
      var y0 = Math.round(L.y0 * H), y1 = Math.round(L.y1 * H), w = x1 - x0;
      var d = st.snap.getContext('2d').getImageData(x0, y0, w, y1 - y0).data, runs = [], start = -1;
      for(var j = 0; j <= y1 - y0; j++){
        var white = 0;
        if(j < y1 - y0) for(var i = 0; i < w; i++){ var o = (j * w + i) * 4; if(d[o] + d[o + 1] + d[o + 2] > 570) white++; }
        var on = white >= w * 0.75;
        if(on && start < 0) start = j;
        if(!on && start >= 0){ runs.push({ y0: start + y0, y1: j + y0 }); start = -1; }
      }
      return runs;
    }
    // The whole frame is already read: each slot takes the lines that sit in its name band and
    // in its car band (a line can come back in pieces, so pieces on one band are joined left to right).
    function readOrderFromLines(lines, slots, L){
      var k = st.canvas.width / st.vw, x0 = L.text[0] * st.vw - 0.02 * st.vw, x1 = L.car[1] * st.vw, bh = slots.badge, reads = [];
      function band(y0, y1, minX){
        return lines.filter(function(l){ var cy = (l.bbox.y0 + l.bbox.y1) / 2 / k; return cy >= y0 && cy < y1 && l.bbox.x0 / k >= minX && l.bbox.x0 / k < x1; })
          .sort(function(a, b){ return a.bbox.x0 - b.bbox.x0; }).map(function(l){ return l.text; }).join(' ').trim();
      }
      // the grid numbers in the badges: read where Vision sees them, the rest follow from the slot order
      var bx = L.badge[0] * st.vw, seen = [];
      slots.tops.forEach(function(top, i){
        var t = lines.filter(function(l){ var cy = (l.bbox.y0 + l.bbox.y1) / 2 / k; return cy >= top && cy < top + bh && l.bbox.x0 / k >= bx - 12 && l.bbox.x0 / k < bx + 90 && /^\d{1,2}$/.test(l.text); })[0];
        if(t) seen.push({ i: i, n: parseInt(t.text, 10) });
      });
      var first = Core.slotOffset(seen), seenAt = {};
      seen.forEach(function(s){ seenAt[s.i] = true; });
      var snap = st.snap.getContext('2d').getImageData(0, 0, st.vw, st.vh), me = Core.colourfulRow(snap.data, st.vw, st.vh, slots.tops.map(function(top){
        return { x0: L.text[0], x1: L.text[0] + 0.12, y0: top / st.vh, y1: (top + bh * 0.9) / st.vh };
      }));
      slots.tops.forEach(function(top, i){
        var row = Core.parseOrderRow(band(top - 3, top + bh + 3, x0), '', null);
        row.me = i === me;
        row.car = Core.parseOrderRow('', band(top + bh + 3, top + slots.pitch - 3, L.car[0] * st.vw - 0.01 * st.vw), matchCar).car;
        row.seen = !!seenAt[i];
        if(first !== null) row.num = first + i;
        reads.push(row);
      });
      return reads;
    }
    // The Change Grid Order screen as rows, or null when no badge column is on screen or the list could not be read. The column is found
    // from a shrunk copy of the frame (no word on screen is needed), then the full-size snapshot is read down the badge strip for the row slots.
    function findOrderColumn(){
      var w = 400, h = Math.max(1, Math.round(w * st.vh / st.vw)), c = st.otiny || (st.otiny = document.createElement('canvas'));
      c.width = w; c.height = h;
      var g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(st.snap, 0, 0, w, h);
      return Core.findBadgeColumn(g.getImageData(0, 0, w, h).data, w, h);
    }
    async function readOrderRows(lines){
      var col = findOrderColumn();
      if(!col) return null;
      var L = Core.orderLayout(col.x, col.runs[0].y0), runs = badgeRuns(L), slots = Core.findRowSlots(runs, L.y0 * st.vh, L.y1 * st.vh);
      st.badges = runs.map(function(r){ return r.y1 - r.y0; }); st.slotN = slots ? slots.tops.length : 0; st.readN = 0;
      if(!slots) return null;
      st.orderGeom = { L: L, slots: slots };
      var reads = readOrderFromLines(lines, slots, L);
      if(root.GT7Icons) root.GT7Icons.capture(st.snap, st.orderGeom, reads);   // car thumbnails (tracker/icons.js)
      st.readN = reads.filter(function(r){ return r.name; }).length;
      return Core.assembleOrderRows(reads, cfg.getMe && cfg.getMe(), cfg.hasRabbit && cfg.hasRabbit());
    }

    function report(state){
      diag({
        state: state, video: st.vw + 'x' + st.vh, framesIn: st.framesIn,
        frameAgeMs: st.lastFrameAt ? Date.now() - st.lastFrameAt : null, viaProcessor: !!st.frame,
        visible: document.visibilityState, ocr: st.ocrCount, holes: st.holesFilled, read: st.lastRead,
        ticks: st.ticks, active: st.active, screen: st.kind
      });
    }

    async function tick(){
      st.ticks++;
      if(!st.running || st.busy) return;
      st.busy = true;
      try{
        var sz = src() && srcSize();
        if(!sz || !sz.w){ report('no video yet'); return; }
        var now = grabTiny(), since = Date.now() - st.lastReadAt;
        // The post-race table is the only screen with the purple fastest-lap bar under it, so the bar is both the cue to read and where the table ends.
        // It is looked for on every tick (a few thousand pixels). Between races nothing is read: the full read only runs for a screen with the bar,
        // for a capture already open, and for a manual scan, which reads whatever screen is up.
        var bar = Core.findPurpleBar(st.tpx, 192, 108);
        var changed = diff(now, st.lastReadTiny) >= CHANGED_FRAC;
        var due = (bar || st.active || st.scanning) && (changed || since >= IDLE_READ_MS);
        if(!due){ report(st.active ? 'board on screen, nothing new' : 'watching'); return; }

        report('reading');
        var o = await ocrFrame();
        st.lastReadTiny = now; st.lastReadAt = Date.now();
        // The screen decides the reader. A post-race table has the purple bar under it and is read as a table. A manual scan with no bar looks for the
        // Race Settings list (a column of white badges) and reads it by its slots. The grid list is never taken without a scan.
        var board = null, order = false;
        if(st.scanning && !bar){
          var orows = await readOrderRows(o.lines);
          if(orows){
            order = true; st.seenAt = Date.now();
            if(orows.length >= 2) board = { rows: orows, venue: '' };
            else {
              st.lastRead = { lines: o.lines.length, rows: 0, board: false, order: true, badges: st.badges, slots: st.slotN, named: st.readN };
              report('Race Settings list in view, waiting for the table'); return;
            }
          }
        }
        if(!board) board = Core.findBoard(o.lines, o.W, o.H, bar ? bar.y0 : null);
        st.lastRead = { lines: o.lines.length, rows: board ? board.rows.length : 0, board: !!board, order: order, bar: !!bar };
        if(!board){
          var gone = st.hold ? false : st.kind === 'order' ? Date.now() - st.seenAt > ORDER_GONE_MS : ++st.goneCount >= GONE_READS;
          if(st.active && gone && !st.scanning) finish('closed');
          report(st.active ? 'board going away' : 'no leaderboard in view');
          return;
        }
        st.goneCount = 0; st.seenAt = Date.now();
        var kind = order ? 'order' : 'result';
        if(st.only && kind !== st.only){ report('not the ' + st.only + ' screen: waiting'); return; }
        // The grid list and a results table are different readers: when one replaces the other, close the first capture.
        // Two reads in a row must agree, so one misread does not split a capture.
        if(st.active && kind !== st.kind && !st.scanning){
          st.flipCount = st.flipKind === kind ? st.flipCount + 1 : 1; st.flipKind = kind;
          if(st.flipCount >= 2) finish('changed screen'); else { report('board seen, checking screen type'); return; }
        } else { st.flipKind = null; st.flipCount = 0; }
        if(!st.active){
          st.active = true; st.kind = kind; st.merger = new Core.FrameMerger(); st.venue = '';
          if(!st.scanning) say(kind === 'order' ? 'Race Settings list found. Scroll the whole list; it is handed over when the screen closes.' : 'Leaderboard found (Race Result screen). Scroll through the list.');
        }
        if(!st.venue && board.venue) st.venue = board.venue;
        if(order){
          // rows carrying their printed grid number go straight to their place; without numbers they are aligned by name
          if(board.rows.every(function(r){ return r.num; })) st.merger.addNumbered(board.rows);
          else Core.gridFrames(board.rows).forEach(function(f){ st.merger.addFrame(f); });
        }
        else st.merger.addFrame(await fillHoles(board, o));
        var r = st.merger.result();
        if(cfg.onFrame) cfg.onFrame({ rows: r.rows, topAnchored: r.topAnchored, frames: r.frames, title: '', venue: st.venue });
        report('captured ' + r.rows.length + ' rows');
      }catch(e){
        say('Watch error: ' + (e && e.message || e));
        console.error(e);
      }finally{
        st.busy = false;
      }
    }

    function finish(reason){
      if(!st.active) return;
      var merged = st.merger.result();
      var meta = { title: '', venue: st.venue, screen: st.kind, reason: reason, ocrFrames: st.merger.frames, at: Date.now() };
      var was = st.kind;
      st.lastCapture = { kind: was, rows: merged.rows.length, reason: reason, at: Date.now() };
      st.hold = false; st.active = false; st.kind = null; st.goneCount = 0; st.flipKind = null; st.flipCount = 0; st.lastReadTiny = null; st.merger = null;
      // Closing the Change Grid Order list is not the end of watching: the finish screen is still looked for.
      say(was === 'order' ? 'Grid captured (' + merged.rows.length + '). Still watching for the finish.' : 'Results screen closed. Captured ' + merged.rows.length + ' rows.');
      if(cfg.onResult) cfg.onResult(merged, meta);
    }

    var api = {
      start: start, stop: stop, attachStream: attachStream,
      // Scan: one capture that stays open, whatever the screen does, until stopScan() hands it over.
      // Starting always begins from nothing, so a scan again wipes the last attempt.
      // `only`: take just that screen kind ('order' for the Race Settings list); omitted, any screen is taken.
      startScan: function(only){
        api.reset(); st.scanning = true; st.only = only || null; st.ocrCount = 0; if(root.GT7Icons) root.GT7Icons.resetTally();
      },
      stopScan: function(){
        st.scanning = false;
        if(st.active) finish('manual'); else if(cfg.onResult) cfg.onResult({ rows: [], topAnchored: false, frames: 0 }, { screen: null, reason: 'empty', at: Date.now() });
        st.only = null;   // a scan that was limited to one screen (the grid) must not keep the watcher from the finish screen after it
      },
      isScanning: function(){ return !!st.scanning; },
      // Drop a half-read capture without handing it over, so the next screen starts clean.
      reset: function(){
        clearCapture();
        if(cfg.onFrame) cfg.onFrame({ rows: [], topAnchored: false, frames: 0, title: '', venue: '' });
      },
      _state: st,   // for tests only
      isRunning: function(){ return st.running; },
      stream: function(){ return st.stream; },
      stats: function(){ return { ocrCount: st.ocrCount, active: st.active, scanning: !!st.scanning, running: !!st.running, hold: !!st.hold, only: st.only, kind: st.kind, last: st.lastCapture || null, ticks: st.ticks }; }
    };
    return api;
  }

  root.GT7Watch = { create: create };
})(typeof self !== 'undefined' ? self : this);

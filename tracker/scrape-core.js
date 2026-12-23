/* scrape-core.js
 * Pure logic for turning GT7 results-screen OCR into a finishing order.
 * No DOM, no storage: loaded as a plain <script> in the app (window.GT7Core)
 * and require()d by the node tests.
 *
 * Pipeline:  OCR lines -> detectResultScreen -> buildRows -> FrameMerger
 *            -> applyRabbit -> matchToRoster -> fillMissing -> validate
 */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory();
  else root.GT7Core = factory();
})(typeof self !== 'undefined' ? self : this, function(){

  // ── Names ────────────────────────────────────────────────────────────────
  // GT7 shows a driver as "(NAT) F. Lastname" (AI model that supports flags),
  // plain "F. Lastname" (the player, flag shown as an icon), or whatever the
  // user typed into the AI name field: "<number> F. Lastname" or
  // "NAT F. Lastname" (3-letter code replacing the number, 16 char limit).
  function stripDiacritics(s){
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
  }

  function parseDriverText(raw){
    var text = stripDiacritics(raw).replace(/[|_~`]+/g, ' ').replace(/\s+/g, ' ').trim();
    var out = { raw: raw, nat: '', number: '', display: '', key: '' };
    var m;
    text = text.replace(/^\W*\d{0,2}\]\s*/, '');          // a position badge read as "20]"
    if((m = text.match(/^[^()]{0,14}\(\s*([A-Za-z0-9]{3})\s*\)\s*/))){ out.nat = m[1].toUpperCase(); text = text.slice(m[0].length); }
    // the same tag with a bracket lost to OCR: "USA) J. Paul", "IMCO) O. Beretta", "(FRA JP Jarer"
    if(!out.nat && (m = text.match(/^(?:[^A-Za-z]*\d{0,2}[^A-Za-z]*)?(?:[A-Za-z]{1,2}\)\s*)?[(\[{I]?\s*([A-Z]{3})\s*[)\]}]\s*(?=\S)/) || text.match(/^[^A-Za-z]*[(\[{]\s*([A-Z]{3})\s+(?=\S)/))){ out.nat = m[1]; text = text.slice(m[0].length); }
    if((m = text.match(/^#?(\d{1,3})\s+(?=\S)/))){ out.number = m[1]; text = text.slice(m[0].length); }
    // "GBR T. Sugden": 3 capitals then an initial. Only when an initial follows,
    // so a surname like "BMW Racing" is not mistaken for a nationality.
    if(!out.nat && (m = text.match(/^([A-Z]{3})\s+(?=[A-Z]\.)/))){ out.nat = m[1]; text = text.slice(m[0].length); }
    text = text.replace(/[^A-Za-z.'\-]+$/, '');       // trailing marks (fastest-lap badge, etc.)
    out.display = text.trim();
    out.key = nameKey(out.display);
    return out;
  }

  function nameKey(s){
    return stripDiacritics(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  // One driver, one key: first initial + the rest of the name, so "H. Ueda" (the game) and "Hideo Ueda" (a full
  // name kept for bios) are the same driver. A single word keeps its whole key.
  function driverKey(name){
    var w = parseDriverText(name).display.split(/\s+/).filter(Boolean);
    return w.length > 1 ? nameKey(w[0].charAt(0) + w.slice(1).join('')) : nameKey(w[0] || '');
  }
  // The index of the roster driver (entries with a .name) that `name` most resembles, or -1 below `min`.
  function findDriver(drivers, name, min){
    var k = driverKey(name), best = -1, bs = 0;
    if(!k) return -1;
    (drivers || []).forEach(function(d, i){ var x = similarity(k, driverKey(d.name)); if(x > bs){ bs = x; best = i; } });
    return bs >= min ? best : -1;
  }
  // The roster seat of the player (a stricter bar than a scanned row: a wrong guess hands someone else's results over), or null.
  // How the leaderboards write a driver: "H. Ueda".
  function shortName(name){
    var w = parseDriverText(name).display.split(/\s+/).filter(Boolean);
    return w.length > 1 ? w[0].charAt(0).toUpperCase() + '. ' + w.slice(1).join(' ') : (w[0] || '');
  }

  function lev(a, b){
    if(a === b) return 0;
    if(!a.length) return b.length;
    if(!b.length) return a.length;
    var prev = [], cur = [], i, j;
    for(j = 0; j <= b.length; j++) prev[j] = j;
    for(i = 1; i <= a.length; i++){
      cur[0] = i;
      for(j = 1; j <= b.length; j++){
        cur[j] = Math.min(prev[j] + 1, cur[j-1] + 1, prev[j-1] + (a[i-1] === b[j-1] ? 0 : 1));
      }
      var t = prev; prev = cur; cur = t;
    }
    return prev[b.length];
  }

  // 0..1. Keys are initial+surname ("mwebber"); OCR typically drops, adds or
  // swaps a character, so edit distance over the longer key is a fair measure.
  // Fold characters OCR habitually swaps (1/l/i, 0/o, 5/s, rn/m, vv/w) so a
  // "Mu11er" still lands on "Muller". Comparison only; displayed names are kept.
  function fold(k){
    return k.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/[1il|]/g, 'l').replace(/0/g, 'o').replace(/5/g, 's').replace(/8/g, 'b');
  }

  function similarity(a, b){
    if(!a || !b) return 0;
    var fa = fold(a), fb = fold(b);
    var d = lev(fa, fb), L = Math.max(fa.length, fb.length);
    var s = 1 - d / L;
    // OCR at low resolution clips long names ("A. Pil" for "A. Pilgrim"):
    // a clipped reading that is a prefix of the other still counts.
    var sh = fa.length <= fb.length ? fa : fb, lg = fa.length <= fb.length ? fb : fa;
    if(sh.length >= 4 && lg.indexOf(sh) === 0) s = Math.max(s, 0.85);
    // ...or clipped at both ends: "Hakki" inside "mhakkinen" (gold highlighted rows OCR worst)
    else if(sh.length >= 4 && lg.indexOf(sh) > 0) s = Math.max(s, 0.82);
    return s;
  }

  // ── Row text classifiers ─────────────────────────────────────────────────
  var TIME_RE = /^\+?\s*(\d{1,2}:)?\d{1,3}\.\d{3}$/;
  function parseTime(t){
    var s = String(t || '').replace(/\s+/g, '').replace(/[Oo]/g, '0');
    if(!TIME_RE.test(s)) return null;
    var gap = s.charAt(0) === '+';
    s = s.replace('+', '');
    // Seconds never reach 100, so "400.469" is "+00.469" with the plus read as a digit.
    if(!gap && s.indexOf(':') < 0 && /^\d{3}\.\d{3}$/.test(s)){ gap = true; s = s.slice(1); }
    var parts = s.split(':'), sec = 0;
    parts.forEach(function(p){ sec = sec * 60 + parseFloat(p); });
    return { text: (gap ? '+' : '') + s, sec: sec, gap: gap };
  }

  function lineBox(l){
    var b = l.bbox || l;
    return { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
  }

  // ── Finding the leaderboard ──────────────────────────────────────────────
  // Nothing here knows the picture size or where the table sits. A leaderboard is a column of
  // finishing times ("+00.395", and the winner's "1:20.628") one row pitch apart, with the driver
  // names in a column to their left on the same lines. Works on the Finish screen and the Race
  // Result screen alike, in a full-frame capture or a window with borders.
  var TIME_LOOSE = /^\+?\s*(?:\d{1,2}:)?\d{1,3}\.\d{3}(?=\s|$)/;
  function timeIn(t){
    var s = String(t || '').trim(), pt = parseTime(s);
    if(pt) return pt;
    var m = s.match(TIME_LOOSE);          // "+22.588 §-1": the highlighted player row picks up junk
    return m ? parseTime(m[0]) : null;
  }
  function median(a){ var s = a.slice().sort(function(x, y){ return x - y; }); return s.length ? s[Math.floor(s.length / 2)] : 0; }
  function clusterBy(items, key, tol){
    var s = items.slice().sort(function(a, b){ return key(a) - key(b); }), out = [];
    s.forEach(function(i){ var g = out[out.length - 1]; if(g && key(i) - key(g[g.length - 1]) <= tol) g.push(i); else out.push([i]); });
    return out;
  }
  var NAME_SHAPE = /^[A-Z][A-Za-z]?\.\s?[A-Za-z'\- ]{2,}$|^[A-Z]\.[A-Z]\.\s?[A-Za-z]{2,}$|^[A-Z]\.[A-Z]\.[A-Z]\.\s?[A-Za-z]{2,}$/;
  var VENUE_RE = /raceway|circuit|speedway|motorway|autodrom|\bring\b|\bpark\b|seca|international|road course|mountain|\bhills?\b|\bvalley\b|sports land/i;

  // `endY` (a fraction of the frame height, optional): where the table ends, the top of the purple fastest-lap bar when it
  // is on screen. Nothing at or below it is a row, so a backmarker with "+1 Lap" instead of a time still counts as one.
  function findBoard(lines, W, H, endY){
    var items = lines.map(function(l){ var b = lineBox(l); return { t: (l.text || '').trim(), b: b, cy: (b.y0 + b.y1) / 2 }; })
      .filter(function(i){ return i.t && (endY == null || i.cy < endY * H); });
    var times = [];
    items.forEach(function(i){ var pt = timeIn(i.t); if(pt) times.push({ t: i.t, b: i.b, cy: i.cy, pt: pt }); });

    // the time column: the biggest group of times sharing a left edge
    var col = clusterBy(times, function(i){ return i.b.x0; }, W * 0.02).sort(function(a, b){ return b.length - a.length; })[0];
    if(!col || col.length < 4 || col.filter(function(i){ return i.pt.gap; }).length < 3) return null;
    col.sort(function(a, b){ return a.cy - b.cy; });

    // row pitch from the closest neighbours, then keep only times that sit on that lattice
    var dys = [];
    for(var i = 1; i < col.length; i++) dys.push(col[i].cy - col[i - 1].cy);
    var floor = Math.min.apply(null, dys.filter(function(d){ return d > H * 0.01; }).concat([Infinity]));
    if(!isFinite(floor)) return null;
    var pitch = median(dys.filter(function(d){ return d > H * 0.01 && d <= floor * 1.3; }));
    var base = col[0].cy;
    var phase = median(col.map(function(i){ return i.cy - Math.round((i.cy - base) / pitch) * pitch; }));
    var kOf = function(cy){ return Math.round((cy - phase) / pitch); };
    var onLattice = function(cy, tol){ return Math.abs(cy - (phase + kOf(cy) * pitch)) < pitch * tol; };
    col = col.filter(function(i){ return onLattice(i.cy, 0.25); });
    if(col.length < 4) return null;
    var timeX0 = median(col.map(function(i){ return i.b.x0; })), timeX1 = Math.max.apply(null, col.map(function(i){ return i.b.x1; }));
    var kmin = kOf(col[0].cy), kmax = kOf(col[col.length - 1].cy);

    // text left of the times, on the lattice: names, then cars
    var left = items.filter(function(i){
      return !timeIn(i.t) && /[A-Za-z]{2}/.test(i.t) && i.b.x1 < timeX0 - W * 0.005 && onLattice(i.cy, 0.35) &&
        kOf(i.cy) >= kmin - 2 && kOf(i.cy) <= kmax + 2;
    });
    var cols = clusterBy(left, function(i){ return i.b.x0; }, W * 0.02).filter(function(g){ return g.length >= 2; });
    if(!cols.length) return null;
    // a real column has about one text per row and reads as words; margin noise has neither
    var wordy = function(g){ return g.filter(function(i){ return (i.t.match(/[A-Za-z]/g) || []).length >= 4; }).length; };
    var biggest = Math.max.apply(null, cols.map(wordy));
    cols = cols.filter(function(g){ return wordy(g) >= biggest * 0.4; });
    if(!cols.length) return null;
    // the rightmost column is the cars; everything left of it is names (rows with a flag or prefix
    // start further left, so the names can form more than one cluster)
    var carCol = cols.length > 1 ? cols[cols.length - 1] : null, nameCols = carCol ? cols.slice(0, -1) : cols;
    var nameX = Math.min.apply(null, [].concat.apply([], nameCols).map(function(i){ return i.b.x0; }));
    var carX = carCol ? median(carCol.map(function(i){ return i.b.x0; })) : null;
    var nameEnd = carX != null ? carX - W * 0.01 : nameX + W * 0.17;

    var byK = {};
    function slot(k){ return byK[k] || (byK[k] = { name: null, car: null, time: null, num: null }); }
    left.forEach(function(i){
      var sl = slot(kOf(i.cy)), alpha = (i.t.match(/[A-Za-z]/g) || []).length;
      if(i.b.x0 >= nameX - W * 0.02 && i.b.x0 < nameEnd){ if(!sl.name || alpha > sl.name.alpha) sl.name = { i: i, alpha: alpha }; }
      else if(carX != null && i.b.x0 >= carX - W * 0.02 && !sl.car) sl.car = i;
    });
    col.forEach(function(i){ slot(kOf(i.cy)).time = i; });
    items.forEach(function(i){
      if(/^\d{1,2}$/.test(i.t) && i.b.x1 <= nameX && i.b.x0 > nameX - W * 0.12 && onLattice(i.cy, 0.35)) slot(kOf(i.cy)).num = i;
    });
    // the rows are the contiguous run of lattice slots that hold a time or a name
    var lo = kmin, hi = kmax;
    while(byK[lo - 1] && (byK[lo - 1].name || byK[lo - 1].time)) lo--;
    while(byK[hi + 1] && (byK[hi + 1].name || byK[hi + 1].time)) hi++;

    var rows = [], holes = [];
    for(var k = lo; k <= hi; k++){
      var sl = byK[k]; if(!sl) continue;
      var cy = phase + k * pitch, pt = sl.time ? sl.time.pt : null;
      if(sl.name){
        var p = parseDriverText(sl.name.i.t);
        if(!p.key || p.key.length < 3 || !NAME_SHAPE.test(p.display)){ if(!pt) continue; }
        else {
          rows.push({ raw: sl.name.i.t, name: p.display, key: p.key, nat: p.nat, number: p.number,
            car: sl.car ? sl.car.t : '', time: pt ? pt.text : '', timeSec: pt ? pt.sec : null, isGap: pt ? pt.gap : null,
            posHint: sl.num ? parseInt(sl.num.t, 10) : null, y: cy / H });
          continue;
        }
      }
      if(pt) holes.push({ cy: cy, fy: cy / H, time: pt, nameBand: [(nameX - W * 0.005) / W, nameEnd / W],
        bandY: [(cy - pitch * 0.42) / H, (cy + pitch * 0.42) / H] });
    }
    if(rows.length < 3) return null;

    var rect = { x0: Math.max(0, nameX - W * 0.08) / W, x1: Math.min(W, timeX1 + W * 0.02) / W,
                 y0: Math.max(0, phase + lo * pitch - pitch * 0.6) / H, y1: Math.min(H, phase + hi * pitch + pitch * 0.6) / H };
    var venue = '';
    items.forEach(function(i){
      var inside = i.cy >= rect.y0 * H && i.cy <= rect.y1 * H && i.b.x0 >= rect.x0 * W && i.b.x1 <= rect.x1 * W;
      if(!inside && i.t.length >= 10 && VENUE_RE.test(i.t) && i.t.length > venue.length) venue = i.t.replace(/^[|\s]+/, '');
    });
    var slots = []; for(var q = lo; q <= hi; q++) if(byK[q]) slots.push((phase + q * pitch) / H);
    return { rows: rows, holes: holes, rect: rect, pitch: pitch / H, venue: venue, slots: slots, nameX: nameX / W };
  }
  // Frames are the contiguous runs of slots; a missing slot ends a frame so the rows after it cannot
  // shift. Rows carry their slot (k).
  function gridFrames(rows){
    var sorted = rows.slice().sort(function(a, b){ return a.k - b.k; }), frames = [], cur = [];
    sorted.forEach(function(r, i){
      if(i && r.k - sorted[i - 1].k > 1){ frames.push(cur); cur = []; }
      cur.push(r);
    });
    frames.push(cur);
    return frames.filter(function(f){ return f.length >= 2; });
  }

  // ── Change Grid Order screen ─────────────────────────────────────────────
  // The grid builder lists every car as a row on a fixed pitch: a white rank badge, a driver name with the car
  // on the line below, a flag, and the car's picture. It does not flip or scroll by itself, so it is the way the roster is
  // read. Nothing here depends on a word: the list is found from its column of white badges, and everything else is
  // laid out from that column. watch.js reads each slot's name line and car line on their own and this section turns those
  // reads into rows. The player's row has no "(NAT)" tag: it is the one row that does not share the others' shape.
  //
  // `px`: RGBA pixels of a frame, w x h (a shrunk frame is fine). The badge column is the x where the most same-height white boxes
  // sit on an even pitch (a height of 1.5-12% of the frame, at least 5 boxes a whole number of pitches apart).
  // Returns { x, runs: [{ y0, y1 }] } as fractions of the frame, or null. The column is the badges' left edge, where the white is
  // solid, so a dark digit does not break a run.
  function findBadgeColumn(px, w, h){
    var best = null;
    for(var x = 0; x < w; x++){
      var runs = [], s = -1;
      for(var y = 0; y <= h; y++){
        var o = (y * w + x) * 4, on = y < h && px[o] + px[o + 1] + px[o + 2] > 560;
        if(on && s < 0) s = y;
        if(!on && s >= 0){ if(s > 0 && y - s >= h * 0.015 && y - s <= h * 0.12) runs.push({ y0: s, y1: y }); s = -1; }   // a run that starts at the frame's top is a window title bar
      }
      if(runs.length < 4) continue;
      var mh = median(runs.map(function(r){ return r.y1 - r.y0; })), same = runs.filter(function(r){ return Math.abs(r.y1 - r.y0 - mh) <= mh * 0.15; });
      if(same.length < 4) continue;
      var ds = []; for(var i = 1; i < same.length; i++) ds.push(same[i].y0 - same[i - 1].y0);
      var pitch = median(ds.filter(function(d){ return d <= Math.min.apply(null, ds) * 1.3; }));
      // only boxes a whole number of pitches from a neighbour belong to the list: a white strip of badge height elsewhere (the window's
      // title bar, a button) does not
      same = same.filter(function(r, i){
        return [same[i - 1], same[i + 1]].some(function(q){ if(!q) return false; var k = Math.abs(q.y0 - r.y0) / pitch; return Math.abs(k - Math.round(k)) < 0.12; });
      });
      var even = same.length - 1;
      if(even < 4) continue;   // a list, not a few bright letters: at least 5 badges
      if(!best || even > best.even || (even === best.even && same.length > best.n)) best = { x: x, even: even, n: same.length, runs: same };
    }
    return best && { x: best.x / w, runs: best.runs.map(function(r){ return { y0: r.y0 / h, y1: r.y1 / h }; }) };
  }
  // The player's row is the one whose name is drawn in a colour (the game flashes it gold), not in the plain white of the rest. One pure function, used by every scan.
  // `px`: RGBA of a frame, w x h. `boxes`: one name box per row, as fractions of the frame { x0, y0, x1, y1 }. Returns the index of the one row whose
  // name text is clearly more colourful than the others, or -1 (nobody, or more than one). Measured per row from the brightest 4% of the box's pixels (the letters,
  // whatever is behind them); a row's colour is its saturation, (max - min) / max. On the clips the others sit at 0.01-0.03 and the player at 0.25-0.57 through the
  // whole flash, so the bar is a wide gap: the top row must be over 0.12 and over 4 times the next one.
  function colourfulRow(px, w, h, boxes){
    var sat = boxes.map(function(b){
      var x0 = Math.max(0, Math.round(b.x0 * w)), x1 = Math.min(w, Math.round(b.x1 * w)), y0 = Math.max(0, Math.round(b.y0 * h)), y1 = Math.min(h, Math.round(b.y1 * h)), lum = [];
      for(var y = y0; y < y1; y++) for(var x = x0; x < x1; x++){ var o = (y * w + x) * 4; lum.push([px[o] + px[o + 1] + px[o + 2], o]); }
      if(!lum.length) return 0;
      lum.sort(function(a, c){ return c[0] - a[0]; });
      var n = Math.max(8, Math.round(lum.length * 0.04)), r = 0, g = 0, bl = 0; lum = lum.slice(0, n); n = lum.length;
      lum.forEach(function(e){ r += px[e[1]]; g += px[e[1] + 1]; bl += px[e[1] + 2]; });
      r /= n; g /= n; bl /= n; var mx = Math.max(r, g, bl);
      return mx ? (mx - Math.min(r, g, bl)) / mx : 0;
    });
    var best = -1; sat.forEach(function(s, i){ if(best < 0 || s > sat[best]) best = i; });
    if(best < 0 || sat[best] < 0.12) return -1;
    for(var i = 0; i < sat.length; i++) if(i !== best && sat[i] * 4 > sat[best]) return -1;
    return best;
  }
  // Where the rest of the list sits, as fractions of the frame, from the badge column `bx` (the badges' left edge) and `first`, the top of
  // the first badge: the narrow badge strip read for runs, the name/car text column, the car line column, and the list's extent (a box of about
  // 11.5 rows; the player scrolls the rest).
  function orderLayout(bx, first){
    return { badge: [bx + 0.0018, bx + 0.0056], text: [bx + 0.0262, bx + 0.2962], car: [bx + 0.0062, bx + 0.2962], y0: first - 0.004, y1: Math.min(0.84, first + 0.74) };
  }
  // `runs`: bright stretches ({y0, y1} in px) down the badge column; `top`/`bottom`: the list's extent.
  // Returns the row pitch and the top of every whole row inside the list: the pitch comes from the
  // badge-sized runs, and the rows are laid out on it from the first badge both ways, so a badge that
  // was not seen (the highlighted row, a blurred one) does not lose its row. Anything that is not
  // badge-sized (the title rule, a badge cut off by the list edge) does not set the pitch.
  function findRowSlots(runs, top, bottom){
    var len = function(r){ return r.y1 - r.y0; };
    // a badge broken by a dark digit reads as pieces: join two runs whose gap is well inside the shorter piece
    // (under 0.8 of it). A real row gap can be about as tall as the badge itself on a large capture, so
    // 'smaller than the piece' would fuse every badge in the column into one run.
    runs = runs.slice().sort(function(a, b){ return a.y0 - b.y0; }).reduce(function(acc, r){
      var l = acc[acc.length - 1];
      if(l && r.y0 - l.y1 < Math.min(len(l), len(r)) * 0.8) l.y1 = r.y1; else acc.push({ y0: r.y0, y1: r.y1 });
      return acc;
    }, []);
    var ml = median(runs.map(len));
    var rows = runs.filter(function(r){ return len(r) >= ml * 0.8 && len(r) <= ml * 1.4; }).sort(function(a, b){ return a.y0 - b.y0; });
    if(rows.length < 3) return null;
    var ds = []; for(var i = 1; i < rows.length; i++) ds.push(rows[i].y0 - rows[i - 1].y0);
    var lo = Math.min.apply(null, ds), pitch = median(ds.filter(function(d){ return d <= lo * 1.3; }));
    var first = rows[0].y0, last = rows[rows.length - 1].y0;
    // the lattice runs from the list's top to the last badge seen, and no further: past it is the panel's end (the Apply button, empty background),
    // never a row. (A row whose badge was blurred in the middle of the list keeps its slot, because the lattice is laid on the pitch between badges.)
    var lo2 = top == null ? first : top, hi = bottom == null ? last + 1 : Math.min(bottom - pitch, last + pitch * 0.5);
    var tops = [], t = first - Math.floor((first - lo2) / pitch) * pitch;
    for(; t <= hi; t += pitch) tops.push(t);
    return { pitch: pitch, tops: tops, badge: ml };
  }
  // The grid numbers printed in the row badges give every slot its place in the whole list, wherever the list
  // has scrolled to. `seen`: [{ i: slot index in view, n: the number read there }]. Slots are consecutive, so one
  // right reading fixes the rest: take the offset most readings agree on (n - i) and keep it only when it puts
  // every slot at 1 or above. Returns the number of slot 0, or null when nothing usable was read.
  function slotOffset(seen){
    var votes = {}, best = null;
    (seen || []).forEach(function(s){
      if(!(s.n >= 1 && s.n <= 99)) return;
      var o = s.n - s.i; if(o < 1) return;
      votes[o] = (votes[o] || 0) + 1;
      if(best === null || votes[o] > votes[best]) best = o;
    });
    return best;
  }
  // Words OCR leaves in front of a name or after it ("LJ", "o", a stray mark) are not part of it.
  function cleanOrderName(n){
    var t = n.replace(/^([A-Z]),\s/, '$1. ').split(' ');
    while(t.length > 2 && !/[A-Za-z]/.test(t[t.length - 1])) t.pop();
    while(t.length >= 2 && t[t.length - 1].length <= 2 && !/^(jr|sr)$/i.test(t[t.length - 1]) && !/\.$/.test(t[t.length - 1]) && t.slice(0, -1).some(function(w){ return w.replace(/[^A-Za-z]/g, '').length >= 3; })) t.pop();
    return t.join(' ').replace(/[^A-Za-z.'\-]+$/, '');
  }
  // The car line, matched against the game's car list; a car the list does not know is kept as read.
  function orderCar(text, match){
    var t = String(text || '').replace(/^[\W_]+/, '').split(' ');
    while(t.length > 2 && t[t.length - 1].replace(/[^A-Za-z0-9]/g, '').length <= 2 && !/\d/.test(t[t.length - 1])) t.pop();
    var line = t.join(' '), m = match ? match(line) : null;
    // the game spells some cars out ("Clubsport") where its list abbreviates them ("CS")
    if(!(m && (m.exact || m.score >= 0.7)) && match) m = match(line.replace(/clubsport/i, 'CS'));
    if(m && (m.exact || m.score >= 0.7)) return m.name;
    return rawCar(line) || '';
  }
  // One slot's name line and car line -> a read. `tagged`: the name line carried "(NAT) Name". Any text is a name: how a driver is written
  // (a game name, a name the player typed) says nothing about who the player is.
  function parseOrderRow(nameText, carText, match){
    var p = parseDriverText(nameText), tagged = !!(p.nat && p.key.length >= 4), name = cleanOrderName(p.display);
    return { tagged: tagged, raw: String(nameText || ''), name: name, key: nameKey(name), nat: tagged ? p.nat : '', car: orderCar(carText, match), label: p.display };
  }
  // The slot reads of one screen -> rows carrying their slot `k`, which gridFrames splits into runs wherever a slot is left out. Every slot with a
  // readable name is a row, so a blurred tag never opens a gap. The pace car, when the player says the race has one, is grid slot 1 whatever it is called
  // (see applyRabbit) and is set aside first. The player's row is the read the screen's colour test marked (`me`, see colourfulRow): the game draws
  // it in a flashing colour, so it is found by how it looks and never by how its name reads. When no row was marked (the player is scrolled out
  // of view, or a frame caught the flash too dim) nobody is picked, and the frames that did mark it settle it when they are merged.
  function assembleOrderRows(reads, me, hasRabbit){
    var meKey = me ? driverKey(me) : '', cand = [], rabbits = {};
    reads.forEach(function(r, k){
      if(!/[A-Za-z0-9]/.test(r.raw) && !r.me) return;
      if(hasRabbit && !cand.length && !Object.keys(rabbits).length){ rabbits[k] = true; return; }   // the pace car is only ever the first slot
      cand.push(k);
    });
    var rows = [];
    reads.forEach(function(r, k){
      var num = r.num || null;
      if(rabbits[k]){
        rows.push({ raw: r.raw, name: (r.label || r.raw).replace(/[:\s]+$/, ''), key: nameKey(r.label || r.raw), nat: '', number: '', car: r.car, icon: r.icon, time: '', timeSec: null, isGap: null, posHint: null, isRabbit: true, k: k, num: num });
      }else if(cand.indexOf(k) >= 0 && r.me){
        rows.push({ raw: r.raw, name: me || r.name, key: me ? meKey : r.key, nat: '', number: '', car: r.car, icon: r.icon, time: '', timeSec: null, isGap: null, posHint: null, isMe: true, k: k, num: num });
      }else if(cand.indexOf(k) >= 0 && r.name && r.key.length >= 2){
        rows.push({ raw: r.raw, name: r.name, key: r.key, nat: r.nat, number: '', car: r.car, icon: r.icon, time: '', timeSec: null, isGap: null, posHint: null, k: k, num: num });
      }
    });
    return rows;
  }

  // ── Car names ────────────────────────────────────────────────────────────
  // OCR reads a car line with junk in
  // front ("[3] ", "BD "), a truncated tail ("McLaren F1 GTR Race Car .."), or a wrong character
  // ("T5020"), so a line is matched against the game's own car list instead of being trusted.
  // The car list writes "Vision Gran Turismo" as "VGT"; the game spells it out, so both fold to the same key.
  function carNorm(s){ return stripDiacritics(s).toLowerCase().replace(/vision gran turismo/g, 'vgt').replace(/[^a-z0-9]/g, ''); }

  // names: the car list's names. aliases (optional): { oldName: listName }; the game shows many cars under their old names, so an old name
  // is matched exactly as a listed one is and answers with the listed car's name.
  function carMatcher(names, aliases){
    var cands = [], byKey = {}, al = aliases || {};
    (names || []).forEach(function(n){
      var k = carNorm(n);
      if(!k) return;
      cands.push({ name: n, k: k });
      if(!byKey[k]) byKey[k] = n;
    });
    Object.keys(al).forEach(function(o){
      var k = carNorm(o);
      if(!k || byKey[k]) return;
      cands.push({ name: al[o], k: k });
      byKey[k] = al[o];
    });
    return function match(text){
      var raw = String(text || '').replace(/\s+/g, ' ').trim();
      var full = carNorm(raw);
      if(full.length < 4 || (raw.match(/[A-Za-z0-9]/g) || []).length < 4) return null;
      if(byKey[full]) return { name: byKey[full], exact: true, score: 1 };               // short names ("M3 '03") match only whole
      var trunc = /(\.{2,}|…)\s*$/.test(raw);
      // the text as read, then with 1-6 leading tokens dropped, then with 1-6 leading characters dropped
      var toks = raw.split(' '), variants = [{ k: full, drop: 0 }], i, c;
      for(i = 1; i <= 6 && i < toks.length; i++) variants.push({ k: carNorm(toks.slice(i).join(' ')), drop: i });
      // the game's "Skyline GT-R V-spec (R33) '97" is "R33 GT-R V-spec '97" in the car list: chassis code first, no "Skyline"
      var sky = raw.match(/skyline\s+(.+?)\s*\((r3\d)\)\s*(.*)$/i);
      if(sky) variants.push({ k: carNorm(sky[2] + ' ' + sky[1] + ' ' + sky[3]), drop: 0 });
      for(i = 1; i <= 6; i++) variants.push({ k: full.slice(i), drop: 6 + i });
      variants = variants.filter(function(v){ return v.k.length >= 5; });

      for(i = 0; i < variants.length; i++){
        if(byKey[variants[i].k]) return { name: byKey[variants[i].k], exact: true, score: 1 };
      }
      // extra junk glued around a whole car name: the longest name inside wins
      var inside = null;
      cands.forEach(function(c){
        if(c.k.length >= 6 && full.indexOf(c.k) >= 0 && c.k.length / full.length >= 0.6 && (!inside || c.k.length > inside.k.length)) inside = c;
      });
      if(inside) return { name: inside.name, exact: false, score: inside.k.length / full.length };
      // "..": the name was cut off, so the text is a prefix; the shortest name that starts with it
      if(trunc){
        var best = null;
        variants.forEach(function(v){
          cands.forEach(function(c){
            if(c.k.indexOf(v.k) === 0 && (!best || c.k.length < best.c.k.length)) best = { c: c, v: v };
          });
        });
        if(best) return { name: best.c.name, exact: false, score: best.v.k.length / best.c.k.length };
      }
      // a character or two misread: closest name within ~15%; a tie between names is not a match
      var bestD = Infinity, bestDrop = Infinity, hit = null, tie = false;
      variants.forEach(function(v){
        cands.forEach(function(c){
          var L = Math.max(v.k.length, c.k.length), allow = Math.max(1, Math.floor(L * 0.15));
          if(Math.abs(v.k.length - c.k.length) > allow) return;
          var d = lev(v.k, c.k);
          if(d > allow) return;
          if(d < bestD || (d === bestD && v.drop < bestDrop)){ bestD = d; bestDrop = v.drop; hit = c; tie = false; }
          else if(d === bestD && v.drop === bestDrop && c !== hit) tie = true;
        });
      });
      if(!hit || tie) return null;
      return { name: hit.name, exact: false, score: 1 - bestD / Math.max(hit.k.length, 5) };
    };
  }

  // A car-like line the list did not know (a new model, a bad misread): it ends in a '97 style year
  // and has a model before it. Leading junk (badge numbers, 1-2 character scraps) is dropped.
  function rawCar(text){
    var toks = String(text || '').replace(/\s+/g, ' ').trim().split(' ');
    while(toks.length > 2 && (toks[0].length <= 2 || /[\]\[)(]$/.test(toks[0]))) toks.shift();
    var t = toks.join(' ').replace(/^[^A-Za-z0-9]+/, '');
    return toks.length >= 2 && /^[A-Za-z0-9].*[A-Za-z].*['‘’"`]\s?\d{2}$/.test(t) ? t.replace(/[‘’"`]/g, "'") : '';
  }

  // The post-race1 screen is the only one with a wide purple bar (the fastest lap) directly under the table, so it is found
  // by colour alone, in any language. `px` is an RGBA array (a downscaled frame is plenty) of w x h; returns the bar as
  // fractions of the frame { y0, y1, x0, x1 }, or null. A row counts when over a fifth of the frame width is purple,
  // and the bar is the first run of such rows that is at least 2% of the frame tall.
  function findPurpleBar(px, w, h){
    var rows = [], run = null, best = null;
    for(var y = 0; y < h; y++){
      var n = 0, x0 = -1, x1 = -1;
      for(var x = 0; x < w; x++){
        var o = (y * w + x) * 4, r = px[o], g = px[o + 1], b = px[o + 2];
        if(Math.min(r, b) - g > 6 && b >= r * 0.9){ n++; if(x0 < 0) x0 = x; x1 = x; }
      }
      if(n > w * 0.2){ if(!run) run = { y0: y, y1: y, x0: x0, x1: x1 }; else { run.y1 = y; run.x0 = Math.min(run.x0, x0); run.x1 = Math.max(run.x1, x1); } }
      else if(run){ if(!best && run.y1 - run.y0 + 1 >= h * 0.02) best = run; run = null; }
    }
    if(run && !best && run.y1 - run.y0 + 1 >= h * 0.02) best = run;
    return best && { y0: best.y0 / h, y1: (best.y1 + 1) / h, x0: best.x0 / w, x1: (best.x1 + 1) / w };
  }

  // Build a row for a hole from the text read out of its strip; rows stay in y order.
  function rowFromText(hole, text, rows, H){
    var p = parseDriverText(text);
    if(!p.key || p.key.length < 3) return rows;
    var row = { raw: text, name: p.display, key: p.key, nat: p.nat, number: p.number, car: '',
      time: hole.time.text, timeSec: hole.time.sec, isGap: hole.time.gap, posHint: null, y: hole.fy };
    return rows.concat([row]).sort(function(a, b){ return a.y - b.y; });
  }

  // ── Scroll-merge ─────────────────────────────────────────────────────────
  // Each frame is a contiguous window of the final list. We align windows on
  // names they share (the scroll overlap), and use the time column to confirm
  // order (winner shows a total time, everyone else "+gap" ascending).
  // Position numerals are OCR'd as a hint only: they are the weakest signal.
  function FrameMerger(opts){
    opts = opts || {};
    this.matchAt = opts.matchAt || 0.8;
    this.seq = [];            // merged entries, in finishing order (once top-anchored)
    this.pending = [];        // fragments that share no name with seq yet
    this.topAnchored = false; // true once the winner row (total time) has been seen
    this.frames = 0;
    this.conflicts = 0;
  }

  FrameMerger.prototype._find = function(key){
    var best = -1, bs = 0;
    for(var i = 0; i < this.seq.length; i++){
      var s = this.seq[i].key === key ? 1 : similarity(this.seq[i].key, key);
      if(s > bs){ bs = s; best = i; }
    }
    return bs >= this.matchAt ? best : -1;
  };

  // Gap times are unique per driver and read reliably even when the name is garbled.
  FrameMerger.prototype._findByTime = function(row){
    if(!row.time || row.isGap !== true) return -1;
    for(var i = 0; i < this.seq.length; i++){
      var e = this.seq[i];
      if(e.isGap === true && e.timeSec != null && Math.abs(e.timeSec - row.timeSec) < 0.0005) return i;
    }
    return -1;
  };

  FrameMerger.prototype._vote = function(entry, row){
    entry.votes++;
    // keep the reading we saw most; ties go to the longer (OCR tends to drop chars)
    entry.names[row.name] = (entry.names[row.name] || 0) + 1;
    var bestN = entry.name, bc = entry.names[entry.name] || 0;
    Object.keys(entry.names).forEach(function(n){
      var c = entry.names[n];
      if(c > bc || (c === bc && n.length > bestN.length)){ bestN = n; bc = c; }
    });
    entry.name = bestN; entry.key = nameKey(bestN);
    if(row.nat && !entry.nat) entry.nat = row.nat;
    if(row.number && !entry.number) entry.number = row.number;
    if(row.car && !entry.car) entry.car = row.car;
    if(row.icon && !entry.icon) entry.icon = row.icon;
    if(row.time && !entry.time) { entry.time = row.time; entry.timeSec = row.timeSec; entry.isGap = row.isGap; }
    if(row.posHint) entry.posHints.push(row.posHint);
    if(row.isMe) entry.meVotes = (entry.meVotes || 0) + 1;
  };

  FrameMerger.prototype._entry = function(row){
    var e = { name: row.name, key: row.key, nat: row.nat, number: row.number, car: row.car, icon: row.icon, raw: row.raw, isRabbit: !!row.isRabbit, isMe: !!row.isMe,
              time: row.time, timeSec: row.timeSec, isGap: row.isGap,
              votes: 0, names: {}, posHints: [] };
    this._vote(e, row);
    return e;
  };

  function isWinnerRow(r){ return r.time && r.isGap === false; }

  FrameMerger.prototype.addFrame = function(rows){
    if(!rows || !rows.length) return;
    this.frames++;
    if(!this.seq.length){ this._seed(rows); this._drainPending(); return; }
    if(!this._align(rows)) this.pending.push(rows);
    else this._drainPending();
  };

  // Rows that carry their printed grid number (Change Grid Order) need no alignment: each lands in its own place.
  FrameMerger.prototype.addNumbered = function(rows){
    var self = this; this.frames++; this.byNum = this.byNum || {};
    rows.forEach(function(r){
      if(!r.num) return;
      var e = self.byNum[r.num];
      if(e) self._vote(e, r); else self.byNum[r.num] = self._entry(r);
    });
  };

  FrameMerger.prototype._seed = function(rows){
    var self = this;
    this.seq = rows.map(function(r){ return self._entry(r); });
    if(isWinnerRow(rows[0])) this.topAnchored = true;
  };

  FrameMerger.prototype._align = function(rows){
    var self = this, offsets = {}, matched = [];
    rows.forEach(function(r, fi){
      var gi = self._find(r.key);
      if(gi < 0) gi = self._findByTime(r);
      matched.push(gi);
      if(gi >= 0){ var off = gi - fi; offsets[off] = (offsets[off] || 0) + 1; }
    });
    var offKeys = Object.keys(offsets);
    if(!offKeys.length) return false;
    var off = parseInt(offKeys.sort(function(a, b){ return offsets[b] - offsets[a]; })[0], 10);
    if(offKeys.length > 1) this.conflicts++;
    // Rows that land before the current top get prepended; after the end, appended.
    // A row whose gap time differs from the entry in its slot is a driver the list missed
    // (e.g. an unreadable name): insert it there, which moves the slots after it down.
    var prepend = [], append = [], shift = 0;
    rows.forEach(function(r, fi){
      var gi = off + fi + shift;
      if(gi >= 0 && gi < self.seq.length){
        var e = self.seq[gi];
        if(e.isGap === true && r.isGap === true && e.timeSec != null && r.timeSec != null && Math.abs(e.timeSec - r.timeSec) > 0.0005 &&
           similarity(e.key, r.key) < self.matchAt){
          if(self._find(r.key) >= 0) return;
          self.seq.splice(gi, 0, self._entry(r)); shift++; return;
        }
        self._vote(e, r); return;
      }
      // one race never lists a driver twice: a name we already hold is a re-read, not a new row
      var dup = self._find(r.key); if(dup < 0) dup = self._findByTime(r); if(dup >= 0){ self._vote(self.seq[dup], r); return; }
      if(gi < 0) prepend.push({ fi: fi, r: r }); else append.push({ fi: fi, r: r });
    });
    if(prepend.length) this.seq = prepend.map(function(p){ return self._entry(p.r); }).concat(this.seq);
    if(append.length) this.seq = this.seq.concat(append.map(function(p){ return self._entry(p.r); }));
    if(this.seq.length && isWinnerRow(this.seq[0])) this.topAnchored = true;
    return true;
  };

  FrameMerger.prototype._drainPending = function(){
    var progressed = true;
    while(progressed && this.pending.length){
      progressed = false;
      for(var i = 0; i < this.pending.length; i++){
        if(this._align(this.pending[i])){ this.pending.splice(i, 1); progressed = true; break; }
      }
    }
  };

  // Numbered rows in grid order; `missing` lists the numbers between the first and last seen that no frame showed.
  FrameMerger.prototype._numberedResult = function(){
    var self = this, nums = Object.keys(this.byNum).map(Number).sort(function(a, b){ return a - b; }), missing = [];
    for(var n = nums[0]; n <= nums[nums.length - 1]; n++) if(!this.byNum[n]) missing.push(n);
    var meBest = null; nums.forEach(function(n){ var e = self.byNum[n]; if((e.meVotes || 0) > 0 && (!meBest || e.meVotes > meBest.meVotes)) meBest = e; });
    var out = nums.map(function(n){
      var e = self.byNum[n];
      return { pos: n, name: e.name, key: e.key, nat: e.nat, number: e.number, car: e.car, icon: e.icon, time: '', timeSec: null, isGap: null,
               votes: e.votes, posHints: [], raw: e.raw, isMe: e === meBest, isRabbit: e.isRabbit };
    });
    return { rows: out, topAnchored: nums.length > 0 && nums[0] === 1, unplaced: 0, missing: missing, timeIssues: [], frames: this.frames, conflicts: 0 };
  };

  // Final ordered list. Pending fragments (no overlap with the main list) are
  // placed by time column when it is unambiguous, otherwise reported as gaps.
  FrameMerger.prototype.result = function(){
    if(this.byNum) return this._numberedResult();
    var seq = this.seq.slice(), unplaced = 0, self = this;
    this.pending.forEach(function(frag){
      var first = frag[0], last = seq[seq.length - 1];
      if(last && last.timeSec != null && first.timeSec != null && first.isGap && last.isGap && first.timeSec > last.timeSec){
        frag.forEach(function(r){ seq.push(self._entry(r)); });
      } else unplaced += frag.length;
    });
    // The time column is the authority on order: when every row has one, sort by it.
    if(seq.length && seq.every(function(e){ return e.timeSec != null; })){
      seq = seq.map(function(e, i){ return { e: e, i: i }; })
        .sort(function(a, b){ return (a.e.isGap ? a.e.timeSec : -1) - (b.e.isGap ? b.e.timeSec : -1) || a.i - b.i; })
        .map(function(x){ return x.e; });
    }
    var meBest = null; seq.forEach(function(e){ if((e.meVotes || 0) > 0 && (!meBest || e.meVotes > meBest.meVotes)) meBest = e; });
    var out = seq.map(function(e, i){
      return { pos: i + 1, name: e.name, key: e.key, nat: e.nat, number: e.number, car: e.car, icon: e.icon,
               time: e.time, timeSec: e.timeSec, isGap: e.isGap, votes: e.votes, posHints: e.posHints, raw: e.raw, isMe: e === meBest, isRabbit: e.isRabbit };
    });
    // Time column must ascend: flag rows that break it (usually an OCR slip).
    var timeIssues = [];
    for(var i = 1; i < out.length; i++){
      var a = seq[i-1], b = seq[i];
      if(a.timeSec != null && b.timeSec != null && a.isGap && b.isGap && b.timeSec + 1e-6 < a.timeSec) timeIssues.push(i + 1);
    }
    return { rows: out, topAnchored: this.topAnchored, unplaced: unplaced, timeIssues: timeIssues, frames: this.frames, conflicts: this.conflicts };
  };

  // ── Two captures of one race ────────────────────────────────────────────
  // The Finish screen and the Race Result screen show the same finishing order, with the same
  // times. Every race on a roster has the same names, so names cannot tell two races apart;
  // the times can. How many of the timed rows of `a` appear in `b` (0..1).
  function overlap(a, b){
    function times(c){ return ((c && c.rows) || []).map(function(r){ return r.timeSec; }).filter(function(t){ return t != null; }); }
    var ta = times(a), tb = times(b);
    if(ta.length < 3 || tb.length < 3) return 0;
    var hit = 0;
    ta.forEach(function(t){ if(tb.some(function(u){ return Math.abs(u - t) < 0.0005; })) hit++; });
    return hit / Math.min(ta.length, tb.length);
  }
  // One list from two captures of the same race: a union keyed on the time column (the winner's
  // total first, then gaps ascending), so a driver one capture missed, or read badly, comes from
  // the other. Rows without a time are kept only when no timed row has their name.
  function mergeCaptures(a, b){
    var winner = null, gaps = [], loose = [], frames = (a.frames || 0) + (b.frames || 0);
    function take(r){
      if(r.timeSec != null && r.isGap === false){ if(!winner) winner = Object.assign({}, r); return; }
      if(r.timeSec == null || r.isGap == null){ loose.push(r); return; }
      for(var i = 0; i < gaps.length; i++){
        if(Math.abs(gaps[i].timeSec - r.timeSec) < 0.0005){
          if((r.name || '').length > (gaps[i].name || '').length) gaps[i] = Object.assign({}, r);
          return;
        }
      }
      gaps.push(Object.assign({}, r));
    }
    a.rows.concat(b.rows).forEach(take);
    gaps.sort(function(x, y){ return x.timeSec - y.timeSec; });
    var list = (winner ? [winner] : []).concat(gaps);
    loose.forEach(function(r){
      if(!list.some(function(x){ return x.key === r.key || similarity(x.key, r.key) >= 0.8; })) list.push(r);
    });
    var rows = list.map(function(e, i){
      return { pos: i + 1, name: e.name, key: e.key, nat: e.nat, number: e.number, car: e.car, icon: e.icon, time: e.time,
               timeSec: e.timeSec, isGap: e.isGap, votes: e.votes || 1, posHints: e.posHints || [] };
    });
    return { rows: rows, topAnchored: !!winner || !!(a.topAnchored || b.topAnchored), unplaced: 0, timeIssues: [], frames: frames, conflicts: 0 };
  }

  // ── Rabbit ───────────────────────────────────────────────────────────────
  // The player says whether the race has a pace car. When it does, grid slot 1 is it, whatever it is called: it is set aside and the rest move up one.
  // mode: 'on' drops P1; anything else keeps every row. (An older saved 'auto' or 'off' reads as no pace car.)
  function applyRabbit(rows, mode){
    if(!rows.length || mode !== 'on') return { rows: rows, dropped: null };
    var first = rows[0];
    var rest = rows.slice(1).map(function(r){ var c = Object.assign({}, r); c.pos = r.pos - 1; return c; });
    return { rows: rest, dropped: first };
  }

  // ── Roster matching ──────────────────────────────────────────────────────
  // roster: [{ id, name, key? }]. Greedy best-first so one close pair cannot
  // steal a better match. A tie-break on car number is used when present.
  function matchToRoster(rows, roster, threshold){
    threshold = threshold || 0.72;
    var pairs = [];
    rows.forEach(function(r, ri){
      roster.forEach(function(d, di){
        var dk = d.key || nameKey(parseDriverText(d.name).display);
        var s = r.key === dk ? 1 : similarity(r.key, dk);
        // same surname, different initial/prefix? soften but never beat an exact key
        if(s < threshold){
          var ls = lastToken(r.name), ld = lastToken(d.name);
          if(ls && ls === ld && s > 0.55) s = threshold;
        }
        if(s >= threshold) pairs.push({ ri: ri, di: di, s: s });
      });
    });
    pairs.sort(function(a, b){ return b.s - a.s; });
    var usedR = {}, usedD = {}, assigned = [];
    pairs.forEach(function(p){
      if(usedR[p.ri] || usedD[p.di]) return;
      usedR[p.ri] = usedD[p.di] = true;
      assigned.push({ row: rows[p.ri], driver: roster[p.di], sim: p.s });
    });
    return {
      matched: assigned,
      newEntrants: rows.filter(function(_, i){ return !usedR[i]; }),
      missing: roster.filter(function(_, i){ return !usedD[i]; })
    };
  }

  function lastToken(name){
    var t = stripDiacritics(parseDriverText(name).display).toLowerCase().replace(/[^a-z\s.]/g, '').split(/[\s.]+/).filter(Boolean);
    return t.length ? t[t.length - 1] : '';
  }

  // ── Missing-driver estimate ──────────────────────────────────────────────
  // Positions the scroll never revealed are filled with the roster drivers we
  // did not see, ordered by expected finish. `stats[id]` is supplied by the app
  // from the grid engine and history:
  //   grid     starting slot for this round (1..N)
  //   avgGain  mean places gained vs grid, historical (+ = moves forward)
  //   dnfRate  0..1 fraction of past races ended outside the points / retired
  //   rating   0..10 driver rating (optional)
  function estimateOrder(missing, stats, fieldSize){
    var W = { grid: 1.0, gain: 0.6, dnf: 0.5, rating: 0.25 };
    var scored = missing.map(function(d){
      var s = stats[d.id] || {};
      var grid = s.grid != null ? s.grid : (fieldSize + 1) / 2;
      var exp = grid - W.gain * (s.avgGain || 0) + W.dnf * (s.dnfRate || 0) * fieldSize * 0.5 - W.rating * ((s.rating != null ? s.rating : 5) - 5);
      return { driver: d, exp: exp, why: { grid: grid, avgGain: s.avgGain || 0, dnfRate: s.dnfRate || 0 } };
    });
    scored.sort(function(a, b){ return a.exp - b.exp; });
    return scored;
  }

  // Build a full position map {driverId: pos}. Confirmed rows keep their
  // scraped position; holes (positions not covered) go to missing drivers in
  // expected order. Returns which positions were estimated, for the UI to mark.
  function fillMissing(matched, missing, stats, fieldSize){
    var taken = {}, pos = {};
    matched.forEach(function(m){ pos[m.driver.id] = m.row.pos; taken[m.row.pos] = true; });
    var holes = [];
    for(var p = 1; p <= fieldSize; p++) if(!taken[p]) holes.push(p);
    var order = estimateOrder(missing, stats || {}, fieldSize);
    var estimated = {};
    order.forEach(function(o, i){
      if(i < holes.length){ pos[o.driver.id] = holes[i]; estimated[o.driver.id] = o.why; }
    });
    return { positions: pos, estimated: estimated, unplaceable: order.slice(holes.length).map(function(o){ return o.driver; }) };
  }

  // ── Validation ───────────────────────────────────────────────────────────
  function validate(info){
    var issues = [], positions = info.positions || {}, vals = Object.keys(positions).map(function(k){ return positions[k]; });
    var seen = {}, dup = [];
    vals.forEach(function(v){ if(seen[v]) dup.push(v); seen[v] = true; });
    if(dup.length) issues.push({ level: 'error', msg: 'Duplicate positions: ' + dup.join(', ') });
    if(info.newEntrants && info.newEntrants.length) issues.push({ level: 'error', msg: 'Unrecognised: ' + info.newEntrants.map(function(r){ return r.name; }).join(', ') });
    if(info.unplaceable && info.unplaceable.length) issues.push({ level: 'error', msg: 'No slot for: ' + info.unplaceable.map(function(d){ return d.name; }).join(', ') });
    if(info.fieldSize && vals.length !== info.fieldSize) issues.push({ level: 'error', msg: 'Field size ' + vals.length + ' != expected ' + info.fieldSize });
    if(info.estimatedCount) issues.push({ level: 'warn', msg: info.estimatedCount + ' position(s) estimated (not seen on screen)' });
    if(info.merge && !info.merge.topAnchored) issues.push({ level: 'warn', msg: 'Top of list not seen; positions are relative' });
    if(info.merge && info.merge.unplaced) issues.push({ level: 'error', msg: info.merge.unplaced + ' row(s) could not be placed' });
    if(info.merge && info.merge.timeIssues && info.merge.timeIssues.length) issues.push({ level: 'warn', msg: 'Time order looks off at P' + info.merge.timeIssues.join(', P') });
    return { ok: !issues.some(function(i){ return i.level === 'error'; }), issues: issues };
  }

  // Splits a grid into classes by the cars' default PP (null when unknown), in grid order. Breaks go at the
  // biggest relative jumps in the sorted PP values: every jump of 10% or more up to `max` classes (default 4),
  // or exactly the `k` biggest when k is given. Class 0 is the fastest. A car with no PP joins the class of the
  // nearest known car above it on the grid (or below, at the top).
  function proposeClasses(pps, k, max){
    var vals = pps.filter(function(n){ return n > 0; }).sort(function(a, b){ return a - b; }), jumps = [];
    for(var i = 1; i < vals.length; i++) if(vals[i] > vals[i - 1]) jumps.push({ at: (vals[i] + vals[i - 1]) / 2, rel: vals[i] / vals[i - 1] - 1 });
    jumps.sort(function(a, b){ return b.rel - a.rel; });
    var cuts = (k ? jumps.slice(0, k - 1) : jumps.filter(function(j){ return j.rel >= 0.10; }).slice(0, (max || 4) - 1))
      .map(function(j){ return j.at; });
    var cls = pps.map(function(pp){ return pp > 0 ? cuts.filter(function(c){ return c > pp; }).length : -1; });
    var last = -1; cls.forEach(function(c, i){ if(c >= 0) last = c; else if(last >= 0) cls[i] = last; });
    var first = cls.filter(function(c){ return c >= 0; })[0] || 0;
    return { count: cuts.length + 1, cls: cls.map(function(c){ return c >= 0 ? c : first; }) };
  }

  return {
    findBoard: findBoard, findBadgeColumn: findBadgeColumn, colourfulRow: colourfulRow, orderLayout: orderLayout, slotOffset: slotOffset, findRowSlots: findRowSlots, parseOrderRow: parseOrderRow, assembleOrderRows: assembleOrderRows, carMatcher: carMatcher, findPurpleBar: findPurpleBar, rowFromText: rowFromText, parseDriverText: parseDriverText,
    gridFrames: gridFrames,
    nameKey: nameKey, driverKey: driverKey, shortName: shortName, findDriver: findDriver, similarity: similarity, lev: lev, parseTime: parseTime, overlap: overlap, mergeCaptures: mergeCaptures,
    FrameMerger: FrameMerger, applyRabbit: applyRabbit, matchToRoster: matchToRoster,
    estimateOrder: estimateOrder, fillMissing: fillMissing, validate: validate, proposeClasses: proposeClasses
  };
});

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

  function findBoard(lines, W, H){
    var items = lines.map(function(l){ var b = lineBox(l); return { t: (l.text || '').trim(), b: b, cy: (b.y0 + b.y1) / 2 }; })
      .filter(function(i){ return i.t; });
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
      return !timeIn(i.t) && /[A-Za-z]{2}/.test(i.t) && !/fastest\s*l[a-z]p/i.test(i.t) && i.b.x1 < timeX0 - W * 0.005 && onLattice(i.cy, 0.35) &&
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
    var venue = '', banner = false, fastest = false;
    items.forEach(function(i){
      var inside = i.cy >= rect.y0 * H && i.cy <= rect.y1 * H && i.b.x0 >= rect.x0 * W && i.b.x1 <= rect.x1 * W;
      if(/^\W*finish\W*$/i.test(i.t)) banner = true;
      if(/fastest\s*l[a-z]p/i.test(i.t)) fastest = true;
      if(!inside && i.t.length >= 10 && VENUE_RE.test(i.t) && i.t.length > venue.length) venue = i.t.replace(/^[|\s]+/, '');
    });
    return { rows: rows, holes: holes, rect: rect, pitch: pitch / H, venue: venue, finishScreen: fastest };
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
  // The grid builder lists every car as a row on a fixed pitch: a white rank badge, "(NAT) F. Lastname"
  // and the car on the line below. It does not flip or scroll by itself, so it is the way the roster is
  // read. The badges give the row slots; watch.js reads each slot's name line and car line on their own
  // and this section turns those reads into rows. The player's row shows a flag icon instead of a
  // "(NAT)" tag: it is the one row without a tag, which needs no colour or exact name to spot.
  function findOrderTitle(lines, W, H){
    for(var i = 0; i < lines.length; i++){
      if(/change\s*grid\s*or?d[a-z]*/i.test(lines[i].text || '')){
        var b = lineBox(lines[i]);
        return { x0: b.x0 / W, x1: b.x1 / W, y0: b.y0 / H, y1: b.y1 / H };
      }
    }
    return null;
  }
  // Where the list sits, as fractions of the frame, measured from the title: the badge column (read at
  // its left edge, where the white box is solid), the name/car text column, and the list's height.
  function orderLayout(t){
    var cx = (t.x0 + t.x1) / 2;
    return { badge: [cx - 0.2044, cx - 0.2006], text: [cx - 0.18, cx + 0.09], car: [cx - 0.2, cx + 0.09], y0: t.y1 + 0.012, y1: Math.min(0.84, t.y1 + 0.74) };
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
    var lo2 = top == null ? first : top, hi = bottom == null ? last + 1 : bottom - pitch;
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
  // One slot's name line and car line -> a read. `tagged`: the name line carried "(NAT) Name".
  // `driverLike`: it reads as "F. Lastname" even with the tag lost, which the player's own name
  // (chosen in the game) does not.
  function parseOrderRow(nameText, carText, match){
    var p = parseDriverText(nameText), tagged = !!(p.nat && p.key.length >= 4);
    var driverLike = tagged || /(^|[^A-Za-z])[A-Z]{1,3}(\.\s?|\s)[A-Z][a-z]{2,}/.test(p.display);
    var name = driverLike ? cleanOrderName(p.display) : '';
    return { tagged: tagged, numbered: !!p.number, driverLike: driverLike, raw: String(nameText || ''), name: name, key: nameKey(name),
      nat: tagged ? p.nat : '', car: orderCar(carText, match), label: p.display };
  }
  // The pace car's row is titled like "Leaderboard:" (a trailing colon).
  function isRabbitText(raw){ return /:\s*\W*$/.test(String(raw || '').trim()) || /^\W*\d{0,2}\W*leaderboard/i.test(String(raw || '')); }
  // The slot reads of one screen -> rows carrying their slot `k`, which gridFrames splits into runs
  // wherever a slot is left out. Every slot with a readable name is a row, so a blurred tag never opens
  // a gap. Rows come in one shape, whichever way the user names drivers ("(NAT) F. Lastname" or
  // "12 F. Lastname"); the player's flashing row is the one that does not share it. So: take the
  // majority shape, and the player is the row that differs from it. Several differ (a misread tag among
  // them) -> prefer the one that does not read as a driver's name at all, then the one resembling the
  // configured name. The one slot that reads as nothing inside the list's bounds is the player too. When nothing differs
  // (the player is scrolled out of view) nobody is picked.
  // The pace car's row ("Leaderboard:") is set aside first and flagged.
  function shapeOf(r){ return (r.tagged ? 'T' : '-') + (r.numbered ? 'N' : '-') + (r.driverLike ? 'D' : '-'); }
  function assembleOrderRows(reads, me){
    var meKey = me ? driverKey(me) : '', cand = [], rabbits = {};
    reads.forEach(function(r, k){
      if(!/[A-Za-z]{2}/.test(r.raw)) return;
      if(!cand.length && !Object.keys(rabbits).length && isRabbitText(r.raw) && !r.tagged){ rabbits[k] = true; return; }   // the pace car is only ever the first slot
      cand.push(k);
    });
    var count = {}, top = '', topN = 0;
    cand.forEach(function(k){ var sh = shapeOf(reads[k]); count[sh] = (count[sh] || 0) + 1; if(count[sh] > topN){ topN = count[sh]; top = sh; } });
    var diff = topN * 2 > cand.length && cand.length >= 4 ? cand.filter(function(k){ return shapeOf(reads[k]) !== top; }) : [];
    var simTo = function(k){ return meKey ? similarity(driverKey(reads[k].raw), meKey) : 0; };
    var pk = -1;
    // a lone odd row that reads as a clean driver name might just be a blurred tag, so it must also resemble
    // the configured name; one that does not read as a name at all is the player outright
    if(diff.length === 1) pk = (!reads[diff[0]].driverLike || !meKey || simTo(diff[0]) >= 0.5) ? diff[0] : -1;
    else if(diff.length > 1){
      var plain = diff.filter(function(k){ return !reads[k].driverLike; });
      if(plain.length === 1) pk = plain[0];
      else{
        var best = diff.slice().sort(function(a, b){ return simTo(b) - simTo(a); })[0];
        if(simTo(best) >= 0.5) pk = best;
      }
    }
    // The list's bounds come from the badges (a real row always shows its grid number, a slot past the
    // end of a short list shows none), else from the readable rows. The one real slot that read as
    // nothing, at the top and bottom included, is the player.
    var marked = []; reads.forEach(function(r, k){ if(r.seen) marked.push(k); });
    var lo = marked.length ? marked[0] : cand[0], hi = marked.length ? marked[marked.length - 1] : cand[cand.length - 1];
    if(pk < 0 && diff.length === 0){
      var blank = reads.map(function(r, k){ return k; }).filter(function(k){ return k >= lo && k <= hi && cand.indexOf(k) < 0 && !rabbits[k]; });
      if(blank.length === 1) pk = blank[0];
    }
    var rows = [];
    reads.forEach(function(r, k){
      var num = r.num || null;
      if(rabbits[k]){
        rows.push({ raw: r.raw, name: (r.label || r.raw).replace(/[:\s]+$/, ''), key: nameKey(r.label || r.raw), nat: '', number: '', car: r.car, icon: r.icon, time: '', timeSec: null, isGap: null, posHint: null, isRabbit: true, k: k, num: num });
      }else if(k === pk){
        rows.push({ raw: r.raw, name: me || r.name, key: me ? meKey : r.key, nat: '', number: '', car: r.car, icon: r.icon, time: '', timeSec: null, isGap: null, posHint: null, isMe: true, k: k, num: num });
      }else if(cand.indexOf(k) >= 0 && r.name && r.key.length >= 4){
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

  // The FINISH banner shows just before the Finish screen; the watcher scans faster after it.
  function hasFinishBanner(lines){
    return lines.some(function(l){ return /^\W*finish\W*$/i.test((l.text || '').trim()); });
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
  // mode: 'on' always drop P1, 'off' never, 'auto' drop P1 if it matches the
  // remembered rabbit key (or contains "rabbit"/"pace car").
  function applyRabbit(rows, mode, rabbitKey){
    if(!rows.length) return { rows: rows, dropped: null };
    var first = rows[0], drop = false;
    if(mode === 'on' || (first.isRabbit && mode !== 'off')) drop = true;
    else if(mode === 'auto'){
      drop = first.isRabbit || /rabbit|pacecar|safetycar|leaderboard/.test(first.key) || (rabbitKey && similarity(first.key, rabbitKey) >= 0.8);
    }
    if(!drop) return { rows: rows, dropped: null };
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
    findBoard: findBoard, findOrderTitle: findOrderTitle, orderLayout: orderLayout, slotOffset: slotOffset, findRowSlots: findRowSlots, parseOrderRow: parseOrderRow, assembleOrderRows: assembleOrderRows, carMatcher: carMatcher, hasFinishBanner: hasFinishBanner, rowFromText: rowFromText, parseDriverText: parseDriverText,
    gridFrames: gridFrames,
    nameKey: nameKey, driverKey: driverKey, shortName: shortName, findDriver: findDriver, similarity: similarity, lev: lev, parseTime: parseTime, overlap: overlap, mergeCaptures: mergeCaptures,
    FrameMerger: FrameMerger, applyRabbit: applyRabbit, matchToRoster: matchToRoster,
    estimateOrder: estimateOrder, fillMissing: fillMissing, validate: validate, proposeClasses: proposeClasses
  };
});

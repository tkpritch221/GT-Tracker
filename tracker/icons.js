/* icons.js (window.GT7Icons): car thumbnails lifted from the game's Change Grid Order screen.
 * Each scan crops the icon at the right of every row and puts it on that row (row.icon). It is saved with the driver's garage
 * line for that car (career.js), so an icon belongs to a driver's car, and a later scan of the same car replaces it.
 * Everything about icons lives here plus a few one-line hooks: the script tag in index.html, one call in watch.js (readOrderRows),
 * the carriage of row.icon through scrape-core.js, and the garage calls in career.js.
 */
(function(root){
  var OUT_W = 96, OUT_H = 42, seen = {}, failed = '';   // this scan's tally: the distinct grid rows whose icon was cropped (a scroll re-reads rows)
  // Icon column and row, in px of the captured frame. The column sits at cx+0.115..cx+0.2075 of the width
  // (cx = middle of the CHANGE GRID ORDER title, recovered from the badge edge); a row runs from its top to the next row's top.
  function box(L, slots, top, W){
    var cx = L.badge[0] + 0.2044, x0 = Math.round((cx + 0.115) * W), x1 = Math.round((cx + 0.2075) * W);
    return { x: x0, y: Math.round(top + 3), w: x1 - x0, h: Math.round(slots.pitch - 6) };
  }
  // snap: canvas of the whole frame; geom: { L, slots } from the order screen; reads: one read per slot. Sets .icon on each read that has a car.
  function capture(snap, geom, reads){
    if(!snap || !geom || !geom.slots || !root.document) return 0;
    var n = 0, H = snap.height, W = snap.width, L = geom.L, s = geom.slots;
    reads.forEach(function(r, i){
      var top = s.tops[i];
      if(!r || !(r.car || r.name) || top == null) return;   // a row whose car name was not read still has its picture (that is how a hand-typed car gets one)
      if(top < L.y0 * H - 2 || top + s.pitch > L.y1 * H + 2) return;           // a row cut off by the list edge
      var b = box(L, s, top, W), c = root.document.createElement('canvas'); c.width = OUT_W; c.height = OUT_H;
      try{
        c.getContext('2d').drawImage(snap, b.x, b.y, b.w, b.h, 0, 0, OUT_W, OUT_H);
        r.icon = c.toDataURL('image/jpeg', 0.72); n++; seen[r.num != null ? 'n' + r.num : (r.name || '') + '|' + (r.car || '')] = 1;
      }catch(e){ failed = (e && e.name) || 'crop failed'; }
    });
    return n;
  }
  function resetTally(){ seen = {}; failed = ''; }
  function tally(){ return { saved: Object.keys(seen).length, error: failed }; }
  function img(url){
    return url ? '<img src="' + url + '" width="48" height="21" alt="" style="vertical-align:middle;margin-right:6px;border-radius:2px">' : '';
  }
  var api = { resetTally: resetTally, tally: tally, box: box, capture: capture, img: img };
  root.GT7Icons = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);

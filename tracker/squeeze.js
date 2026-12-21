/* squeeze.js
 * GT7Squeeze: lossless text compression for what the store keeps in the browser, so a long career takes a fraction of the roughly 5 MB a site is allowed.
 *   pack(text)    the text as a shorter string: a marker character first, then 16-bit characters (the browser stores them as they are, no base64)
 *   unpack(text)  the original text, character for character; throws a plain error for text that pack did not make
 * Why not the browser's own CompressionStream: it is asynchronous, and every save in the app is synchronous.
 * How it works: the text is read left to right. A run of characters that appeared earlier (within the last 32,767 characters) is replaced by a
 * pointer (how long, how far back); characters with no earlier twin are kept in length-prefixed runs. The data is highly repetitive (every result
 * row repeats the same field names), which is why it shrinks to about a tenth. Nothing is dropped.
 * Plain <script> (window.GT7Squeeze) or require()d by node tests. No DOM, no storage.
 */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory();
  else root.GT7Squeeze = factory();
})(typeof self !== 'undefined' ? self : this, function(){
  var MARK = '\u0001', MIN = 4, MAX = 0x7fff + MIN, WINDOW = 32767, TRIES = 16, RUN = 0x7fff, POINTER = 0x8000, BITS = 16, SIZE = 1 << BITS;

  // Earlier positions are found through a hash of each 4 characters: head[h] is the newest position with that hash and prev[i] the one before it, so
  // a chain of candidates costs no strings and no lists. Only the newest few candidates are tried, which keeps a pack fast on a very repetitive text.
  function hashAt(t, i){
    return (Math.imul(t.charCodeAt(i), 2654435761) ^ Math.imul(t.charCodeAt(i + 1), 40503) ^ Math.imul(t.charCodeAt(i + 2), 2246822519) ^ t.charCodeAt(i + 3)) >>> (32 - BITS) ^ ((t.charCodeAt(i + 3) * 31) & (SIZE - 1));
  }
  function pack(text){
    text = String(text);
    var n = text.length, head = new Int32Array(SIZE).fill(-1), prev = new Int32Array(n || 1), out = [MARK], litFrom = 0, i = 0, last = n - MIN, h, p, t, len, bestLen, bestAt;
    function flush(upTo){ while(litFrom < upTo){ var take = Math.min(upTo - litFrom, RUN); out.push(String.fromCharCode(take), text.substr(litFrom, take)); litFrom += take; } }
    function note(at){ if(at <= last){ var k = hashAt(text, at) & (SIZE - 1); prev[at] = head[k]; head[k] = at; } }
    while(i < n){
      bestLen = 0; bestAt = 0;
      if(i <= last){
        p = head[hashAt(text, i) & (SIZE - 1)];
        for(t = 0; p >= 0 && t < TRIES && i - p <= WINDOW; t++, p = prev[p]){
          if(text.charCodeAt(p) !== text.charCodeAt(i) || text.charCodeAt(p + 3) !== text.charCodeAt(i + 3)) continue;
          for(len = 0; len < MAX && i + len < n && text.charCodeAt(p + len) === text.charCodeAt(i + len); len++);
          if(len > bestLen){ bestLen = len; bestAt = i - p; if(len === MAX) break; }
        }
      }
      if(bestLen >= MIN){
        flush(i); out.push(String.fromCharCode(POINTER | (bestLen - MIN)), String.fromCharCode(bestAt));
        for(len = 0; len < bestLen; len++) note(i++);
        litFrom = i;
      }else note(i++);
    }
    flush(n);
    return out.join('');
  }

  function unpack(text){
    if(typeof text !== 'string' || text.charAt(0) !== MARK) throw new Error('This is not packed text.');
    var out = [], i = 1, tag, len, back, from, j;
    while(i < text.length){
      tag = text.charCodeAt(i++);
      if(tag & POINTER){
        len = (tag & 0x7fff) + MIN; back = text.charCodeAt(i++); from = out.length - back;
        if(!back || from < 0) throw new Error('The packed text is damaged.');
        for(j = 0; j < len; j++) out.push(out[from + j]);
      }else{
        if(i + tag > text.length) throw new Error('The packed text is damaged.');
        for(j = 0; j < tag; j++) out.push(text.charAt(i++));
      }
    }
    return out.join('');
  }

  return { pack: pack, unpack: unpack, MARK: MARK };
});

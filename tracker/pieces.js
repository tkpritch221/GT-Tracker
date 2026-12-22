/* pieces.js
 * GT7Pieces: how a career document becomes stored text, and back. The document is cut into pieces (every table with rows is one piece of up to CHUNK rows,
 * a longer one is several; everything that is not a table, and every empty table, shares one more piece), each piece is packed on its own (squeeze.js),
 * and the packed pieces are joined into one string, so a career is still one stored value.
 *   encode(doc, known)   -> { text, known }   the stored text; known is what the last encode or decode of this career returned (or null). A piece whose
 *                                              plain text is the same as in known is not packed again, which is what makes a save of one new round cheap:
 *                                              the tables are append-mostly, so only the last chunk of each changed.
 *   decode(text)         -> { doc, known }     the document, and the pieces for the next encode. A career stored as plain JSON by an earlier version is read too.
 * Lossless: decode(encode(doc)) is the same document, and a stored text from one app version is read by the next as long as this format is.
 * Plain <script> (window.GT7Pieces) or require()d by node tests. No DOM, no storage.
 */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory(require('./squeeze.js'));
  else root.GT7Pieces = factory(root.GT7Squeeze);
})(typeof self !== 'undefined' ? self : this, function(Squeeze){
  var CHUNK = 200, HEAD = 'GT7P2';   // HEAD names the layout so a later one can be told apart

  function has(o, k){ return Object.prototype.hasOwnProperty.call(o, k); }

  // [{ id, text }] for a document: id says where the piece goes back ('order' and 'rest', or 'table:<name>:<n>' for the n-th chunk of a table).
  function split(doc){
    var pieces = [], rest = {}, order = [], k, rows, i;
    for(k in doc){
      if(!has(doc, k)) continue;
      rows = doc[k]; order.push(k);
      if(Array.isArray(rows) && rows.length){
        for(i = 0; i < rows.length; i += CHUNK) pieces.push({ id: 'table:' + k + ':' + (i / CHUNK), text: JSON.stringify(rows.slice(i, i + CHUNK)) });
      }else rest[k] = rows;
    }
    pieces.unshift({ id: 'order', text: JSON.stringify(order) });   // the keys in their own order, so a document comes back with the same key order it went in with
    pieces.splice(1, 0, { id: 'rest', text: JSON.stringify(rest) });
    return pieces;
  }

  // A packed piece can hold any character, so no character can mark where it ends. Each piece is written as <id length>:<packed length>:<id><packed>,
  // two decimal numbers and then exactly that many characters of each, and decode reads by counting.
  function ordered(doc, order){
    var out = {};
    (order || []).forEach(function(k){ if(has(doc, k)) out[k] = doc[k]; });
    Object.keys(doc).forEach(function(k){ if(!has(out, k)) out[k] = doc[k]; });
    return out;
  }
  function encode(doc, known){
    var pieces = split(doc), next = {}, out = [HEAD];
    pieces.forEach(function(p){
      var was = known && known[p.id], packed = was && was.text === p.text ? was.packed : Squeeze.pack(p.text);
      next[p.id] = { text: p.text, packed: packed };
      out.push(p.id.length + ':' + packed.length + ':' + p.id + packed);
    });
    return { text: out.join(''), known: next };
  }

  // An older stored career is the document as plain JSON. It comes back with no known pieces, so its first save packs every piece once.
  function readPlain(text){
    var doc;
    try{ doc = JSON.parse(text); }catch(e){ throw new Error('The stored career is damaged.'); }
    if(!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('This is not a stored career.');
    return { doc: doc, known: {} };
  }

  function decode(text){
    var doc = {}, known = {}, tables = {}, order = null, at, m, idLen, packedLen, id, packed, plain, rest, k;
    if(typeof text === 'string' && text.charAt(0) === '{') return readPlain(text);   // a career stored before packing existed (v0.3 and earlier): plain JSON, read as it is and packed at its next save
    if(typeof text !== 'string' || text.indexOf(HEAD) !== 0) throw new Error('This is not a stored career.');
    at = HEAD.length;
    while(at < text.length){
      m = /^(\d+):(\d+):/.exec(text.slice(at, at + 24));
      if(!m) throw new Error('The stored career is damaged.');
      idLen = +m[1]; packedLen = +m[2]; at += m[0].length;
      if(at + idLen + packedLen > text.length) throw new Error('The stored career is damaged.');
      id = text.substr(at, idLen); packed = text.substr(at + idLen, packedLen); at += idLen + packedLen;
      plain = Squeeze.unpack(packed);
      known[id] = { text: plain, packed: packed };
      if(id === 'order') order = JSON.parse(plain);
      else if(id === 'rest'){ rest = JSON.parse(plain); for(k in rest) doc[k] = rest[k]; }
      else if((m = /^table:(.+):(\d+)$/.exec(id))){ (tables[m[1]] = tables[m[1]] || [])[+m[2]] = JSON.parse(plain); }
      else throw new Error('The stored career is damaged.');
    }
    Object.keys(tables).forEach(function(t){
      var rows = tables[t], all = [], i, j;
      for(i = 0; i < rows.length; i++) for(j = 0; j < rows[i].length; j++) all.push(rows[i][j]);   // not concat: a list built here stays an ordinary list of the page that holds it
      doc[t] = all;
    });
    return { doc: ordered(doc, order), known: known };
  }

  return { CHUNK: CHUNK, HEAD: HEAD, encode: encode, decode: decode };
});

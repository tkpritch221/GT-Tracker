/* weather.js (window.GT7Weather): the career sheet's race weather, put into words.
 * The sheet writes a forecast as codes joined by arrows ("S12 -> ? -> C03"): S sunny, C cloudy, R rain, a number
 * for how much worse it gets within each, and "?" for a stretch the game decides. forecast() turns that into a line
 * for the round card and the facts the conditions blurb needs. The sheet's "Random" is a forecast too: the game
 * picks the weather, so the line only sets a mood from whether the circuit can get wet. A calendar with no
 * sheet forecast (free play) returns null and the caller rolls the weather instead.
 */
(function(root){
  // code: [wording, icon, rain]; rain 0 none, 1 light, 2 heavy
  var CODES = {
    S01: ['clear, cloudless and pleasant', '☀️', 0],
    S02: ['dry and pleasant with a few clouds', '☀️', 0],
    S03: ['dry, pleasant and cloudy', '🌤️', 0],
    S04: ['dry, with sun breaking through the cloud', '🌤️', 0],
    S05: ['misty, cloudless sunshine', '☀️', 0],
    S06: ['humid, cloudless and pleasant', '☀️', 0],
    S07: ['humid and pleasant with a few clouds', '☀️', 0],
    S08: ['humid, with sun and cloud in turn', '🌤️', 0],
    S09: ['humid sun under big banks of cloud', '⛅', 0],
    S10: ['misty sun under a lot of cloud', '⛅', 0],
    S11: ['sunny, with alpine mist', '☀️', 0],
    S12: ['sunny, with the odd monsoon cloud', '🌤️', 0],
    S13: ['sunny, with a few monsoon clouds', '🌤️', 0],
    S14: ['sun under heavy monsoon cloud', '⛅', 0],
    S15: ['hazy, cloudless and pleasant', '☀️', 0],
    S16: ['hazy sun with a few clouds', '🌤️', 0],
    S17: ['hazy sun and mixed cloud', '⛅', 0],
    S18: ['hazy sun, mostly cloud', '⛅', 0],
    C01: ['cloudy but bright', '☁️', 0],
    C02: ['cloudy and warm', '☁️', 0],
    C03: ['dark, heavy cloud', '☁️', 0],
    C04: ['cloudy and chilly', '☁️', 0],
    C05: ['gray, overcast skies', '☁️', 0],
    C06: ['thick, leaden cloud', '☁️', 0],
    R01: ['a light drizzle', '🌦️', 1],
    R02: ['warm rain under a clear sky', '🌦️', 1],
    R03: ['light rain', '🌧️', 1],
    R04: ['cloud and steady rain', '🌧️', 2],
    R05: ['cloud and heavy rain', '🌧️', 2],
    R06: ['thick cloud and heavy rain', '🌧️', 2],
    R07: ['cloud and torrential rain', '⛈️', 2],
    R08: ['thick cloud and torrential rain', '⛈️', 2]
  };
  var RAIN_COLOR = ['', '#3b82f6', '#7c3aed'];
  // "Random" rounds: moods that say nothing about what to set in the game
  var MOODS = {
    dry: ['A calm sort of day at the circuit.', 'Easy going out there today.', 'Nothing to fuss about today.'],
    wet: ['Unpredictable, as ever. Keep your wits about you.', 'Anything could happen today.', 'Stay flexible and see how it goes.']
  };
  var norm = (root.GT7Util || require('./util.js')).fold;
  function canRain(track){
    var D = root.GT7Data, k = norm(track), hit = D && D.circuits.filter(function(c){ return norm(c.layout) === k || norm(c.track) === k; })[0];
    return !!(hit && hit.wet);
  }
  function mood(track){
    var set = MOODS[canRain(track) ? 'wet' : 'dry'], h = 0, i, k = norm(track);
    for(i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) >>> 0;
    return set[h % set.length];
  }

  function cap(t){ return t.charAt(0).toUpperCase() + t.slice(1); }

  // wx: the sheet's forecast text, track: the round's circuit (for "Random"). Returns { code, text, icons, color, rain }
  // or null when there is no forecast.
  // `code` is what the player punches into the game's weather setting.
  function forecast(wx, track){
    if(wx === 'Random') return { code: 'Random', text: mood(track), icons: '🎲', pairs: '🎲 Random', color: '#888', rain: 0 };
    var parts = String(wx || '').split(/\s*->\s*/), codes = [], mid = false, rain = 0, i;
    for(i = 0; i < parts.length; i++){
      if(parts[i] === '?') mid = true;
      else if(CODES[parts[i]]) codes.push(parts[i]);
      else return null;
    }
    if(!codes.length) return null;
    var words = codes.map(function(c){ return CODES[c][0]; });
    codes.forEach(function(c){ rain = Math.max(rain, CODES[c][2]); });
    var text;
    if(words.length === 1) text = cap(words[0]) + '.';
    else if(mid) text = cap(words[0]) + ' at the start, changeable through the middle, ' + words[words.length - 1] + ' by the flag.';
    else text = cap(words[0]) + words.slice(1).map(function(w){ return ', then ' + w; }).join('') + '.';
    if(!rain) text += mid ? ' No rain at either end.' : ' No rain expected.';
    return {
      code: codes.join(mid ? ' → ? → ' : ' → '), text: text, rain: rain,
      icons: codes.map(function(c){ return CODES[c][1]; }).join(' → '),
      pairs: parts.map(function(p){ return p === '?' ? '?' : CODES[p][1] + ' ' + p; }).join(' → '),   // "⛅ S14 → ? → ☁️ C06": an icon beside each code
      color: rain ? RAIN_COLOR[rain] : codes[0].charAt(0) === 'S' ? '#f59e0b' : '#60a5fa'
    };
  }

  var api = { forecast: forecast, canRain: canRain };
  root.GT7Weather = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);

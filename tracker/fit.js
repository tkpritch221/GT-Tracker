/* fit.js
 * Does a car fit a series' restriction? Advice only: nothing in the app refuses a car because of it.
 * A series may carry `rule`: a list of tests, all of which must pass. A test names a car field and one condition:
 *   { f:'dt', in:['FF'] }   the field is one of these          { f:'eng', re:'^12' }   the field matches this pattern
 *   { f:'hp', min:500 }     a number at or above / below        { f:'hp', max:399 }
 *   { f:'fam', has:['GT-R'] }   a list field (fam, tags) holds one of these; a car with no such list is simply not in the family
 *   { any:[ {..}, {..} ] }   one of several tests passes ("under 1250 kg OR over 1750 kg")
 *   { f:'name', is:[...] }   the car is one of these named cars (a series that lists its own cars)
 * fits(car, rule) answers true (fits), false (does not, with why() giving the reason) or null (unknown: the car has no data
 * for a field the rule needs). Unknown stays silent in the screens; only a definite false is ever shown.
 * A series with no rule has no verdict. Pure: no DOM, no storage. Plain <script> (window.GT7Fit) or require()d by tests.
 */
(function(root, factory){
  if(typeof module === 'object' && module.exports) module.exports = factory();
  else root.GT7Fit = factory();
})(typeof self !== 'undefined' ? self : this, function(){
  var LABEL = { fam: 'family', tags: 'tags', name: 'name', dt: 'drivetrain', asp: 'aspiration', grp: 'group', body: 'body', eng: 'engine', hp: 'power', kg: 'weight', year: 'year', country: 'country', make: 'make', kind: 'car type', len: 'length' };

  // true, false, or null (unknown) for one test
  function check(car, t){
    if(t.any){   // any one passing makes it true; none passing but one unknown stays unknown
      var unk = false;
      for(var k = 0; k < t.any.length; k++){ var r = check(car, t.any[k]); if(r === true) return true; if(r === null) unk = true; }
      return unk ? null : false;
    }
    var v = car[t.f];
    if(t.is) return t.is.indexOf(v) >= 0;
    // a racing car the sheet gives no group (the 1950s-60s racers, the Vision GT cars) belongs to none: a group test is a plain no, not an unknown
    if(t.f === 'grp' && (v == null || v === '') && car.kind === 'race') return false;
    // a list field (family, tags): present on a car only when it belongs to something, so its absence is a plain "no", not an unknown
    if(t.has) return (v || []).some(function(x){ return t.has.indexOf(x) >= 0; });
    if(v == null || v === '') return null;
    if(t['in']) return t['in'].indexOf(v) >= 0;
    if(t.re) return new RegExp(t.re).test(v);
    if(t.min != null && v < t.min) return false;
    if(t.max != null && v > t.max) return false;
    return true;
  }
  // true when every test passes, false when one fails, null when none fails but some could not be judged
  function fits(car, rule){
    var unknown = false;
    if(!car || !rule || !rule.length) return null;
    for(var i = 0; i < rule.length; i++){
      var r = check(car, rule[i]);
      if(r === false) return false;
      if(r === null) unknown = true;
    }
    return unknown ? null : true;
  }
  // The first failing test in words: "drivetrain is RR", "power is 612 (limit 399)".
  function why(car, rule){
    for(var i = 0; i < (rule || []).length; i++){
      var t = rule[i];
      if(check(car, t) !== false) continue;
      if(t.any) return 'none of: ' + t.any.map(function(a){ return why(car, [a]) || a.f; }).join(' / ');
      var name = LABEL[t.f] || t.f, v = car[t.f];
      if(t.is) return 'not one of the named cars';
      if(t.has) return 'not in the ' + t.has.join(' / ') + ' ' + name;
      if(t.min != null && v < t.min) return name + ' ' + v + ' (needs ' + t.min + ' or more)';
      if(t.max != null && v > t.max) return name + ' ' + v + ' (needs ' + t.max + ' or less)';
      return name + ' is ' + v;
    }
    return '';
  }
  // Every car of the list that fits, as { car, state } with state true or null (unknown), best matches first.
  function matching(cars, rule){
    var yes = [], maybe = [];
    (cars || []).forEach(function(c){ var r = fits(c, rule); if(r === true) yes.push(c); else if(r === null && rule && rule.length) maybe.push(c); });
    return { fit: yes, unknown: maybe };
  }
  // The cars to show for a series, sorted into what the player can do about them. A rule is about the car (drivetrain, group, family, a named list...):
  // a car that fails it is the wrong car, and is not shown. The setup is what the player controls: the series' PP limit and (a number only, never "stock").
  // Each entry is { car, own, over } with over = how many PP above the limit the car stands as delivered (0 when within it, or when the series has no number).
  // Nothing is ever hidden for being over: the player can still enter and make it fit.
  function options(cars, series, mine){
    var rule = series && series.rule, limit = series && +series.pp > 0 ? Math.round(series.pp) : 0, out = { fit: [], tune: [], unknown: [], all: [] };
    (cars || []).forEach(function(c){
      var r = rule && rule.length ? fits(c, rule) : null, own = (mine || []).indexOf(c.name) >= 0;
      if(r === false || (r === null && !(rule && rule.length))) return;
      var over = limit && c.pp > limit ? Math.round(c.pp) - limit : 0, e = { car: c, own: own, over: over };
      if(r === null){ out.unknown.push(e); return; }
      (over ? out.tune : out.fit).push(e);
      out.all.push(e);
    });
    return out;
  }
  return { fits: fits, why: why, matching: matching, check: check, options: options };
});

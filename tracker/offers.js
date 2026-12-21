/* offers.js (window.GT7Offers): which team seats a finished league season puts in front of the player. Pure; same inputs, same offers.
 *
 *   RANK      each team-seat league lists its teams best first (the order of carryover.js SEATS). A series grid league ranks by team order of its grid.
 *   offersFor the offers after a result: from the team the player drove for and the next two teams that finished higher (the top three
 *             teams when the player finished first or second), at most CAP per firing. A champion who skips a league (Formula S to Formula 1,
 *             an Elite Seasonals or Endurance Seasonals title to a lower Formula team) also gets exactly ONE super-promotion seat, from the
 *             bottom three teams of the league it jumps to, besides the two normal promotion offers (a top and a bottom team); every promoting
 *             player gets at least four offers.
 *   demotion  a player who misses promotion in a forced league is guaranteed a seat in the prior league plus offers from leagues they were
 *             promoted out of at or above that level, so a knock-out never fills the inbox with Beginner invitations.
 */
(function(root){
  var CAP = 3, MIN_PROMOTING = 4;
  var hash = (root.GT7Util || require('./util.js')).hash;
  function pickSome(list, k, seed){
    return list.map(function(x, i){ return { x: x, h: hash(seed + '|' + i + '|' + (x.team || x)) }; }).sort(function(a, b){ return a.h - b.h; }).slice(0, k).map(function(e){ return e.x; });
  }
  // teams: the destination league's teams, best first. mine: the team the player raced for ('' if none). place: finishing place.
  // Returns the seats a normal promotion puts forward: the player's own team and the next two above it (the top three on a 1st or 2nd).
  function nearby(teams, mine, place){
    var i = teams.indexOf(mine);
    if(place != null && place <= 2) return teams.slice(0, 3);
    if(i < 0) return teams.slice(0, 3);
    return teams.slice(Math.max(0, i - 2), i + 1).reverse();
  }
  // opts: { league (finished), to [names of leagues it can promote into, with teams: { name: [teams best first] }], place, champion, mine, seed,
  //         skip: name of a league a champion may jump to ('' for none) }
  // Returns [{ league, team, kind: 'promotion'|'super'|'home' }], at most CAP unless the player is promoting (then at least MIN_PROMOTING).
  function offersFor(o){
    var out = [], seen = {};
    function add(league, team, kind){ var k = league + '|' + team; if(!team || seen[k]) return; seen[k] = 1; out.push({ league: league, team: team, kind: kind }); }
    (o.to || []).forEach(function(lg){
      var teams = (o.teams || {})[lg] || [], near = nearby(teams, o.mine, o.place), low = teams.slice(-3);
      // a top and a bottom team of the league on offer, so a result is never one door only; then the rest of the nearby seats, then the
      // remaining lower seats, until the promoting player has the minimum
      if(near.length) add(lg, near[0], 'promotion');
      if(low.length) add(lg, pickSome(low.filter(function(t){ return near.indexOf(t) < 0; }).concat(low).slice(0, 3), 1, o.seed + '|low|' + lg)[0], 'promotion');
      near.slice(1).forEach(function(t){ add(lg, t, 'promotion'); });
      low.forEach(function(t){ add(lg, t, 'promotion'); });
    });
    if(o.champion && o.skip){
      var bottom = ((o.teams || {})[o.skip] || []).slice(-3);
      var one = pickSome(bottom, 1, o.seed + '|super|' + o.skip)[0];
      if(one) add(o.skip, one, 'super');
    }
    var cap = Math.max(CAP, (o.to || []).length ? MIN_PROMOTING : 0);
    // normal promotion offers first, the single super-promotion seat is never crowded out
    var supers = out.filter(function(x){ return x.kind === 'super'; }), rest = out.filter(function(x){ return x.kind !== 'super'; });
    return rest.slice(0, cap - supers.length).concat(supers);
  }
  // A player who missed promotion: one guaranteed seat in the prior league (always), plus offers from the leagues they were promoted out
  // of at or above that level, up to CAP in all. done: leagues finished (promoted out of); order: every league in progression order.
  function demotionOffers(o){
    var out = [], pi = (o.order || []).indexOf(o.prior), pool = [];
    if(o.prior) out.push({ league: o.prior, team: o.priorTeam || '', kind: 'home' });
    (o.done || []).forEach(function(lg){
      var i = (o.order || []).indexOf(lg);
      if(lg !== o.prior && i >= pi && i < (o.order || []).indexOf(o.from)){ (((o.teams || {})[lg]) || []).slice(-3).forEach(function(t){ pool.push({ league: lg, team: t, kind: 'promotion' }); }); }
    });
    return out.concat(pickSome(pool, Math.max(0, CAP - out.length), o.seed + '|dem'));
  }
  var api = { CAP: CAP, MIN_PROMOTING: MIN_PROMOTING, nearby: nearby, offersFor: offersFor, demotionOffers: demotionOffers };
  root.GT7Offers = api;
  if(typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);

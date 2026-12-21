/* paddock.js
 * The people around the career: between-race messages from the team, the league office,
 * sponsors, rivals and the press; rivals' major upgrade packages (named or only rumoured);
 * and sponsor deals with a target, a deadline and a payment. Cosmetic except the sponsor
 * money, which goes into the Career funds.
 *
 * Stored in the career document (SCHEMA.md): reputation and its reputation_events, deals rows (sponsor offers and deals, loans, license offers, the
 * open media event), and the season's paddock_state. The working picture below is built from those rows on load and written back on save:
 *   offers [{id, sponsor, text, kind, n, within, pay}]      waiting for Accept / Decline
 *   deals  [{id, sponsor, text, kind, n, within, pay, start, hits, status}]
 *   cool   rounds left before the next offer is likely      (a missed deal makes sponsors cautious)
 *   fired  {key: 1}                                         message templates already used this season
 *   pkgAt  round of the last package notice
 *   rep    reputation 0-100 (starts at 0: zero to hero, career-wide): moves with finishes and sponsor deals,
 *          gates sponsor tiers and manufacturer loans, and nudges the player's qualifying slightly
 *   media  the media event waiting for a choice {id, title, intro, who}
 *   repLog last few reputation changes     loans  manufacturer loan offers
 * Requires: career.js, scrape-core.js.
 */
(function(root){
  var Schema = root.GT7Schema;
  function C(){ return root.GT7Career; }
  function A(){ return root.GT7App; }
  var U = root.GT7Util, esc = U.esc, pick = U.pick, money = U.money, ord = U.ord;

  // Reputation, offers and deals belong to the career, so a new career starts clean. load() reads the working picture the rules below
  // use from the rows (reputation, reputation_events, deals, the season's paddock_state); save() writes it back in one edit.
  // A deal row's terms hold the offer as it is shown, and its status follows the offer's own: open -> active, won -> done, missed -> expired.
  var DEAL_STATUS = { open: 'active', won: 'done', missed: 'expired' };
  function M(){ return A().model; }
  function dealsOf(d, kind, status){ return d.deals.filter(function(x){ return x.kind === kind && x.status === status; }).map(function(x){ return JSON.parse(JSON.stringify(x.terms)); }); }
  function load(){
    var at = M().locate(A().curSeason), d = at.doc, st = at.season.paddock_state, p = {};
    p.rep = d.reputation.value;
    p.repLog = d.reputation_events.slice(-10).map(function(e){ return { d: e.delta, why: e.why }; }); p.fresh = [];
    p.offers = dealsOf(d, 'sponsor', 'offered'); p.loans = dealsOf(d, 'loan', 'offered'); p.licOffers = dealsOf(d, 'license_offer', 'offered');
    p.media = dealsOf(d, 'media', 'offered')[0] || null;
    p.deals = d.deals.filter(function(x){ return x.kind === 'sponsor' && x.status !== 'offered'; }).map(function(x){ return JSON.parse(JSON.stringify(x.terms)); });
    p.fired = Object.assign({}, st.fired); p.pkgAt = st.pkg_at == null ? -9 : st.pkg_at; p.cool = st.cool; p.mediaCool = st.media_cool; p.mediaAt = st.media_at == null ? -1 : st.media_at;
    p.loanAt = st.loan_at; p.invited = Object.assign({}, st.invited); p.challenge = st.challenge;
    return p;
  }
  // r: the round (calendar position) the changes follow, stamped on the reputation events they write; none for a decision made between races.
  function save(p, r){
    var rid = r == null ? null : M().roundIds(A().curSeason)[r] || null;
    M().edit(A().curSeason, function(d, sr){
      var old = {}, now = Date.now(), rows = [];
      d.deals.forEach(function(x){ old[x.id] = x; });
      function put(kind, terms, status){
        var id = kind + ':' + (terms.id || terms.key), prev = old[id];
        rows.push(Object.assign(prev || Schema.make.deal({ career_id: d.career.id, season_id: sr.id, kind: kind, created_at: now }), { id: id, status: status, terms: terms, resolved_at: status === 'offered' ? null : (prev && prev.resolved_at) || now }));
      }
      p.offers.forEach(function(o){ put('sponsor', o, 'offered'); });
      p.deals.forEach(function(o){ put('sponsor', o, DEAL_STATUS[o.status]); });
      p.loans.forEach(function(o){ put('loan', o, 'offered'); });
      p.licOffers.forEach(function(o){ put('license_offer', o, 'offered'); });
      if(p.media) put('media', p.media, 'offered');
      d.deals = rows;
      d.reputation.value = p.rep; d.reputation.updated_at = now;
      p.fresh.forEach(function(e){ d.reputation_events.push({ id: Schema.newId(), career_id: d.career.id, at: now, delta: e.d, why: e.why, value_after: e.after, season_id: sr.id, round_id: rid }); });
      p.fresh = [];
      sr.paddock_state = { fired: p.fired, pkg_at: p.pkgAt, cool: p.cool, media_cool: p.mediaCool || 0, media_at: p.mediaAt == null ? -1 : p.mediaAt, loan_at: p.loanAt == null ? null : p.loanAt, invited: p.invited, challenge: p.challenge || null };
    });
  }
  function onLicense(){ return C().family().away; }   // a license or Historic season: no team of yours, no sponsors
  // act: the decision a message carries ({ t: 'offer' | 'loan' | 'media' | 'lic', id }); its buttons show under the email while it is open.
  function msg(sender, subject, body, type, time, act){
    return { sender: sender, subject: subject, body: body, time: time || 'Paddock', read: false, type: type, season: A().curSeason, act: act || null };
  }
  // Round priority for the per-round cap in world.js (lower survives; a message with a decision always outranks the rest). Set on the
  // message as m._p, which the cap strips. tag() fills a group of messages that do not carry one already.
  function mp(m, n){ m._p = n; return m; }
  function tag(list, n){ list.forEach(function(m){ if(m._p == null) m._p = n; }); return list; }
  // Seeded stand-in for pick(): the same (season, round, tag) gives the same line, so a re-sim or reload keeps the tone.
  function seeded(tagName, r){ var W = root.GT7World; return W && W.seeded ? W.seeded(tagName, r) : pick; }
  // Seeded stand-in for Math.random() (see world.js dice): one round's rolls repeat when that round is saved again; another round rolls afresh.
  // Without the world layer (a bare test) it is plain Math.random.
  function dice(tagName, r){ var W = root.GT7World; return W && W.dice ? W.dice(tagName, r) : Math.random; }
  function deliver(list){
    if(!list.length) return;
    var inbox = root.getInbox(); list.slice().reverse().forEach(function(m){ inbox.unshift(m); }); root.saveInbox(inbox);
    if(document.getElementById('inbox-list')) root.renderInbox();
  }

  // ── Cast ──────────────────────────────────────────────────────────────────
  // Reputation 0-100. Declining costs nothing; accepting and missing costs reputation; delivering, finishing races and
  // press days earn it (less the higher it is), and finishing below what your standing expects costs it. Below 10 it
  // recovers by itself, so it can never lock you out.
  var BANDS = [[15, 'Unknown'], [35, 'Unproven'], [60, 'Reliable'], [80, 'Respected'], [101, 'Trusted']];
  function band(r){ for(var i = 0; i < BANDS.length; i++) if(r < BANDS[i][0]) return BANDS[i][1]; return 'Trusted'; }
  // Where the player is expected to stand: each league has a floor (reached on entering it) and a ceiling (the best a
  // league can carry you to). Races pay a fraction of the headroom left under the ceiling, so reputation is held to
  // the league; after the last league the ceiling is 100, but gains are slow and a field finish below the standing
  // costs reputation, so only the very best stay near the top. Reputation is fractional inside; the screens round it.
  // Each league: [floor, ceiling, pace]. The first post-Expert leagues (Endurance, Formula S, Elite) climb to the high 70s;
  // the looping ones (Seasonals, Formula X and 1) can be raced again and again, so they top out at 93 and the gains thin
  // out as they near it. Near the top only wins count and each is worth very little (see peak in raceDelta).
  var LADDER = { Beginner: [5, 13, 4], National: [13, 24, 4], Professional: [24, 42, 4], Expert: [42, 62, 4],
    Endurance: [62, 78, 3], 'Formula S': [62, 78, 3], Elite: [62, 78, 3],
    'Endurance Seasonals': [70, 93, 3.4], 'Formula X': [70, 93, 3.4], 'Formula 1': [70, 93, 3.4], 'Elite Seasonals': [70, 93, 3.4] };
  function track(){
    var L = C().careerLeague && C().careerLeague();
    if(!L) return { lo: 0, hi: 100, n: 100, k: 4, peak: false };
    var t = LADDER[L.name] || [0, 100, 4];
    return { lo: t[0], hi: t[1], n: Math.max(L.name in LADDER && t[0] >= 62 ? 80 : 20, L.races), k: t[2], peak: !!L.loop };
  }
  // How far down the order the standing expects you to finish, as a fraction of the field (none under 25).
  function expectedFrac(rep){ return rep < 25 ? 1 : rep < 45 ? 0.7 : rep < 60 ? 0.5 : rep < 70 ? 0.4 : rep < 82 ? 0.3 : rep < 92 ? 0.15 : 0.1; }
  // The change in reputation for one finish (pure, so it can be tested): pos 0 is a DNF or no result.
  function raceDelta(rep, pos, field, t){
    var hi = t.hi, rate = (t.k || 4) / t.n, head = Math.max(0, hi - rep);
    var w = pos === 1 ? 1.5 : pos === 2 ? 1 : pos === 3 ? 0.7 : pos >= 1 && pos <= field / 2 ? 0.2 : 0;
    var want = Math.max(1, Math.ceil(field * expectedFrac(rep)));
    if(pos >= 1 && pos <= want || (pos === 0 && rep < 25)){
      var g = w * rate * head;
      if(t.peak && rep >= hi - 0.5) return pos === 1 ? 0.06 * Math.max(0, 100 - rep) / 10 : 0;   // past the ceiling only a win counts, and barely
      if(w >= 0.7 && rep < hi - 0.5) g = Math.min(Math.max(g, 0.1), head);   // a podium always counts for something until the ceiling
      return g;
    }
    var big = pos === 0 ? 1.5 : 1;
    return -(0.15 + 0.4 * Math.max(0, (rep - 50) / 50)) * big;
  }
  // Gains from deals, press and rivals shrink with the headroom left in the league; losses are never softened.
  function addRep(p, d, why, raw){
    if(!d) return;
    if(d > 0 && !raw){ var t = track(); d = d * Math.max(0.1, Math.min(1, (t.hi - p.rep) / Math.max(10, t.hi - t.lo))); if(p.rep >= t.hi) d = Math.min(d, 0.2); }
    var before = band(p.rep);
    d = Math.round(d * 100) / 100;
    p.rep = Math.max(0, Math.min(100, Math.round((p.rep + d) * 100) / 100));
    p.repLog.push({ d: d, why: why }); p.repLog = p.repLog.slice(-10); p.fresh.push({ d: d, why: why, after: p.rep });
    return before !== band(p.rep) ? before : null;
  }
  function rep(){ return Math.round(load().rep); }
  // What the player has to be before a thing exists for them: reputation and/or the league being raced (by name; later leagues rank higher). One
  // table, read by every button and generator below, so a new gate is one line. A locked thing is simply absent: no control, no message, no rule shown.
  // sponsors: offers and deals from the first rep points (a new career starts at 0 and creeps up to 10 by itself). media: press days and media events
  // from the middle leagues, once the paddock has something to say about you.
  var UNLOCKS = { sponsors: { rep: 5 }, media: { league: 'Professional' } };
  function unlocked(id){
    var u = UNLOCKS[id], lg = C().careerLeague && C().careerLeague(), names = C().leagueNames();
    return !!u && (u.rep == null || load().rep >= u.rep) && (u.league == null || (!!lg && names.indexOf(lg.name) >= names.indexOf(u.league)));
  }

  var TIERS = [
    { id: 'local', min: 0, scale: 0.6, win: 4, miss: 3, kinds: ['points', 'top5'], brands: ['Dunmore Auto Parts', 'Pennywell Garage', 'The Corner Cafe', 'Lowry Tire Depot'] },
    { id: 'regional', min: 35, scale: 1.0, win: 6, miss: 6, kinds: ['podium', 'points', 'top5'], brands: ['Halden Lubricants', 'Marlowe Tires', 'Voss Logistics'] },
    { id: 'national', min: 60, scale: 1.4, win: 8, miss: 10, kinds: ['podium', 'podiums', 'top5'], brands: ['Kestrel Insurance', 'Northgate Motors', 'Okabe Precision'] },
    { id: 'premier', min: 80, scale: 2.0, win: 10, miss: 14, kinds: ['podiums', 'win'], brands: ['Tamsin Watches', 'Redline Energy', 'Meridian Bank'] },
    { id: 'apex', min: 100, scale: 3.0, win: 12, miss: 18, kinds: ['win', 'podiums'], brands: ['Anthropic'] }
  ];
  // A seeded pick: the nth call under one (round, tag) always chooses the same element, so a re-saved round picks the same sponsor, rival or package.
  function pickBy(rnd, a){ return a[Math.floor(rnd() * a.length)]; }
  function tierFor(r, rnd){
    var ok = TIERS.filter(function(t){ return r >= t.min && t.id !== 'apex'; }), w = [];
    ok.forEach(function(t, i){ for(var k = 0; k <= i; k++) w.push(t); });   // better tiers are likelier once unlocked
    if(r >= 100 && rnd() < 0.5) return TIERS.filter(function(t){ return t.id === 'apex'; })[0];
    return r < 35 ? TIERS[0] : pickBy(rnd, w.filter(function(t){ return t.id !== 'apex'; }));
  }
  function staff(){ return root.GT7World ? root.GT7World.cast() : { owner: 'The owner', manager: 'The team manager' }; }

  // ── Situation after a round ───────────────────────────────────────────────
  function situation(r){
    var s = root.getSeason(), me = A().playerDriverIdx, cal = s.calendar[r];
    if(me == null || !s.drivers[me] || !cal) return null;
    var pos = (s.drivers[me].positions || [])[r] || 0, rk = C().ranking(), place = 0;
    rk.forEach(function(e, i){ if(e.idx === me) place = i + 1; });
    var se = cal.series ? C().seriesByCode(cal.series) : null, rr = [];
    s.calendar.forEach(function(c, k){ if(c.series === cal.series) rr.push(k); });
    var left = rr.filter(function(k){ return !U.roundDone(s, k); }).length;
    var leader = s.drivers[rk[0].idx];
    return { s: s, me: me, name: s.drivers[me].name, pos: pos, place: place, cal: cal, se: se, left: left, leader: leader, leaderIsMe: rk[0].idx === me, field: s.drivers.length, r: r };
  }

  // Where the player is in the league: the round's series k of n, and the series now current when that one is raced out (null at the end of the season).
  function seriesScope(x){
    var lg = C().league(), now = C().curSeries();
    if(!lg || !x.se) return null;
    return { k: lg.series.findIndex(function(s){ return s.code === C().baseCode(x.se.code); }) + 1, n: lg.series.length, next: now && now.code !== x.se.code ? now : null };
  }

  // ── Sponsor deals ─────────────────────────────────────────────────────────
  var KINDS = [
    { kind: 'podium', make: function(x){ return { n: 1, within: 3, text: 'a podium finish within the next 3 races' }; }, scale: 1.0 },
    { kind: 'podiums', make: function(x){ return { n: 2, within: 4, text: 'two podium finishes within the next 4 races' }; }, scale: 1.8 },
    { kind: 'win', make: function(x){ return { n: 1, within: 4, text: 'a race win within the next 4 races' }; }, scale: 2.2 },
    { kind: 'top5', make: function(x){ return { n: 3, within: 4, text: 'three top-5 finishes within the next 4 races' }; }, scale: 1.4 },
    { kind: 'points', make: function(x){ return { n: 3, within: 3, text: 'points in all of the next 3 races' }; }, scale: 1.2 }
  ];
  function qualifies(kind, pos){
    return kind === 'podium' || kind === 'podiums' ? pos >= 1 && pos <= 3 : kind === 'win' ? pos === 1 : kind === 'top5' ? pos >= 1 && pos <= 5 : pos >= 1 && pos <= 10;
  }
  function makeOffer(p, r){
    var x = situation(r); if(!x || !x.cal) return null;
    var rnd = dice('offer', r), tier = tierFor(p.rep, rnd), kinds = KINDS.filter(function(k){ return tier.kinds.indexOf(k.kind) >= 0; }),
      k = pickBy(rnd, kinds), spec = k.make(x), win = (C().purse(r) || { win: 15000 }).win;
    var pay = Math.round(win * (0.8 + rnd() * 0.5) * k.scale * tier.scale * spec.within / 3 / 500) * 500;
    var brand = pickBy(rnd, tier.brands);
    return { id: 'o' + r + '-' + Math.floor(rnd() * 1e6).toString(36), sponsor: brand, tier: tier.id, win: tier.win, miss: tier.miss, text: spec.text, kind: k.kind, n: spec.n, within: spec.within, pay: pay, at: r };
  }
  function offerMessage(o){
    var st = staff(), pk = seeded('offer', o.at);
    return msg(o.sponsor + ' (Partnerships)', 'Sponsorship offer: ' + money(o.pay),
      o.sponsor + ' would like to back you. If you deliver ' + o.text + ', they pay ' + money(o.pay) + ' and your reputation rises. If you accept and fall short, your reputation drops. Declining costs nothing.\n\nAccept or decline below, or from the Reputation button on Home. The offer lapses in three races.\n\n' + st.manager + ' thinks the target is ' + pk(['reasonable', 'a stretch but fair', 'there for the taking if the car holds up']) + '.', 'sponsor', 'Sponsor', { t: 'offer', id: o.id });
  }
  function accept(id){
    var p = load(), i = -1; p.offers.forEach(function(o, k){ if(o.id === id) i = k; });
    if(i < 0) return;
    var o = p.offers.splice(i, 1)[0], s = root.getSeason(), start = 0;
    s.calendar.forEach(function(_, k){ if(U.roundDone(s, k)) start = k + 1; });
    o.start = start; o.hits = 0; o.status = 'open'; p.deals.push(o); save(p);
    deliver([msg(o.sponsor + ' (Partnerships)', 'Deal agreed', 'Terms confirmed: ' + o.text + ' for ' + money(o.pay) + '. The clock starts with the next race.', 'sponsor', 'Sponsor')]);
    C().refresh();
  }
  function decline(id){
    var p = load(); p.offers = p.offers.filter(function(o){ return o.id !== id; }); p.cool = Math.max(p.cool, 2); save(p); C().refresh();
  }

  // After a recorded round: score the open deals, expire stale offers, maybe make a new offer.
  function bandNote(p, was, out){
    if(!was) return;
    var up = BANDS.map(function(b){ return b[1]; }).indexOf(band(p.rep)) > BANDS.map(function(b){ return b[1]; }).indexOf(was);
    out.push(mp(msg('The Weekend Paddock', up ? 'Your name carries weight now' : 'Questions about reliability', up ? 'Around the paddock you are now described as "' + band(p.rep).toLowerCase() + '". Bigger sponsors and manufacturers notice that sort of thing.' : 'Whispers that you do not always deliver. "' + band(p.rep) + '" is the polite word being used. Results and a good press day will fix it.', 'journalist', 'Paddock'), 2));
  }
  function evaluate(x, p){
    var out = [];
    // Reputation from the race itself. Standing sets what is expected: a trusted name is expected on the podium and a
    // reliable one in the top half, so falling short of that costs reputation. Below 10 a blank race still rebuilds a point,
    // so nothing is ever locked off.
    var d = raceDelta(p.rep, x.pos, x.field, track());
    bandNote(p, addRep(p, d, d < 0 ? 'below expectations' : 'race result', true), out);
    if(p.rep < 10 && d <= 0) addRep(p, 0.5, 'rebuilding', true);
    return out;
  }
  // Sponsor deals and offers run on league races only; a license season is a test, not a contract.
  function sponsors(x, p){
    var out = [], pk = seeded('sponsor', x.r);
    p.deals.forEach(function(d){
      if(d.status !== 'open' || x.r < d.start) return;
      if(qualifies(d.kind, x.pos)) d.hits++;
      var used = x.r - d.start + 1;
      if(d.hits >= d.n){
        d.status = 'won'; d.closedAt = x.r; C().bankEntry(d.sponsor + ' bonus: ' + d.text, d.pay); bandNote(p, addRep(p, d.win || 6, 'delivered for ' + d.sponsor), out);
        out.push(mp(msg(d.sponsor + ' (Partnerships)', 'Target met: ' + money(d.pay) + ' paid', 'You did it: ' + d.text + '. ' + money(d.pay) + ' has been added to your funds. ' + pk(['We would like to do this again.', 'Expect a call about the next series.', 'The board is delighted.']), 'sponsor', 'Sponsor'), 1));
      }else if(used >= d.within){
        d.status = 'missed'; d.closedAt = x.r; p.cool = 3; bandNote(p, addRep(p, -(d.miss || 6), 'missed the target for ' + d.sponsor), out);
        out.push(mp(msg(d.sponsor + ' (Partnerships)', 'Target missed', 'The window for ' + d.text + ' has closed with ' + d.hits + ' of ' + d.n + '. No bonus, and word travels: your reputation has dropped to ' + p.rep + ' (' + band(p.rep) + ').', 'sponsor', 'Sponsor'), 1));
      }else if(d.n > 1 && d.hits === d.n - 1 && used < d.within - 1 && !p.fired['near-' + d.id]){
        p.fired['near-' + d.id] = 1;
        out.push(dealNudge(d, x));
      }else if(used === d.within - 1 && d.hits < d.n){
        out.push(mp(msg(d.sponsor + ' (Partnerships)', 'One race left on the deal', 'A reminder: ' + d.text + ', ' + d.hits + ' of ' + d.n + ' so far. ' + money(d.pay) + ' is on the line.', 'sponsor', 'Sponsor'), 3));
      }
    });
    p.deals = p.deals.filter(function(d){ return d.status === 'open' || x.r - d.closedAt < 2; });
    p.offers = p.offers.filter(function(o){ return x.r - o.at < 3; });
    if(p.cool > 0) p.cool--;
    var open = p.deals.filter(function(d){ return d.status === 'open'; }).length;
    if(unlocked('sponsors') && !p.offers.length && open === 0 && p.cool === 0 && dice('offer-roll', x.r)() < 0.35){
      var o = makeOffer(p, x.r); if(o){ p.offers.push(o); out.push(offerMessage(o)); }
    }
    return out;
  }

  // The last race of a series a car is lent for: one reminder that the loan ends with it.
  function loanReminder(x){
    if(x.left !== 1 || !x.se) return [];
    return C().loanedCars().filter(function(l){ return l.series === x.se.code; }).map(function(l){
      return mp(msg('Team manager', 'The loan ends with this series', 'The ' + l.car + ' was lent for ' + x.se.name + ' only, and there is one race left. After it the car goes back.', 'team', 'Team'), 4);
    });
  }
  // A deal one finish short: the next race can close it, and the email says what position does it.
  function dealNudge(d, x){
    var need = d.kind === 'top5' ? 5 : d.kind === 'points' ? 10 : 3, left = d.n - d.hits;
    return mp(msg(d.sponsor + ' (Partnerships)', 'Within reach: ' + d.sponsor, 'Only ' + (left === 1 ? 'one more result' : left + ' more results') + ' to go on ' + d.text + ': finish P' + need + ' or better and ' + money(d.pay) + ' is yours.', 'sponsor', 'Sponsor'), 3);
  }

  // ── Manufacturer loans and discounts (gated by reputation) ────────────────
  // The series a manufacturer offer is for: the next one once the current series has been raced out.
  function coming(){ return C().curSeries(); }
  // Whether a car can be entered in a series. PP and drivetrain are checked; a restriction naming specific models or
  // body types is not understood, so those series get no loan offers.
  var DRIVE = /^(FF|FR|MR|RR|4WD)$/;
  function fits(car, se){
    if(!se || (se.pp && car.pp > se.pp)) return false;
    var words = String(se.restriction || '').replace(/road car|[,/]/gi, ' ').split(/\s+/).filter(Boolean).filter(function(w){ return !/^(or|\d-door)$/i.test(w); });
    var drives = words.filter(function(w){ return DRIVE.test(w.toUpperCase()); });
    return drives.length === words.length && (!drives.length || drives.indexOf(car.dt) >= 0);
  }
  function loanOffers(x, p){
    var rnd = dice('loan', x.r);
    if(x.r - (p.loanAt == null ? -9 : p.loanAt) < 4 || p.rep < 45 || p.loans.length || rnd() > 0.3) return [];
    var W = root.GT7World; if(!W || !root.GT7Data) return [];
    var se = coming(), list = W.courting().map(function(m){ return { maker: m.maker, cars: m.cars.filter(function(c){ return fits(c, se); }) }; }).filter(function(m){ return m.cars.length; });
    if(!list.length) return [];
    var mk = W.pickWeighted(list, rnd), maker = mk.maker, car = pickBy(rnd, mk.cars), loanId; p.loanAt = x.r;
    if(p.rep >= 60 && rnd() < 0.5){
      p.loans.push({ id: loanId = 'l' + Date.now(), maker: maker, car: car.name, series: se.code, seriesName: se.name });
      return [msg(maker + ' (Motorsport)', 'A loan: the ' + car.name, maker + ' would like you in the ' + car.name + ' for ' + se.name + ', on loan for promotional use. It is within the rules for that series.\n\nThey like how you carry yourself. That is your reputation talking.', 'offer', 'Manufacturer', { t: 'loan', id: loanId })];
    }
    var pct = p.rep >= 75 ? 25 : 15, price = car.price ? Math.round(car.price * (1 - pct / 100)) : null;
    // A heads-up only: the app has no way to sell you a car, so this is worded as news, not as something to accept.
    return [msg(maker + ' (Motorsport)', 'Word from ' + maker + ': the ' + car.name, 'The sales side at ' + maker + ' is saying a driver of your standing could expect ' + pct + '% off the ' + car.name + (price ? ' (' + money(car.price) + ' becomes ' + money(price) + ')' : '') + '. Good to know if you are shopping for ' + se.name + '. There is nothing to claim here.', 'info', 'Manufacturer')];
  }
  function acceptLoan(id){
    var p = load(), l = p.loans.filter(function(o){ return o.id === id; })[0]; if(!l) return;
    C().giveCar(l.car, 'on loan from ' + l.maker + ' for ' + l.seriesName, l.series);
    p.loans = p.loans.filter(function(o){ return o.id !== id; }); save(p); C().refresh();
  }
  function declineLoan(id){ var p = load(); p.loans = p.loans.filter(function(o){ return o.id !== id; }); save(p); C().refresh(); }

  // ── Media days (a second way to earn reputation) ──────────────────────────
  // One event is open at a time; each offers a safe line and a bold line. Bold earns more reputation
  // when it lands and costs a little when it does not. Below 25 reputation the odds get a boost.
  // option: [label, reputation if it works, chance, success text, failure text, 'cost' = donates 5% of funds, win or lose]
  var EVENTS = [
    { id: 'press', title: 'Press day', who: 'The Weekend Paddock', intro: 'The series press officer has booked you a round of interviews before the next race.',
      opts: [['Keep it measured: thank the team, talk about the car', 3, 0.95, 'You were a calm, professional guest.'], ['Make a bold prediction for the series', 8, 0.5, 'The prediction made the headlines.', 'It sounded hollow, and the journalists noticed.']] },
    { id: 'fans', title: 'Fan day', who: 'League office', intro: 'A fan day at the circuit: autographs, photos and a Q&A on stage.',
      opts: [['Stay for every autograph and photo', 4, 0.95, 'The queue never got shorter, and neither did your smile.'], ['Do a live lap in a fan\'s road car', 7, 0.6, 'A video of it went round the internet.', 'It went slightly wrong in front of a crowd.']] },
    { id: 'podcast', title: 'Podcast invitation', who: 'Grid Talk Podcast', intro: 'A popular motorsport podcast wants an hour of your time.',
      opts: [['Tell the story of your career so far', 4, 0.9, 'Listeners wrote in to say how much they enjoyed it.'], ['Say what you really think of your rivals', 8, 0.45, 'Spicy, quotable, and a hit.', 'It got quoted back at you for a week.']] },
    { id: 'legend', title: 'A legend wants a word', who: 'The Veteran', intro: 'A retired champion invites you to watch a session with them from the pit wall.',
      opts: [['Listen and learn', 4, 0.97, 'You came away with a notebook of advice and a new respect.'], ['Ask for a few laps in their old car', 9, 0.5, 'They said yes, and the photographers loved it.', 'They politely declined, and it was a little awkward.']] },
    { id: 'rival', title: 'Rival face-off', who: 'Broadcast producer', intro: 'The broadcaster wants you and your closest championship rival in the same shot.',
      opts: [['Be gracious and shake hands', 3, 0.95, 'Sportsmanship noted.'], ['Throw down a challenge on camera', 7, 0.55, 'The clip went everywhere, and the rivalry is on.', 'The rival fired back harder, and you came off second best.']] },
    { id: 'charity', title: 'Charity day', who: 'Local charity', intro: 'A local charity asks for an afternoon of your time and your name on a poster.',
      opts: [['Give the afternoon, quietly', 4, 0.98, 'A good deed, well received.'], ['Donate 5% of your funds and say so publicly', 9, 0.8, 'The gesture was widely praised.', 'It looked like showboating.', 'cost']] },
    // Events that name a driver you are on poor terms with (foe: true). The last option field moves that driver's mood
    // (levels run 0 rival to 4 ally): a success lifts it by that much, a miss costs half.
    { id: 'peace', foe: true, title: 'Clearing the air', who: 'Paddock', intro: '{n} has been cold with you for a while. A mutual contact offers to set up a quiet word.',
      opts: [['Meet them halfway', 2, 0.8, 'You parted on better terms than you arrived.', 'It went nowhere, and the silence got louder.', null, 1], ['Send a note through their team', 1, 0.95, 'A short, civil reply came back.', null, null, 0.5]] },
    { id: 'dinner', foe: true, title: 'Sponsor dinner', who: 'Paddock', intro: 'A mutual sponsor is hosting a dinner and {n} will be at the next table.',
      opts: [['Sit with them and talk shop', 3, 0.75, 'It was easier company than either of you expected.', 'They spent the evening on their phone.', null, 1], ['Raise a glass to the season', 2, 0.9, 'A small gesture that was noticed.', null, null, 0.5]] },
    { id: 'garage', foe: true, title: 'A favour in the garage', who: 'Paddock', intro: '{n} is short of a part before qualifying, and your garage has one.',
      opts: [['Lend it, no strings', 4, 0.9, 'They did not forget it.', 'They took it without a word.', null, 1.5], ['Lend it, and say you will want one back', 2, 0.9, 'A fair trade, fairly made.', null, null, 0.5]] }
  ];
  // The driver you are on worst terms with (a rival or tense relationship), for the events that name one.
  function foe(){
    var me = A().playerDriverIdx, best = null;
    root.getSeason().drivers.forEach(function(d, i){
      var v = i === me ? null : root.getRelRaw(d.name);
      if(v !== null && v < 2 && (!best || v < best.v)) best = { name: d.name, v: v };
    });
    return best && best.name;
  }
  function shiftMood(name, d){ var v = root.getRelRaw(name); if(v !== null) root.setRelRaw(name, v + d); }
  // Media time is once between races: any event offered or answered stamps the number of races run, and nothing more is offered until another is.
  function raced(){ var s = root.getSeason(); return s ? U.doneRounds(s).length : 0; }
  function mediaOpen(p){ return unlocked('media') && !p.media && !p.mediaCool && p.mediaAt !== raced(); }
  function offerMedia(p){ p.mediaAt = raced();
    var f = foe(), e = pick(EVENTS.filter(function(x){ return (!p.media || x.id !== p.media.id) && (!x.foe || f); }));
    p.media = { id: e.id, title: e.title, intro: e.intro.replace('{n}', f), who: e.who, foe: e.foe ? f : null };
    return msg(e.who, e.title, p.media.intro + '\n\nChoose how to handle it below, or from the Reputation button on Home. It stays open until you do.', 'journalist', 'Media', { t: 'media' });
  }
  function mediaChoice(i){
    var p = load(), m = p.media; if(!m) return;
    var e = EVENTS.filter(function(x){ return x.id === m.id; })[0], o = e && e.opts[i]; if(!o) return;
    // the roll belongs to the event and the choice: answering the same media event the same way after a reload gives the same outcome
    var odds = Math.min(0.99, o[2] + (p.rep < 35 ? 0.2 : 0)), ok = dice('media-' + m.id + '-' + i, p.mediaAt || 0)() < odds, out = [];
    if(o[5] === 'cost'){ var f = C().funds(); if(f > 0) C().bankEntry('Charity donation', -Math.round(f * 0.05)); }
    if(m.foe && o[6]) shiftMood(m.foe, ok ? o[6] : -o[6] / 2);
    var d = ok ? o[1] : -Math.max(1, Math.round(o[1] / 3));
    bandNote(p, addRep(p, d, (ok ? '' : 'backfired: ') + e.title.toLowerCase()), out);
    if(e.id === 'rival' && i === 1){   // the next race decides whether the challenge was earned
      var rk = C().ranking(), me = A().playerDriverIdx, at = rk.findIndex(function(t){ return t.idx === me; }), rv = rk[at > 0 ? at - 1 : 1], sd = root.getSeason();
      if(rv && sd.drivers[rv.idx]) p.challenge = { rival: sd.drivers[rv.idx].name, gain: ok ? p.repLog[p.repLog.length - 1].d : 0 };
    }
    out.push(msg(e.who, ok ? e.title + ': a success' : e.title + ': not your best', ok ? o[3] : (o[4] || 'It did not go as planned.'), 'journalist', 'Media'));
    p.media = null; p.mediaCool = 3; p.mediaAt = raced(); save(p); deliver(out); C().refresh();
  }
  function pressDay(){ var p = load(); if(mediaOpen(p)){ var m = offerMedia(p); save(p); deliver([m]); C().refresh(); } }
  // ── Rival upgrade packages ────────────────────────────────────────────────
  var PACKAGES = [
    ['full engine tune', 'weight reduction', 'racing suspension'],
    ['stage 3 turbo kit', 'racing clutch', 'limited-slip differential'],
    ['racing brakes', 'downforce kit', 'close-ratio gearbox'],
    ['engine overhaul', 'sports computer', 'racing exhaust'],
    ['weight reduction stage 3', 'racing suspension', 'wide racing tires setup']
  ];
  var VAGUE = ['Word in the paddock is that {n}\'s garage has been busy this week.', '{n} was seen leaving the tuning shop with an empty wallet and a grin.', 'Nobody will say what {n} has done to the car, but it sounds different.', 'A big parts delivery arrived at {n}\'s garage on Tuesday. Make of that what you will.'];
  function packages(x, p){
    var rnd = dice('package', x.r);
    if(x.r - p.pkgAt < 2 || rnd() > 0.2) return [];
    var cand = [];
    x.s.drivers.forEach(function(d, i){ if(i !== x.me){ var car = C().lineupCar(i); if(car) cand.push({ d: d, car: car }); } });
    if(!cand.length) return [];
    var c = pickBy(rnd, cand); p.pkgAt = x.r;
    if(rnd() < 0.5){
      var set = pickBy(rnd, PACKAGES), txt = set.slice(0, 2 + Math.floor(rnd() * 2));
      C().addNote(c.d.name, 'Major package on the ' + c.car + ': ' + txt.join(', ') + '.');
      return [msg('Paddock', c.d.name + ' fits a major package to the ' + c.car,
        c.d.name + ' has gone big on the ' + c.car + ': ' + txt.join(', ') + '.\n\nExpect it to show on track.', 'insider', 'After round ' + (x.r + 1))];
    }
    C().addNote(c.d.name, 'Rumoured major upgrade package on the ' + c.car + ' (details unknown).');
    return [msg('Paddock', 'Rumour: ' + c.d.name + ' has upgraded',
      pickBy(rnd, VAGUE).replace('{n}', c.d.name) + '\n\nNo specifics, and nobody is saying.', 'rival', 'After round ' + (x.r + 1))];
  }

  // Now and then a driver's mood moves on its own, with a short note and nothing to decide (about one round in ten).
  var MOODS = [[0.8, 'A kind word', '{n} told a magazine you were the driver to beat, and meant it kindly.'], [0.6, 'Shared garage space', '{n} was seen sharing a laugh with your crew at the circuit.'],
    [-0.8, 'Words in the press', '{n} was quoted saying you got lucky this weekend.'], [-0.6, 'A cold shoulder', '{n} walked past you in the paddock without a glance.']];
  function gossip(x){
    var rnd = dice('gossip', x.r);
    if(rnd() > 0.1) return [];
    var c = x.s.drivers.filter(function(d, i){ return i !== x.me && root.getRelRaw(d.name) !== null; });
    if(!c.length) return [];
    var d = pickBy(rnd, c), m = pickBy(rnd, MOODS); shiftMood(d.name, m[0]);
    return [msg('Paddock', m[1], m[2].replace('{n}', d.name), 'rival', 'After round ' + (x.r + 1))];
  }

  // ── Between-race messages ─────────────────────────────────────────────────
  function templates(x, p){
    var st = staff(), T = [], who = x.name, place = x.place, sp = C().sponsorName(), serName = x.se ? x.se.name : 'the series', pk = seeded('between', x.r);
    var w = x.pos === 1, pod = x.pos > 0 && x.pos <= 3, back = x.pos === 0 || x.pos > x.field / 2;
    if(w) T.push(['team', st.manager + ' (Manager)', 'That is how you do it', 'A win. ' + pk(['The whole garage is buzzing.', 'Enjoy it, then we go again.', 'Nobody on the pit wall stopped smiling.']), 'team']);
    if(pod && !w) T.push(['team', st.manager + ' (Manager)', 'Good points', 'A podium at ' + x.cal.track + '. ' + pk(['That keeps us in the fight.', 'Cleaner than last time.', 'We will take that every week.']), 'team']);
    if(back) T.push(['team', st.manager + ' (Manager)', 'We need to talk about the setup', pk(['That was not our day. Look at the tire choice and the brake bias before the next one.', 'We left time on the table. Nothing the data cannot fix.', 'A tough one. The next round is a clean slate.']), 'team']);
    var sc = seriesScope(x), lg = null;
    if(x.left === 0 && sc) T.push(lg = ['league', 'League office', serName + ' complete', 'That was the last round of ' + serName + '. You finished ' + ord(place) + '. ' + (sc.next
      ? 'Next up is ' + sc.next.name + (sc.next.restriction ? ' (' + [sc.next.restriction].concat(C().factsOf(sc.next)).join(', ') + ')' : '') + '.'
      : 'That closes the season. The final order is on the Standings page.')]);
    else if(x.se) T.push(lg = ['league', 'League office', serName + ': series ' + (sc ? sc.k + ' of ' + sc.n : x.left + ' round' + (x.left === 1 ? '' : 's') + ' to go'), 'You are ' + ord(place) + ' in the series. ' + (x.se.restriction ? 'A reminder of the rules: ' + x.se.restriction + (x.se.pp ? ', PP limit ' + x.se.pp : '') + '.' : '') + ' ' + pk(['The stewards are watching track limits closely.', 'Entries for the next round are confirmed.', 'Expect a full grid at the next venue.'])]);
    if(!x.leaderIsMe) T.push(['rival', x.leader.name, 'See you at the front', pk(['Enjoy the view from behind. It will not last.', 'Good race. I will be waiting at the next one.', 'Nice move out there. Do not expect me to make it easy again.']), 'rival']);
    else T.push(['rival', pk(x.s.drivers.filter(function(d, i){ return i !== x.me; })).name, 'You are the one to beat', pk(['Everyone is chasing you now. I am in the queue.', 'Enjoy the lead while you have it.', 'I have been studying your lines. Fair warning.']), 'rival']);
    // The press's "who sits where" note is folded into the league office's note when there is one; it stands alone only without a series.
    var press = pk(['A tight order behind makes every round count.', 'The next circuit could shake things up.', 'Fans are already talking about the run-in.']) + ' Final word from the paddock: ' + pk(['reliability will decide it.', 'the tires will decide it.', 'nerve will decide it.']);
    if(lg) lg[3] += '\n\n' + press;
    else T.push(['press', 'The Weekend Paddock', place === 1 ? who + ' leads ' + serName : who + ' sits ' + ord(place) + ' in ' + serName, press, 'journalist']);
    var open = p.deals.filter(function(d){ return d.status === 'open'; })[0];
    if(!unlocked('sponsors')) return T;
    if(open) T.push(['sponsor', open.sponsor + ' (Partnerships)', 'Watching with interest', 'We are following the results closely. ' + open.hits + ' of ' + open.n + ' toward ' + open.text + '.', 'sponsor']);
    else if(sp) T.push(['sponsor', sp + ' (Partnerships)', 'Brand exposure', pk(['Your result got decent airtime. Our logo was clear in the photos.', 'Social numbers were up this week. Thank you.', 'We hear good things about your pace.']), 'sponsor']);
    return T;
  }
  function between(x, p){
    if(dice('between-roll', x.r)() > 0.75) return [];
    var T = templates(x, p).filter(function(t){ return !p.fired[t[0] + ':' + t[2]]; });
    if(!T.length) return [];
    var t = seeded('between-pick', x.r)(T); p.fired[t[0] + ':' + t[2]] = 1;
    return [msg(t[1], t[2], t[3], t[4] || 'insider', 'After round ' + (x.r + 1))];
  }

  // Follow-ups on earlier choices, settled at the next race: a challenge thrown at a rival is paid for if the player loses
  // to them (worse than it paid).
  function settle(x, p){
    var out = [], s = x.s, ch = p.challenge;
    if(ch){
      p.challenge = null;
      var ri = s.drivers.findIndex(function(d){ return d.name === ch.rival; }), rp = ri >= 0 ? (s.drivers[ri].positions || [])[x.r] || 0 : 0;
      if(rp > 0){
        var won = x.pos > 0 && x.pos < rp, d = won ? 3 : -Math.max(3, Math.ceil(ch.gain * 1.5));   // gain: what the challenge actually paid
        bandNote(p, addRep(p, d, won ? 'backed up the challenge' : 'lost to ' + ch.rival + ' after the challenge'), out);
        out.push(mp(msg('The Weekend Paddock', won ? 'You backed it up' : ch.rival + ' answers on track', won ? 'You called out ' + ch.rival + ' and then beat them. The clip aged well.' : 'After the challenge on camera, ' + ch.rival + ' finished ahead of you. The clip is being replayed.', 'journalist', 'After round ' + (x.r + 1)), 2));
      }
    }
    return out;
  }

  // ── Teammate rivalry ──────────────────────────────────────────────────────
  // Only where the player shares a team. Reads the last four finishes the two shared in this series and the points gap between
  // them, and speaks at most once every four rounds and once per situation per season. How the teammate sounds follows the
  // relationship level; a reply choice (a talk, or an answer on track) comes with some of their notes and nudges that level.
  var TM = {   // situation: [subject, manager line, teammate lines for a cold, neutral and warm relationship]
    behind: ['Same car, different story', '{n} has had the better of you in most of the recent rounds. Same car, so the difference is findable. Let us find it.',
      ['Same car, and I keep finishing ahead of you. Get on with it or get out of my way.', 'Same car, and the results keep going my way. Maybe look at your braking points.', 'I keep finishing ahead and it is a bit awkward. Happy to compare notes if it helps.']],
    turnaround: ['You have found something', 'You have turned it round against {n} in the last few rounds. Keep doing whatever you changed.',
      ['Enjoy it. A few good rounds do not change who has been quicker over the season.', 'You have been quick lately. I noticed. I plan to answer.', 'Nice run lately. Keep it up, you are pushing me to be better.']],
    clear: ['The gap to your teammate', 'You are comfortably ahead of {n} now. Do not let that make you careless.',
      ['You are ahead for now. Do not get used to it.', 'Fair play, you have had the better of me. Do not expect it to last.', 'You have been ahead of me for a while and you deserve it. Teach me something.']],
    level: ['Dead level', 'You and {n} are almost inseparable on points. Whoever blinks first loses the argument.',
      ['We are level on points and I am not letting you have this one.', 'Dead level on points. Whoever wins the next round gets the bragging rights.', 'Level on points, and I would not want anyone else beside me for it. May the better one win.']]
  };
  var REPLIES = [['Talk it through', 0.4, 'Fair enough. Maybe we compare notes after the next session.'], ['Answer on track', -0.3, 'Noted. See you out there.']];
  function total(d, rounds){ return rounds.reduce(function(a, k){ return a + ((d.scores || [])[k] || 0); }, 0); }
  // The situation between the player and a teammate over the rounds they shared (round numbers, oldest first), or null.
  function rivalry(me, tm, rounds){
    var shared = rounds.filter(function(k){ return (me.positions[k] || 0) > 0 || (tm.positions[k] || 0) > 0; });
    if(shared.length < 3) return null;
    var ahead = 0, behind = 0, gap = total(tm, shared) - total(me, shared);   // gap > 0: the teammate leads
    shared.slice(-4).forEach(function(k){
      var a = me.positions[k] || 0, b = tm.positions[k] || 0;
      if(b > 0 && (a === 0 || b < a)) behind++; else if(a > 0 && (b === 0 || a < b)) ahead++;
    });
    if(behind >= 3 || (gap > 15 && ahead < 3)) return 'behind';
    if(ahead >= 3) return gap > 0 ? 'turnaround' : gap < -15 ? 'clear' : null;
    return shared.length >= 5 && Math.abs(gap) <= 5 ? 'level' : null;
  }
  function teammates(x, p){
    var s = x.s, me = s.drivers[x.me], key = U.fold;
    var tm = s.drivers.filter(function(d, i){ return i !== x.me && key(d.team) === key(me.team); })[0];
    if(!tm) return [];
    var rounds = []; s.calendar.forEach(function(c, k){ if(k <= x.r && c.series === x.cal.series) rounds.push(k); });
    var sit = rivalry(me, tm, rounds);
    var rnd = dice('teammate', x.r);
    if(!sit || p.fired['tm:' + sit] || ('tm:at' in p.fired && x.r - p.fired['tm:at'] < 4) || rnd() > 0.5) return [];
    p.fired['tm:' + sit] = 1; p.fired['tm:at'] = x.r;
    var t = TM[sit], lvl = root.getRelLevel ? root.getRelLevel(tm.name) : null, tone = lvl === null ? 1 : lvl <= 1 ? 0 : lvl >= 3 ? 2 : 1, time = 'After round ' + (x.r + 1);
    if(!onLicense() && rnd() < 0.5) return [msg(staff().manager + ' (Manager)', t[0], t[1].replace('{n}', tm.name), 'team', time)];
    var act = rnd() < 0.4 ? { t: 'tm', id: 'tm' + x.r, n: encodeURIComponent(tm.name).replace(/'/g, '%27') } : null;
    return [msg(tm.name + ' (teammate)', t[0], t[2][tone] + (act ? '\n\nHow do you answer? Choose below.' : ''), 'rival', time, act)];
  }
  function tmReply(id, i, enc){
    var p = load(), name = decodeURIComponent(enc), o = REPLIES[i];
    if(!o || p.fired[id]) return;
    p.fired[id] = 1; shiftMood(name, o[1]); save(p);
    deliver([msg(name + ' (teammate)', 'Re: ' + o[0].toLowerCase(), o[2], 'rival', 'Reply')]); C().refresh();
  }

  // ── Entry points ──────────────────────────────────────────────────────────
  function afterRound(r){
    var x = situation(r); if(!x) return [];
    var p = load(), cur = C().curSeries();
    p.loans = p.loans.filter(function(l){ return cur && l.series === cur.code; });   // an offer is for one series only
    if(onLicense()){ var lo = outreach(p).concat(teammates(x, p)); save(p, r); return lo; }
    var out = tag(settle(x, p), 2).concat(tag(evaluate(x, p), 2)).concat(tag(sponsors(x, p), 3)).concat(tag(packages(x, p), 6)).concat(tag(gossip(x), 7))
      .concat(tag(loanOffers(x, p), 6)).concat(tag(between(x, p), 5)).concat(tag(teammates(x, p), 4));
    out = out.concat(tag(loanReminder(x), 5));
    if(p.mediaCool > 0) p.mediaCool--;
    out = out.concat(outreach(p));
    if(mediaOpen(p) && dice('media-roll', x.r)() < 0.12) out.push(offerMedia(p));
    save(p, r); return out;
  }
  // A quiet (bulk) run: only what the career keeps from a round, its reputation from the finish (it gates the Historic grids), written with the reputation event.
  // No mail, no sponsor deal or offer, no loans, no press: those are chatter. A license season has no reputation from a race (a test, not a career race).
  // What it keeps beyond that is the seats a license offers (outreach): the jump picks its seat from them, so they are recorded, and the mail they would have sent is not.
  function quietRound(r){
    var x = situation(r); if(!x) return;
    var p = load();
    if(!onLicense()) evaluate(x, p);
    outreach(p);   // fills p.licOffers (each seat once); the messages it returns are dropped
    save(p, r);
  }
  // The end of a license season, in two voices: the license office (result and pay) and the hired team (thanks, and an
  // invitation to stay together when the roll came up). The player's own team does not speak here; it is not their team
  // in a license championship. How impressed they sound rises with the tier.
  var AWE = [   // by tier rank, lowest first: [office on a pass, team on a pass]
    ['A clean first license.', 'Everyone has to start somewhere, and you started well.'],
    ['You are building a record.', 'We saw the pace early and hoped you would keep it.'],
    ['Seasoned drivers take notice of results like these.', 'You were the best thing about our year.'],
    ['This is now a serious career.', 'Other teams will be calling, and we know it.'],
    ['An elite result.', 'Drivers like you do not come through often.']];
  var AWE_TIERS = ['T5', 'T4', 'T3', 'T2'];   // T1 and the Super License take the last line
  // Seats offered for licenses the player can enter: a racing mentor at the first tier, a team (or, for a seat abroad, the
  // championship's race office) after that. The lowest team of the home championship is always open, so it is never offered.
  // Each seat is announced once; the Apply panel lists the standing ones. Returns the messages; the caller saves p.
  function outreach(p){
    var L = root.GT7License, nat = (C().player() || {}).nat || '', out = [];
    if(!C().openLicenses().length) return out;   // mid-license nothing can be entered, so no seat is offered (and the tier being raced is not yet earned)
    C().eligibleLicenses().forEach(function(t){
      var open = L.openEntry(t.id, nat);
      L.offersFor(t.id, nat, p.rep, 'o' + A().curSeason + t.id).forEach(function(o){
        var key = t.id + '|' + o.champ + '|' + o.team;
        if(out.length >= 3 || p.licOffers.some(function(x){ return x.key === key; }) || (open && o.champ === open.champ && o.team === open.team)) return;
        var ch = L.champ(o.champ), from = t.level === 5 ? 'Racing mentor' : o.home && o.team ? o.team + ' (Team Principal)' : ch.name + ' (Race Office)';
        p.licOffers.push({ key: key, tier: t.id, champ: o.champ, team: o.team, from: from });
        out.push(msg(from, t.name + ' seat' + (o.team ? ': ' + o.team : ''),
          (t.level === 5 ? 'I have put in a word. ' : '') + (o.team ? o.team + ' has a seat for you in the ' : 'There is a place for you in the ') + ch.name + ' (' + t.name + '). Apply for ' + t.name + ' and it will be there to choose.', 'offer', 'License', { t: 'lic', tier: t.id, champ: o.champ, team: o.team || '' }));
      });
      if(open && !p.invited[t.id]){   // the always-open entry (the home championship's lowest team, or the championship itself when it has no teams) says so once
        p.invited[t.id] = 1; var ch0 = L.champ(open.champ), from0 = t.level === 5 ? 'Racing mentor' : open.team ? open.team + ' (Team Principal)' : ch0.name + ' (Race Office)';
        out.push(msg(from0, t.name + ': a seat is open', (t.level === 5 ? 'You are ready to race for real. ' : '') + (open.team ? open.team + ' always has a place for a driver in the ' : 'There is a place for you in the ') + ch0.name + '. Apply for ' + t.name + ' to take it.', 'offer', 'License', { t: 'lic', tier: t.id, champ: open.champ, team: open.team || '' }));
      }
      var mine = p.licOffers.filter(function(x){ return x.tier === t.id; });
      if(mine.length > 4) p.licOffers = p.licOffers.filter(function(x){ return x.tier !== t.id || mine.indexOf(x) >= mine.length - 4; });
    });
    return out;
  }
  // Between league seasons, a Historic grid whose gate is met (career.js histGate) sends an invitation, once or twice per grid: one to a few of
  // its lesser teams, or, when the player is far past the gate, a front-of-grid swap. At most HIST_CAP messages go out at a time. Accepting
  // opens the grid for good. Free play and the settings override leave nothing to invite.
  // An invitation is never lost: a grid whose gate is met keeps inviting, one new round per league season, until it is accepted (HIST_ROUNDS
  // used to stop it for good after two; it now only paces them). The first firing after a gate is met is never skipped.
  var HIST_CAP = 3, HIST_ROUNDS = 2;
  function histInvites(){
    var L = root.GT7License, nat = (C().player() || {}).nat || '', out = [], sent = C().histInvited(), seen = (C().histSeen && C().histSeen()) || {};
    C().histInvitable(nat).forEach(function(g){
      if(out.length >= HIST_CAP) return;
      if(seen[g.id] === A().curSeason) return;   // one invitation per grid per league season
      if((sent[g.id] || 0) >= HIST_ROUNDS && (sent[g.id] - HIST_ROUNDS) % 3 !== 0) { C().noteHistInvite(g.id); return; }   // after the first two, only every third league season: a reminder, not a flood
      var c = L.champ(g.id), teams = L.teamsOf(c), seed = A().curSeason + '|' + g.id, n = teams.length, h = L.hash ? L.hash(seed) : seed.length, ord1 = (sent[g.id] || 0) + 1;
      var picks = g.far ? [teams[h % Math.min(3, n)]] : teams.slice(Math.ceil(n / 2)).map(function(t, i, a){ return { t: t, k: (h * (i + 3)) % 97 }; })
        .sort(function(a, b){ return a.k - b.k; }).slice(0, 1 + h % 3).map(function(x){ return x.t; });
      picks.forEach(function(team){
        if(out.length >= HIST_CAP) return;
        out.push(msg(team + ' (Team Principal)', (g.far ? 'A front-row seat: ' : 'An invitation: ') + (c.short || c.name),   // a team writes: the short name in the subject, the full name in the body
          g.far ? 'Your name carries weight now. We would swap a front-of-grid seat in the ' + c.name + ' for a driver like you. Accept and the grid is yours to race whenever you like.'
            : team + ' is entered in the ' + c.name + ' and would like you in a car. The grid is open to you from now on if you accept.', 'offer', 'Historic', { t: 'hist', id: g.id, team: team, n: ord1 }));
      });
      C().noteHistInvite(g.id);
      if(C().noteHistSeen) C().noteHistSeen(g.id, A().curSeason);
    });
    return out;
  }
  function acceptHist(id, team){ C().unlockHist(id, team); C().refresh(); }
  // League seat offers: after a finished league season, the team seats the result opens (offers.js). Accepting starts that league with the
  // player in that team's seat; declining closes just that one. Sent once per finished season, at most OFFERS.CAP (or four when promoting).
  function leagueOffers(){
    var O = root.GT7Offers, K = root.GT7Carry, g = C().nextLeagueGate(), out = [];
    if(!O || !K || !g || !g.finished) return out;
    var sn = C().snapshotOf(C().family().league), me = C().player().name, place = 0, champ = false;
    (sn && sn.table || []).forEach(function(t){ if(t.name === me) place = t.pos; });
    champ = place === 1;
    var teamsOf = function(lg){ return K.teamsOf(lg, root.GT7Data && root.GT7Data.leagues); };
    var to = g.promoted ? g.options.filter(function(o){ return !o.missing.length; }).map(function(o){ return o.name; }) : [];
    var teams = {}; to.concat(['Formula X', 'Formula 1']).forEach(function(lg){ teams[lg] = teamsOf(lg); });
    var skip = champ && (K.GATES[g.league] || {}).jump || '';
    var list;
    if(g.promoted) list = O.offersFor({ to: to.filter(function(n){ return teams[n].length; }), teams: teams, place: place, champion: champ, mine: '', seed: A().curSeason, skip: skip });
    else if(!g.loop && K.GATES[g.league]){   // a forced league missed: the prior league for sure, plus offers from leagues already finished at or above it
      var order = C().leagueNames(), prior = C().priorLeague ? C().priorLeague(g.league) : '';
      list = prior ? O.demotionOffers({ prior: prior, priorTeam: '', from: g.league, done: C().leaguesDone(), order: order, teams: teams, seed: A().curSeason }) : [];
      list.forEach(function(x){ x.demote = true; });
    }else list = [];
    return list.map(function(x){ x.team = x.team || (x.kind === 'home' ? '' : x.team); return x; }).filter(function(x){ return x.team || x.kind === 'home'; }).map(function(x){
      if(x.kind === 'home') return msg('League office', 'A place in the ' + x.league, 'You did not make it past the ' + g.league + ' League this time. The ' + x.league + ' League has a seat for you.', 'offer', 'League', { t: 'seat', key: A().curSeason + '|' + x.league + '|home', league: x.league, team: '', demote: true });
      return msg(x.team + ' (Team Principal)', (x.kind === 'super' ? 'A step up: ' : 'A seat: ') + x.team + ' · ' + x.league,
        x.team + ' would like you in a car for the ' + x.league + ' season. Accept and the season starts with you in that seat.', 'offer', 'League',
        { t: 'seat', key: A().curSeason + '|' + x.league + '|' + x.team, league: x.league, team: x.team });
    });
  }
  function sendLeagueOffers(){ var list = leagueOffers(); if(list.length) deliver(list); }
  function acceptSeat(key, league, team){ root.GT7Bridge.nextLeague(league, team); }
  function declineSeat(key){ var p = load(); p.fired['ls:' + key] = 1; save(p); C().refresh(); }
  // Declining closes this invitation (every team's copy of it) and costs nothing. A grid is invited at most HIST_ROUNDS times, so a
  // later invitation (a higher n) is still open; one from before n was stored counts as the first.
  function declineHist(id){ var p = load(); p.fired['hd:' + id] = C().histInvited()[id] || 1; save(p); C().refresh(); }
  function announce(){ var p = load(), out = outreach(p); save(p); deliver(out); }
  // A quiet (bulk) run's season start: no welcome, no preview, no sponsor offer, but the license seats this season opens are recorded, as announce would have.
  function seasonStartQuiet(){ var p = load(); outreach(p); save(p); }
  function licOffers(tierId){ return load().licOffers.filter(function(x){ return x.tier === tierId; }); }
  function clearLicOffers(tierId){ var p = load(); p.licOffers = p.licOffers.filter(function(x){ return x.tier !== tierId; }); save(p); }
  // A quiet (bulk) run's license result: the reputation an earned license brings and the seats it opens (announce), with none of the letters.
  function licenseResultQuiet(res){
    var li = res && res.license; if(!li || li.open) return;
    if(li.passed){ var p = load(); addRep(p, li.title ? 1.5 : 0.5, li.title ? 'license champion' : 'license earned'); save(p); }
    var q = load(); outreach(q); save(q);
  }
  function licenseResult(res){
    var li = res && res.license; if(!li || li.open) return;   // a Historic result is the toast alone: no license office, no team offers
    var L = root.GT7License, rank = AWE_TIERS.indexOf(li.tier.slice(0, 2)) < 0 ? AWE.length - 1 : AWE_TIERS.indexOf(li.tier.slice(0, 2)),
      tn = L.tier(li.tier).name, out = [];
    if(!li.passed){
      out.push(msg('License office', tn + ' license not earned', 'You finished ' + ord(res.place) + '. The licence needs a top-' + li.passTop + ' finish. You can enter the championship again from the Home page whenever you are ready.', 'crew_chief', 'License'));
    }else{
      out.push(msg('License office', tn + ' license' + (li.title ? ': champion' : ' earned'),
        (li.title ? 'Champion. ' : 'Licence granted. ') + 'You finished ' + ord(res.place) + (res.total ? ' and ' + money(res.total) + ' in all has been paid' : '') + '. ' + AWE[rank][0]
        + (li.car ? '\n\nThe title also brings you the ' + li.car + '.' : ''), 'crew_chief', 'License'));
      if(li.team){
        var body = (li.title ? 'A championship for us. ' : '') + AWE[rank][1] + ' ' + pick(['The garage will miss you.', 'You gave the whole crew something to be proud of.', 'Our door stays open.']);
        if(li.stay){   // goodwill only: nothing in the app books the seat, so it is worded as a kind word, not an offer
          var t = li.stay.map(function(x){ return (L.tier(x.tier) || {}).name; }).join(' or ');
          out.push(msg(li.team, 'A door left open', body + '\n\nWe would be glad to see you back when you go for ' + t + '. That is a hope on our side, not an offer: the seats you can take are on the License screen.', 'info', 'Team'));
        }else out.push(msg(li.team, 'Thank you for the season', body, 'team', 'Team'));
      }
    }
    if(li.passed){   // a license is a test, not a result: only the award itself nudges reputation (a title a little more)
      var p = load(), tmp = []; bandNote(p, addRep(p, li.title ? 1.5 : 0.5, li.title ? 'license champion' : 'license earned'), tmp); save(p); out = out.concat(tmp);
    }
    deliver(out); announce();
  }
  function seasonStart(){
    var s = root.getSeason(), l = C().titleOf(A().curSeason); if(!s.drivers.length) return;
    var p = load(), se = C().curSeries(), st = staff(), lic = onLicense(), pk = seeded('start', 0);
    var out = [msg(lic ? 'Race office' : 'League office', 'Welcome to the ' + l, 'Registration is complete. ' + s.drivers.length + ' drivers are entered. The first series is ' + (se ? se.name : 'to be announced') + (se && se.restriction ? ' (' + se.restriction + (se.pp ? ', PP limit ' + se.pp : '') + ')' : '') + '. Prize money is paid by finishing position, and the final standing decides who ' + (lic ? 'earns the licence.' : 'is promoted.'), 'crew_chief', 'Pre-season')];
    if(!lic) out = out.concat(histInvites());   // invitations come between league seasons, never inside a license or Historic one
    if(!lic){   // a license championship is a test with no team behind you and no sponsors; the league has all three (sponsors once unlocked)
      out.push(msg(st.owner + ' (Owner)', 'A word before we start', pk(['Budgets are tight. Spend what the winnings allow, no more.', 'No one expects miracles. We do expect effort.', 'I back drivers who finish races. Finish races.']), 'crew_chief', 'Pre-season'),
        msg('The Weekend Paddock', 'Season preview: ' + l, 'The field has a few names to watch, and every one of them thinks this is their year. We will see by the third round.', 'journalist', 'Pre-season'));
      if(unlocked('sponsors')){
        var o = makeOffer(p, 0) || { id: 'o' + Date.now(), sponsor: pick(TIERS[1].brands), text: 'a podium finish within the next 3 races', kind: 'podium', n: 1, within: 3, pay: 15000, at: 0 };
        p.offers.push(o); out.push(offerMessage(o));
      }
    }
    save(p); deliver(out); announce();
  }

  // What is waiting on the player: an open media event, loan offers, sponsor offers (and the deals in progress), and license seats.
  function btn(label, call){ return '<button class="btn-ghost" onclick="event.stopPropagation();' + call + '">' + esc(label) + '</button>'; }
  // ── The decisions a message can carry ─────────────────────────────────────
  // One table: each type says when it is still open (open(p, a): p the paddock picture, a the message's act) and what its buttons are
  // (buttons(p, a): a list of [label, call]). The inbox, the Reputation panel and the trim rules all read it, so a new kind of decision is one
  // entry here (plus the handler it calls) and nothing else. A type that is not in the table is never open and shows no buttons.
  // a value as a single-quoted JS literal inside a double-quoted onclick attribute: backslash, quote, and the characters HTML would eat are escaped
  function q(v){ return "'" + String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;').replace(/</g, '&lt;') + "'"; }
  var ACTS = {
    offer: { open: function(p, a){ return p.offers.some(function(o){ return o.id === a.id; }); },
      buttons: function(p, a){ return [['Accept', "GT7Paddock.accept(" + q(a.id) + ")"], ['Decline', "GT7Paddock.decline(" + q(a.id) + ")"]]; } },
    loan: { open: function(p, a){ return p.loans.some(function(o){ return o.id === a.id; }); },
      buttons: function(p, a){ return [['Accept', "GT7Paddock.acceptLoan(" + q(a.id) + ")"], ['Decline', "GT7Paddock.declineLoan(" + q(a.id) + ")"]]; } },
    media: { open: function(p){ return !!p.media; },
      buttons: function(p){ var e = EVENTS.filter(function(x){ return x.id === p.media.id; })[0]; return e ? e.opts.map(function(o, i){ return [o[0], 'GT7Paddock.mediaChoice(' + i + ')']; }) : []; } },
    tm: { open: function(p, a){ return !p.fired[a.id]; },
      buttons: function(p, a){ return REPLIES.map(function(o, i){ return [o[0], "GT7Paddock.tmReply(" + q(a.id) + ", " + i + ", " + q(a.n) + ")"]; }); } },
    lic: { open: function(p, a){ return C().openLicenses().some(function(t){ return t.id === a.tier; }); },
      buttons: function(p, a){ return [['Accept', 'GT7Bridge.acceptLicense(' + [a.tier, a.champ, a.team || ''].map(q).join(', ') + ')']]; } },   // every license seat names its championship
    hist: { open: function(p, a){ return !C().histUnlocked(a.id) && (a.n || 1) > (p.fired['hd:' + a.id] || 0); },
      buttons: function(p, a){ return [['Accept', "GT7Paddock.acceptHist(" + q(a.id) + ", " + q(a.team || '') + ")"], ['Decline', "GT7Paddock.declineHist(" + q(a.id) + ")"]]; } },
    seat: { open: function(p, a){ var g = C().nextLeagueGate(); return !!(g && g.finished && !p.fired['ls:' + a.key] && (a.demote || g.options.concat(g.also || []).some(function(o){ return o.name === a.league && !o.missing.length; }) || a.league === g.league)); },
      buttons: function(p, a){ return [['Accept', "GT7Paddock.acceptSeat(" + q(a.key) + ", " + q(a.league) + ", " + q(a.team) + ")"], ['Decline', "GT7Paddock.declineSeat(" + q(a.key) + ")"]]; } },
    grid: { open: function(){ return C().needsCars(); },
      buttons: function(){ return [['Go to the grid', 'GT7Bridge.toGrid()']]; } }
  };
  function openAct(p, a){ var d = a && ACTS[a.t]; return !!(d && d.open(p, a)); }
  // The buttons for the decision a message carries; empty once it is settled or has lapsed. Same buttons in the email and the panel.
  function actionsFor(m){
    var p = load(), a = m && m.act; if(!openAct(p, a)) return '';
    return ACTS[a.t].buttons(p, a).map(function(b){ return btn(b[0], b[1]); }).join(' ');
  }
  // Which messages still carry a decision, from one read of the career: for the inbox, which must not lose such mail when it trims itself.
  function openTest(){
    var p = load();
    return function(m){ try{ return !!(m && m.act && openAct(p, m.act)); }catch(e){ return !!(m && m.act); } };
  }
  // Open Historic invitations still in the inbox or its archive, one per grid, so an invitation is recoverable however old the mail is.
  function histOpen(){
    var seen = {}, out = [], open = openTest(), L = root.GT7License;
    (root.getInbox().concat(root.getArchive())).forEach(function(m){
      if(m.act && m.act.t === 'hist' && !seen[m.act.id] && open(m)){ seen[m.act.id] = 1; out.push({ id: m.act.id, team: m.act.team || '', name: L && L.champ(m.act.id) ? L.champ(m.act.id).name : m.act.id }); }
    });
    return out;
  }
  function waiting(){
    var p = load(); return p.loans.length + p.offers.length + (p.media ? 1 : 0) + (C().openLicenses().length && p.licOffers.length ? 1 : 0) + histOpen().length;
  }
  function decisionsHtml(){
    var p = load(), h = '', m = p.media, e = m && EVENTS.filter(function(x){ return x.id === m.id; })[0];
    if(e) h += '<div class="gtw-row"><span><b>' + esc(m.title) + '</b>: ' + esc(m.intro) + '</span></div><div class="gtw-row">' + actionsFor({ act: { t: 'media' } }) + '</div>';
    p.loans.forEach(function(l){ h += '<div class="gtw-row"><span><b>' + esc(l.maker) + '</b> offers the ' + esc(l.car) + ' on loan</span> ' + actionsFor({ act: { t: 'loan', id: l.id } }) + '</div>'; });
    p.offers.forEach(function(o){ h += '<div class="gtw-row"><span><b>' + esc(o.sponsor) + '</b> offers ' + esc(money(o.pay)) + ' for ' + esc(o.text) + '</span> ' + actionsFor({ act: { t: 'offer', id: o.id } }) + '</div>'; });
    p.deals.filter(function(d){ return d.status === 'open'; }).forEach(function(d){
      h += '<div class="gtw-dim">Sponsor deal: ' + esc(d.sponsor) + ', ' + esc(d.text) + ' (' + d.hits + ' of ' + d.n + '), pays ' + esc(money(d.pay)) + '</div>';
    });
    histOpen().forEach(function(g){ h += '<div class="gtw-row"><span>' + (g.team ? '<b>' + esc(g.team) + '</b> invites you to the ' : 'An invitation to the ') + esc(g.name) + '</span> ' + actionsFor({ act: { t: 'hist', id: g.id, team: g.team, n: 99 } }) + '</div>'; });
    if(C().openLicenses().length && p.licOffers.length) h += '<div class="gtw-row"><span>Seats are open for a license.</span> ' + btn('Apply now', "GT7Bridge.togglePop('license')") + '</div>';
    if(!m && mediaOpen(p)) h += '<div class="gtw-row"><button class="btn-ghost" onclick="GT7Paddock.pressDay()">Seek media time</button></div>';
    return h;
  }

  // The Reputation panel: what the number is, what moved it lately, and what each band opens up (the thresholds the offers use).
  function repHtml(){
    var p = load(), dec = decisionsHtml();
    return '<div class="card gtw-card"><div class="card-title">Reputation · ' + Math.round(p.rep) + ' (' + band(p.rep) + ')</div>' +
      '<div class="gtw-dim">How the paddock rates you, from 0 to 100. Good results, delivered sponsor targets and well-handled press raise it; poor finishes and missed targets lower it, and gains slow as it climbs.</div>' +
      (dec ? '<div style="margin-top:10px">' + dec + '</div>' : '') + '</div>';
  }

  root.GT7Paddock = { acceptHist: acceptHist, histInvites: histInvites, leagueOffers: leagueOffers, sendLeagueOffers: sendLeagueOffers, acceptSeat: acceptSeat, declineSeat: declineSeat, actionsFor: actionsFor, waiting: waiting, openTest: openTest, histOpen: histOpen, declineHist: declineHist, licOffers: licOffers, clearLicOffers: clearLicOffers, repHtml: repHtml, licenseResult: licenseResult, licenseResultQuiet: licenseResultQuiet, afterRound: afterRound, quietRound: quietRound, seasonStart: seasonStart, seasonStartQuiet: seasonStartQuiet, accept: accept, decline: decline, mediaChoice: mediaChoice, tmReply: tmReply, rivalry: rivalry, acceptLoan: acceptLoan, declineLoan: declineLoan, pressDay: pressDay, rep: rep, unlocked: unlocked, _raceDelta: raceDelta };
})(typeof self !== 'undefined' ? self : this);

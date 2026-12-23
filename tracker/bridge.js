/* bridge.js
 * Glue between the scraper (scrape-core.js / watch.js) and the season engine
 * in index.html.  Owns: the "Watch GT7" page, settings, per-driver colors,
 * theme, roster creation from a scraped race, and turning a scraped finishing
 * order into saveRound(r, positions).
 *
 * Settings (GT7Prefs.settings): rabbit_mode (auto | on | off), rabbit_key (remembered pace-car key), autoapply (record without the review
 * pause when validation is clean), solo (default true: each driver is their own entry), theme (neutral | integrale). Screen state (GT7Prefs.ui): staged_grid (a scanned Race Settings grid waiting for confirmation), setup.<season>.
 * The player's name and nationality live in the career; driver nationality through GT7Career.natOf / setNat; colors below.
 */
(function(root){
  var Core = root.GT7Core, U = root.GT7Util, esc = U.esc, norm = U.fold;
  var P = root.GT7Prefs;
  var NATS = ['USA','CAN','MEX','BRA','ARG','CHL','GBR','IRL','FRA','DEU','ITA','ESP','MCO','NLD','BEL','CHE','AUT','SWE','NOR','DNK','FIN','POL','CZE','HUN','PRT','GRC','TUR','RUS','UKR','JPN','KOR','CHN','HKG','TWN','SGP','THA','IDN','PHL','IND','AUS','NZL','ZAF','COL','PER','LBN','MYS','HRV','CYP'];
  // The country picker: only the countries the game has, so a player's country always maps to a region and a home round. A code saved earlier that is
  // not on the list stays selectable (and keeps working through the Europe default) until it is changed.
  function natSelect(id, val, change, blank){
    val = String(val || '').toUpperCase();
    var list = val && NATS.indexOf(val) < 0 ? [val].concat(NATS) : NATS;
    return '<select' + (id ? ' id="' + id + '"' : '') + (change ? ' onchange="' + change + '"' : '') + '>' + (blank ? '<option value="">' + blank + '</option>' : '') +
      list.map(function(n){ return '<option value="' + n + '"' + (n === val ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select>';
  }

  // Colors (team or driver name -> hex) and the misreads the player has mapped to a roster name (scan key -> roster key) are preferences.
  function colors(){
    return P.settings.get('colors', {});
  }
  function setColors(m){ P.settings.set('colors', Object.keys(m).length ? m : null); }
  function A(){ return root.GT7App; }
  function $(id){ return document.getElementById(id); }

  // ── Settings ─────────────────────────────────────────────────────────────
  var S = {
    me: function(){ var C = root.GT7Career; return (C && C.player().name) || ''; },
    nat: function(){ var C = root.GT7Career; return (C && C.player().nat) || ''; },
    rabbitMode: function(){ return P.settings.get('rabbit_mode', 'off') === 'on' ? 'on' : 'off'; },   // a yes/no now; an older saved 'auto' or 'off' both read as no pace car
    auto: function(){ return P.settings.get('autoapply', false) === true; },
    clipTool: function(){ return !!root.GT7Clip; },   // Record clip is a developer aid: it shows only while reference/active/dev-tools/dev-mode.sh has put dev-clip.js beside the app
    solo: function(){ return P.settings.get('solo', true) !== false; },
    // The Integrale look belongs to Integrale careers; free play shows the neutral page or the color theme the player picked.
    theme: function(){ var t = P.settings.get('theme', 'neutral'), C = root.GT7Career; return t === 'integrale' && !(C && C.integrale()) ? 'neutral' : t; }
  };

  // ── Colors / theme ──────────────────────────────────────────────────────
  function slug(t){ return Core.nameKey(t || ''); }
  function colorOf(t){ return colors()[t] || ''; }
  function teamClass(t){ return colorOf(t) ? 'tc-' + slug(t) : 't-default'; }
  function paintColors(){
    var map = colors(), css = '';
    Object.keys(map).forEach(function(n){
      var c = map[n]; if(!/^#[0-9a-f]{6}$/i.test(c) || !slug(n)) return;
      css += '.tc-' + slug(n) + '{background:' + c + '22;border:1px solid ' + c + '66;color:' + c + '}\n';
    });
    var st = $('gt-color-style');
    if(!st){ st = document.createElement('style'); st.id = 'gt-color-style'; document.head.appendChild(st); }
    st.textContent = css;
  }
  function setColor(name, hex){
    var map = colors();
    if(hex) map[name] = hex; else delete map[name];
    setColors(map);
    paintColors();
    refreshApp();
  }

  function applyTheme(){
    document.documentElement.setAttribute('data-theme', S.theme());
    var b = $('brand-sub'); if(b) b.textContent = (S.theme() === 'integrale' ? 'Gran Turismo Integrale' : 'Season tracker');
    document.body.classList.toggle('solo', S.solo());
  }

  // The one redraw after any change to career data: every screen that reads it, in one place. A screen that throws is logged and the rest
  // still redraw, so one broken panel never leaves the others stale. (career.js refresh() and every action's follow-up call this.)
  function guard(name, fn){ try{ fn(); }catch(e){ console.error('[refresh] ' + name + ' failed', e); } }
  function refreshApp(){
    var races = document.getElementById('page-races');
    guard('standings', function(){ if(root.renderStandings) root.renderStandings(); });
    guard('career', function(){ if(root.renderCareer) root.renderCareer(); });
    guard('races', function(){ if(races && races.classList.contains('active') && root.renderRaces) root.renderRaces(); });
    guard('inbox', function(){ if(root.renderInbox) root.renderInbox(); });
    guard('home', renderHome);
    guard('setup', renderSetup);
    guard('settings', render);
  }


  // ── Circuit names ────────────────────────────────────────────────────────
  // The editor's track box takes only circuits of the game's list: the typed text resolves to one of them, by exact name first, else
  // when exactly one circuit contains it ('lago magg' alone does not, 'lago maggiore east end' does). Empty when it names none.
  function circuitFor(text){
    var D = root.GT7Data, k = norm(text), all = D ? D.circuits.map(function(c){ return c.track; }) : [];
    var hit = all.filter(function(t){ return norm(t) === k; }), part = all.filter(function(t){ return norm(t).indexOf(k) >= 0; });
    return !k ? '' : hit[0] || (part.length === 1 ? part[0] : '');
  }
  function circuitListHtml(id){
    return '<datalist id="' + id + '">' + (root.GT7Data ? root.GT7Data.circuits : []).map(function(c){ return '<option value="' + esc(c.track) + '">'; }).join('') + '</datalist>';
  }
  // The results screen prints the formal venue ("WeatherTech Raceway Laguna Seca") and OCR garbles
  // it. Match against the game's own circuit list and use the short name.
  var circuitIndex = null;
  function circuitName(raw){
    var D = root.GT7Data; if(!D || !raw) return raw || '';
    if(!circuitIndex){
      var seen = {}; circuitIndex = [];
      D.circuits.forEach(function(c){ [c.track, c.base].forEach(function(n){ var k = norm(n); if(k.length >= 4 && !seen[k]){ seen[k] = 1; circuitIndex.push({ k: k, name: n, base: c.base }); } }); });
    }
    var rk = norm(raw), best = null;
    circuitIndex.forEach(function(c){ if(rk.indexOf(c.k) >= 0 && (!best || c.k.length > best.k.length)) best = c; });
    if(!best){
      var bs = 0;
      circuitIndex.forEach(function(c){
        if(c.k.length < 6) return;
        var tail = rk.slice(Math.max(0, rk.length - c.k.length - 1)), s = Math.max(Core.similarity(tail, c.k), Core.similarity(rk, c.k));
        if(s > bs){ bs = s; best = c; }
      });
      if(bs < 0.75) return raw;
    }
    return best.name;
  }

  // ── Colors for every driver ─────────────────────────────────────────────
  // Spread by the golden angle so neighbours differ; names that already have a color keep it.
  function hslHex(h, s, l){
    s /= 100; l /= 100;
    var f = function(n){ var k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l); var c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(255 * c).toString(16).padStart(2, '0'); };
    return '#' + f(0) + f(8) + f(4);
  }
  function ensureColors(names){
    var map = colors(), used = Object.keys(map).length, changed = false;
    (names || []).forEach(function(n){
      if(!n || map[n]) return;
      map[n] = hslHex((used * 137.508 + 20) % 360, 62 + (used % 3) * 8, 58 - (used % 2) * 6); used++; changed = true;
    });
    if(changed){ setColors(map); paintColors(); }
  }

  // ── Season / round helpers (thin wrappers over index.html globals) ──────
  function season(){ return root.getSeason(); }
  function nextRound(s){
    s.calendar = s.calendar || [];
    for(var r = 0; r < s.calendar.length; r++) if(!U.roundDone(s, r)) return r;
    return -1;
  }
  var MAX_ROUNDS = 200, MAX_SERIES = 40;   // a free-play career is one long season of many series
  function appendRound(s, track, series){
    if(s.calendar.length >= MAX_ROUNDS) return -1;
    var auto = false, C = root.GT7Career;
    if(!track && !(C && C.active()) && root.GT7Data && root.GT7Data.circuits){
      var used = s.calendar.map(function(c){ return c.track; }), pool = root.GT7Data.circuits.filter(function(c){ return !/test|dirt|kart/i.test(c.track) && used.indexOf(c.track) < 0; });
      if(!pool.length) pool = root.GT7Data.circuits;
      track = pool[Math.floor((root.GT7World ? root.GT7World.dice('circuit', s.calendar.length) : Math.random)() * pool.length)].track; auto = true;
    }
    s.calendar.push({ round: s.calendar.length + 1, track: track || '', series: series || undefined, auto: auto || undefined });
    s.drivers.forEach(function(d){ while(d.scores.length < s.calendar.length) d.scores.push(0); });
    return s.calendar.length - 1;
  }
  // Season length is optional. With a planned round count the whole calendar exists
  // up front; without one, an unscored round is always kept ahead so the engine never
  // thinks the season has finished. Closing the season removes that spare round.
  function ensureHeadroom(){
    var s = season(), W = root.GT7World;
    if(!s || !s.drivers.length) return;
    if(W && W.isOver()) return;
    var plan = W ? W.planned() : 0;
    if(plan > 0){ while(s.calendar.length < plan) appendRound(s, ''); }
    else if(nextRound(s) < 0) appendRound(s, '');
  }
  // auto: the season's last race is in, so close it without asking (Integrale seasons are not optional).
  // The season's last race is in, so close it (Integrale seasons are not optional): called by the career when the final round is saved. There is no
  // manual End season button, so there is nothing to confirm. Promotion: a license or Historic grid takes everyone in (the result decides the license);
  // a league promotes by its default count.
  function endSeason(){
    var s = season(), W = root.GT7World;
    if(!s.drivers.length) return;
    var C = root.GT7Career, promote = 0;
    var isLic = C && C.active() && C.league().champ;
    if(isLic) promote = s.drivers.length;
    else if(C && C.active()) promote = C.defaultPromote();
    for(var r = s.calendar.length - 1; r >= 0; r--){
      if(U.roundDone(s, r)) break;
      s.calendar.pop(); s.drivers.forEach(function(d){ if(d.scores.length > s.calendar.length) d.scores.length = s.calendar.length; });
    }
    if(C && C.active()){
      var res = C.endSeason(promote);
      if(root.GT7Paddock) try{ bulk ? root.GT7Paddock.licenseResultQuiet(res) : root.GT7Paddock.licenseResult(res); }catch(e){ console.warn(e); }
      if(res.license){
        var li = res.license, msgT = li.open ? 'P' + res.place + (li.passed ? ': ' + res.prize.toLocaleString('en-US') + ' Cr added' : ': no podium bonus this time (top ' + li.passTop + ' pays). Enter it again from Home to retry.') : li.passed ? 'License earned' + (li.title ? ', and the title' : '') + '! P' + res.place + ', ' + res.prize.toLocaleString('en-US') + ' Cr added' + (li.car ? ', plus the ' + li.car : '') : 'P' + res.place + ': not enough for the license (top ' + li.passTop + '). Start the championship again to retry.';
        if(!bulk){ root.alert ? root.alert(msgT) : 0; root.showToast(msgT); }
      }else if(!bulk) root.showToast(res.prize ? 'League prize: ' + res.prize.toLocaleString('en-US') + ' Cr added to funds' : 'Season closed');
    }
    A().model.setOver(A().curSeason, true);
    persist();
    if(!bulk && C && C.active() && !isLic && root.GT7Paddock && root.GT7Paddock.sendLeagueOffers) try{ root.GT7Paddock.sendLeagueOffers(); }catch(e){ console.warn(e); }
    var backTo = C && C.active() ? C.family().league : null, wasLic = isLic;
    if(W && !bulk) W.finale();
    if(!bulk) try{ root.checkChampionshipCelebration(A().curSeason); }catch(e){ console.warn(e); }
    if(wasLic && backTo && backTo !== A().curSeason) root.changeSeason(backTo);
    else if(!bulk) root.showToast('Season closed');
    if(!bulk){ refreshApp(); render(); }
  }
  function setPlanned(v){
    var n = parseInt(v, 10) || 0;
    A().model.setPlanned(A().curSeason, n);
    var s = season();
    if(n > 0 && s) for(var r = s.calendar.length - 1; r >= n; r--){      // unraced rounds past the plan are dropped
      if(U.roundDone(s, r)) break;
      s.calendar.pop(); s.drivers.forEach(function(d){ if(d.scores.length > s.calendar.length) d.scores.length = s.calendar.length; if(Array.isArray(d.positions) && d.positions.length > s.calendar.length) d.positions.length = s.calendar.length; });
    }
    ensureHeadroom(); persist(); render();
  }
  function persist(){
    A().resetCaches();
    root.saveState();
  }
  // create(): adds the new season's rows through the model (addCareer or addSeason); the screens' copy and the current season follow it.
  function startSeason(name, create){
    name = (name || '').trim();
    if(!name) return false;
    root.saveState();   // keep the career being left; the screens then hold the one that is active after the create
    try{ create(name); }catch(e){ root.showToast(e.message, 'var(--amber)'); return false; }
    root.loadSeasons();
    A().curSeason = name; A().selectedRound = null;
    persist(); root.startScreens(); root.autoDetectPlayer();   // startScreens: the first career brings the app up
    root.rebuildSeasonDropdown();
    return true;
  }

  // kind: 'integrale' (a league sets the calendar, purses and car rules) or 'free' (no league; the
  // calendar grows as you race, or you build one with Edit on the Careers tab). Asked first, whenever a career begins.
  function newCareer(kind, league, name){
    var C = root.GT7Career, n = 1;
    if(!kind){ chooseKind(); return false; }
    if(!name){ do { name = 'Career ' + n++; } while(A().model.careers().some(function(c){ return c.name === name; })); }
    var lg = kind === 'integrale' && C ? C.leagueNames()[0] : '';
    var pn = $('gtw-pname'), pc = $('gtw-pnat');
    var pname = pn ? pn.value.trim() : '', pnat = pc ? pc.value.trim().toUpperCase() : '';
    if(pn && !pname){ root.showToast('Enter your driver name first', 'var(--amber)'); pn.focus(); return false; }
    if(!startSeason(name, function(n){
      A().model.addCareer(n, { name: n, kind: kind, player: { name: pname, nationality: pnat || null } }, { template_id: lg || null, points_table: A().POINTS });
    })) return false;
    if(lg) P.settings.set('theme', 'integrale');   // the Integrale look is the default for Integrale and license careers
    applyTheme();
    closeChooser(); root.dismissSplash();
    state.proposal = null; clearStaged();
    if(lg) preloadLeague(pname, pnat, lg);
    root.showPage('career'); render(); refreshApp();
    if(kind === 'free') openSeriesDialog();
    return true;
  }
  // A new Integrale career opens on its first league's real field (the drivers the career sheet saves for it), set aside unscanned like a license or
  // Historic grid: names and countries only, no teams or cars until the Race Settings scan.
  function preloadLeague(me, nat, lg){
    var C = root.GT7Career, K = root.GT7Carry; if(!C || !K || !K.PRE[lg]) return;
    var out = K.build({ table: [], me: me, toLeague: lg, leagues: C.leagueNames(), archive: [], yr: 0, seed: A().curSeason, natOf: C.natOf });
    applyRoster(out.rows.map(function(x){ return { name: x.name, nat: x.from === 'player' ? nat : x.nat, car: '' }; }));
  }
  // Entering a license (from Home): pick an unlocked tier, then one of the team offers your reputation and country bring in.
  function C0(){ return root.GT7Career; }
  // What the player can apply for in a license tier: re-signed teams first, then team offers by reputation, else the
  // tier's championships themselves (no teams to pick from). Each is { value: 'championship||team', label }.
  function licenseOptions(tierId){
    var Lc = root.GT7License, P = root.GT7Paddock, nat = S.nat();
    function opt(champ, team, label){ return { value: champ + '||' + team, label: label }; }
    var stays = (C0() ? C0().stays() : []).filter(function(x){ return x.tier === tierId; })
      .map(function(x){ return opt(x.champ, x.team, x.team + ' · ' + Lc.champ(x.champ).name + ' (re-signed)'); });
    var asked = (P ? P.licOffers(tierId) : []).map(function(x){ return opt(x.champ, x.team, (x.team ? x.team + ' · ' : '') + Lc.champ(x.champ).name + (x.from === 'Racing mentor' ? ' (mentor)' : '')); });
    var seat = Lc.openEntry(tierId, nat), base = seat ? [opt(seat.champ, seat.team, (seat.team ? (Lc.ownTeam(seat.champ) === seat.team ? 'Your own team' : seat.team) + ' · ' : '') + Lc.champ(seat.champ).name)] : [];
    return stays.concat(asked, base);
  }
  // The one modal: a dimmed full-screen layer holding a card. id names the layer (one of each at a time); cardStyle goes on the card;
  // backdrop: a click outside the card closes it.
  function closeDialog(id){ var o = document.getElementById(id); if(o) o.remove(); }
  function openDialog(id, cardStyle, html, backdrop){
    closeDialog(id);
    var o = document.createElement('div'); o.id = id;
    o.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:99999;display:flex;align-items:center;justify-content:center';
    if(backdrop) o.onclick = function(e){ if(e.target === o) closeDialog(id); };
    o.innerHTML = '<div class="card" style="' + cardStyle + '">' + html + '</div>';
    document.body.appendChild(o);
    return o;
  }
  function closeChooser(){ closeDialog('gtw-kind'); }
  // The player holds two or more copies of the car the scan read for them and is in none of them: ask which one it is. The scan's rows wait here; the
  // chosen copy becomes the car they are in, and the same scan is then applied to it. Cancel leaves everything as it was.
  var asking = null;
  function askWhichCopy(rows, opt, again){
    var C = root.GT7Career, list = C && C.copiesAsk(rows); if(!list || !list.length) return false;
    asking = { rows: rows, opt: opt, again: again };
    openDialog('gtw-copy', 'max-width:520px;width:92%;padding:22px', '<div class="card-title">Which ' + esc(list[0].car) + ' is yours?</div>' +
      '<div class="gtw-dim" style="margin-bottom:10px">You have more than one. Pick the one you are racing: this scan and the next ones update it.</div>' +
      list.map(function(c){ return '<div class="gtw-row"><button class="btn-ghost" onclick="GT7Bridge.pickCopy(\'' + c.id + '\')">This one</button><span>' + esc(c.label) + '</span></div>'; }).join('') +
      '<div class="gtw-actions"><button class="btn-ghost" onclick="GT7Bridge.cancelCopy()">Not now</button></div>');
    return true;
  }
  function pickCopy(id){
    var C = root.GT7Career, a = asking; asking = null; closeDialog('gtw-copy');
    if(!a || !C || !C.chooseCopy(id)) return;
    a.again(); persist(); render(); refreshApp();
  }
  function cancelCopy(){ asking = null; closeDialog('gtw-copy'); root.showToast('Your car in this scan was not recorded. Scan again and choose when asked.', 'var(--amber)'); }
  function chooseKind(name){
    var nm = name ? ", '" + String(name).replace(/[\\']/g, '') + "'" : '';
    openDialog('gtw-kind', 'max-width:520px;width:92%;padding:22px',
      '<div class="card-title">What kind of career?</div>' +
      '<div class="gtw-dim" style="margin-bottom:12px">Decide now: it sets how the whole career runs.</div>' +
      '<div class="gtw-kindopt"><b>You</b><div class="gtw-dim">Your driver name exactly as the game shows it in the grid, and your country code. Both are used to find you in a scan; the country picks your region.</div>' +
      '<div class="gtw-row"><label>Driver name <input id="gtw-pname" size="16" placeholder="e.g. J. Smith" value="' + esc(S.me()) + '"></label>' +
      '<label>Country ' + natSelect('gtw-pnat', S.nat(), '', 'Choose') + '</label></div></div>' +
      '<div class="gtw-kindopt"><b>Integrale career</b><div class="gtw-dim">Starts in the Beginner league with the Tier 5 license open to you. Later leagues and license tiers unlock as you progress. Series, calendar, purses, prizes and car rules follow the Integrale doc.</div>' +
      '<div class="gtw-row"><button class="btn" onclick="GT7Bridge.newCareer(\'integrale\', \'\'' + nm + ')">Start Integrale career</button>' +
      (root.GT7Files ? '<button class="btn-ghost" onclick="GT7Files.pickFile()">Import</button><span class="gtw-dim">a backup file</span>' : '') + '</div></div>' +
      '<div class="gtw-kindopt"><b>Free play</b><div class="gtw-dim">No league. You race what you like; the calendar grows as you go, or build one yourself with Edit on the Careers tab.</div>' +
      '<div class="gtw-row"><button class="btn-ghost" onclick="GT7Bridge.newCareer(\'free\', \'\'' + nm + ')">Start free play</button></div></div>' +
      '<div class="gtw-actions"><button class="btn-ghost" onclick="GT7Bridge.closeChooser()">Cancel</button></div>');
  }

  // ── Roster from a scraped race ───────────────────────────────────────────
  // keep: a free-play series joins the season, so the drivers already on it stay with their results alongside the new grid.
  function applyRoster(rows, classNames, keep){
    var s = season();
    if(keep) rows = rows.concat(s.drivers.filter(function(d){ return !rows.some(function(r){ return Core.driverKey(r.name) === Core.driverKey(d.name); }); }).map(function(d){
      return { name: d.name, nat: root.GT7Career.natOf(d.name), car: '', team: d.team }; }));
    if(!keep && s.drivers.length && U.doneRounds(s).length){
      if(!root.confirm('This season already has results. Replace its roster with the scraped one? Scores will be cleared.')) return false;
    }
    var seen = {}, rounds = (s.calendar || []).length, C = root.GT7Career;
    var drivers = [], teams = [], known = {};
    s.drivers.forEach(function(d){ known[Core.driverKey(d.name)] = d; });   // drivers already on the season (an import's) take the scanned row that reads as the same person
    rows.forEach(function(r){
      var typed = (r.name || '').trim(), kd = known[Core.driverKey(typed)], nm = kd ? kd.name : C.displayName(typed);   // a driver the career knows by first name keeps it through a scan
      if(!nm || seen[Core.driverKey(nm)]) return;
      seen[Core.driverKey(nm)] = true;
      if(r.nat) C.setNat(nm, r.nat);
      var tm = r.team || nm;
      drivers.push({ name: nm, team: tm, scores: keep && kd ? kd.scores.concat(Array(Math.max(0, rounds - kd.scores.length)).fill(0)) : Array(rounds).fill(0), positions: keep && kd ? (kd.positions || []).slice() : [], start: kd ? kd.start || 0 : 0 });
      if(teams.some(function(t){ return t.name === tm; })) return;
      teams.push({ name: tm, tier: 5, sponsor: '', teamClass: classNames ? 'c' + Math.min(r.cls || 0, classNames.length - 1) : undefined });
    });
    s.drivers = drivers; s.teams = teams;
    var rs = A().getRaceSettings();
    if(classNames){ rs.seasonType = 'multiclass'; rs.classNames = classNames; A().saveRaceSettings(undefined, rs); }
    else if(rs.classNames){ delete rs.classNames; A().saveRaceSettings(undefined, rs); }
    ensureColors(drivers.map(function(d){ return d.team; }));
    if(C){ C.populateCalendar(); C.rosterCreated(rows); C.learnNames(rows); }   // the calendar comes from the league or the free-play preset (a blank free season has none); garages and real-driver names fill in either way
    ensureHeadroom(); persist(); root.autoDetectPlayer();
    root.rebuildSeasonDropdown();
    if(root.GT7World && !bulk) try{ root.GT7World.seasonStart(); }catch(e){ console.error(e); }
    else if(bulk){ A().model.setFlag(A().curSeason, 'welcomed', true); if(root.GT7Paddock && root.GT7Career && root.GT7Career.active()) try{ root.GT7Paddock.seasonStartQuiet(); }catch(e){ console.error(e); } }   // a quiet run never sends the welcome, now or on a later visit to Home, but the seats the season opens are recorded
    return drivers.length;
  }

  // ── Estimator inputs from the engine ─────────────────────────────────────
  function statsFor(s, r){
    var stats = {}, gridPos = {}, ratings = {};
    try{ root.getStartGrid(r).grid.forEach(function(g){ gridPos[g.idx] = g.gridPos; }); }catch(e){ console.warn('grid unavailable', e); }
    try{ ratings = root.computeDriverRatings() || {}; }catch(e){ console.warn('ratings unavailable', e); }
    var doneRounds = [];
    for(var k = 0; k < s.calendar.length; k++) if(U.roundDone(s, k)) doneRounds.push(k);
    s.drivers.forEach(function(d, i){
      var rt = ratings[i === A().playerDriverIdx ? '__player__' : d.name] || {};
      var dnf = 0;
      doneRounds.forEach(function(k){ if(!((d.positions || [])[k] > 0)) dnf++; });
      stats[i] = {
        grid: gridPos[i],
        avgGain: rt.avgGain || 0,
        dnfRate: doneRounds.length ? dnf / doneRounds.length : 0,
        rating: rt.score != null ? (rt.score <= 1 ? rt.score * 10 : rt.score) : null
      };
    });
    return stats;
  }

  // ── Proposal ─────────────────────────────────────────────────────────────
  var state = {
    watcher: null, running: false, status: 'Idle.', live: null,
    mode: null, proposal: null, lastMeta: null,
    pins: {}   // this race's hand corrections: { scanned row key: roster driver key }. Held in memory only; cleared when the race is recorded or a new scan starts
  };

  // The scanned flag belongs to one series of a season: a league season runs several series, each with its own grid and cars.
  function curMode(){
    var s = root.getSeason ? season() : null;
    return s && s.drivers.length > 1 ? 'race' : 'roster';
  }

  // One race shows its order twice (Finish screen, then Race Result screen). A second capture
  // that overlaps the open review is folded into it; one that repeats a race already recorded
  // is ignored, so nothing is counted twice.
  var SAME_RACE = 0.6, RECENT_MS = 20 * 60 * 1000;
  function ingest(merged, meta){
    if(meta && meta.reason === 'empty'){ state.status = 'Nothing was read. Press Scan again and scroll the list.'; render(); return; }
    if(!merged.rows.length){ state.status = 'Nothing was read. Press Scan again and scroll the list.'; render(); return; }
    if(meta && meta.screen === 'order'){
      // The Race Settings list only matters when the roster is empty or the series has no cars yet.
      // Otherwise it is ignored, so a retry or the next race never touches what is recorded.
      var C = root.GT7Career, gm = curMode() === 'roster' ? 'roster' : (C && C.needsCars() ? 'cars' : null);   // gm: what a staged scan is for
      merged.topAnchored = true;                 // the grid always starts at pole
      if(merged.missing && merged.missing.length){   // numbered rows with a hole: the list was scrolled past a slot
        state.status = 'Grid number' + (merged.missing.length > 1 ? 's ' : ' ') + merged.missing.join(', ') + ' not seen yet. Scroll back over ' + (merged.missing.length > 1 ? 'them' : 'it') + ' and scan again. This capture was not used; the starting order for the race is unchanged.';
        render(); return;
      }
      var meKey = Core.driverKey(S.me());             // the gold player row is the one OCR garbles most
      if(meKey) merged.rows.forEach(function(r){ if(Core.similarity(r.key, meKey) >= 0.75){ r.name = S.me(); r.key = meKey; } });
      var gab = Core.applyRabbit(merged.rows, S.rabbitMode());
      // A scan of a grid that already has its cars is recorded as read, and a name nobody matches just joins. Only when joining would take the roster past
      // MAX_FIELD (your own drivers on a preset, say) does it wait: map a name to a roster driver, or replace the roster with the scan.
      if(!gm && overField(gab.rows)) gm = 'cars';
      if(!gm){
        var missed = reconcileGrid(gab.rows);
        var scanOpt = state.repull && Date.now() - state.repull.at < 600000 ? { icons: true, only: state.repull } : null;
        if(C){ C.noteCars(gab.rows, scanOpt); askWhichCopy(gab.rows, scanOpt, function(){ C.noteCars(gab.rows, scanOpt); }); }
        var pulled = state.repull; state.repull = null;
        persist(); refreshApp();
        state.status = (pulled ? 'Icons re-pulled from this scan.' : 'Scan recorded. The starting order for the race is unchanged.') + (state.running ? ' Still watching for the finish.' : '') + (missed.length ? ' ' + missedNote(missed) : ''); render(); return;
      }
      state.staged = { type: gm, rows: gab.rows.map(function(r){ return { pos: r.pos, name: r.name || (r.isMe ? S.me() : ''), nat: r.nat || '', car: r.car || '', icon: r.icon || '', isMe: !!r.isMe, raw: r.isMe ? cleanRaw(r.raw) : '' }; }), rabbit: gab.dropped ? gab.dropped.name : '', at: Date.now() };
      if(gm === 'roster'){ state.staged.classAsked = true; suggestClasses(true); }
      if(gm === 'cars' && autoAcceptCars()) return;
      P.ui.set('staged_grid', state.staged);
      state.status = 'Grid scanned and saved (' + state.staged.rows.length + ' drivers). Review it below.';
      render(); return;
    }
    if(curMode() === 'roster'){
      state.status = 'No roster yet. Scan the Race Settings list first; a results screen cannot set the field.'; render(); return;
    }
    // A review the player has started (a correction or an edited place) is theirs: further frames of that race, merged or not, do not rebuild it.
    if(state.proposal && state.proposal.held && state.cap && Core.overlap(state.cap, merged) >= SAME_RACE){
      state.status = 'Review in progress: this later screen of the same race was ignored.'; render(); return;
    }
    var rec = state.recorded;
    if(!state.proposal && rec && Date.now() - rec.at < RECENT_MS && Core.overlap(rec.cap, merged) >= SAME_RACE){
      state.status = 'Same race as ' + rec.label + ' (second results screen), already recorded.';
      root.showToast('Second results screen for ' + rec.label + ' ignored: already recorded', 'var(--amber)');
      render();
      return;
    }
    if(state.proposal && state.cap && Core.overlap(state.cap, merged) >= SAME_RACE){
      merged = Core.mergeCaptures(state.cap, merged);
      meta = Object.assign({}, state.lastMeta || {}, meta || {}, { venue: (meta && meta.venue) || (state.lastMeta && state.lastMeta.venue) || '', pair: true });
    }
    state.cap = merged;
    state.lastMeta = meta || {};
    var ab = Core.applyRabbit(merged.rows, S.rabbitMode());
    state.merged = merged; state.afterRabbit = ab;
    build();
    if(state.proposal && state.proposal.type === 'race') A().selectedRound = state.proposal.round;
    render();
    refreshApp();
    if(S.auto() && state.proposal && state.proposal.validation.ok ) apply();
  }

  function build(){
    var ab = state.afterRabbit; if(!ab) { state.proposal = null; return; }
    var rows = ab.rows;
    var s = season();
    var r = nextRound(s);
    if(r < 0) r = appendRound(s, state.lastMeta.venue);
    if(r < 0){ state.proposal = { type: 'race', error: 'The calendar is full (' + MAX_ROUNDS + ' rounds).', validation: { ok: false, issues: [] } }; return; }
    var roster = s.drivers.map(function(d, i){ return { id: i, name: d.name, key: Core.driverKey(d.name) }; });
    var alias = Object.assign({}, P.settings.get('aliases', {}), state.pins);
    rows = rows.map(function(x){ var a = alias[x.key]; return (a != null && roster.some(function(d){ return d.key === a; })) ? Object.assign({}, x, { key: a, name: (roster.filter(function(d){ return d.key === a; })[0] || x).name }) : x; });
    var m = Core.matchToRoster(rows, roster);
    var stats = statsFor(s, r);
    var fm = Core.fillMissing(m.matched, m.missing, stats, roster.length);
    var seen = {}; m.matched.forEach(function(x){ seen[x.driver.id] = x; });
    var lines = roster.map(function(d){
      var mm = seen[d.id];
      return { idx: d.id, name: d.name, pos: fm.positions[d.id] || '', seen: !!mm, scraped: mm ? mm.row.name : '',
               sim: mm ? mm.sim : null, est: fm.estimated[d.id] || null };
    }).sort(function(a, b){ return (a.pos || 999) - (b.pos || 999); });
    state.proposal = {
      type: 'race', round: r, venue: circuitName(state.lastMeta.venue || ''), lines: lines, newEntrants: m.newEntrants,
      rabbit: ab.dropped, merged: state.merged, unplaceable: fm.unplaceable,
      validation: Core.validate({ positions: fm.positions, fieldSize: roster.length, newEntrants: m.newEntrants,
        unplaceable: fm.unplaceable, estimatedCount: Object.keys(fm.estimated).length, merge: state.merged })
    };
  }

  // After a rebuild, the places the player typed go back onto their drivers (the row they just identified keeps the place it was read at).
  function keepTyped(typed){
    var p = state.proposal; if(!p) return;
    p.lines.forEach(function(l){ if(typed[l.idx] > 0 && !l.seen) l.pos = typed[l.idx]; });
    p.validation = Core.validate({ positions: Object.keys(typed).length ? readLines(p) : {}, fieldSize: p.lines.length, newEntrants: p.newEntrants,
      unplaceable: p.unplaceable, estimatedCount: p.lines.filter(function(l){ return l.est; }).length, merge: p.merged });
  }
  function readLines(p){ var out = {}; p.lines.forEach(function(l){ if(l.pos) out[l.idx] = l.pos; }); return out; }
  // positions currently shown in the review table (user edits included)
  function readPositions(){
    var p = state.proposal, out = {};
    p.lines.forEach(function(l){
      var el = $('gtw-pos-' + l.idx) || $('pos_' + p.round + '_' + l.idx), v = el ? parseInt(el.value, 10) : l.pos;
      if(v > 0) out[l.idx] = v;
    });
    return out;
  }

  function ptsFor(pos){ var P = A().POINTS, n = parseInt(pos, 10); return n >= 1 && n <= P.length ? P[n - 1] : 0; }

  function recheck(){
    var p = state.proposal; if(!p || p.type !== 'race') return;
    var pos = readPositions();
    p.lines.forEach(function(l){ var c = $('gtw-pts-' + l.idx); if(c) c.textContent = ptsFor(pos[l.idx]); });
    p.validation = Core.validate({ positions: pos, fieldSize: p.lines.length, newEntrants: p.newEntrants,
      unplaceable: p.unplaceable, estimatedCount: p.lines.filter(function(l){ return l.est; }).length, merge: p.merged });
    p.held = true;   // a hand-edited place makes the review the player's
    var el = $('gtw-issues'); if(el) el.innerHTML = issuesHtml(p.validation);
    var b = $('gtw-apply'); if(b) b.disabled = !p.validation.ok;
  }

  // Finishing order read from the game, ready to drop into the Races tab slots.
  function scrapedFor(r){
    var p = state.proposal; if(!p || p.type !== 'race' || p.round !== r) return null;
    var out = {}; p.lines.forEach(function(l){ if(l.pos) out[l.idx] = l.pos; });
    return out;
  }
  // The one way a round gets recorded, whether simulated, typed or scanned: it stays on the round so its Race report is ready and the button reads Next race.
  function recordRound(r, pos, quiet){ A().selectedRound = r; root.saveRound(r, pos, { stay: true, quiet: !!quiet }); }
  function saveFromRaces(r){
    var p = state.proposal, pos = {};
    root.getSeason().drivers.forEach(function(d, i){ var el = $('pos_' + r + '_' + i), v = el ? parseInt(el.value, 10) : 0; if(v > 0) pos[i] = v; });
    var v = Core.validate({ positions: pos, fieldSize: root.getSeason().drivers.length, newEntrants: [], unplaceable: [], estimatedCount: 0, merge: false });
    if(!v.ok){ root.showToast('Fix the finishing positions first (each place once)', 'var(--amber)'); return; }
    recordRound(r, pos);
    state.recorded = { cap: state.cap, at: Date.now(), label: 'round ' + (r + 1) };
    state.proposal = null; state.cap = null; state.pins = {}; render();
  }

  function apply(){
    var p = state.proposal; if(!p || p.type !== 'race') return;
    recheck();
    if(!p.validation.ok){ root.showToast('Fix the highlighted problems first', 'var(--amber)'); return; }
    var pos = readPositions(), s = season();
    var cr = s.calendar[p.round];
    if((!cr.track || cr.auto) && p.venue){ cr.track = p.venue; delete cr.auto; }
    A().selectedRound = p.round;
    recordRound(p.round, pos);
    state.recorded = { cap: state.cap, at: Date.now(), label: 'round ' + (p.round + 1) };
    state.done = { round: p.round + 1, venue: p.venue, top: p.lines.filter(function(l){ return pos[l.idx] > 0; }).sort(function(a, b){ return pos[a.idx] - pos[b.idx]; }).slice(0, 10).map(function(l){ return { pos: pos[l.idx], name: l.name, pts: ptsFor(pos[l.idx]), est: !!l.est }; }),
      mine: (function(){ var me = A().playerDriverIdx; return me != null && pos[me] ? { pos: pos[me], pts: ptsFor(pos[me]) } : null; })() };
    state.proposal = null; state.cap = null; state.pins = {};
    root.showToast('Round ' + (p.round + 1) + ' recorded');
    render();
  }

  // One button for every scan. Idle: Scan (wipes whatever was held and starts clean). Scanning: Done, review
  // hands the one open capture over. With a result on the table it reads Scan again, which wipes it first.
  function scanning(){ return !!(state.watcher && state.running && state.watcher.isScanning()); }
  // `only` ('order'): the button accepts just the Race Settings list (roster setup); without it any screen is read.
  function scanBtn(cls, only, idle){
    var on = scanning(), again = !on && (state.staged || state.proposal);
    return '<button class="' + (cls || 'btn') + '" onclick="GT7Bridge.scan(' + (only ? "&quot;" + only + "&quot;" : '') + ')" title="' + (on ? 'Finish this scan and review what was read' : 'Start a fresh scan: scroll the list in the game, then press again') + '">' +
      (on ? 'Done, review' : again ? 'Scan again' : idle || 'Scan') + '</button>';
  }
  function scan(only){
    var w = state.watcher;
    if(!w || !state.running){ state.status = 'Press Start watching first, then Scan.'; root.showToast(state.status, 'var(--amber)'); render(); return; }
    if(w.isScanning()){ w.stopScan(); return; }          // the result arrives through ingest
    clearStaged(); state.proposal = null; state.cap = null; state.live = null; state.pins = {};
    w.startScan(only);
    state.status = 'Scanning. ' + (curMode() === 'roster' ? 'In the game open Race Settings, then Select from Garage (the screen that opens is titled Change Grid Order), and scroll the whole list. ' : 'Open Change Grid Order (the grid) or show the results screen, and scroll it from the top. ') + 'Press Done, review when you have been through it all.';
    render(); refreshApp();
  }

  function cleanRaw(t){ return Core.parseDriverText(t || '').display || ''; }
  // A different career is now in play: nothing in memory about the old one's scan or review carries over. A staged grid is read
  // back from this career's own screen state; the watcher itself keeps running.
  function careerChanged(){
    state.proposal = null; state.cap = null; state.live = null; state.merged = null; state.recorded = null; state.done = null; state.pins = {};
    state.afterRabbit = null; state.lastMeta = null; state.repull = null; state.pop = ''; state.licTier = ''; state.licOptions = null;
    state.staged = P.ui.get('staged_grid', null);
    state.status = state.running ? 'Watching.' : 'Idle.';
    try{ render(); renderHome(); }catch(e){ console.error('[career change] redraw failed', e); }
  }
  function clearStaged(){ state.staged = null; P.ui.remove('staged_grid'); }
  function readStagedDom(){
    var st = state.staged;
    st.rows = st.rows.map(function(r, i){
      var nm = $('gtw-snm-' + i), car = $('gtw-scar-' + i), cl = $('gtw-scls-' + i);
      return Object.assign({}, r, { name: nm ? nm.value : r.name, car: car ? car.value.trim() : r.car, cls: cl ? parseInt(cl.value, 10) : (r.cls || 0) });
    });
    if(st.classNames) st.classNames = st.classNames.map(function(n, j){ var e = $('gtw-cn-' + j); return e ? e.value.trim() || n : n; });
  }
  function stagedRows(){
    readStagedDom();
    return state.staged.rows.filter(function(r){ return r.name.trim(); });
  }
  // Classes (multiclass): fastest first. Suggested from each car's default PP; every row can be moved by hand.
  // Radio beside the proposed grid: the row that is the player. The old pick goes back to what was read there.
  function setMe(i){
    i = parseInt(i, 10); var st = state.staged; if(!st || !(i >= 0)) return; readStagedDom();
    st.rows.forEach(function(r, j){
      if(j === i){ r.isMe = true; r.name = S.me(); }
      else if(r.isMe){ r.isMe = false; r.name = r.raw || ''; }
    });
    P.ui.set('staged_grid', st); render();
  }
  function setClassCount(n){
    var st = state.staged; if(!st) return; readStagedDom();
    n = Math.max(1, Math.min(6, n | 0));
    var names = st.classNames || [];
    st.classNames = n < 2 ? null : Array.apply(null, Array(n)).map(function(_, j){ return names[j] || 'Class ' + String.fromCharCode(65 + j); });
    st.rows.forEach(function(r){ r.cls = n < 2 ? 0 : Math.min(r.cls || 0, n - 1); });
    if(n >= 2 && !st.rows.some(function(r){ return r.cls; })) suggestClasses(true);
    P.ui.set('staged_grid', st); render();
  }
  function suggestClasses(quiet){
    var st = state.staged; if(!st) return; if(!quiet) readStagedDom();
    if(!quiet) st.classAsked = true;
    var C = root.GT7Career, k = st.classNames ? st.classNames.length : 0;
    var pps = st.rows.map(function(r){ var i = C && r.car ? C.carInfo(r.car) : null; return i && i.pp ? i.pp : 0; });
    var p = Core.proposeClasses(pps, k || 0, 4);
    if(!k && p.count > 1) st.classNames = Array.apply(null, Array(p.count)).map(function(_, j){ return 'Class ' + String.fromCharCode(65 + j); });
    st.rows.forEach(function(r, i){ r.cls = p.cls[i]; });
    if(!quiet){ P.ui.set('staged_grid', st); render(); }
  }
  function editStaged(fn){
    var st = state.staged; if(!st) return;
    readStagedDom();
    fn(st.rows);
    st.rows.forEach(function(r, i){ r.pos = i + 1; });
    P.ui.set('staged_grid', st); render();
  }
  function removeStaged(i){ editStaged(function(rows){ rows.splice(i, 1); }); }
  // Type the grid in by hand: opens the same review table the scan fills, with the player's row first.
  function manualRoster(){
    var C = root.GT7Career, me = C ? C.player().name : '', rows = [{ pos: 1, name: me || '', nat: '', car: '', isMe: !!me, raw: '' }];
    for(var i = 2; i <= 8; i++) rows.push({ pos: i, name: '', nat: '', car: '', isMe: false, raw: '' });
    state.staged = { type: 'roster', rows: rows, rabbit: '', at: Date.now() };
    P.ui.set('staged_grid', state.staged); render();
  }
  function addStaged(){ editStaged(function(rows){ rows.push({ pos: rows.length + 1, name: '', nat: '', car: '' }); }); }
  function applyStaged(){
    var st = state.staged; if(!st) return;
    var rows = stagedRows(), C = root.GT7Career;
    if(st.type === 'roster'){
      var n = applyRoster(rows, st.classNames);
      if(n === false) return;
      clearStaged();
      root.showToast('Roster confirmed: ' + n + ' drivers. Check your inbox before race 1.');
      root.showPage('career');
    }else{
      renameSeats(rows);   // before the field check: a renamed seat is not a stranger
      if(overField(rows)){ root.showToast('This scan would take the roster past ' + MAX_FIELD + ' drivers. Map the extra names to roster drivers, or replace the roster with this scan.', 'var(--amber)'); return; }
      var missed = reconcileGrid(rows);
      C.acceptCars(rows); askWhichCopy(rows, null, function(){ C.acceptCars(rows); });
      clearStaged(); persist();
      root.showToast(missed.length ? missedNote(missed) : 'Cars recorded for the series', missed.length ? 'var(--amber)' : undefined);
    }
    render(); refreshApp();
  }
  // The scan becomes the roster: drivers it did not read leave this season (their garage and history stay with the career), the scan's names join.
  // Whatever the scan holds becomes the field (a replacement is often under 20), and a season with results asks first (the roster change clears the scores, see applyRoster).
  function replaceRosterWithScan(){
    var st = state.staged, C = root.GT7Career; if(!st || st.type !== 'cars') return;
    var rows = stagedRows();
    if(U.doneRounds(season()).length && !root.confirm('Replace the roster with this scan? Drivers it did not read leave the season, and the results recorded so far are cleared.')) return;
    var n = applyRoster(rows, null, false);
    if(n === false) return;
    C.acceptCars(rows); askWhichCopy(rows, null, function(){ C.acceptCars(rows); });
    clearStaged(); persist();
    root.showToast('Roster replaced: ' + n + ' drivers.');
    render(); refreshApp();
  }
  // A cars-only grid scan with nothing to decide (every driver is on the roster, every one has a car, you are found) is recorded as it is read,
  // so the Races tab can scan the grid shown there without a trip to Standings. Anything doubtful stays staged for review.
  function autoAcceptCars(){
    var st = state.staged, C = root.GT7Career, s = season(); if(!st || st.type !== 'cars' || !C) return false;
    var rows = st.rows.filter(function(r){ return r.name && r.name.trim(); });
    var ok = rows.length >= 2 && rows.every(function(r){ return r.car && !(C.unmatched([r]).length); }) && hasMeRow(rows) &&
      s.drivers.every(function(d){ return rows.some(function(r){ return Core.findDriver([d], r.name, 0.8) === 0; }); });
    if(!ok) return false;
    C.acceptCars(rows); askWhichCopy(rows, null, function(){ C.acceptCars(rows); });
    clearStaged(); persist();
    state.status = 'Grid captured (' + rows.length + '). Cars recorded for the series.' + (state.running ? ' Still watching for the finish.' : '');
    root.showToast('Cars recorded for the series'); render(); refreshApp();
    return true;
  }

  // Deliberate redo of the last recorded round: clears it so its results screen can be scanned again.
  function replaceRound(){
    var d = state.done, s = season(); if(!d) return;
    var r = d.round - 1;
    if(!root.confirm('Clear round ' + d.round + ' so you can scan its results again? Its points are removed.')) return;
    s.drivers.forEach(function(x){ x.scores[r] = 0; if(Array.isArray(x.positions)) x.positions[r] = 0; });
    A().setRoundField(r, 'grid', null);
    state.recorded = null; state.done = null; state.proposal = null;
    persist(); refreshApp();
    state.status = 'Round ' + d.round + ' cleared. Scan its results again.'; render();
  }

  // A GT7 field never holds more than this many cars, so neither does a roster.
  var MAX_FIELD = 20;
  // A cars scan row that no roster driver matches: the ones a misread, or a field of your own, would add.
  function strangers(rows){ var s = season(); return rows.filter(function(r){ return r.name && r.name.trim() && !r.isMe && Core.findDriver(s.drivers, r.name, 0.8) < 0; }); }
  // The roster the scan would leave: today's drivers plus the scan's strangers. Over MAX_FIELD, the scan cannot simply be added.
  function overField(rows){ return season().drivers.length + strangers(rows).length > MAX_FIELD; }
  // A stranger on the grid scan is the same person as a roster driver (a misread): the row takes the roster driver's name and keeps the car and picture read.
  // The row also remembers the seat (`seat`), so a different name typed over it afterwards renames that seat when the grid is saved (see renameSeats).
  function mapStaged(i, idx){
    var st = state.staged, d = season().drivers[parseInt(idx, 10)]; if(!st || !d || idx === '') return;
    readStagedDom();
    st.rows[i].raw = st.rows[i].raw || st.rows[i].name; st.rows[i].name = d.name; st.rows[i].seat = d.name;
    P.ui.set('staged_grid', st); render();
  }
  // A row mapped to a seat and then typed over with another name: the seat is renamed (team, scores, results and history stay with it), and the row
  // then reads as the seat. The same renaming a placeholder seat gets when the game names it (addDriver).
  function renameSeats(rows){
    var s = season(), C = root.GT7Career;
    rows.forEach(function(r){
      var typed = (r.name || '').trim(), seat = r.seat && s.drivers.filter(function(d){ return d.name === r.seat; })[0];
      if(!seat || !typed || Core.driverKey(typed) === Core.driverKey(seat.name) || s.drivers.some(function(d){ return d !== seat && Core.driverKey(d.name) === Core.driverKey(typed); })) return;
      var old = seat.name, tm = s.teams.filter(function(t){ return t.name === seat.team; })[0];
      seat.name = typed;
      if(seat.team === old){ seat.team = typed; if(tm) tm.name = typed; }
      var col = colors(); if(col[old]){ col[typed] = col[old]; delete col[old]; setColors(col); }
      if(C) C.renameDriver(old, typed);
      ensureColors([seat.team]);
    });
  }
  // A Race Settings scan only ever ADDS: a name nobody on the roster matches joins (a placeholder seat takes it), and everyone already on the
  // roster stays, with their results, garage and team, whether or not this scan saw them. A half-read scan therefore can't cost anyone their
  // place; who leaves a field is decided by promotion (endSeason / carryRoster) or by hand in Career > Edit, never as a side effect of reading.
  // Returns the names of the roster drivers this scan did not include, so the caller can say so.
  function reconcileGrid(rows){
    var s = season(), me = A().playerDriverIdx, L = root.GT7License;
    var named = rows.filter(function(r){ return r.name && !r.isMe; });
    if(!named.length) return [];   // an empty read says nothing about anyone
    named.forEach(function(r){ if(Core.findDriver(s.drivers, r.name, 0.8) < 0) addDriver(r); });
    return s.drivers.filter(function(d, i){
      return i !== me && !(L && L.isPlaceholder(d.name)) && !named.some(function(r){ return Core.findDriver([d], r.name, 0.8) === 0; });
    }).map(function(d){ return d.name; });
  }
  // The line that tells the player a scan skipped part of the roster (nothing was removed).
  function missedNote(missed){
    if(!missed.length) return '';
    var list = missed.length > 4 ? missed.slice(0, 4).join(', ') + ' and ' + (missed.length - 4) + ' more' : missed.join(', ');
    return 'This scan did not include ' + list + '. They stay on the roster; scan again if the list was cut short.';
  }

  // New entrant handling: add to roster, or map onto a roster driver (typo / rename)
  function addDriver(row){
    var s = season(), rounds = s.calendar.length, L = root.GT7License, C = root.GT7Career;
    var seat = L ? s.drivers.filter(function(d){ return L.isPlaceholder(d.name); })[0] : null;   // a seat the game never named takes the name read
    if(seat){
      var old = seat.name, tm = s.teams.filter(function(t){ return t.name === seat.team; })[0];
      seat.name = row.name;
      if(seat.team === old){ seat.team = row.name; if(tm) tm.name = row.name; }
      var col = colors(); if(col[old]){ col[row.name] = col[old]; delete col[old]; setColors(col); }
      if(C) C.renameDriver(old, row.name);
      ensureColors([seat.team]);
      if(row.nat) C.setNat(row.name, row.nat);
      return;
    }
    s.drivers.push({ name: row.name, team: row.name, scores: Array(rounds).fill(0), positions: [], start: 0 });
    s.teams.push({ name: row.name, tier: 5, sponsor: '' });
    ensureColors([row.name]);
    if(row.nat) C.setNat(row.name, row.nat);
  }
  function addEntrant(i){
    var p = state.proposal; var row = p.newEntrants[i]; if(!row) return;
    addDriver(row);
    persist(); build(); render(); refreshApp();
  }
  function mapEntrant(i, idx){
    var p = state.proposal; var row = p.newEntrants[i]; if(idx === '' || !row) return;
    var d = season().drivers[parseInt(idx, 10)];
    state.pins[row.key] = Core.driverKey(d.name);   // this race only: the row is that driver, at the place the scan read it
    var typed = readPositions();                    // places already edited on the review table survive the rebuild
    build();
    if(state.proposal){ state.proposal.held = true; keepTyped(typed); }
    render(); refreshApp();
  }

  // ── Rendering ────────────────────────────────────────────────────────────
  function issuesHtml(v){
    if(!v || !v.issues.length) return '<div class="gtw-ok">Looks clean.</div>';
    return v.issues.map(function(i){ return '<div class="' + (i.level === 'error' ? 'gtw-err' : 'gtw-warn') + '">' + esc(i.msg) + '</div>'; }).join('');
  }

  function liveHtml(){
    var l = state.live; if(!l || !l.rows.length) return '<div class="gtw-dim">Nothing captured yet. Open ' + (curMode() === 'roster' ? 'Change Grid Order (Race Settings, Select from Garage)' : 'the results screen') + ' in GT7 and scroll through it.</div>';
    return '<div class="gtw-dim">' + esc(l.title || 'Results') + (l.venue ? ' · ' + esc(l.venue) : '') + ' · ' + l.rows.length + ' rows' +
      (l.topAnchored ? '' : ' · top of list not seen yet') + '</div>' +
      '<div class="gtw-live">' + l.rows.map(function(r){ return '<span>' + r.pos + '. ' + esc(r.name) + (r.isMe ? ' (you)' : '') + '</span>'; }).join('') + '</div>';
  }

  // The running tally of a scan of the Race Settings list: drivers read, their cars named, new car pictures saved.
  function scanTally(){
    var l = state.live, I = root.GT7Icons, t = I && I.tally ? I.tally() : { saved: 0, error: '' };
    var rows = l && l.rows ? l.rows : [];
    return 'drivers ' + rows.filter(function(r){ return r.name; }).length + ' · car names ' + rows.filter(function(r){ return r.car; }).length +
      ' · car icons ' + t.saved + (t.error ? ' (could not save: ' + t.error + ')' : '');
  }
  function diagText(){
    var d = state.diag; if(!d) return '';
    return 'Capture ' + d.video + ' · frames in ' + d.framesIn + (d.frameAgeMs != null ? ' (last ' + Math.round(d.frameAgeMs / 1000) + 's ago)' : '') +
      (d.viaProcessor ? '' : ' [video fallback]') + ' · tab ' + d.visible + ' · reads ' + d.ocr +
      (d.read ? ' · last read: ' + d.read.lines + ' lines, ' + (d.read.board ? 'leaderboard with ' + d.read.rows + ' rows' : d.read.order ? 'Race Settings list found, ' + d.read.badges.length + ' white number strips seen (heights ' + d.read.badges.join(', ') + '), ' + d.read.slots + ' row slots laid out, ' + d.read.named + ' with a readable driver name, but fewer than 2 rows came out' : 'no leaderboard') : '') +
      (d.read && d.read.order ? ' · ' + scanTally() : '') +
      (d.screen ? ' (' + d.screen + ' screen)' : '') + ' · ' + d.state;
  }
  // Settings only points at a waiting result; reviewing it happens on the Races tab
  function reviewHtml(){
    var p = state.proposal; if(!p || p.type !== 'race') return '';
    return '<div class="card gtw-card"><div class="card-title">Results waiting</div><div class="gtw-dim">Round ' + (p.round + 1) + ' is read and waiting for you on the Races tab.</div>' +
      '<div class="gtw-actions"><button class="btn" onclick="GT7Bridge.openRace(' + p.round + ')">Open Races</button></div></div>';
  }
  // The plan decides which season is live (league or license). Anything that can change the plan calls this, so the Garage,
  // Races page and banner always read the season being raced.
  function activate(){
    var C = root.GT7Career, p = C && C.active() ? C.plan() : null;
    if(p && p.target && p.target !== A().curSeason) root.changeSeason(p.target);
  }
  // True when the league's season is over and the next league is still to be chosen.
  function leagueEnded(){
    var C = root.GT7Career, g = C && C.active() && C.nextLeagueGate();
    return !!(g && g.finished);
  }
  // Go Race!: the season of the category in play, its next undone round, on the Races page. Only a finished league sends you to pick the next one.
  function goRace(){
    activate(); state.pop = '';
    var C = root.GT7Career, s = season(); if(!s) return;
    if(C && C.active() && C.family().side === 'league' && leagueEnded()){ root.showPage('career'); pick('league'); return; }
    ensureHeadroom(); var r = nextRound(s);
    root.setRaceView(null);
    if(r >= 0) openRace(r); else root.showPage('races');
  }
  function openRace(r){ A().selectedRound = r; root.showPage('races'); }
  function entrantsHtml(p){
    var h = '';
    if(p.newEntrants.length){
      h += '<div class="gtw-err">Not on the roster:</div>';
      p.newEntrants.forEach(function(row, i){
        var opts = '<option value="">Same as roster driver…</option>' + season().drivers.map(function(d, di){ return '<option value="' + di + '">' + esc(d.name) + '</option>'; }).join('');
        h += '<div class="gtw-entrant"><b>' + esc(row.name) + '</b> (P' + row.pos + ') <button class="btn-ghost" onclick="GT7Bridge.addEntrant(' + i + ')">Add to roster</button> <select onchange="GT7Bridge.mapEntrant(' + i + ', this.value)">' + opts + '</select></div>';
      });
    }
    return h;
  }
  // The watcher, inline on the Races tab: status, read-now, misread fixes, warnings
  function raceStatusHtml(r){
    var p = state.proposal, mine = p && p.type === 'race' && p.round === r;
    var h = '<div class="card gtw-card" style="margin-bottom:12px"><div class="gtw-row"><b>Watcher</b> ' +
      '<button class="btn-ghost gtw-wtoggle" onclick="GT7Bridge.toggle()">' + (state.running ? 'Stop watching' : 'Start watching') + '</button> ' +
      scanBtn('btn-ghost', null, 'Scan') + ' ' +
      '<span class="gtw-status">' + esc(state.status) + '</span></div>';
    var gs = root.GT7Career && root.GT7Career.gridScan ? root.GT7Career.gridScan() : null;
    if(state.staged && state.staged.type === 'cars') h += '<div class="gtw-dim" style="color:var(--amber)">The grid scan has something to check (a car or a driver was not matched). <a href="#" onclick="showPage(\'standings\'); return false">Review it on Standings</a>.</div>';
    else if(gs && gs.of && gs.have < gs.of) h += '<div class="gtw-dim">The grid below is waiting on a scan. In the game open your garage-selected grid in Race Settings, press <b>Scan</b>, scroll the whole list, then <b>Done, review</b>.</div>';
    if(mine){
      if(p.rabbit) h += '<div class="gtw-dim">Pace car ignored: ' + esc(p.rabbit.name) + '</div>';
      h += entrantsHtml(p) + '<div id="gtw-issues">' + issuesHtml(p.validation) + '</div>' +
        '<div class="gtw-dim">The finishing positions are filled in below. Fix any slot, then Next race. Wrong read? Press Scan again.</div>';
    } else h += '<div class="gtw-dim">Start watching, then start your race. The result table is picked up on its own when the race ends: scroll it so every driver shows, then leave the screen and the results appear here to review. Press <b>Scan</b> to manually (re)read a grid\'s finished order.</div>';
    return h + '</div>';
  }

  function classesHtml(st){
    var n = st.classNames ? st.classNames.length : 1;
    var h = '<div class="gtw-row" style="margin:8px 0">Classes: <select onchange="GT7Bridge.setClassCount(this.value)">' +
      [1, 2, 3, 4, 5].map(function(k){ return '<option value="' + k + '"' + (k === n ? ' selected' : '') + '>' + (k === 1 ? 'One (single class)' : k + ' classes') + '</option>'; }).join('') + '</select>';
    if(st.classNames){
      h += ' <button class="btn-ghost" onclick="GT7Bridge.suggestClasses()">Suggest from car PP</button><div class="gtw-dim" style="margin-top:6px">Fastest class first. Rename them, and move any driver with the Class column. Each class is scored and gridded separately.</div>' +
        '<div style="margin-top:6px">' + st.classNames.map(function(nm, j){ return '<input id="gtw-cn-' + j + '" value="' + esc(nm) + '" size="12"> '; }).join('') + '</div>';
    }
    return h + '</div>';
  }
  function W(){ return root.GT7World || { planned: function(){ return 0; }, isOver: function(){ return false; } }; }
  function makeFinal(){
    var s = season(), done = 0;
    for(var r = 0; r < s.calendar.length; r++) if(U.roundDone(s, r)) done++;
    setPlanned(done + 1);
    root.showToast('The next race is the final one');
  }
  // Free play's last series is in: start another, race it again, or close the career out.
  // A multi-class series of a seasonal league (IMSA, WEC, Super GT) that has just finished: race it again in another class or team, or move on.
  function reenterHtml(s){
    var C = root.GT7Career, se = C && C.active() && C.league() && C.curSeries(); if(!se || !C.canReenter(se.code) || C.seriesRounds(se.code).some(function(r){ return !U.roundDone(s, r); }) || A().model.isOver(A().curSeason)) return '';
    var classes = seriesClasses(se), teams = []; (se.grid || []).forEach(function(g){ if(teams.indexOf(g.team) < 0) teams.push(g.team); });
    return '<div class="card gtw-card"><div class="card-title">' + esc(se.name) + ' complete</div><div class="gtw-dim">You can race it again with another ' + (classes.length > 1 ? 'class and/or ' : '') + 'team, or carry on.</div>' +
      '<div class="gtw-row">' + (classes.length > 1 ? '<label>Class <select id="gtw-re-cls">' + classes.map(function(k){ return '<option>' + esc(k) + '</option>'; }).join('') + '</select></label> ' : '') +
      '<label>Team <select id="gtw-re-team">' + teams.map(function(t){ return '<option>' + esc(t) + '</option>'; }).join('') + '</select></label> ' +
      '<button class="btn" onclick="GT7Bridge.reenter()">Race it again</button> <button class="btn-ghost" onclick="GT7Bridge.finishSeason()">Finish the season</button></div></div>';
  }
  function reenter(){
    var C = root.GT7Career, se = C && C.curSeries(), cls = $('gtw-re-cls'), tm = $('gtw-re-team'); if(!se || !C.reenterSeries(se.code)) return;
    var rows = (se.grid || []).filter(function(g){ return !cls || !cls.value || g.cls === cls.value; });
    var seat = -1; rows.forEach(function(g, i){ if(tm && g.team === tm.value) seat = i; });
    seriesRoster(se, cls && cls.value || null, seat < 0 ? null : seat);
    root.showToast('Back in ' + se.name + '. Scan to confirm the cars.'); render(); refreshApp();
  }
  function seriesDoneHtml(s){
    var C = root.GT7Career, now = C && C.free() && C.freeNow(A().curSeason);
    if(!now || !U.allRaced(s) || W().isOver()) return '';
    return '<div class="card gtw-card"><div class="card-title">' + esc(C.seriesByCode(now.code).name) + ' complete</div><div class="gtw-dim">All ' + C.seriesRounds(now.code).length + ' races are in. Start another series, or close the career out.</div>' +
      '<div class="gtw-actions"><button class="btn" onclick="GT7Bridge.openSeriesDialog()">Start another series</button> <button class="btn-ghost" onclick="GT7Bridge.endSeason()">End career</button></div></div>';
  }
  // You are found by your in-game name; nothing to confirm. Only when no row reads as you does the grid ask which one is yours.
  function hasMeRow(rows){
    var me = Core.driverKey(S.me() || ''); if(!me) return true;
    return rows.some(function(r){ return r.isMe || Core.similarity(Core.driverKey(r.name || ''), me) >= 0.75; });
  }
  function meMissingHtml(st){
    if(hasMeRow(st.rows)) return '';
    return '<div class="gtw-dim" style="margin:8px 0;color:var(--amber)">I could not find <b>' + esc(S.me()) + '</b> in this grid. Which row is you? <select onchange="GT7Bridge.setMe(this.value)"><option value="">Choose...</option>' +
      st.rows.map(function(r, i){ return '<option value="' + i + '">P' + r.pos + ' ' + esc(r.name || r.raw || '?') + '</option>'; }).join('') + '</select></div>';
  }
  function stagedHtml(){
    var st = state.staged; if(!st) return '';
    if(st.type === 'roster' && !st.classAsked){   // propose classes once, up front, from the scanned cars' PP gaps
      st.classAsked = true; suggestClasses(true); P.ui.set('staged_grid', st);
    }
    var withCar = st.rows.filter(function(r){ return r.car; }).length;
    var h = '<div class="card gtw-card"><div class="card-title">Scanned grid · ' + (st.type === 'roster' ? 'confirm the grid' : 'set the cars for this series') + '</div>' +
      '<div class="gtw-dim">Saved ' + new Date(st.at).toLocaleTimeString() + ' (kept if you refresh). ' + st.rows.length + ' drivers, ' + withCar + ' with a car. Edit anything that was misread.' + (st.rabbit ? ' Pace car ignored: ' + esc(st.rabbit) + '.' : '') + '</div>' +
      (st.type === 'roster' ? classesHtml(st) : '') + meMissingHtml(st) +
      '<table class="gtw-table"><thead><tr><th>#</th><th>Driver</th><th>Car</th>' + (st.classNames ? '<th>Class</th>' : '') + '<th></th></tr></thead><tbody>';
    st.rows.forEach(function(r, i){
      var sel = st.classNames ? '<td><select id="gtw-scls-' + i + '">' + st.classNames.map(function(n, j){ return '<option value="' + j + '"' + ((r.cls || 0) === j ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select></td>' : '';
      var stranger = st.type === 'cars' && !r.isMe && r.name && r.name.trim() && Core.findDriver(season().drivers, r.name, 0.8) < 0,
        mapSel = stranger ? '<br><select onchange="GT7Bridge.mapStaged(' + i + ', this.value)"><option value="">Not on the roster: same as…</option>' + season().drivers.map(function(d, di){ return '<option value="' + di + '">' + esc(d.name) + '</option>'; }).join('') + '</select>' : '';
      h += '<tr><td>' + r.pos + '</td><td><input id="gtw-snm-' + i + '" value="' + esc(r.name) + '">' + mapSel + '</td><td><input id="gtw-scar-' + i + '" list="gtw-carlist" value="' + esc(r.car) + '" size="34"></td>' + sel + '<td><button class="btn-ghost" title="Remove this row" onclick="GT7Bridge.removeStaged(' + i + ')">&times;</button></td></tr>';
    });
    return h + '</tbody></table><datalist id="gtw-carlist">' + (root.GT7Data ? root.GT7Data.cars.map(function(c){ return '<option value="' + esc(c.name) + '">'; }).join('') : '') + '</datalist>' +
      (st.type === 'cars' && overField(st.rows) ? '<div class="gtw-warn">This scan has ' + strangers(st.rows).length + ' name' + (strangers(st.rows).length === 1 ? '' : 's') + ' that are not on the roster, and the roster would pass ' + MAX_FIELD + ' drivers. Map each to a roster driver, or replace the roster with this scan.</div>' : '') +
      '<div class="gtw-actions"><button class="btn" onclick="GT7Bridge.applyStaged()">' + (st.type === 'roster' ? 'Confirm the grid' : 'Save cars') + '</button> <button class="btn-ghost" onclick="GT7Bridge.addStaged()">Add a driver</button>' +
      (st.type === 'cars' ? ' <button class="btn-ghost" onclick="GT7Bridge.replaceRosterWithScan()">Replace the roster with this scan</button>' : '') + '</div></div>';
  }

  function doneHtml(){
    var d = state.done; if(!d || state.proposal) return '';
    var h = '<div class="card gtw-card"><div class="card-title">Round ' + d.round + (d.venue ? ' · ' + esc(d.venue) : '') + ' recorded</div>';
    if(d.mine) h += '<div class="gtw-ok">You finished P' + d.mine.pos + ' (' + d.mine.pts + ' pts).</div>';
    h += '<table class="gtw-table"><thead><tr><th>Pos</th><th>Driver</th><th>Pts</th></tr></thead><tbody>' +
      d.top.map(function(t){ return '<tr' + (t.est ? ' class="est"' : '') + '><td>' + t.pos + '</td><td>' + esc(t.name) + '</td><td>' + t.pts + '</td></tr>'; }).join('') +
      '</tbody></table><div class="gtw-dim">Saved. Standings and the inbox are updated. When the next race finishes, just scroll its results again.</div>' +
      '<div class="gtw-actions"><button class="btn" onclick="showPage(\'standings\')">Standings</button> <button class="btn-ghost" onclick="GT7Bridge.next()">Next race</button> <button class="btn-ghost" onclick="GT7Bridge.replaceRound()">Replace this round</button></div></div>';
    return h;
  }
  function next(){ state.done = null; render(); }

  // ── Home page: the player's season at a glance ──────────────────
  // The series being raced and how far through it: "Series name · 2/6 raced".
  function seriesLine(s){
    var C = root.GT7Career, se = C && C.active() ? C.curSeries() : null;
    if(!se || A().curSeason !== C.family().league) return C.titleOf(A().curSeason);
    var rr = C.seriesRounds(se.code), n = rr.filter(function(r){ return U.roundDone(s, r); }).length;
    return se.name + ' · ' + n + '/' + rr.length + ' raced';
  }
  // A deliberate icon re-pull: the next Change Grid Order scan replaces one driver's car icon. Nothing else does.
  function armIconRepull(o){
    state.repull = Object.assign({ at: Date.now() }, o);
    state.status = 'Icon re-pull armed (10 minutes). Open Change Grid Order in game and scan it for ' + o.car + '.';
    render(); root.showToast(state.status);
  }
  function homeCore(){
    var s = root.getSeason ? season() : null, me = A().playerDriverIdx;
    if(!s || !s.drivers.length){   // no roster yet: an Integrale career shows the grid to set up in game; free play offers its preset choice
      var C_ = root.GT7Career; return C_ && C_.active() ? C_.gridHtml() : C_ && C_.free() && s ? (C_.freeSeries(A().curSeason).length ? C_.gridHtml() : seriesCardHtml()) : '';
    }
    if(me == null || !s.drivers[me]) return '<div class="card gtw-card"><div class="card-title">Who are you?</div><div class="gtw-dim">' + (S.me() ? 'Your in-game name (<b>' + esc(S.me()) + '</b>) is not on the roster.' : 'Your in-game name is not set.') + ' Change it in Settings, or pick a driver under Edit (Careers tab) Career.</div></div>';
    var d = s.drivers[me], pos = d.positions || [], done = [];
    var sd = seriesDoneHtml(s) + reenterHtml(s);
    for(var r = 0; r < s.calendar.length; r++) if(U.roundDone(s, r)) done.push(r);
    var fin = done.map(function(r){ return { r: r, p: pos[r] || 0 }; });
        var pts = root.getDriverTotal(d);
    var totals = s.drivers.map(root.getDriverTotal);
    var rank = 1 + totals.filter(function(t){ return t > pts; }).length, lead = Math.max.apply(null, totals);
    var nxt = nextRound(s);
    var nx = root.GT7Career ? root.GT7Career.nextInfo() : null;
    return sd + '<div class="card gtw-card"><div class="gth-hero"><div>' +
      (nx ? (nx.l0 && nx.l0 !== nx.l1 ? '<div class="gth-sub">' + nx.l0 + '</div>' : '') + '<div class="gth-sub">' + nx.l1 + '</div><div class="gth-race">' + nx.l2 + '</div>' +
        (nx.rules.length ? '<div class="gth-sub">' + nx.rules.join(' \u00b7 ') + '</div>' : '') +
        (nx.fit ? '<div class="gth-fit" style="margin-top:6px;font-size:13px">' + nx.fit + '</div>' : '')
        : '<div class="gth-sub">' + esc(seriesLine(s)) + '</div>') +
      '<div class="gth-name">' + esc(d.name) + '</div>' +
      (d.team && d.team !== d.name ? '<div class="gth-sub">' + esc(d.team) + '</div>' : '') +
      (nx ? '' : '<div class="gth-sub">' + (done.length ? done.length + (done.length === 1 ? ' round' : ' rounds') + ' raced' : 'Season not started') + '</div>') + '</div>' +
      '<div style="text-align:right"><div class="gth-big">P' + rank + '</div><div class="gth-sub">' + pts + ' pts' + (rank > 1 ? ' \u00b7 ' + (lead - pts) + ' behind the leader' : ' \u00b7 leading') + '</div></div></div>' +
      (done.length ? '' : '<div class="gtw-dim" style="margin-top:12px"><b>Pre-season.</b> The roster is set. Read your inbox, check the Standings page, then scan your grid (Race Settings --> Select from Garage) before race 1 so its start order is recorded. Once you\'re done on this tab, click Go Race! to get into the action.</div>') +
      (root.GT7Career ? root.GT7Career.pastSeasonsHtml() : '') + '</div>';
  }
  // Performance popup: the career's record at a glance.
  function perfHtml(){
    var s = season(), me = A().playerDriverIdx; if(!s || me == null || !s.drivers[me]) return '';
    var pos = s.drivers[me].positions || [], fin = [];
    for(var r = 0; r < s.calendar.length; r++) if(U.roundDone(s, r)) fin.push(pos[r] || 0);
    var ok = fin.filter(function(p){ return p > 0; }), last = fin.length ? fin[fin.length - 1] : null, grade = '';
    try{ grade = (root.computeDriverRatings()['__player__'] || {}).grade || ''; }catch(e){ console.error('[grade] failed', e); }
    function stat(v, l){ return '<div class="gth-stat"><b>' + v + '</b><span>' + l + '</span></div>'; }
    var chips = fin.slice(-8).map(function(p, i){ return '<span class="gth-chip ' + (p === 1 ? 'w' : p > 0 && p <= 3 ? 'p' : p ? '' : 'x') + '">' + (p ? 'P' + p : 'DNF') + '</span>'; }).join('');
    return '<div class="card gtw-card"><div class="card-title">Performance</div><div class="gth-stats">' + stat(grade || '–', 'Rating') + stat(ok.length ? 'P' + Math.min.apply(null, ok) : '–', 'Highest finish') +
      stat(ok.length ? (ok.reduce(function(a, b){ return a + b; }, 0) / ok.length).toFixed(1) : '–', 'Average finish') + stat(last == null ? '–' : last ? 'P' + last : 'DNF', 'Last race') + '</div>' +
      (chips ? '<div class="gth-form">Form ' + chips + '</div>' : '') + '</div>';
  }
  function watcherChip(){
    return '<a href="#" class="gtw-chip" onclick="showPage(\'settings\'); return false;" title="Open Settings to hook up or change the watcher">Watcher: ' + (state.running ? '<b style="color:var(--green)">on</b>' : '<b style="color:var(--amber)">off, click to set up</b>') + '</a>';
  }
  // The grid chip, the same on every category: amber 'Scan grid' (a Race Settings scan only), 'Done' while scanning, a link to the review once a scan is read,
  // green 'Scanned' when this season's grid is in (a rescan is one click). A scan sets the cars and car icons; the field itself is already known.
  // On Home it only shows that status and sends you to the Standings spot where the scan and review happen.
  function toGrid(){
    showPage('standings');
    root.scrollTo(0, 0);
  }
  function gridChip(home){
    if(!season()) return '';
    var on = scanning(), g = root.GT7Career.gridScan(), scanned = g.have > 0 && g.have >= g.of,   // scanned only when every driver has a scan record: none yet, or a partial scan, still asks
      go = home ? 'GT7Bridge.toGrid()' : state.staged ? 'showPage(\'standings\')' : 'GT7Bridge.scan(\'order\')',
      tip = home ? (scanned ? 'Scanned. Open Standings to review or rescan the grid' : 'Open Standings to scan, review or rescan the grid') : on ? 'Finish this scan and review what was read' : state.staged ? 'The scan is read; check it and confirm on Standings' : 'In the game open Race Settings, Select from Garage, press this, scroll the whole list, then press Done',
      label = on ? '<b style="color:var(--amber)">' + (home ? 'Scanning' : 'Done') + '</b>' : state.staged ? '<b style="color:var(--amber)">Review the scan</b>' :
        'Grid: ' + (scanned ? '<b style="color:var(--green)">Scanned</b>' : '<b style="color:var(--amber)">Scan grid</b>');
    return '<a href="#" class="gtw-chip" onclick="' + go + '; return false;" title="' + tip + '">' + label + '</a>';
  }
  function chipsHtml(){ return '<div class="gtw-row">' + watcherChip() + gridChip(true) + '</div>'; }
  // Under the toggle: which series of the league and which race of it is next.
  // One line builder for both scheduling modes; calendar mode only adds the event's date to the first line. A license or Historic season is one series, so its "series 1/1" is dropped.
  function evLine(name, date, counts){
    var w = root.GT7Career.where(name); if(!w) return '';
    return (date ? esc(date) + ' \u00b7 ' : '') + (w.one ? '' : 'series ' + w.series + '/' + w.ofSeries + ' \u00b7 ') + esc(w.seriesName) +
      (counts ? ' \u00b7 ' + w.ofRaces + (w.ofRaces === 1 ? ' race' : ' races') + ' \u00b7 ' + A().DATA.seasons[name].drivers.length + ' drivers' : '') + '<br>' +
      (w.track ? 'race ' + w.race + '/' + w.ofRaces + ' \u00b7 ' + esc(w.track) + (w.len ? ' (' + w.len + ')' : '') : root.GT7Career.endLine(name));
  }
  // Tier colors from the career sheet's license key (T5 grey, T4 green, T3 yellow, T2 blue, T1 red, Super purple).
  var TIER_COL = { T5: '#999999', T4: '#93c47d', T3: '#f6b26b', T2: '#6d9eeb', T1: '#e06666', SUP: '#8e7cc3', HIST: '#b45f06' };
  function tierCol(id){ var k = String(id || '').replace(/[CO]$/, ''); return TIER_COL[k] || '#1c4587'; }
  function tierChip(id, label){ return '<span class="gtw-tier" style="--tier:' + tierCol(id) + '">' + esc(label || id) + '</span>'; }
  // Home: what to race next. League and license are two tracks of one career; the player picks, the app suggests.
  function licTier(p){
    var name = p && (p.f.side === 'license' ? p.f.cur : p.f.license);   // the license on screen when the toggle is on License; a running one only for the plan's own pick
    if(!name) return '';
    var l = root.GT7Career.leagueOf(name);
    return l && l.tier || '';
  }
  // The Home banner: one row of tiles. The toggle picks league or license and themes the whole app; inbox, garage and funds
  // open a panel below; Go Race! sits at the far right in the same color.
  var TRACK = '#1c4587';
  // The accent of the banner, tiles and race box: the color of the category on screen (the lit toggle), so a finished season keeps its own color between seasons.
  // A free-play career has no category and takes the theme's own accent. The plan's preferred next category never colors what is on screen.
  function trackColor(p){ var c = p && root.GT7Career.cat(p.f.side); return !p ? 'var(--accent)' : c && c.tier ? tierCol(c.tier === 'license' ? licTier(p) : c.tier) : TRACK; }
  function tile(label, val, click, cls){
    return '<' + (click ? 'button' : 'div') + ' class="gtw-tile ' + (cls || '') + '"' + (click ? ' onclick="' + click + '"' : '') + '><b>' + val + '</b><span>' + label + '</span></' + (click ? 'button' : 'div') + '>';
  }
  // tier: for the license panel, which tier to show (an email's button names its own); without one every open tier is listed.
  function togglePop(name, tier){
    var same = state.pop === name && (name !== 'license' || (state.licTier || '') === (tier || ''));
    if(!same && name === 'inbox' && root.showLiveInbox) root.showLiveInbox();   // opening the inbox shows the inbox, not the archive that was up when it was last closed
    state.pop = same ? '' : name; state.licTier = tier || ''; renderHome();
  }
  // Opens a Home section (never closes it), for links from other pages.
  function openPop(name){ if(name === 'inbox' && state.pop !== 'inbox' && root.showLiveInbox) root.showLiveInbox(); state.pop = name; state.licTier = ''; renderHome(); }
  // The category switch: League, License, Historic, with the next event of the one in view under it. Shared by the Home banner and the Races and
  // Standings box. The lit button is the category of the season on screen; every button is the same handler (pick) whatever the category's state.
  // In calendar mode the buttons only change what is in view; the line under them names the scheduled event and its date.
  function catHtml(p, counts){
    var C = root.GT7Career, f = p.f, cats = C.categories().filter(function(c){ return c.shown; });
    function btn(c){ return '<button class="' + (f.side === c.id ? 'btn' : 'btn-ghost') + '" onclick="GT7Bridge.pick(\'' + c.id + '\')">' + esc(c.state === 'none' ? c.idle : c.label) + '</button>'; }
    var line = evLine(p.target, p.calendar ? root.GT7Career.nextDate() : '', counts);
    return '<div>' + cats.map(btn).join(' ') + '</div><span>' + line + '</span>';
  }
  function toggleHtml(p){ return '<div class="gtw-tile gtw-toggle">' + catHtml(p) + '</div>'; }
  // Free play's own next-race line under its banner tile: the series on screen and its next round.
  function freeLine(){
    var w = root.GT7Career.freeWhere(A().curSeason);
    return w ? esc(w.series) + '<br>race ' + w.n + '/' + w.of + ' \u00b7 ' + esc(w.cal.track ? U.trackLabel(w.cal) : 'track to be set') : 'no race set yet';
  }
  // Both modes share this banner (Inbox, Garage, Performance, Go Race!). An Integrale career adds the League/License/Historic toggle, Reputation and Funds;
  // free play has none of them (no money in free play), only its next race.
  function bannerHtml(){
    var s = season(), C = root.GT7Career; if(!s || !C || !C.immersive()) return '';
    var integrale = C.integrale(), p = integrale ? C.plan() : null, P = root.GT7Paddock, cp = C.cups(), carCount = C.carCount(), unread = root.getInbox ? root.getInbox().filter(function(m){ return !m.read; }).length : 0;
    return '<div class="gtw-banner" style="--track:' + trackColor(p) + '">' +
      (p ? toggleHtml(p) : '<div class="gtw-tile gtw-toggle"><div><b>Free play</b></div><span>' + freeLine() + '</span></div>') +
      tile('Inbox', unread || '0', 'GT7Bridge.togglePop(\'inbox\')', unread ? 'hot' : '') + tile('Garage', carCount + (carCount === 1 ? ' car' : ' cars'), 'GT7Bridge.togglePop(\'garage\')') +
      (integrale ? tile('Reputation', P ? P.rep() : '–', 'GT7Bridge.togglePop(\'rep\')', P && P.waiting() ? 'dot' : '') : '') +
      '<button class="gtw-tile gtw-cups" onclick="GT7Bridge.togglePop(\'perf\')" title="Your record in this career"><b><i style="--c:#d4af37"></i>' + cp.gold + ' <i style="--c:#b8bcc4"></i>' + cp.silver + ' <i style="--c:#c27c3e"></i>' + cp.bronze + '</b><span>Performance</span></button>' +
      (integrale ? tile('Funds', esc(C.funds().toLocaleString('en-US')) + ' Cr', 'GT7Bridge.togglePop(\'funds\')') : '') +
      goButton(p) + '</div>' + panelHtml(p);
  }
  // The Go Race button: always "Go Race!" (the category is the colour and the toggle beside it). Its hover text names what it starts, and notes a grid still waiting for its scan.
  function goButton(p){
    var C = root.GT7Career, c = p && C.cat(p.eff), scan = !!(C && C.active() && C.needsCars()),
      tip = (c ? 'Starts the next ' + c.event.toLowerCase() : '') + (scan ? (c ? '. ' : '') + 'This series has no scanned grid yet' : '');
    return '<button class="btn gtw-go" onclick="GT7Bridge.goRace()"' + (tip ? ' title="' + esc(tip) + '"' : '') + '>Go Race!</button>';
  }
  function panelHtml(p){
    var C = root.GT7Career, k = state.pop, h = '';
    if(isCategory(k) && p) h = catPanelHtml(k, true);
    else if(k === 'garage') h = C.garageHtml();
    else if(k === 'rep' && p && root.GT7Paddock) h = root.GT7Paddock.repHtml();
    else if(k === 'perf') h = perfHtml();
    else if(k === 'funds' && p) h = '<div class="card gtw-card">' + C.fundsHtml() + '</div>';
    return h;
  }
  // The coloured box of the season on screen (not the plan): the category switch, with whatever else the tab keeps in it (the Races tab adds its pickers and sim buttons).
  // Free play has no categories: Races shows its preset picker there, every other tab nothing. The one switch is mounted on Home, Races and Standings.
  function seasonView(){ var C = root.GT7Career, p = C && season() && C.integrale() ? C.plan() : null; return p && Object.assign({}, p, { eff: p.f.side, target: p.f.cur }); }
  // summary: the surface does not already show a completed season's result (Races does, in its header).
  function boxHtml(v, cat, actions, summary, noStart){
    return '<div class="gtw-racebox" style="--track:' + trackColor(v) + '"><div class="gtw-cat">' + cat + '</div>' + (actions ? '<div class="gtw-actions">' + actions + '</div>' : '') + '</div>' +
      (v && isCategory(state.pop) ? catPanelHtml(state.pop, summary, noStart) : '');
  }
  // The Standings box: the switch and a finished season's summary only. Applying and team offers live on Home; a finished season gets one button there.
  function catBoxHtml(){
    var v = seasonView(), C = root.GT7Career, c = v && C.completed(), lab;
    if(!v) return '';
    lab = c ? (root.GT7Career.catOfKind(c.kind) || root.GT7Career.cat('league')).next : '';
    return boxHtml(v, catHtml(v, true), (c ? '<button class="btn" onclick="GT7Bridge.startNext()">' + lab + '</button>' : '') + goButton(C.plan()), true, true);
  }
  // Races page header: that box plus the race-length and per-circuit pickers and the skip-ahead buttons. "Make final" belongs to free play only, where
  // Historic is entered from here too.
  function racesBarHtml(shown, codes){
    var C = root.GT7Career, s = season(); if(!C || !s) return '';
    var p = C.integrale() ? C.plan() : null, done = 0, h = '';
    for(var r = 0; r < s.calendar.length; r++) if(U.roundDone(s, r)) done++;
    var se = shown && C.seriesByCode(shown), v = seasonView();
    h += boxHtml(v, v ? catHtml(v, true) : '<div><b>Free play</b></div><span>' + freeLine() + '</span>', (se ? C.optsHtml(se) : '') + simulateBtns() +
      (p ? '' : ' <button class="btn-ghost" onclick="GT7Bridge.openSeriesDialog()">Start another series</button>') +
      (!p && nextRound(s) >= 0 && W().planned() > done + 1 ? ' <button class="btn-ghost" onclick="GT7Bridge.makeFinal()">Make the next race the final one</button>' : ''), true);
    h += '<div class="pill-row">' + codes.map(function(c){
      var se = C.seriesByCode(c); return '<button class="pill' + (c === shown ? ' active' : '') + '" onclick="GT7Bridge.pickRaceSeries(\'' + esc(c) + '\')">' + esc(se ? se.short || se.name : c) + '</button>';
    }).join('') + '</div>';
    return h;
  }
  // ── Free-play presets ────────────────────────────────────────────────────
  // Free play has no categories. A new free-play season (or its Races box) offers a starting point: any Historic grid as a preset, or No preset
  // (blank; the scan fills the field). A preset only pre-fills roster, names, countries, calendar and race-length options; it starts no mode, gate or
  // invitation, and every grid is available. The player takes the seat they choose (the grid's last by default). Free play has no money: no purses, bank or funds.
  // The seat list of a grid ("Your seat"): #number, driver, team, car, one option per row, pre the row shown first (the last seat by default). One component
  // for the Historic panel and the free-play preset picker; the player takes the chosen seat's driver, team, car and number.
  function seatLabel(x){ return '#' + x.no + ' ' + x.name + ' \u00b7 ' + (x.team ? x.team + ' \u00b7 ' : '') + x.car; }
  function seatSelectHtml(c, selId, pre, locked){
    var at = pre == null || pre < 0 || pre >= c.grid.length ? c.grid.length - 1 : pre;
    return '<label>Your seat <select id="' + selId + '" style="max-width:100%"' + (locked ? ' disabled' : '') + '>' + c.grid.map(function(x, i){
      return '<option value="' + i + '"' + (i === at ? ' selected' : '') + '>' + esc(seatLabel(x)) + '</option>'; }).join('') + '</select></label>';
  }
  // The series dialog is as wide as its longest seat label (measured over every grid a preset can pick), up to the window; the selects never exceed it.
  function seatWidthCh(){
    return Math.max.apply(null, [0].concat(root.GT7Career.histGrids().map(function(g){ return Math.max.apply(null, g.grid.map(function(x){ return seatLabel(x).length; })); })));
  }
  // The one series starter, opened from Home, the Races tab, the Completed box and a new free-play career: a preset, your seat in it and the
  // number of races. It opens on the series just raced (its preset, seat and length), or No preset and six races for a first series.
  function seriesFormHtml(){
    var C = root.GT7Career, now = C.freeNow(A().curSeason), id = C.presetOf(A().curSeason) || '', c = id && root.GT7License.champ(id),
      n = id ? C.presetRaces(id) : now ? C.seriesRounds(now.code).length : 0;
    return '<div class="gtw-dim" style="margin-bottom:12px">Pick a Historic grid to pre-fill the roster, names, countries, calendar and race lengths, or start blank and let the scan fill the field. Nothing is gated or invited.</div>' +
      '<div class="gtw-row"><label>Preset <select id="gtw-sr" style="max-width:100%" onchange="GT7Bridge.fillSeats(\'gtw-sr\')"><option value="">No preset</option>' + C.histGrids().filter(function(g){ return C.histUnlocked(g.id); }).map(function(g){
        return '<option value="' + g.id + '"' + (g.id === id ? ' selected' : '') + '>' + esc(g.name) + '</option>'; }).join('') + savedOptionsHtml() + '</select></label> ' +
      '<span id="gtw-sr-seatbox">' + (c ? seatSelectHtml(c, 'gtw-sr-seat', C.presetSeat(A().curSeason)) : '') + '</span> ' +
      '<span id="gtw-sr-racebox">' + racesFieldHtml(id, n || 6) + '</span>' +
      '<span id="gtw-sr-samebox">' + (id ? '' : sameDriversHtml(now)) + '</span></div>' +
      '<div class="gtw-actions"><button class="btn" onclick="GT7Bridge.startSeriesFrom()">Start</button> <button class="btn-ghost" onclick="GT7Bridge.closeSeries()">Cancel</button></div>' +
      '<div id="gtw-sr-presets">' + presetToolsHtml() + '</div>';
  }
  // ── Saved presets ────────────────────────────────────────────────────────
  // The player's own presets (presets.js): a roster, and optionally the circuits, kept on this machine and shared by every career. A saved preset is
  // chosen in the same list as the Historic grids (its value is "p:" and its id); it fills the roster like a grid does, with no seat and no gates.
  var SAVED = 'p:';
  function savedList(){ return root.GT7Presets ? root.GT7Presets.list() : []; }
  function savedOptionsHtml(){
    var l = savedList();
    return l.length ? '<optgroup label="Your saved presets">' + l.map(function(p){
      return '<option value="' + SAVED + esc(p.id) + '">' + esc(p.name) + ' (' + p.drivers.length + ' drivers' + (p.circuits ? ', ' + p.circuits.length + ' circuits' : '') + ')</option>'; }).join('') + '</optgroup>' : '';
  }
  function presetToolsHtml(){
    var s = season(), can = s && s.drivers.length > 0, sel = ($('gtw-sr') || {}).value || '', held = sel.indexOf(SAVED) === 0;
    return '<div class="gtw-dim" style="margin:14px 0 6px">Presets work in every career. Export presets saves them to a file you can keep or share.</div><div class="gtw-actions">' +
      (can ? '<button class="btn-ghost" onclick="GT7Bridge.savePreset()" title="Keep this season\'s drivers as a preset">Save this roster as a preset</button> ' : '') +
      (held ? '<button class="btn-ghost" onclick="GT7Bridge.deletePreset()">Delete this preset</button> ' : '') +
      (savedList().length ? '<button class="btn-ghost" onclick="GT7Bridge.exportPresets()">Export presets</button> ' : '') +
      '<button class="btn-ghost" onclick="GT7Bridge.importPresets()">Import presets</button></div>';
  }
  function savedOf(v){ return v && v.indexOf(SAVED) === 0 && root.GT7Presets ? root.GT7Presets.get(v.slice(SAVED.length)) : null; }
  // A saved preset is a blank series that arrives with its drivers (and its circuits, when it kept them). Its drivers differ from the season's, so with a
  // season already under way it is a new season unless "Same drivers" is ticked; the roster is applied to whichever season the series lands in.
  function startFromSaved(p, races, same){
    var C = root.GT7Career, s = season(), has = !!(C && C.free() && C.freeSeries(A().curSeason).length), n;
    if(!C || !C.free() || !s) return false;
    if(has && same === false){ if(!newSeason(true)) return false; }
    n = p.circuits ? p.circuits.length : races;
    if(!beginSeries('', null, n)) return false;
    s = season();
    var me = C.player().name, rows = p.drivers.map(function(d){ return { name: d.name, nat: d.nat || '', car: '', team: d.team || d.name }; });
    if(me) rows.push({ name: me, nat: C.player().nat || '', car: '', team: me });   // the player is on the grid like any driver; "keep" leaves a roster they already sit in as it is
    if(applyRoster(rows, null, true) === false) return false;
    if(p.circuits){
      var cal = s.calendar, first = cal.length - p.circuits.length;
      p.circuits.forEach(function(c, i){ var r = cal[first + i]; if(!r) return; r.track = c.track; delete r.auto; delete r.laps; delete r.minutes; if(c.laps) r.laps = c.laps; else if(c.minutes) r.minutes = c.minutes; });
      persist(); render(); refreshApp();
    }
    return true;
  }
  // Keep the roster on screen as a preset: its drivers with team and country, and the circuits too when the player says so.
  function savePreset(){
    var s = season(), C = root.GT7Career, P = root.GT7Presets; if(!s || !P || !s.drivers.length) return;
    var name = root.prompt('Name this preset', ((C.freeNow(A().curSeason) || {}).name || A().curSeason) + '');
    if(name == null || !String(name).trim()) return;
    var withCircuits = s.calendar.some(function(r){ return r.track; }) && root.confirm('Keep the circuits and race lengths too?\n\nOK: drivers and circuits. Cancel: drivers only.');
    var me = C.player().name;
    var drivers = s.drivers.filter(function(d){ return Core.driverKey(d.name) !== Core.driverKey(me); }).map(function(d){ return { name: d.name, team: d.team === d.name ? '' : d.team, nat: C.natOf(d.name) }; });
    var circuits = withCircuits ? s.calendar.filter(function(r){ return r.track; }).map(function(r){ return { track: r.track, laps: r.laps, minutes: r.minutes }; }) : null;
    var p = P.save(name, drivers, circuits);
    if(!p){ root.showToast('A preset needs a name and at least one other driver', 'var(--amber)'); return; }
    root.showToast('Saved "' + p.name + '" on this computer');
    openSeriesDialog();
  }
  function deletePreset(){
    var p = savedOf(($('gtw-sr') || {}).value); if(!p) return;
    if(!root.confirm('Delete the preset "' + p.name + '"? This cannot be undone.')) return;
    root.GT7Presets.remove(p.id); openSeriesDialog();
  }
  function exportPresets(){
    var a = root.document.createElement('a');
    a.href = root.URL.createObjectURL(new root.Blob([root.GT7Presets.exportFile()], { type: 'application/json' }));
    a.download = 'gt_tracker_presets.json'; a.click(); root.URL.revokeObjectURL(a.href);
  }
  function importPresets(){
    var inp = root.document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = function(){
      var f = inp.files && inp.files[0], rd; if(!f) return;
      rd = new root.FileReader();
      rd.onload = function(){
        try{
          var r = root.GT7Presets.merge(root.GT7Presets.parseFile(String(rd.result)), function(nm){ return root.confirm('You already have a preset called "' + nm + '". Replace it with the one in the file?'); });
          root.showToast(r.added + ' added, ' + r.replaced + ' replaced'); openSeriesDialog();
        }catch(e){ root.alert(e.message); }
      };
      rd.readAsText(f);
    };
    inp.click();
  }
  function refreshPresetBox(){ var b = $('gtw-sr-presets'); if(b) b.innerHTML = presetToolsHtml(); }
  // A preset runs its own race count, so it is only printed; a blank series takes a number. A blank series after another one asks whether the drivers stay.
  function racesFieldHtml(id, n){
    return id ? '<span class="gtw-dim">' + n + ' races</span>' : '<label>Races <input id="gtw-sr-n" type="number" min="1" max="' + MAX_SERIES + '" style="width:56px" value="' + n + '"></label>';
  }
  function sameDriversHtml(now){
    return now ? ' <label title="Keep the drivers on the leaderboard for this series, or start a new season for different ones"><input id="gtw-sr-same" type="checkbox" checked> Same drivers</label>' : '';
  }
  // Picking a preset shows its seat list (the last seat first) and its own race count, which is fixed; No preset shows no seats and an editable six.
  function fillSeats(selId){
    var id = ($(selId) || {}).value, mine = savedOf(id), c = !mine && id && root.GT7License.champ(id), box = $(selId + '-seatbox'), n = $(selId + '-n'); if(!box) return;
    var C = root.GT7Career, now = C.freeNow(A().curSeason), rb = $(selId + '-racebox'), sb = $(selId + '-samebox');
    box.innerHTML = c ? seatSelectHtml(c, selId + '-seat', id === C.presetOf(A().curSeason) ? C.presetSeat(A().curSeason) : null) : '';
    if(rb) rb.innerHTML = mine && mine.circuits ? '<span class="gtw-dim">' + mine.circuits.length + ' races</span>' : racesFieldHtml(c ? id : '', c ? C.presetRaces(id) : 6);
    if(sb) sb.innerHTML = c ? '' : sameDriversHtml(now);
    refreshPresetBox();
  }
  // The eligible cars of a series, for the pop-up and the Home box. mine: car names in the player's garage; db: name -> car row. Three parts, each only when it has something:
  // your cars that fit (Use this car), your cars that are the right car but over the PP limit (Use this car, with how far over: the player makes it fit, nothing is checked),
  // and, when the whole list is short enough to read, every car the series takes. A series' PP and rule decide; a series with no rule and no list says nothing.
  var LIST_CAP = 60;
  function fitListHtml(se, mine, db, opt){
    var F = root.GT7Fit; opt = opt || {};
    if(!F || !se || !(se.rule && se.rule.length)) return '';
    var all = Object.keys(db).map(function(n){ return db[n]; }), o = F.options(all, se, mine), own = o.all.filter(function(e){ return e.own; }),
      mineFit = own.filter(function(e){ return !e.over; }), mineTune = own.filter(function(e){ return e.over; }), rest = o.all.filter(function(e){ return !e.own; }),
      name = function(c){ return esc(c.make ? c.make + ' ' + c.name : c.name); }, pp = function(c){ return c.pp ? ' <span class="gtw-dim" style="font-weight:400">PP ' + Math.round(c.pp) + '</span>' : ''; },
      btn = function(c){ if(opt.locked) return ''; return ' <button class="btn-ghost" style="padding:0 8px;font-size:11px" onclick="GT7Bridge.useCar(\'' + String(c.name).replace(/[\\']/g, '\\$&') + '\')">Use this car</button>'; },
      buy = function(c, i){ if(opt.locked || opt.lend || !c.price) return ''; return ' <input class="gtw-price" id="gtw-buy-' + i + '" type="number" min="0" value="' + Math.round(c.price) + '" aria-label="Price in credits"> <button class="btn-ghost" style="padding:0 8px;font-size:11px" title="Adds the car to your garage and takes the price from your funds. Type a different price for a UCD or Legend-dealer purchase." onclick="GT7Bridge.buyCar(\'' + String(c.name).replace(/[\\']/g, '\\$&') + '\', ' + i + ')">Buy</button>'; },
      head = function(t){ return '<div class="gtw-dim" style="margin:8px 0 4px">' + t + '</div>'; }, h = '',
      lend = !!opt.lend;   // a licence lends its car: any eligible car is a pick, not only one you own
    if(mineFit.length) h += head('Cars in your garage that fit') + '<ul style="margin:0 0 4px;padding-left:20px;line-height:1.7;color:var(--accent2);font-weight:600">' +
      mineFit.map(function(e, i){ return '<li>' + name(e.car) + pp(e.car) + btn(e.car) + buy(e.car, 'f' + i) + '</li>'; }).join('') + '</ul>';
    if(mineTune.length) h += head('The right car, but over the PP limit: you would need to detune it') + '<ul style="margin:0 0 4px;padding-left:20px;line-height:1.7">' +
      mineTune.map(function(e, i){ return '<li>' + name(e.car) + pp(e.car) + ' <span class="gtw-dim">' + e.over + ' PP over</span>' + btn(e.car) + buy(e.car, 't' + i) + '</li>'; }).join('') + '</ul>';
    if(!mineFit.length && !mineTune.length && (opt.garage !== false) && mine.length) h += head('None of your garage cars fit this series');
    if(o.unknown.length && own.length === 0 && mine.length) { /* unknown cars are judged by nothing the data holds: left unsaid */ }
    if(opt.full !== false && rest.length){
      h += rest.length <= LIST_CAP ? head('Eligible cars (' + rest.length + (own.length ? ' more' : '') + ')') + '<div style="max-height:200px;overflow:auto"><ul style="margin:0 0 4px;padding-left:20px;line-height:1.6">' +
        rest.sort(function(a, b){ return a.over - b.over || a.car.pp - b.car.pp; }).map(function(e, i){ return '<li>' + name(e.car) + pp(e.car) + (e.over ? ' <span class="gtw-dim">' + e.over + ' PP over</span>' : '') + (lend ? btn(e.car) : buy(e.car, i)) + '</li>'; }).join('') + '</ul></div>'
        : head(rest.length + ' cars fit this series: too many to list');
    if(lend && rest.length > LIST_CAP) h += head('Pick one') + '<select onchange="if(this.value) GT7Bridge.useCar(this.value)"><option value="">Choose a car</option>' + rest.map(function(e){ return '<option value="' + esc(e.car.name) + '">' + esc((e.car.make ? e.car.make + ' ' : '') + e.car.name) + '</option>'; }).join('') + '</select>';
    }
    return h;
  }
  // "Use this car" in the rules pop-up: line the player up in one of their garage cars for the series, and say so.
  function useCar(car){
    var C = root.GT7Career, l = C && C.league();
    if(l && l.license){
      if(C.licenseCarLocked()){ root.showToast('The car is locked in for this license once a race is recorded', 'var(--amber)'); return; }
      if(!C.loanLicenseCar(car)){ root.showToast('That car could not be lent', 'var(--amber)'); return; }
      closeRules(); persist(); render(); refreshApp();
      root.showToast(car + ' is your car for ' + ((C.curSeries() || {}).name || 'this license') + '. It is yours until this license ends');
      return;
    }
    if(!C || !C.useCar(car)){ root.showToast('That car is not in your garage', 'var(--amber)'); return; }
    closeRules(); persist(); render(); refreshApp();
    root.showToast(car + ' is your car for this series. Scan the grid to confirm it in the game');
  }
  // "Buy" in the rules pop-up: the car joins the garage at the price typed beside it (the list price until changed), which leaves the funds, and is lined up for the series.
  function buyCar(car, i){
    var C = root.GT7Career, el = $('gtw-buy-' + i), price = el && el.value !== '' ? +el.value : null;
    if(!C || !(price == null || price >= 0)){ root.showToast('Enter the price you paid', 'var(--amber)'); return; }
    if(!C.buyCar(car, price)){ root.showToast('That car could not be bought', 'var(--amber)'); return; }
    closeRules(); persist(); render(); refreshApp();
    root.showToast(car + ' is bought and is your car for this series. Scan the grid to confirm it in the game');
  }
  // A series' full rules in a dialog: restriction, PP, tires, the note, any longer rule text and the eligible cars (with their PP), listed cleanly.
  function closeRules(){ closeDialog('gtw-rules'); }
  // A Historic grid's classes with a benchmark PP each, and the cars in each: a suggestion for setting the game up, nothing is checked against it.
  function benchmarksHtml(se){
    if(!se || !se.classes) return '';
    return '<div class="gtw-dim" style="margin:8px 0 4px">Benchmark PP</div><ul style="margin:0 0 4px;padding-left:20px;line-height:1.6">' + se.classes.map(function(k){
      return '<li>' + (se.classes.length > 1 ? '<b>' + esc(k.name) + '</b> ' : '') + k.pp + ' PP</li>'; }).join('') + '</ul>' +   // a single class is the grid itself, already the pop-up's title; the cars are in the eligible list below
      '<div class="gtw-dim" style="margin:0 0 8px">A starting point, not a rule. Your own balance of performance will not strictly follow it, and the app does not enforce it.</div>';
  }
  // A series' car setup (gears, aero, ECU, ballast...) as the game's screens list it: one small block, in the game's order, only the fields the series sets.
  function setupHtml(se){
    var s = se && se.setup; if(!s) return '';
    var rows = [], row = function(k, v){ rows.push('<tr><td class="gtw-dim" style="padding:1px 14px 1px 0">' + esc(k) + '</td><td>' + esc(v) + '</td></tr>'); };
    var pair = function(a, unit){ return a[0] + (unit || '') + ' front / ' + a[1] + (unit || '') + ' rear'; };
    if(s.bodyHeight) row('Body height', pair(s.bodyHeight));
    if(s.antiRollBar) row('Anti-roll bar', pair(s.antiRollBar));
    if(s.naturalFrequency) row('Natural frequency', pair(s.naturalFrequency));
    if(s.aero) row('Aero', pair(s.aero));
    if(s.topSpeed) row('Top speed', typeof s.topSpeed === 'number' ? s.topSpeed + ' km/h' : s.topSpeed);
    if(s.gearsDefault) row('Gears', 'Default');
    if(s.ecu != null) row('ECU', s.ecu + '%');
    if(s.ballast != null) row('Ballast', s.ballast + ' kg');
    if(s.ballastPos != null) row('Ballast Pos.', s.ballastPos);
    if(s.pr != null) row('Power Restrictor', s.pr + '%');
    if(s.weightReduction) row('Weight reduction', s.weightReduction);
    if(s.antiLag) row('Anti-Lag', s.antiLag);
    return '<div class="gtw-dim" style="margin:8px 0 4px">Car setup</div><table style="border-collapse:collapse;font-size:13px;margin:0 0 4px">' + rows.join('') + '</table>' +
      (s.gears ? '<table style="border-collapse:collapse;font-size:13px;margin:6px 0 8px"><tr class="gtw-dim"><td style="padding:1px 14px 1px 0">Gear</td><td style="padding:1px 14px 1px 0">Ratio</td><td>Speed</td></tr>' +
        s.gears.map(function(g, i){ return '<tr><td style="padding:1px 14px 1px 0">' + (i + 1) + '</td><td style="padding:1px 14px 1px 0">' + g[0].toFixed(3) + '</td><td>' + g[1] + '</td></tr>'; }).join('') +
        (s['final'] != null ? '<tr><td style="padding:1px 14px 1px 0">Final</td><td>' + s['final'].toFixed(3) + '</td><td></td></tr>' : '') + '</table>' : '');
  }
  function showRules(code){
    var C = root.GT7Career, se = C && C.seriesByCode(code); if(!se) return;
    var db = {}; ((root.GT7Data && root.GT7Data.cars) || []).forEach(function(c){ db[c.name] = c; });
    var facts = [se.restriction].concat(C.factsOf(se)).filter(Boolean).map(esc).join(' \u00b7 ');
    var mine = []; try{ mine = C.garageCars(C.player().name) || []; }catch(e){ console.error('[rules] garage read failed', e); }
    openDialog('gtw-rules', 'max-width:760px;width:94%;padding:22px;max-height:84vh;overflow:auto', '<div class="card-title">' + esc(se.name) + '</div>' +
      '<div class="gtw-dim" style="margin-bottom:10px">' + facts + '</div>' +
      (se.detail ? '<p style="margin:0 0 10px;line-height:1.5">' + esc(se.detail) + '</p>' : '') + setupHtml(se) + benchmarksHtml(se) +
      fitListHtml(se, mine, db, { lend: !!(C.league() && C.league().license && !C.licenseCarLocked() && C.league().series[0].code === se.code), locked: !!(C.league() && C.league().license && C.licenseCarLocked() && C.league().series[0].code === se.code) }) +
      '<div class="gtw-actions"><button class="btn-ghost" onclick="GT7Bridge.closeRules()">Close</button></div>', true);
  }
  function closeSeries(){ closeDialog('gtw-series'); }
  function openSeriesDialog(){
    closeSeries(); if(!root.GT7Data || !root.GT7Career || !season()) return;
    openDialog('gtw-series', 'width:min(96vw,calc(' + seatWidthCh() + 'ch + 96px));padding:22px;box-sizing:border-box', '<div class="card-title">Start a series</div>' + seriesFormHtml());
  }
  function startSeriesFrom(){
    var el = $('gtw-sr-seat'), same = $('gtw-sr-same'), mine = savedOf(($('gtw-sr') || {}).value);
    if(mine) return startFromSaved(mine, parseInt(($('gtw-sr-n') || {}).value, 10), same ? same.checked : true);
    return startSeries(($('gtw-sr') || {}).value, el && el.value !== '' ? +el.value : null, parseInt(($('gtw-sr-n') || {}).value, 10), same ? same.checked : true);
  }
  // Home, free play, no series yet: the same choice behind one button.
  function seriesCardHtml(){
    return '<div class="card gtw-card"><div class="card-title">How do you want to start?</div><div class="gtw-dim">Start a series from a Historic grid, or blank and let the scan fill the field.</div>' +
      '<div class="gtw-actions"><button class="btn" onclick="GT7Bridge.openSeriesDialog()">Start a series</button></div></div>';
  }
  // The one way on in free play. What the player picks decides what it is (the same drivers carry on; different ones are a new season of the career):
  //   the same preset, same seat or another      -> a new series of this season (another seat: the player moves into it, see swapSeat)
  //   a different preset                         -> a new season, since the drivers differ
  //   no preset, Same drivers ticked or no season yet -> a new series of this season
  //   no preset, Same drivers unticked           -> a new season
  // A new season starts empty and takes this series' preset or the scan. seat: the grid row the player takes (default the last).
  function startSeries(id, seat, races, same){
    var C = root.GT7Career, s = season(), cur = C && C.free() ? C.presetOf(A().curSeason) : null, has = !!(C && C.free() && C.freeSeries(A().curSeason).length);
    if(!C || !C.free() || !s) return false;
    if(has && (id ? id !== cur : same === false)){ if(!newSeason(true)) return false; s = season(); }   // different drivers: a season of its own
    return beginSeries(id, seat, races);
  }
  // Begin a series in the season on screen: its rounds join the calendar tagged with its code, and a preset's grid takes the roster (seated by seatRoster).
  function beginSeries(id, seat, races){
    var C = root.GT7Career, Lc = root.GT7License, s = season(), me = C && C.player().name, c = id ? Lc.champ(id) : null, rec, rows;
    if(id && (!c || !C.histUnlocked(id))) return false;
    if(id && !me){ root.showToast('Enter your driver name in Settings first', 'var(--amber)'); return false; }
    races = id ? C.presetRaces(id) : Math.max(1, Math.min(MAX_SERIES, races || 6));   // a preset runs its own count
    if(id && (seat == null || seat < 0 || seat >= c.grid.length)) seat = c.grid.length - 1;
    var prior = id && C.presetOf(A().curSeason) === id ? C.presetSeat(A().curSeason) : null;   // the seat the player holds now, when this preset is already the season's grid
    rec = C.addFreeSeries(id, seat, races);
    rows = C.freeRows(rec);
    if(id) rows.forEach(function(r){ r.round = s.calendar.length + 1; s.calendar.push(r); });
    else for(var i = 0; i < races; i++) appendRound(s, '', rec.code);
    s.drivers.forEach(function(d){ while(d.scores.length < s.calendar.length) d.scores.push(0); });
    A().model.setOver(A().curSeason, false);
    A().model.setPlanned(A().curSeason, s.calendar.length);
    if(id){
      if(prior != null && s.drivers.length){ if(prior !== seat){ persist(); swapSeat(c, prior, seat); s = season(); } }   // the same grid: only the player's seat changes (the new rounds are stored first: the swap reloads the screens from the stored career)
      else if(applyRoster(gridRows(id, Lc.buildField(id, me, '', A().model.rootOf(A().curSeason) + '|preset', '', seat)), null, true) === false) return false;
    }
    C.raceNext(rec.code);   // the series just started is the one raced next, whatever an earlier series still has to run
    closeSeries(); state.proposal = null; clearStaged();
    ensureHeadroom(); persist(); root.setRaceView(null); root.showPage('career'); render(); refreshApp();
    root.showToast(C.seriesByCode(rec.code).name + (c ? ': ' + c.name + '. Scan the grid in game to add cars.' : ' started.'));
    return true;
  }
  // The player moves to another seat of the grid they are already in: the seat they leave gets its own driver back and keeps the points and finishes the
  // player scored there; the seat they take keeps its history and becomes the player's. One row each, nobody scores twice.
  function swapSeat(c, from, to){
    var left = c.grid[from] && (c.grid[from].first && c.grid[from].last ? c.grid[from].first + ' ' + c.grid[from].last : c.grid[from].name);
    if(!left || !A().model.swapSeat(A().curSeason, to, left)) return false;
    root.loadSeasons(); A().resetCaches && A().resetCaches(); root.autoDetectPlayer();
    return true;
  }
  // A new free-play season in the same career: its own roster (the scan or a preset fills it), calendar and standings. The earlier seasons stay in the season list.
  function newSeason(quiet){
    var C = root.GT7Career; if(!C || !C.free() || !season()) return false;
    var base = A().model.rootOf(A().curSeason), n = 2, name;
    do { name = base + ' ' + n++; } while(A().DATA.seasons[name]);
    if(!startSeason(name, function(nm){ A().model.addSeason(nm, A().curSeason, { kind: 'league', template_id: null, points_table: A().POINTS }); })) return false;
    state.proposal = null; clearStaged();
    if(quiet === true) return true;
    root.setRaceView(null); root.showPage('career'); render(); refreshApp();
    openSeriesDialog();
    return true;
  }
  // ── Categories (League, License, Historic): one lifecycle, one handler, every surface ─────────────────────────────
  // C.categories() holds the per-category data. Clicking a category selects it where you are (never changes the tab):
  //   running  -> it becomes the pick (calendar mode: only in view) and its season is on screen (Home also previews the next race);
  //   done     -> its last finished season is on screen, and its box shows the result with the way on;
  //   none     -> its start box opens.
  // state.pop holds the selected category's id; Home, Standings and Races render its box through catPanelHtml.
  function isCategory(id){ return !!(root.GT7Career && root.GT7Career.cat(id)); }
  function pick(id){
    var C = root.GT7Career, c = C && C.categories().filter(function(x){ return x.id === id; })[0]; if(!c) return;
    if(c.state === 'running'){   // calendar mode only views it: the schedule alone moves the next race
      if(C.plan().calendar){ if(c.season && c.season !== A().curSeason) root.changeSeason(c.season); } else { C.setPick(id); activate(); }
      state.pop = 'preview';
    }
    else { if(c.season && c.season !== A().curSeason) root.changeSeason(c.season); state.pop = id; state.licTier = ''; }
    render(); refreshApp();
  }
  // A completed season's result and final table, for any category.
  // The final-ranking box stays until the player closes it; closing is remembered for that season and never touches the result itself.
  function closeSummary(name){ P.ui.set('closed_summary|' + name, true); render(); refreshApp(); }
  function doneSummaryHtml(name){
    var C = root.GT7Career, c = C.completed(name); if(!c || P.ui.get('closed_summary|' + name, false)) return '';
    return '<div class="card gtw-card"><div class="card-title">' + esc(c.title) + ' \u00b7 Completed <button class="btn-ghost" style="float:right" onclick="GT7Bridge.closeSummary(\'' + esc(String(name).replace(/[\\']/g, '')) + '\')">Close</button></div><div class="gtw-dim">' + (c.place ? 'P' + c.place : '\u2013') + ' \u00b7 ' + c.pts + ' pts' + (c.purse == null ? '' : ' \u00b7 ' + esc(U.money(c.purse)) + ' purse') + '</div>' +
      '<table class="gtw-table"><thead><tr><th>Pos</th><th>Driver</th><th>Pts</th></tr></thead><tbody>' + c.table.map(function(t){
        return '<tr' + (c.mine && t.pos === c.mine.pos && t.name === c.mine.name ? ' style="font-weight:700"' : '') + '><td>' + t.pos + '</td><td>' + esc(t.name) + '</td><td>' + t.pts + '</td></tr>'; }).join('') + '</tbody></table></div>';
  }
  // The category's start box (what to do next once it is not running); the per-category part of a category box.
  function licenseStartHtml(){
    var C = root.GT7Career, h = '';
    state.licOptions = [];
    C.openLicenses().filter(function(t){ return !state.licTier || t.id === state.licTier; }).forEach(function(t){
      var opts = licenseOptions(t.id);
      h += '<div class="card gtw-card"><div class="card-title">Apply for ' + esc(t.name) + '</div><div class="gtw-dim">A full 20-car grid with set cars; finish in the top ' + t.passTop + ' of the final standings to earn it.' +
        (opts.length > 1 ? ' Choose where to race; you can only enter one.' : '') + '</div><div class="gtw-row">' +
        opts.map(function(o){ state.licOptions.push({ tier: t.id, o: o }); return '<button class="btn" onclick="GT7Bridge.enterLicense(\'' + t.id + '\', ' + (state.licOptions.length - 1) + ')">' + esc(o.label) + '</button>'; }).join('') + '</div></div>';
    });
    return h;
  }
  function leagueStartHtml(){ var g = gateHtml(); return g ? '<div class="card gtw-card"><div class="card-title">Pick your next league</div>' + g + '</div>' : ''; }
  var STARTS = { league: leagueStartHtml, license: licenseStartHtml, historic: historicHtml };
  function catPanelHtml(id, summary, noStart){
    var C = root.GT7Career, c = C.categories().filter(function(x){ return x.id === id; })[0];
    if(!c || c.state === 'running') return '';
    return (noStart ? '' : STARTS[id]()) + (c.state === 'done' && summary ? doneSummaryHtml(c.season) : '');   // what to enter next sits above the finished season's table
  }
  function startNext(){
    var C = root.GT7Career, c = C && C.completed(); if(!c) return;
    if(C.free()){ openSeriesDialog(); return; }
    var cat = C.categories().filter(function(x){ return x.kind === c.kind; })[0];
    if(cat){ pick(cat.id); root.showPage('career'); }   // the start boxes live on Home
  }
  // A pill shows that series; when no race of the current series has run yet it also offers to make that series the one raced next.
  function pickRaceSeries(code){
    var C = root.GT7Career, se = C && C.seriesByCode(code);
    if(C && se && C.canSwitchTo(code) && C.chooseSeries(code)){ root.renderRaces(); return; }
    root.setRaceView(code);
  }
  function goRaceHtml(){
    var C = root.GT7Career; if(!season() || !C) return '';
    return bannerHtml();   // the next-league line lives once, in the "Pick your next league" card (leagueStartHtml); the banner no longer repeats it
  }
  // Home: what the next league needs
  function gateHtml(){
    var C = root.GT7Career, h = '', gate = C.nextLeagueGate();
    if(gate && gate.finished){
      var btn = function(n, label){ return '<button class="btn" onclick="GT7Bridge.nextLeague(\'' + esc(n) + '\')">' + label + '</button>'; };
      if(!gate.promoted) h += '<div class="gtw-row"><span>' + esc(gate.league) + ' League is closed and you missed promotion.</span> ' + btn(gate.league, 'Run ' + esc(gate.league) + ' League again') + '</div>';
      else {
        (gate.options || []).forEach(function(o){
          if(o.missing.length) h += '<div class="gtw-dim"><b>' + esc(o.name) + '</b> is waiting: it needs ' + o.missing.map(function(m){ return tierChip(m, m); }).join(' and ') + '.</div>';
          else h += '<div class="gtw-row"><span>' + ((gate.options || []).length > 1 ? 'Open to you: ' : 'Promoted to ') + '<b>' + esc(o.name) + '</b>.</span> ' + btn(o.name, 'Start ' + esc(o.name)) + '</div>';
        });
        if(gate.loop) h += '<div class="gtw-row"><span>' + esc(gate.league) + ' can be raced again.</span> ' + btn(gate.league, 'Run ' + esc(gate.league) + ' again') + '</div>';
        (gate.also || []).forEach(function(o){
          if(o.missing.length) h += '<div class="gtw-dim"><b>' + esc(o.name) + '</b> is waiting: it needs ' + o.missing.map(function(m){ return tierChip(m, m); }).join(' and ') + '.</div>';
          else h += '<div class="gtw-row"><span>Also open: <b>' + esc(o.name) + '</b>.</span> ' + btn(o.name, 'Start ' + esc(o.name)) + '</div>';
        });
        if(!(gate.options || []).length && !gate.loop) h += '<div class="gtw-dim">You have finished the last league.</div>';
      }
    }
    return h;
  }
  function enterLicense(tierId, i){
    var C = root.GT7Career, Lc = root.GT7License, o = ((state.licOptions || [])[i] || {}).o; if(!C || !C.integrale() || !o) return;
    var me = C.player().name; if(!me){ root.showToast('Enter your driver name in Settings first', 'var(--amber)'); return; }
    var parts = o.value.split('||'), id = parts[0], team = parts[1] || '';
    startChampionship(tierId, id, team, me);
  }
  // Accepting a team's seat from an email: the choice is the offer itself, so the entry boxes are skipped.
  function acceptLicense(tierId, champ, team){
    var C = root.GT7Career; if(!C || !C.integrale() || !C.openLicenses().some(function(t){ return t.id === tierId; })) return;
    var me = C.player().name; if(!me){ root.showToast('Enter your driver name in Settings first', 'var(--amber)'); return; }
    startChampionship(tierId, champ, team || '', me);
  }
  // A championship's field as roster rows: every driver on a sheet grid is a real person (never a generated bio), with first and last names when the grid has them.
  function gridRows(id, field){
    var Lc = root.GT7License;
    return field.map(function(x){
      var g = x.isMe ? null : Lc.rowOf(id, x.name);
      return { name: x.name, nat: x.nat, car: x.car, team: x.team, real: !x.isMe && !Lc.isPlaceholder(x.name), first: g && g.first || null, last: g && g.last || null };
    });
  }
  // A license or a Historic grid starts as a season of its own beside the league (or the free play season) it joins.
  // seat: the grid row a fixed field's player takes (Historic); without one the team (or the championship's own rule) decides.
  function startChampionship(tierId, id, team, me, seat){
    var C = root.GT7Career, Lc = root.GT7License; if(!C.integrale()) return;   // licenses and Historic seasons belong to an Integrale career; free play uses presets
    var f = C.family(), hist = !!Lc.tier(tierId).open;
    var c = Lc.champ(id), base = A().model.rootOf(f.league), name = c.name + ' · ' + base, n = 2;
    while(A().DATA.seasons[name]) name = c.name + ' · ' + base + ' ' + n++;
    if(!startSeason(name, function(n){
      var parent = C.family().league, k = hist ? 'hist_base' : 'lic_base', at = C.counts(parent).done;   // the season keeps the league's race count it began at
      A().model.addSeason(n, parent, { kind: hist ? 'historic' : 'license', template_id: id, lic_seed: base + '|' + tierId, lic_nat: C.player().nat || null, parent: parent, points_table: A().POINTS, run: Object.assign(root.GT7Schema.make.season({}).run, { lic_team: team, [k]: at }) });
      A().model.edit(parent, function(d, sr){ sr.run[k] = at; sr.run.pick = null; });
    })) return;
    if(root.GT7Paddock && !hist) root.GT7Paddock.clearLicOffers(tierId);
    var field = Lc.buildField(id, me, team, base + '|' + tierId, team, seat);
    applyRoster(gridRows(id, field));
    var mine = field.filter(function(x){ return x.isMe; })[0];
    var seatCar = mine && mine.car && (root.GT7Data.cars || []).some(function(x){ return x.name === mine.car; }) ? mine.car : Lc.lentCar(c);
    if(!hist && seatCar && root.GT7Career.loanLicenseCar) root.GT7Career.loanLicenseCar(seatCar);   // a licence lends the seat's car (or the series' one car); Historic and leagues do not
    state.proposal = null; clearStaged();
    root.showPage('career'); pick(hist ? 'historic' : 'license');   // the same view as clicking that category's toggle
    root.showToast('Entered ' + c.name + (team ? ' with ' + team : '') + '. Set its grid from Home when ready.');
  }
  // Historic: fixed fields of period cars, repeatable, never a license. The player takes the grid seat (driver, team and car) they choose.
  // A grid opens by invitation (paddock.js) once its gate is met; open grids stay open. Free play has no such panel: it pre-fills a season from a grid with a preset (startSeries).
  function historicHtml(){
    var C = root.GT7Career, Lc = root.GT7License, f = C.integrale() ? C.family() : null, run = f && f.historic, hh = '';
    var cur = run && C.titleOf(run);
    hh = '<div class="card gtw-card"><div class="card-title">Historic</div><div class="gtw-dim">Take any seat on an open grid; a top-' + Lc.tier('HIST').passTop + ' finish pays a bonus.' +
      (cur ? ' <b>' + esc(cur) + '</b> is running.' : '') + '</div></div>';
    return hh + C.histGrids().filter(function(c){ return C.histUnlocked(c.id); }).map(function(c){   // a grid that is not open yet is not shown, nor why
      var inv = C.histOpenMap()[c.id], pre = typeof inv === 'string' ? c.grid.map(function(x){ return x.team; }).lastIndexOf(inv) : c.grid.length - 1;
      return '<div class="card gtw-card"><div class="card-title">' + esc(c.name) + '</div>' + (c.tagline ? '<div style="font-style:italic;margin:2px 0 4px">' + esc(c.tagline) + '</div>' : '') +
        '<div class="gtw-dim">' + c.grid.length + ' cars · ' + c.races.length + ' circuits</div>' +
        '<div class="gtw-row">' + seatSelectHtml(c, 'gtw-seat-' + c.id, pre) + ' <button class="btn" ' + (run ? 'disabled' : '') + ' onclick="GT7Bridge.enterHistoric(\'' + c.id + '\')">Race it</button></div></div>';
    }).join('');
  }
  function enterHistoric(id, seat){
    var C = root.GT7Career, c = root.GT7License.champ(id), sel = $('gtw-seat-' + id); if(!C || !C.integrale() || !c) return;
    if(!C.histUnlocked(id)){ root.showToast('That grid is not open to you yet', 'var(--amber)'); return; }
    if(C.family().historic){ root.showToast('A Historic season is already running. Finish it first.', 'var(--amber)'); return; }
    var me = C.player().name; if(!me){ root.showToast('Enter your driver name in Settings first', 'var(--amber)'); return; }
    if(seat == null) seat = sel ? +sel.value : c.grid.length - 1;
    startChampionship('HIST', id, c.grid[seat].team || '', me, seat);
  }
  function acceptHist(id){
    var C = root.GT7Career, g = C.histGate(id); if(!g.met) return;
    C.unlockHist(id); renderHome(); render();
  }
  // The next (or repeated) league: a new season in the same career; garages carry over, the field is scanned again.
  function nextLeague(lg, team){
    var C = root.GT7Career, f = C.family();
    if(A().curSeason !== f.league) root.changeSeason(f.league);
    var base = A().model.rootOf(f.league), name = lg + ' · ' + base, n = 2;
    while(A().DATA.seasons[name]) name = lg + ' · ' + base + ' ' + n++;
    if(!startSeason(name, function(n){ A().model.addSeason(n, f.league, { kind: 'league', template_id: lg, points_table: A().POINTS }); })) return;
    C.adoptLicense(f.league, name);
    state.proposal = null; clearStaged();
    carryRoster(f.league, lg, team);
    root.showPage('career'); render(); refreshApp();
  }
  // Carry hook: the new league opens with the promoted drivers, any who found their form and returned, and the league's saved drivers.
  // The scan still adds cars and anyone missing. Without the carry module the old flow (scan the whole field) applies.
  function key0(n){ return Core.driverKey(n); }
  // A series that names its own drivers (a seasonal league's grid): the player takes the series' final seat, everyone else keeps theirs.
  // A series whose rows carry a class (WEC, IMSA, Super GT) runs as one multiclass field; Super GT lists two 20-car grids, one per class,
  // and the player races in one of them (cls), so only that class's rows seat.
  function seatOfTeam(se, team){ var i = -1; (se.grid || []).forEach(function(g, k){ if(g.team === team) i = k; }); return i < 0 ? null : i; }
  function seriesClasses(se){ var seen = []; (se.grid || []).forEach(function(g){ if(g.cls && seen.indexOf(g.cls) < 0) seen.push(g.cls); }); return seen; }
  function seriesRoster(se, cls, seatNo){
    var C = root.GT7Career, me = C && C.player().name; if(!se || !se.grid || !me) return false;
    var classes = seriesClasses(se), split = se.grid.length > 20 && classes.length > 1;   // two full grids: pick one
    if(split && !cls) cls = classes[0];
    var rows = se.grid.filter(function(g){ return !split || g.cls === cls; });
    var at = seatNo == null || seatNo < 0 || seatNo >= rows.length ? rows.length - 1 : seatNo;
    var out = rows.map(function(g, i){
      var r = i === at ? { name: me, nat: C.player().nat || '', car: g.car, team: g.team }
        : { name: g.name, nat: g.nat, car: g.car, team: g.team, first: g.first || null, last: g.last || null, real: true };
      r.cls = Math.max(0, classes.indexOf(g.cls));
      return r;
    });
    return applyRoster(out, !split && classes.length > 1 ? classes : null, false) !== false;
  }
  function carryRoster(prev, lg, team){
    var C = root.GT7Career, K = root.GT7Carry, sn = C && C.snapshotOf(prev);
    if(!K || !sn) return;
    var st = C.carryState(), me = C.player().name, seats = K.SEATS[lg], out, rows;
    if(seats){   // a team-seat league (Formula S, X): the promoted drivers go into the open second seats, the rest of the grid is fixed
      var fin = (sn.table || []).filter(function(t){ return t.promoted; }).map(function(t){ return { name: t.name, nat: key0(t.name) === key0(me) ? C.player().nat || '' : C.natOf(t.name), from: key0(t.name) === key0(me) ? 'player' : 'promoted' }; });
      var sg = K.seatGrid(lg, fin, me, team || '', false);
      out = { rows: sg.rows, archive: st.archive, info: [], returned: [], dropped: [] };
      rows = sg.rows.map(function(x){ return { name: x.name, nat: x.from === 'player' ? C.player().nat || '' : x.nat, car: '', team: x.team }; });
    }else{
      out = K.build({ table: sn.table, me: me, toLeague: lg, leagues: C.leagueNames(), archive: st.archive, yr: st.yr, seed: A().curSeason, natOf: C.natOf });
      rows = out.rows.map(function(x){ return { name: x.name, nat: x.nat, car: '' }; });
    }
    C.setArchive(out.archive);
    A().model.setFlag(A().curSeason, 'returned', out.info);
    var lgData = C.leagueOf(A().curSeason), first = lgData && lgData.name === lg ? lgData.series[0] : null;   // the season just started runs this league
    if(first && first.grid){ if(!seriesRoster(first, null, team ? seatOfTeam(first, team) : null)) return; root.showToast('Roster ready: ' + first.name + '. Scan to add cars or anyone missing.'); return; }
    if(applyRoster(rows) === false) return;
    var back = out.returned.length ? ' ' + out.returned.join(', ') + (out.returned.length > 1 ? ' are' : ' is') + ' back after time away.' : '';
    var cut = out.dropped && out.dropped.length ? (out.dropped.indexOf(me) >= 0 ? ' You did not get a drive in the higher league.' : ' ' + out.dropped.length + ' promoted driver' + (out.dropped.length > 1 ? 's' : '') + ' did not get a seat.') : '';
    root.showToast('Roster ready: ' + rows.length + ' drivers.' + back + cut + ' Scan to add cars or anyone missing.');
  }

  // Standings only reads the Race Settings list, so the watcher's results-screen waiting lines read as that list there.
  function setupText(t){ return /^(Watching\.|Race finished\.)/.test(t) ? 'Watching. Open your garage-selected grid in Race Settings in-game, then press Scan.' : t.replace(/^Results screen closed\./, 'Race Settings list closed.'); }
  // Standings: the watcher and grid chips, the watcher's status, and a scan waiting to be confirmed
  function renderSetup(){
    var el = $('gt-setup'); if(!el) return;
    if(!season()){ el.innerHTML = ''; return; }
    var s = season(), bare = !s.drivers || s.drivers.length < 2;   // no field yet: a scan reads it, or you type it in
    el.innerHTML = '<div class="gtw-row">' + watcherChip() + gridChip() + (bare ? '<button class="btn-ghost" onclick="GT7Bridge.manualRoster()">Enter the grid by hand</button>' : '') + (state.status && state.status !== 'Idle.' ? '<span class="gtw-status">' + esc(setupText(state.status)) + '</span>' : '') + '</div>' + stagedHtml();
  }

  // ── Simulated rounds ────────────────────────────────────────────────────
  // Finishing order = the starting grid (qualifying already carries car and form) plus noise,
  // recorded through the normal saveRound path so purses, reputation, sponsors and messages all fire.
  // mode: a number of rounds, or 'series' for the rest of the current series.
  // One simulated round: the starting grid plus noise is the finishing order, recorded as a real result.
  // cut (progression sims only): the player finishes in the lowest place that still promotes (or passes), swapping with whoever the noise put there.
  // On the season's last round the standings are checked and the player moves up one place at a time until they are inside the cut (P1 at worst).
  // A bulk sim (Edit Career's jump, Sim series, Sim season) is quiet: every result, purse, license, promotion and league change is recorded exactly as a real one,
  // but no mail, toast, confetti, sponsor offer or paddock chatter is produced, and nothing is redrawn until the run ends. One round at a time (Sim round) is not bulk.
  var bulk = 0;
  function quietly(fn){ bulk++; try{ return fn(); } finally{ bulk--; } }
  function isBulk(){ return bulk > 0; }
  function quietly2(on, fn){ return on ? quietly(fn) : fn(); }
  function simRound(r, cut, quiet){
    var grid = root.getStartGrid(r).grid.slice().sort(function(a, b){ return a.gridPos - b.gridPos; });
    var order = root.simulatedOrder(r, grid);
    if(cut) order = pinPlayer(order, cut, r);
    var pos = {}; order.forEach(function(idx, i){ pos[idx] = i + 1; });
    recordRound(r, pos, quiet || bulk > 0);
  }
  function pinPlayer(order, cut, r){
    var s = season(), me = A().playerDriverIdx, at = order.indexOf(me);
    if(at < 0 || !s) return order;
    function put(o, slot){ var x = o.slice(), from = x.indexOf(me); x[from] = x[slot]; x[slot] = me; return x; }
    var o = at + 1 > cut ? put(order, cut - 1) : order;
    if(s.calendar.some(function(_, i){ return i !== r && !U.roundDone(s, i); })) return o;   // not the last round: the cut place is enough
    var base = s.drivers.map(function(d){ return root.getDriverTotal(d); });
    function rank(x){
      var pts = {}; x.forEach(function(idx, i){ pts[idx] = base[idx] + ptsFor(i + 1); });
      var n = 1; x.forEach(function(idx){ if(idx !== me && (pts[idx] > pts[me] || (pts[idx] === pts[me] && idx < me))) n++; });
      return n;
    }
    for(var slot = o.indexOf(me); slot >= 0; slot--){ var t = put(o, slot); if(rank(t) <= cut) return t; }
    return put(o, 0);
  }
  function simulate(mode){
    var C = root.GT7Career, cal = !!(C && C.integrale() && C.plan().calendar), done = 0;
    // Calendar mode: the schedule picks each round's season, so a series or season sim interweaves league, license and Historic rounds; it asks first and names some of them.
    if(cal && mode !== 1){
      var ev = C.preview(mode), shown = ev.slice(0, 4).join('\n') + (ev.length > 4 ? ' ...' : '');
      if(!root.confirm('Calendar mode: this sim runs the schedule, so league races, license tests and Historic rounds are interwoven in their turn.' +
        (ev.length ? '\n\nAlso simmed from the other categories:\n' + shown : '\n\nNo license or Historic rounds fall inside it.') + '\n\nContinue?')) return;
    }
    if(cal) activate();
    var s = season();
    if(C && C.completed()) return;   // a completed season is read-only
    if(!s || !s.drivers.length){ root.showToast('No roster yet', 'var(--amber)'); return; }
    var r0 = nextRound(s), code = r0 >= 0 && s.calendar[r0] ? s.calendar[r0].series : null;
    var left = mode === 'series' || mode === 'season' ? 999 : Math.max(1, parseInt(mode, 10) || 1);
    var bigRun = mode === 'series' || mode === 'season', last = -1, lastSeason = null, home = A().curSeason;
    A().model.batch(function(){ quietly2(bigRun, function(){   // a run of rounds is one stored write, and a series or season is quiet
      while(left-- > 0){
        if(cal){ activate(); s = season(); }
        else if(A().curSeason !== home) break;   // a sim is scoped to the season it started in: it never carries on into the league (or another category) when this one runs out
        var r = nextRound(s);
        if(r < 0) break;
        if(W().planned() && r >= W().planned()) break;
        if(mode === 'series' && code && s.calendar[r].series !== code && (!cal || C.family().side === 'league')) break;
        simRound(r);
        last = r; lastSeason = A().curSeason;
        done++;
        s = season();
      }
    }); });
    if(done) landAfterSim(bigRun, last, lastSeason);
    root.showToast(done ? 'Simulated ' + done + (done === 1 ? ' round' : ' rounds') : 'Nothing left to simulate', done ? '' : 'var(--amber)');
    refreshApp();
  }
  // Where the player is left after a sim, whatever round they were looking at when they pressed it: Sim round (a few rounds) puts them on the next race to be run
  // (the follow-up of a real result: the next round of the series, or the other track when the plan says so); Sim series / Sim season put them on the last race simmed.
  function landAfterSim(bigRun, last, lastSeason){
    var s;
    if(bigRun){
      if(lastSeason && lastSeason !== A().curSeason && A().DATA.seasons[lastSeason]) root.changeSeason(lastSeason);
      A().selectedRound = last; return;
    }
    // A sim stays in the season the player is playing (only calendar mode lets the schedule choose the season, and simulate() already follows it round by round)
    s = season();
    var nx = s ? nextRound(s) : -1;
    A().selectedRound = nx >= 0 ? nx : null;
  }
  // ── Season progress (Edit Career): go to a point on the career's path ──────────────────────────────
  // Back unwinds the rounds, seasons, funds and reputation that came after it (career.js rewindTo); forward sims up to it. Both ask first.
  function jump(i){
    var C = root.GT7Career, pt = C && C.path()[i], p, n;
    if(!pt || pt.now) return;
    if(pt.back){
      p = C.rewindPlan(pt.season, pt.k);
      if(!root.confirm('Go back to "' + pt.label + '" in ' + pt.group + '?' + (p.reopen ? ' This closed league reopens.' : '') +
        (p.cleared.length ? ' ' + p.cleared.length + ' raced round(s) after it are cleared.' : '') + (p.gone.length ? ' These seasons are deleted: ' + p.gone.join(', ') + '.' : '') +
        ' Funds change by ' + U.money(-p.funds) + ': purses, prizes and bonuses from what is undone are voided (your own spends stay).' +
        (p.rep != null ? ' Reputation goes back to ' + Math.round(p.rep) + '.' : '') + (p.repGap ? ' Reputation from rounds recorded in older saves is not reset.' : '') + ' Mail and cars are kept.')) return;
      C.rewindTo(pt.season, pt.k);
      root.showToast('Back at ' + pt.label.toLowerCase());
    }else{
      if(!root.confirm('Sim forward to "' + pt.label + '"' + (pt.league ? '' : ' in ' + pt.group) + '? Every round on the way is recorded as a real result' +
        (pt.league ? ', and the licenses the next league asks for are entered and simmed too. Historic grids and licenses nothing needs are not entered.' : '.') + ' Funds, reputation and mail follow as they would.')) return;
      n = fastForward(pt);
      if(n) root.showToast('Simulated ' + n + ' rounds' + (ffStop ? ' (stopped early, see the message above)' : ''));
      else if(!ffStop) root.showToast('You are already at that point', 'var(--amber)');
    }
    refreshApp(); root.renderRoster();
  }
  // Sims the league up to the point: its own rounds as Sim season does (calendar mode lets the schedule's license and Historic rounds in), and for a
  // point in a later league the licenses it asks for: entered one at a time (again when a test is failed) and simmed, then the league opens.
  var ffStop = false;
  function fastForward(pt){ return A().model.batch(function(){ return quietly(function(){ try{ return fastForwardRun(pt); } finally{ if(root.GT7World) root.GT7World.retry = 0; } }); }); }   // the whole jump is one stored write; the retry count never outlives it
  function fastForwardRun(pt){
    var C = root.GT7Career, cal = C.plan().calendar, from = C.family().league, n = 0, tries = 0, guard = 0;
    function reached(){
      var f = C.family();
      return pt.league ? f.league !== from && C.leagueOf(f.league).name === pt.league : f.league === pt.season && C.counts(pt.season).done >= pt.k;
    }
    function enter(t){
      var o = licenseOptions(t)[0], parts = o.value.split('||');
      startChampionship(t, parts[0], parts[1] || '', C.player().name);
    }
    // The finish the player must stay inside while simming: the league's promotion places, or the license's pass places (a Historic podium needs none).
    function cutOf(){
      var l = C.league(); if(!l) return 0;
      return l.champ && root.GT7License.tier(l.tier).open ? 0 : C.defaultPromote();
    }
    var redo = 0; ffStop = false;
    while(!reached() && guard++ < 5000){
      var f = C.family(), closed = A().model.isOver(f.league), need = pt.league ? C.neededTier() : null, target = f.league;
      if(closed && pt.league){   // a league closed without promotion (an older save): reopen it from its first round and run it again
        var gate = C.nextLeagueGate();
        if(gate && !gate.promoted){ if(redo++ >= 20){ ffStop = true; root.showToast('The league was not won after many tries.', 'var(--amber)'); break; } if(root.GT7World) root.GT7World.retry = redo; C.rewindTo(f.league, 0); continue; }   // each try draws a fresh season: the same dice would only repeat the miss
      }
      if(closed && !need){ if(!pt.league) break; if(C.nextLeagueGate().open) nextLeague(pt.league); else{ ffStop = true; root.showToast('Stopped: the next league is not open (a license is missing).', 'var(--amber)'); break; } continue; }
      if(need && (closed || cal) && !f.license){ if(tries++ >= 200){ ffStop = true; root.showToast('A license was not earned after many tries.', 'var(--amber)'); break; } enter(need); continue; }
      if(closed) target = f.license; else if(cal) target = C.plan().target;
      if(!target) break;
      if(target !== A().curSeason) root.changeSeason(target);
      var r = nextRound(season());
      if(r < 0) break;
      simRound(r, cutOf()); n++;
    }
    return n;
  }
  function simulateBtns(){
    var C = root.GT7Career, off = C && C.completed() ? ' disabled title="This season is completed"' : '';
    return ' <button class="btn-ghost"' + (off || ' title="Records a simulated finishing order for the next round, exactly as a real one"') + ' onclick="GT7Bridge.simulate(1)">Sim round</button>' +
      ' <button class="btn-ghost"' + off + ' onclick="GT7Bridge.simulate(\'series\')">Sim series</button>' +
      ' <button class="btn-ghost"' + off + ' onclick="GT7Bridge.simulate(\'season\')">Sim season</button>';
  }

  // A season with a roster and no round raced gets its welcome mail once, however the roster arrived (scan, review, import).
  function welcome(){
    var s = season(), W_ = root.GT7World, C = root.GT7Career;
    if(!s || !W_ || !C || !C.immersive() || s.drivers.length < 2 || A().model.flag(A().curSeason, 'welcomed', false)) return;
    if(s.drivers.some(function(d){ return (d.positions || []).some(function(p){ return p; }); })){ A().model.setFlag(A().curSeason, 'welcomed', true); return; }   // already under way
    try{ W_.seasonStart(); }catch(e){ console.error(e); }
  }
  function renderHome(){
    var el = $('gt-home'), ib = $('home-inbox');
    var cr = $('gt-home-career');
    welcome();
    if(el) el.innerHTML = S.solo() ? chipsHtml() + goRaceHtml() : '';
    if(cr) cr.innerHTML = S.solo() ? homeCore() : '';
    if(ib) ib.style.display = !S.solo() || state.pop === 'inbox' ? '' : 'none';   // solo Home shows the inbox only from its banner tile
    var C = root.GT7Career; applyTheme();
    document.documentElement.style.setProperty('--track', !C || !C.integrale() ? trackColor(null) : C.active() ? trackColor(seasonView()) : TRACK);   // the page wears the color of the lit toggle, as the box does
  }

  // Career: who you are and how this season is set up. Kept apart from the watcher's own options.

  function careerSettingsHtml(){
    return '<div class="card gtw-card"><div class="card-title">Career settings</div>' +
      '<div class="gtw-row"><label title="Your driver name as the game shows it in the grid">Me <input value="' + esc(S.me()) + '" size="14" onchange="GT7Bridge.setPlayer({ name: this.value.trim() })"></label>' +
      '<label title="The country you race for: it picks your home round and the championships of your region">Country ' + natSelect('', S.nat(), "GT7Bridge.setPlayer({ nat: this.value })", S.nat() ? '' : 'Choose') + '</label></div>' +
      '<div class="gtw-row"><label>Theme <select onchange="GT7Bridge.setPref(\'theme\', this.value)">' + themeOptions() + '</select></label>' +
      (root.GT7Career.integrale() ? '<label title="Free: you pick league, license, or Historic. Calendar: two league races, then a license test">Scheduling <select onchange="GT7Bridge.setPref(\'pick_mode\', this.value)">' + ['free', 'calendar'].map(function(m){ return '<option value="' + m + '"' + (root.GT7Career.pickMode() === m ? ' selected' : '') + '>' + (m === 'free' ? 'Free' : 'Calendar') + '</option>'; }).join('') + '</select></label>' : '') +
      (root.GT7Career.active() ? '<label title="Open every Historic grid now, without waiting for invitations"><input type="checkbox" ' + (P.settings.get('hist_open_all', false) ? 'checked' : '') + ' onchange="GT7Bridge.setPref(\'hist_open_all\', this.checked)"> Unlock all Historic grids</label>' : '') +
      '</div>' +
      '</div>';
  }
  // The scan options, kept inside the Watch GT7 box: whether the race has a pace car (grid slot 1, left out of the field), and whether a clean read is recorded without asking.
  function scanOptionsHtml(){
    return '<div class="gtw-row"><label title="Tick this when the race has a pace car (rabbit). Grid slot 1 is then left out of the field, whatever it is called."><input type="checkbox" ' + (S.rabbitMode() === 'on' ? 'checked' : '') + ' onchange="GT7Bridge.setPref(\'rabbit_mode\', this.checked ? \'on\' : \'off\')"> This race has a pace car in grid slot 1</label>' +
      '<label><input type="checkbox" ' + (S.auto() ? 'checked' : '') + ' onchange="GT7Bridge.setPref(\'autoapply\', this.checked)"> Record automatically when nothing needs checking</label></div>';
  }
  function render(){
    var host = $('gtw-root'); if(!host) return;
    var s = root.getSeason ? season() : null;
    var h = '<div class="card gtw-card"><div class="card-title">Watch GT7 (screen reader)</div>' +
      '<div class="gtw-row"><button class="btn gtw-wtoggle" onclick="GT7Bridge.toggle()">' + (state.running ? 'Stop watching' : 'Start watching') + '</button>' +
      (S.clipTool() && root.GT7Clip ? '<button class="btn-ghost" onclick="GT7Clip.toggle()" title="Saves a video clip of the shared window to Downloads">' + (GT7Clip.isRecording() ? 'Stop recording (' + GT7Clip.seconds() + 's)' : 'Record clip') + '</button>' : '') +
      scanBtn('btn-ghost') +
      '<span class="gtw-status">' + esc(state.status) + '</span></div>' +
      '<div class="gtw-hint">Share the PS Remote Play window when asked.</div>' +
      scanOptionsHtml() +
      '<div class="gtw-diag">' + diagText() + '</div><div class="gtw-lv">' + liveHtml() + '</div>' +
      '</div>' +
      (!state.staged ? '' : '<div class="card gtw-card"><div class="gtw-dim">A scan is waiting. Check it and confirm on the Standings tab.</div></div>') + reviewHtml() + doneHtml() +
      careerSettingsHtml() + (root.GT7Files ? root.GT7Files.settingsHtml() : '');
    host.innerHTML = h;
    renderSetup();
  }

  // ── Watcher control ──────────────────────────────────────────────────────
  if(root.GT7Clip) GT7Clip.onChange(function(){ render(); });   // not there in the published app; dev-mode.sh adds it, and index.html then redraws once it has loaded

  function ensureWatcher(){
    if(state.watcher) return state.watcher;
    state.watcher = root.GT7Watch.create({
      getMe: function(){ return S.me(); },
      hasRabbit: function(){ return S.rabbitMode() === 'on'; },
      carNames: root.GT7Data ? root.GT7Data.cars.map(function(c){ return c.name; }) : null,
      carAliases: root.GT7Data ? root.GT7Data.carAliases : null,
      onStatus: function(t){ state.status = t; document.querySelectorAll('.gtw-status').forEach(function(el){ el.textContent = t; }); var gs = $('gt-setup'); if(gs) gs.querySelectorAll('.gtw-status').forEach(function(el){ el.textContent = setupText(t); }); },
      onFrame: function(f){ state.live = f; document.querySelectorAll('.gtw-lv').forEach(function(c){ c.innerHTML = liveHtml(); }); },
      onDiag: function(d){ state.diag = d; document.querySelectorAll('.gtw-diag').forEach(function(el){ el.textContent = diagText(); }); },
      onResult: function(merged, meta){ ingest(merged, meta); }
    });
    return state.watcher;
  }
  // Every Start/Stop button (Settings and the Races tab) reads the same flag; the Races tab is not redrawn by render(), so relabel them in place.
  function syncWatchBtns(){ document.querySelectorAll('.gtw-wtoggle').forEach(function(b){ b.textContent = state.running ? 'Stop watching' : 'Start watching'; }); }
  async function toggle(){
    var w = ensureWatcher();
    if(state.running){ w.stop(); state.running = false; render(); syncWatchBtns(); return; }
    try{ await w.start(); state.running = true; }catch(e){ state.status = e && (e.name === 'NotAllowedError' || e.name === 'AbortError') ? 'No window was shared. Press Start watching and pick the PS Remote Play window.' : 'Could not start watching. Press Start watching to try again.'; }
    render(); renderHome(); syncWatchBtns();
  }

  // ── Wiring ───────────────────────────────────────────────────────────────
  function setPref(k, v){ P.settings.set(k, v); applyTheme(); if(k === 'pick_mode' && root.GT7Career.active()) activate(); render(); renderHome(); }
  // Saving who you are re-links the roster to you and names the player's row in a staged scan if it was read blank.
  function setPlayer(p){
    var C = root.GT7Career; if(C) C.setPlayer(p);
    var st = state.staged, me = S.me();
    if(st && me){ st.rows.forEach(function(r){ if(r.isMe && !r.name) r.name = me; }); P.ui.set('staged_grid', st); }
    root.autoDetectPlayer(); render(); refreshApp();
  }
  // Themes: a base color, a second color (gold/silver accents) and the text color that reads on a button of the base color.
  // The dark surfaces are the base color thinned into black, so one row per theme is the whole cost. Neutral is the page's own palette.
  var THEMES = [
    ['integrale', 'Integrale'],
    ['ferrari', 'Ferrari', '#ff2800', '#ffd700', '#fff'], ['mclaren', 'McLaren', '#ff8000', '#47c7fc', '#0c0c0f'],
    ['mercedes', 'Mercedes', '#00d2be', '#c4c8cc', '#0c0c0f'], ['redbull', 'Red Bull', '#4a3cf0', '#ffcc00', '#fff'],
    ['cadillac', 'Cadillac', '#b9bec9', '#c9a227', '#0c0c0f'], ['toyota', 'Toyota Gazoo', '#b3122e', '#f2f2f2', '#fff'],
    ['porsche', 'Porsche Martini', '#00a1de', '#e4002b', '#0c0c0f'],
    ['aston', 'Aston Martin', '#2f9e5a', '#cedc00', '#0c0c0f'], ['alpine', 'Alpine', '#ff4fa3', '#19a0e0', '#0c0c0f'],
    ['peugeot', 'Peugeot', '#e8b800', '#3d6fd0', '#0c0c0f'], ['nissan', 'Nissan Calsonic', '#1150c8', '#c0c4cc', '#fff']
  ];
  function themeCss(){
    return THEMES.filter(function(t){ return t[2]; }).map(function(t){
      var m = function(pct){ return 'color-mix(in srgb,' + t[2] + ' ' + pct + '%,#000)'; }, k = '[data-theme=' + t[0] + ']';
      return k + '{--bg:' + m(3) + ';--bg2:' + m(6) + ';--bg3:' + m(9) + ';--bg4:' + m(13) + ';--border:' + m(22) + ';--border2:' + m(32) + ';--accent:' + t[2] +
        ';--accent2:color-mix(in srgb,' + t[2] + ' 65%,#fff);--gold:' + t[3] + ';--silver:' + t[3] + '}' + k + ' .btn{color:' + t[4] + '}';
    }).join('');
  }
  function themeOptions(){
    var C = root.GT7Career;
    return '<option value="neutral"' + (S.theme() === 'neutral' ? ' selected' : '') + '>Neutral</option>' + THEMES.filter(function(t){ return t[2] || C.integrale(); }).map(function(t){
      return '<option value="' + t[0] + '"' + (S.theme() === t[0] ? ' selected' : '') + '>' + t[1] + '</option>'; }).join('');
  }
  var CSS = themeCss() +
    '.gtw-kindopt{border:1px solid var(--border2);border-radius:8px;padding:12px;margin-bottom:12px}.gtw-chip{display:inline-block;font-size:12px;color:var(--muted);border:1px solid var(--border2);border-radius:14px;padding:3px 12px;text-decoration:none}.gtw-blurb{border-color:var(--accent2)}' +
    '[data-theme=integrale]{--bg:#000;--bg2:#0a0c12;--bg3:#12151d;--bg4:#1a1f2b;--border:#2a2f3c;--border2:#434343;--accent:var(--track,#1c4587);--accent2:color-mix(in srgb,var(--track,#1c4587) 55%,#fff);--gold:#d9d4c7;--silver:#aeb6c8}'+
    '.gtw-tier{display:inline-block;font-size:10px;font-weight:700;letter-spacing:.8px;padding:1px 7px;border-radius:3px;border:1px solid var(--tier);color:var(--tier);text-transform:uppercase}'+
    '.gtw-banner{display:flex;gap:8px;align-items:stretch;margin:0 0 12px;flex-wrap:nowrap}.gtw-tile{flex:1 1 0;min-width:0;background:var(--bg3);border:1px solid var(--border);border-top:3px solid var(--track);border-radius:3px;padding:8px 10px;color:var(--text);text-align:left;font:inherit}' +
    'button.gtw-tile{cursor:pointer}.gtw-tile b{display:block;font-size:18px;white-space:nowrap}.gtw-tile span{font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.6px}.gtw-tile.hot{border-color:var(--track)}.gtw-tile.dot::after{content:\'\';position:absolute;top:7px;right:8px;width:9px;height:9px;border-radius:50%;background:var(--red)}' +
    '.gtw-tile{height:84px;box-sizing:border-box;position:relative;overflow:hidden;display:flex;flex-direction:column;justify-content:center}.gtw-toggle{flex:2.1 1 0}.gtw-toggle div{display:flex;gap:6px;margin-bottom:4px}.gtw-toggle span{display:block;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.gtw-toggle .btn,.gtw-toggle .btn-ghost{white-space:nowrap}.gtw-sortth{color:inherit;text-decoration:none;cursor:pointer;white-space:nowrap}.gtw-sortth:hover{color:var(--accent2)}.gtw-rule{color:inherit;text-decoration:underline dotted;cursor:pointer}.gtw-rule:hover{color:var(--accent2)}.gtw-carscroll{max-height:400px;overflow-y:scroll;scrollbar-width:auto;scrollbar-color:var(--accent2) var(--bg3);border:1px solid var(--border);border-radius:4px}.gtw-biobox{max-height:150px;overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--accent2) var(--bg3);padding-right:6px}.gtw-carscroll::-webkit-scrollbar,.gtw-biobox::-webkit-scrollbar{width:12px}.gtw-carscroll::-webkit-scrollbar-track,.gtw-biobox::-webkit-scrollbar-track{background:var(--bg3);border-radius:6px}.gtw-carscroll::-webkit-scrollbar-thumb,.gtw-biobox::-webkit-scrollbar-thumb{background:var(--accent2);border-radius:6px;border:2px solid var(--bg3)}.gtw-garage-h{font-size:12px;color:var(--muted);margin:8px 0 4px}.gtw-acts{white-space:nowrap;text-align:right}.gtw-ibtn{background:transparent;border:1px solid var(--border);border-radius:4px;color:var(--muted);width:26px;height:26px;padding:0;margin-left:4px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:color .12s,border-color .12s,background .12s}.gtw-ibtn:hover,.gtw-ibtn:focus-visible{color:var(--accent2);border-color:var(--accent2);background:var(--bg3)}.gtw-ibtn.del:hover,.gtw-ibtn.del:focus-visible{color:var(--red);border-color:var(--red)}.gtw-cups i{display:inline-block;width:11px;height:11px;border-radius:50%;background:var(--c);margin-right:3px}' +
    '.gtw-racebox{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;justify-content:space-between;margin:0 0 8px;padding:8px 12px;background:var(--bg3);border:1px solid var(--border);border-top:3px solid var(--track);border-radius:3px}' +
    '.gtw-cat div{display:flex;gap:6px;margin-bottom:4px;align-items:center}.gtw-cat span{display:block;font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.6px;line-height:1.35}.gtw-racebox .gtw-actions{margin:0;display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center}' +
    '.gtw-dim a{color:var(--accent2)}.gtw-banner .gtw-go,.gtw-racebox .gtw-go{flex:1 1 0;font-size:18px;background:var(--track);color:#fff;border:0}' +
    '.gtw-racebox .gtw-go{flex:0 0 auto;padding:6px 22px}' +
    '[data-theme=integrale] .btn{color:#fff}' +
    '[data-theme=integrale] .logo{color:#f1efe8}' +
    '#rival-profile .gtw-card{margin:0;padding:18px}' +
    '.gtw-ledger{max-height:272px;overflow-y:auto}.gtw-carname{color:inherit;text-decoration:none;cursor:pointer;font-weight:600}.gtw-past{margin-top:12px;border-top:1px solid var(--border);padding-top:4px}' +
    '.gtw-card{margin-bottom:14px}.gtw-row{display:flex;gap:18px;align-items:center;flex-wrap:wrap;margin:8px 0}.gtw-row label{font-size:12px;color:var(--muted)}' +
    '.gtw-row input,.gtw-table input{background:var(--bg3);color:var(--text);border:1px solid var(--border2);border-radius:2px;padding:4px 6px;font-size:12px}' +
    '.gtw-price{background:var(--bg3);color:var(--text);border:1px solid var(--border2);border-radius:2px;padding:5px 10px;font-size:12px;font-family:var(--font);letter-spacing:.3px;width:104px}.gtw-price:focus{outline:none;border-color:var(--accent)}' +
    '#gtw-rules li{white-space:nowrap}' +
    '.gtw-status{font-size:12px;color:var(--muted)}.gtw-hint,.gtw-dim{font-size:12px;color:var(--dim);margin:4px 0}' +
    '.gtw-live{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;margin-top:6px}' +
    '.gtw-table{width:100%;border-collapse:collapse;font-size:13px;margin:8px 0}.gtw-table th{text-align:left;color:var(--muted);font-size:11px;padding:4px 6px}.gtw-table td{padding:3px 6px;border-top:1px solid var(--border)}' +
    '.gtw-table input[type=number]{width:54px}.gtw-table tr.est td{background:rgba(232,160,32,.07)}' +
    '.gtw-tag{font-size:10px;padding:1px 6px;border-radius:2px;border:1px solid var(--border2);color:var(--muted)}.gtw-tag.est{color:var(--amber);border-color:var(--amber)}' +
    '.gtw-steps{margin:6px 0 0 18px;padding:0;font-size:13px;color:var(--muted);line-height:1.6}.gtw-steps li.now{color:var(--text);font-weight:600}.gtw-steps li.did{opacity:.5;text-decoration:line-through}details.gtw-card>summary{list-style:none}' +
    '.gtw-err{color:var(--red);font-size:12px;margin:3px 0}.gtw-warn{color:var(--amber);font-size:12px;margin:3px 0}.gtw-ok{color:var(--green);font-size:12px}' +
    '.gtw-entrant{margin:6px 0;font-size:13px}.gtw-actions{margin-top:10px}' +
    'body.solo .team-badge{display:none}.gtw-table .team-badge{display:none}' +
    '.gth-hero{display:flex;gap:18px;align-items:flex-end;flex-wrap:wrap;justify-content:space-between}.gth-name{font-size:26px;font-weight:700;letter-spacing:.5px;text-transform:uppercase}' +
    '.gth-sub{font-size:12px;color:var(--muted);margin-top:2px}.gth-race{font-size:16px;font-weight:600;margin:2px 0}.gth-big{font-size:34px;font-weight:700;color:var(--accent2);line-height:1}' +
    '.gth-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:10px;margin-top:14px}.gth-stat{background:var(--bg3);border:1px solid var(--border);border-radius:3px;padding:10px 12px}' +
    '.gth-stat b{display:block;font-size:20px}.gth-stat span{font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.6px}' +
    '.gth-form{display:flex;gap:6px;margin-top:12px;align-items:center;font-size:11px;color:var(--muted)}.gth-chip{min-width:30px;text-align:center;padding:3px 6px;border-radius:2px;border:1px solid var(--border2);font-size:12px;color:var(--text)}' +
    '.gth-chip.w{background:rgba(217,190,90,.18);border-color:var(--gold);color:var(--gold)}.gth-chip.p{border-color:var(--accent2)}.gth-chip.x{color:var(--dim)}';

  function mount(){
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    state.staged = P.ui.get('staged_grid', null);
    if(state.staged && !Array.isArray(state.staged.rows)) state.staged = null;   // a stored value that is not a scanned grid is ignored
    paintColors(); applyTheme();
  }

  var Bridge = root.GT7Bridge = {
    setClassCount: setClassCount, suggestClasses: suggestClasses,
    circuitFor: circuitFor, circuitListHtml: circuitListHtml, isSolo: S.solo, ensureHeadroom: ensureHeadroom, endSeason: endSeason, setPlanned: setPlanned, mount: mount, render: render, refreshApp: refreshApp, teamClass: teamClass, setColor: setColor, colorOf: colorOf,
    toggle: toggle, makeFinal: makeFinal, startSeries: startSeries, newSeason: newSeason, savePreset: savePreset, deletePreset: deletePreset, exportPresets: exportPresets, importPresets: importPresets, startFromSaved: startFromSaved, closeSummary: closeSummary, finishSeason: function(){ var C = root.GT7Career; if(C && C.holdSeason) C.holdSeason(false); endSeason(); }, reenter: reenter, reenterHtml: reenterHtml, openSeriesDialog: openSeriesDialog, closeSeries: closeSeries, startSeriesFrom: startSeriesFrom, apply: apply, applyStaged: applyStaged, scan: scan, toGrid: toGrid, setMe: setMe, replaceRound: replaceRound, recheck: recheck, addEntrant: addEntrant, openRace: openRace, goRace: goRace, raceStatusHtml: raceStatusHtml, mapEntrant: mapEntrant,
    careerChanged: careerChanged, acceptLicense: acceptLicense, proposal: function(){ return state.proposal; }, showRules: showRules, fitListHtml: fitListHtml, useCar: useCar, buyCar: buyCar, pickCopy: pickCopy, cancelCopy: cancelCopy, closeRules: closeRules, manualRoster: manualRoster, applyRoster: applyRoster, fillSeats: fillSeats, seatSelectHtml: seatSelectHtml, catBoxHtml: catBoxHtml, startNext: startNext, pick: pick, togglePop: togglePop, openPop: openPop, racesBarHtml: racesBarHtml, pickRaceSeries: pickRaceSeries, enterLicense: enterLicense, enterHistoric: enterHistoric, acceptHist: acceptHist, activate: activate, armIconRepull: armIconRepull, nextLeague: nextLeague, seriesRoster: seriesRoster, newCareer: newCareer, setPlayer: setPlayer, chooseKind: chooseKind, closeChooser: closeChooser, simulate: simulate, jump: jump, fastForward: fastForward, isBulk: isBulk, removeStaged: removeStaged, addStaged: addStaged, mapStaged: mapStaged, replaceRosterWithScan: replaceRosterWithScan, startSeason: startSeason, setPref: setPref, ingest: ingest, scrapedFor: scrapedFor, saveFromRaces: saveFromRaces, next: next, renderHome: renderHome, _state: state, applyTheme: applyTheme
  };
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})(typeof self !== 'undefined' ? self : this);

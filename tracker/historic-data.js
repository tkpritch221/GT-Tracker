/* historic-data.js: the Historic league, seven fixed-field championships (Le Mans, Group A, JGTC, NASCAR, F1).
 * One row per car in each grid, so a row can be deleted when its livery is not available. The sheet is refs/replica-league-lineups.md.
 * Historic is its own category beside league and licence: a championship here runs as a one-series league (a season of kind 'historic', see career.js) in the
 * tier HIST, repeatable, never earning a licence. In an Integrale career each grid opens by invitation between league seasons, by the rows of
 * D.licenses.leagueGates below (the same table the leagues use): rep (0-100), after (any of these leagues finished and promoted out of), needs (licence tiers), region.
 *   grid row   no (race number), car (a GT7Data.cars name), name ("F. Lastname", 16 characters, ASCII), nat (ISO-3), team
 *   teams      F1 only: engine label, nose (A/B/stock) and engine swap (yes/no) per team, shown on the profile card (the chassis is the row's car)
 *   races      one per circuit, in calendar order; laps from the sheet (15 where it gives none); alt is [Medium, Long, Real], Short is derived (end of file)
 * Requires: gt-data.js.
 */
(function(D){
  // bonus works like the licence tiers' (about a tier 3 licence): a Historic podium pays it as a top-up, a race win a twentieth of it
  D.licenses.tiers.push({ id: 'HIST', level: 3, name: 'Historic', needs: [], passTop: 3, bonus: 13.333333333333334, open: true });
  // The gates, by grid, in the order they open (the F1 grid last). Grid 1 (early '90s Le Mans) after Endurance, Grid 2 (Le Mans '98) after
  // Endurance Seasonals or Elite. JGTC, DTM and NASCAR share one level; the grid of the player's own region leads the invitations.
  Object.assign(D.licenses.leagueGates, {
    'HIST-GRA':    { after: ['National'], needs: ['T4C'], rep: 30 },
    'HIST-JGTC':   { after: ['Professional'], needs: ['T3C'], rep: 45, region: 'JP' },
    'HIST-DTM':    { after: ['Professional'], needs: ['T3C'], rep: 45, region: 'EU' },
    'HIST-NSCR': { after: ['Professional'], needs: ['T3C'], rep: 45, region: 'AM' },
    'HIST-WSC':    { after: ['Endurance'], needs: ['T1C'], rep: 60 },
    'HIST-FGT':    { after: ['Endurance Seasonals', 'Elite'], needs: ['T1C'], rep: 75 },
    'HIST-F1':     { after: ['Formula X'], needs: ['SUP'], rep: 90 }
  });
  D.licenses.championships.push(
  { id: 'HIST-WSC', tier: 'HIST', short: "WSC", tagline: "Group C prototypes and GT cars share the long night at Le Mans. Hold your nerve through the dark and watch the sun rise from the front of the field.", name: "1992 World Sportscar Championship", start: { of: 20 }, perCircuit: 1,
    races: [
      { track: "Le Mans - No Chicane", minutes: 360, alt: [360, 720, 1440], altKey: "minutes" },
      { track: "Spa-Francorchamps - 24h", minutes: 360, alt: [360, 720, 1440], altKey: "minutes" },
      { track: "Suzuka Circuit", laps: 43, alt: [43, 86, 172] },
      { track: "Fuji Speedway - Full", laps: 55, alt: [55, 110, 219] },
      { track: "N\u00fcrburgring - GP", laps: 49, alt: [49, 98, 196] },
      { track: "Monza - Full", laps: 43, alt: [43, 86, 173] },
      { track: "Daytona - Road", minutes: 360, alt: [360, 720, 1440], altKey: "minutes" },
      { track: "Road Atlanta", minutes: 150, alt: [150, 300, 600], altKey: "minutes" },
      { track: "Laguna Seca", laps: 70, alt: [70, 139, 278] },
      { track: "Le Mans", minutes: 360, alt: [360, 720, 1440], altKey: "minutes" }
    ],
    classes: [{"name":"Group C","pp":840,"cars":["787B '91","XJR-9 '88","Sauber Mercedes C9 '89","962 C '88","R92CP '92"]},{"name":"GT","pp":720,"cars":["XJ220 '92","F1 GTR - BMW '95","F40 '92","Diablo GT '00","NSX Type R '92","Corvette ZR-1 (C4) '89","Supra RZ (A80) '97","R33 GT-R V-Spec '97","911 Carrera RS CS (993) '95"]}],
    grid: [
      { no: 55, car: "787B '91", name: "B. Gachot", first: "Bertrand", last: "Gachot", nat: "BEL", team: "Mazdaspeed" },
      { no: 18, car: "787B '91", name: "D. Kennedy", first: "David", last: "Kennedy", nat: "IRL", team: "Mazdaspeed" },
      { no: 33, car: "XJR-9 '88", name: "J. Nielsen", first: "John", last: "Nielsen", nat: "DNK", team: "Silk Cut Jaguar (TWR)" },
      { no: 35, car: "XJR-9 '88", name: "R. Boesel", first: "Raul", last: "Boesel", nat: "BRA", team: "Silk Cut Jaguar (TWR)" },
      { no: 31, car: "Sauber Mercedes C9 '89", name: "K. Wendlinger", first: "Karl", last: "Wendlinger", nat: "AUT", team: "Team Sauber-Mercedes" },
      { no: 1, car: "Sauber Mercedes C9 '89", name: "J.L. Schlesser", first: "Jean-Louis", last: "Schlesser", nat: "FRA", team: "Team Sauber-Mercedes" },
      { no: 11, car: "962 C '88", name: "M. Reuter", first: "Manuel", last: "Reuter", nat: "DEU", team: "Porsche Kremer Racing" },
      { no: 17, car: "962 C '88", name: "O. Larrauri", first: "Oscar", last: "Larrauri", nat: "ARG", team: "Repsol Brun Motorsport" },
      { no: 83, car: "R92CP '92", name: "G. Brabham", first: "Geoff", last: "Brabham", nat: "AUS", team: "Nissan Performance Technology" },
      { no: 24, car: "R92CP '92", name: "A. Olofsson", first: "Anders", last: "Olofsson", nat: "SWE", team: "YHP" },
      { no: 58, car: "XJ220 '92", name: "B. Thuner", first: "Bernard", last: "Thuner", nat: "CHE", team: "PC Automotive Jaguar" },
      { no: 59, car: "F1 GTR - BMW '95", name: "J.J. Lehto", first: "Jyrki Juhani", last: "Lehto", nat: "FIN", team: "Lanzante / Kokusai Kaihatsu" },
      { no: 34, car: "F40 '92", name: "C. Palau", first: "Carlos", last: "Palau", nat: "ESP", team: "Pilot Aldix Racing" },
      { no: 32, car: "Diablo GT '00", name: "R. Keegan", first: "Rupert", last: "Keegan", nat: "GBR", team: "AIM Team Lamborghini" },
      { no: 84, car: "NSX Type R '92", name: "K. Tsuchiya", first: "Keiichi", last: "Tsuchiya", nat: "JPN", team: "Team Kunimitsu Honda" },
      { no: 30, car: "Corvette ZR-1 (C4) '89", name: "C. McDougall", first: "Chris", last: "McDougall", nat: "CAN", team: "ZR-1 Corvette Team USA" },
      { no: 73, car: "Corvette ZR-1 (C4) '89", name: "E. Bertaggia", first: "Enrico", last: "Bertaggia", nat: "ITA", team: "Callaway Competition" },
      { no: 27, car: "Supra RZ (A80) '97", name: "J. Krosnoff", first: "Jeff", last: "Krosnoff", nat: "USA", team: "SARD" },
      { no: 22, car: "R33 GT-R V-Spec '97", name: "M. Kondo", first: "Masahiko", last: "Kondo", nat: "JPN", team: "NISMO" },
      { no: 37, car: "911 Carrera RS CS (993) '95", name: "S. Ortelli", first: "Stéphane", last: "Ortelli", nat: "MCO", team: "Larbre Competition" }
    ] },

  { id: 'HIST-FGT', tier: 'HIST', short: "FIA GT", tagline: "The last great GT1 summer: factory Porsches, Mercedes, and Toyotas all chasing one chequered flag. See if you can write a different ending.", name: "1998 FIA GT Championship", start: { of: 20 }, perCircuit: 1,
    races: [
      { track: "Le Mans", minutes: 360, alt: [360, 720, 1440], altKey: "minutes" },
      { track: "Spa-Francorchamps - 24h", minutes: 360, alt: [360, 720, 1440], altKey: "minutes" },
      { track: "Suzuka Circuit", laps: 43, alt: [43, 86, 172] },
      { track: "Fuji Speedway - Full", laps: 55, alt: [55, 110, 219] },
      { track: "Daytona - Road", minutes: 360, alt: [360, 720, 1440], altKey: "minutes" },
      { track: "Road Atlanta", minutes: 150, alt: [150, 300, 600], altKey: "minutes" },
      { track: "N\u00fcrburgring - 24h", minutes: 360, alt: [360, 720, 1440], altKey: "minutes" },
      { track: "Monza - Full", laps: 43, alt: [43, 86, 173] }
    ],
    classes: [{"name":"GT1 prototypes","pp":800,"cars":["McLaren F1 GTR Race Car '97","CLK-LM '98","GT-One (TS020) '99"]},{"name":"GT","pp":700,"cars":["911 996 GT1 Strassenversion '97","Viper GTS '02","911 Carrera RS CS (993) '95"]}],
    grid: [
      { no: 41, car: "McLaren F1 GTR Race Car '97", name: "T. Sugden", first: "Tim", last: "Sugden", nat: "GBR", team: "GTC / Gulf Team Davidoff" },
      { no: 40, car: "McLaren F1 GTR Race Car '97", name: "T. Bscher", first: "Thomas", last: "Bscher", nat: "DEU", team: "GTC / Gulf Team Davidoff" },
      { no: 35, car: "CLK-LM '98", name: "M. Webber", first: "Mark", last: "Webber", nat: "AUS", team: "AMG-Mercedes" },
      { no: 36, car: "CLK-LM '98", name: "R. Zonta", first: "Ricardo", last: "Zonta", nat: "BRA", team: "AMG-Mercedes" },
      { no: 27, car: "GT-One (TS020) '99", name: "K. Tsuchiya", first: "Keiichi", last: "Tsuchiya", nat: "JPN", team: "Toyota Motorsport" },
      { no: 28, car: "GT-One (TS020) '99", name: "M. Brundle", first: "Martin", last: "Brundle", nat: "GBR", team: "Toyota Motorsport" },
      { no: 25, car: "911 996 GT1 Strassenversion '97", name: "B. Wollek", first: "Bob", last: "Wollek", nat: "FRA", team: "Porsche AG" },
      { no: 26, car: "911 996 GT1 Strassenversion '97", name: "S. Ortelli", first: "Stéphane", last: "Ortelli", nat: "MCO", team: "Porsche AG" },
      { no: 50, car: "Viper GTS '02", name: "M. Duez", first: "Marc", last: "Duez", nat: "BEL", team: "Viper Team ORECA" },
      { no: 51, car: "Viper GTS '02", name: "O. Beretta", first: "Olivier", last: "Beretta", nat: "MCO", team: "Viper Team ORECA" },
      { no: 52, car: "Viper GTS '02", name: "L. Drudi", first: "Luca", last: "Drudi", nat: "ITA", team: "Viper Team ORECA" },
      { no: 53, car: "Viper GTS '02", name: "D. Donohue", first: "David", last: "Donohue", nat: "USA", team: "Viper Team ORECA" },
      { no: 55, car: "Viper GTS '02", name: "G. Gomes", first: "Gonçalo", last: "Gomes", nat: "PRT", team: "Chamberlain Engineering" },
      { no: 56, car: "Viper GTS '02", name: "H. Hugenholtz", first: "Hans", last: "Hugenholtz", nat: "NLD", team: "Chamberlain Engineering" },
      { no: 64, car: "911 Carrera RS CS (993) '95", name: "C. Hurtgen", first: "Claudia", last: "Hürtgen", nat: "DEU", team: "Roock Racing" },
      { no: 60, car: "911 Carrera RS CS (993) '95", name: "C. Rosenblad", first: "Carl", last: "Rosenblad", nat: "SWE", team: "Chereau Sports / Larbre Competition" },
      { no: 61, car: "911 Carrera RS CS (993) '95", name: "B. Muller", first: "Bernhard", last: "Müller", nat: "DEU", team: "Krauss Race Sports" },
      { no: 69, car: "911 Carrera RS CS (993) '95", name: "M. Nourry", first: "Michel", last: "Nourry", nat: "FRA", team: "M. Nourry" },
      { no: 70, car: "911 Carrera RS CS (993) '95", name: "F. Konrad", first: "Franz", last: "Konrad", nat: "AUT", team: "Konrad Motorsport" },
      { no: 71, car: "911 Carrera RS CS (993) '95", name: "M. Maisonneuve", first: "Michel", last: "Maisonneuve", nat: "FRA", team: "Estoril Racing" }
    ] },

  { id: 'HIST-GRA', tier: 'HIST', short: "Gr. A", tagline: "Touring cars at their wildest, with big power, tight packs, and no quarter given. Keep your paint on while everyone around you leaves theirs behind.", name: "1987 World Touring Car Championship", start: { of: 20 }, perCircuit: 1,
    races: [
      { track: "Mount Panorama", laps: 40, alt: [40, 80, 161] },
      { track: "Suzuka Circuit", laps: 22, alt: [22, 43, 86] },
      { track: "Fuji Speedway - Full", laps: 27, alt: [27, 54, 109] },
      { track: "Autopolis - Full", laps: 16, alt: [16, 32, 64] },
      { track: "Tsukuba Circuit", laps: 18, alt: [18, 36, 72] },
      { track: "Sugo", laps: 21, alt: [21, 42, 84] },
      { track: "Spa-Francorchamps", laps: 18, alt: [18, 36, 71] },
      { track: "N\u00fcrburgring - GP", laps: 24, alt: [24, 48, 97] },
      { track: "Brands Hatch - GP", laps: 32, alt: [32, 64, 128] }
    ],
    classes: [{"name":"Group A","pp":600,"cars":["Skyline GTS-R (R31) '87","Supra 3.0 GT Turbo A '88","240 SE Estate '93","BMW M3 '89","Sprinter Trueno 1600GT APEX (AE86) '83","Corolla Levin 1600GT APEX (AE86) '83","Civic Si Group A version '87"]}],
    grid: [
      { no: 15, car: "Skyline GTS-R (R31) '87", name: "J. Bowe", first: "John", last: "Bowe", nat: "AUS", team: "Peter Jackson Nissan Racing" },
      { no: 23, car: "Skyline GTS-R (R31) '87", name: "A. Olofsson", first: "Anders", last: "Olofsson", nat: "SWE", team: "Nismo" },
      { no: 24, car: "Skyline GTS-R (R31) '87", name: "G. Bowkett", first: "Graeme", last: "Bowkett", nat: "NZL", team: "Team Nissan Racing" },
      { no: 14, car: "Supra 3.0 GT Turbo A '88", name: "H. Heyer", first: "Hans", last: "Heyer", nat: "DEU", team: "Bastos Toyota Team" },
      { no: 37, car: "Supra 3.0 GT Turbo A '88", name: "G. Lees", first: "Geoff", last: "Lees", nat: "GBR", team: "Minolta Supra TOM's" },
      { no: 36, car: "Supra 3.0 GT Turbo A '88", name: "M. Baldi", first: "Mauro", last: "Baldi", nat: "ITA", team: "TOM's" },
      { no: 2, car: "240 SE Estate '93", name: "T. Lindstrom", first: "Thomas", last: "Lindström", nat: "SWE", team: "RAS Sport" },
      { no: 63, car: "BMW M3 '89", name: "F. Giroix", first: "Fabien", last: "Giroix", nat: "FRA", team: "Garage du Bac" },
      { no: 48, car: "BMW M3 '89", name: "E. Van de Poele", first: "Eric", last: "van de Poele", nat: "BEL", team: "Waterloo Motors / Lease Plan" },
      { no: 42, car: "BMW M3 '89", name: "G. Brancatelli", first: "Gianfranco", last: "Brancatelli", nat: "ITA", team: "CiBiEmme" },
      { no: 44, car: "BMW M3 '89", name: "J. Richards", first: "Jim", last: "Richards", nat: "NZL", team: "JPS Team BMW" },
      { no: 46, car: "BMW M3 '89", name: "R. Ratzenberger", first: "Roland", last: "Ratzenberger", nat: "AUT", team: "Schnitzer Motorsport" },
      { no: 111, car: "Sprinter Trueno 1600GT APEX (AE86) '83", name: "H. Yokoshima", first: "Hisashi", last: "Yokoshima", nat: "JPN", team: "Trampio" },
      { no: 107, car: "Sprinter Trueno 1600GT APEX (AE86) '83", name: "M. Sekiya", first: "Masanori", last: "Sekiya", nat: "JPN", team: "TOM's Minolta" },
      { no: 170, car: "Corolla Levin 1600GT APEX (AE86) '83", name: "Y. Ishibashi", first: "Yoshimi", last: "Ishibashi", nat: "JPN", team: "NOVA" },
      { no: 114, car: "Corolla Levin 1600GT APEX (AE86) '83", name: "H. Matsuda", first: "Hideshi", last: "Matsuda", nat: "JPN", team: "TOM's / Leyton House" },
      { no: 116, car: "Civic Si Group A version '87", name: "O. Nakako", first: "Osamu", last: "Nakako", nat: "JPN", team: "Mugen Motul Civic" },
      { no: 168, car: "Civic Si Group A version '87", name: "K. Mizokawa", first: "Ken", last: "Mizokawa", nat: "JPN", team: "Yamato Civic" },
      { no: 115, car: "Civic Si Group A version '87", name: "T. Suzuki", first: "Toshio", last: "Suzuki", nat: "JPN", team: "EPSON Civic" },
      { no: 185, car: "Civic Si Group A version '87", name: "Y. Muramatsu", first: "Yasuo", last: "Muramatsu", nat: "JPN", team: "Cabin Racing" }
    ] },

  { id: 'HIST-DTM', tier: 'HIST', short: "DTM", tagline: "Germany's touring-car showdown: factory teams, sharp suits, and elbows out. Make the manufacturers remember your number.", name: "1993 Deutsche Tourenwagen Meisterschaft", start: { of: 20 }, perCircuit: 1,
    races: [
      { track: "N\u00fcrburgring - Sprint", laps: 7, alt: [7, 14, 27] },
      { track: "Deep Forest Raceway", laps: 6, alt: [6, 12, 24] },
      { track: "Alsace - Village", laps: 4, alt: [4, 9, 18] },
      { track: "Eiger Nordwand", laps: 10, alt: [10, 20, 41] },
      { track: "Spa-Francorchamps", laps: 4, alt: [4, 7, 14] },
      { track: "N\u00fcrburgring - 24h", laps: 1, alt: [1, 2, 4] },
      { track: "Red Bull Ring - Full", laps: 6, alt: [6, 12, 23] },
      { track: "Monza - Full", laps: 4, alt: [4, 8, 17] },
      { track: "Lago Maggiore - West", laps: 6, alt: [6, 12, 24] },
      { track: "N\u00fcrburgring - GP", laps: 5, alt: [5, 10, 19] }
    ],
    classes: [{"name":"DTM","pp":625,"cars":["155 2.5 V6 TI '93","Sierra Cosworth RS 500 '87","Supra 3.0 GT Turbo A '88","Chaser Tourer V '97","Mark II Tourer V '97","M3 Sport Evolution '89","190 E 2.5-16 Evolution II '91"]}],
    grid: [
      { no: 30, car: "Sierra Cosworth RS 500 '87", name: "K. Niedzwiedz", first: "Klaus", last: "Niedzwiedz", nat: "DEU", team: "Ford Motorsport Eggenberger" },
      { no: 25, car: "Sierra Cosworth RS 500 '87", name: "F. Biela", first: "Frank", last: "Biela", nat: "DEU", team: "Ford-Grab Motorsport" },
      { no: 8, car: "Sierra Cosworth RS 500 '87", name: "A. Ferte", first: "Alain", last: "Ferté", nat: "FRA", team: "Wurth Wolf Racing Team" },
      { no: 46, car: "Sierra Cosworth RS 500 '87", name: "P. Dieudonne", first: "Pierre", last: "Dieudonné", nat: "BEL", team: "Ford Ringshausen Motorsport" },
      { no: 50, car: "Supra 3.0 GT Turbo A '88", name: "P. Muller", first: "Philipp", last: "Müller", nat: "CHE", team: "Bemani Motorenbau" },
      { no: 44, car: "Chaser Tourer V '97", name: "H.J. Stuck", first: "Hans-Joachim", last: "Stuck", nat: "DEU", team: "Schmidt Motorsport" },
      { no: 45, car: "Chaser Tourer V '97", name: "W. Rohrl", first: "Walter", last: "Röhrl", nat: "DEU", team: "Schmidt Motorsport" },
      { no: 37, car: "Mark II Tourer V '97", name: "V. Strycek", first: "Volker", last: "Strycek", nat: "DEU", team: "Irmscher Motorsport" },
      { no: 15, car: "M3 Sport Evolution '89", name: "R. Ravaglia", first: "Roberto", last: "Ravaglia", nat: "ITA", team: "Schnitzer" },
      { no: 10, car: "M3 Sport Evolution '89", name: "S. Soper", first: "Steve", last: "Soper", nat: "GBR", team: "Scuderia Bigazzi" },
      { no: 20, car: "M3 Sport Evolution '89", name: "W. Gardner", first: "Wayne", last: "Gardner", nat: "AUS", team: "Linder Rennsport" },
      { no: 42, car: "M3 Sport Evolution '89", name: "C. Euser", first: "Cor", last: "Euser", nat: "NLD", team: "Marlboro BMW Dealer Team" },
      { no: 48, car: "M3 Sport Evolution '89", name: "O. Vanicek", first: "Oldřich", last: "Vaníček", nat: "CZE", team: "Team Vanicek" },
      { no: 4, car: "190 E 2.5-16 Evolution II '91", name: "B. Schneider", first: "Bernd", last: "Schneider", nat: "DEU", team: "AMG Motorenbau" },
      { no: 6, car: "190 E 2.5-16 Evolution II '91", name: "K. Rosberg", first: "Keke", last: "Rosberg", nat: "FIN", team: "AMG Motorenbau" },
      { no: 18, car: "190 E 2.5-16 Evolution II '91", name: "K. Thiim", first: "Kurt", last: "Thiim", nat: "DNK", team: "Zakspeed" },
      { no: 29, car: "190 E 2.5-16 Evolution II '91", name: "K. Wendlinger", first: "Karl", last: "Wendlinger", nat: "AUT", team: "Star-Marko RSM" },
      { no: 65, car: "190 E 2.5-16 Evolution II '91", name: "M. Schumacher", first: "Michael", last: "Schumacher", nat: "DEU", team: "HWA AG" },
      { no: 7, car: "155 2.5 V6 TI '93", name: "A. Nannini", first: "Alessandro", last: "Nannini", nat: "ITA", team: "Alfa Corse" },
      { no: 14, car: "155 2.5 V6 TI '93", name: "C. Danner", first: "Christian", last: "Danner", nat: "DEU", team: "Schubel Engineering" }
    ] },

  { id: 'HIST-JGTC', tier: 'HIST', short: "JGTC", tagline: "Japan's GT heavyweights run nose to tail at Fuji and Suzuka. Hold your line and the grid belongs to you.", name: "1999 All Japan Grand Touring Car Championship", start: { of: 20 }, perCircuit: 1,
    races: [
      { track: "Suzuka Circuit", laps: 13, alt: [13, 26, 52] },
      { track: "Fuji Speedway - Full", laps: 27, alt: [27, 54, 109] },
      { track: "Sugo", laps: 21, alt: [21, 42, 84] },
      { track: "Autopolis - Full", laps: 16, alt: [16, 32, 64] },
      { track: "Tsukuba Circuit", laps: 12, alt: [12, 24, 48] },
      { track: "High Speed Ring", laps: 17, alt: [17, 34, 69] },
      { track: "Kyoto - Yamagiwa+Miyabi", laps: 11, alt: [11, 22, 44] },
      { track: "Tokyo - East", laps: 10, alt: [10, 20, 41] }
    ],
    classes: [{"name":"GT500","pp":700,"cars":["GT-R GT500 '99","Supra GT500 '97","NSX GT500 '00","F1 GTR - BMW '95"]},{"name":"GT300","pp":650,"cars":["FD3S RX-7","911 Carrera RS CS (993) '95","BMW M3 '97","MR2 GT-S '97","Viper GTS '02","FTO GP Version R '97","Countach 25th Anniversary '88","Impreza 22B-STi '98","Diablo GT '00","F355 Berlinetta '94","Silvia K's Type S (S14) '94","Celica GT-Four (ST205) '95","Sprinter Trueno 1600GT APEX (AE86) '83"]}],
    grid: [
      { no: 1, car: "GT-R GT500 '99", name: "E. Comas", first: "Érik", last: "Comas", nat: "FRA", team: "Pennzoil Nismo" },
      { no: 2, car: "GT-R GT500 '99", name: "M. Krumm", first: "Michael", last: "Krumm", nat: "DEU", team: "ARTA Nismo" },
      { no: 36, car: "Supra GT500 '97", name: "M. Sekiya", first: "Masanori", last: "Sekiya", nat: "JPN", team: "Toyota Team TOM'S" },
      { no: 6, car: "Supra GT500 '97", name: "W. Gardner", first: "Wayne", last: "Gardner", nat: "AUS", team: "Esso Toyota Team LeMans" },
      { no: 16, car: "NSX GT500 '00", name: "R. Michigami", first: "Ryo", last: "Michigami", nat: "JPN", team: "Castrol Mugen" },
      { no: 64, car: "NSX GT500 '00", name: "T. Coronel", first: "Tom", last: "Coronel", nat: "NLD", team: "Mobil 1 Nakajima Racing" },
      { no: 7, car: "FD3S RX-7", name: "T. Yamano", first: "Tetsuya", last: "Yamano", nat: "JPN", team: "RE Amemiya Racing" },
      { no: 9, car: "911 Carrera RS CS (993) '95", name: "T. Tokada", first: "Teruyuki", last: "Tokada", nat: "JPN", team: "Team Daikokuya" },
      { no: 21, car: "BMW M3 '97", name: "D. Ito", first: "Daisuke", last: "Itō", nat: "JPN", team: "Hitotsuyama Racing" },
      { no: 25, car: "MR2 GT-S '97", name: "M. Nitta", first: "Morio", last: "Nitta", nat: "JPN", team: "Momo Corse Racing Team" },
      { no: 30, car: "F1 GTR - BMW '95", name: "H. Okada", first: "Hideki", last: "Okada", nat: "JPN", team: "Team Take One" },
      { no: 55, car: "Viper GTS '02", name: "D. Schwager", first: "Dominik", last: "Schwager", nat: "DEU", team: "Team Taisan Advan" },
      { no: 61, car: "FTO GP Version R '97", name: "R. Firman", first: "Ralph", last: "Firman", nat: "IRL", team: "Team Taeivon Ralliart" },
      { no: 69, car: "Countach 25th Anniversary '88", name: "S. Young", first: "Steve", last: "Young", nat: "GBR", team: "Team Sri Lanka" },
      { no: 77, car: "Impreza 22B-STi '98", name: "K. Kobayashi", first: "Katsuo", last: "Kobayashi", nat: "JPN", team: "Cusco Racing" },
      { no: 88, car: "Diablo GT '00", name: "N. Furuya", first: "Naohiro", last: "Furuya", nat: "JPN", team: "JLOC" },
      { no: 111, car: "F355 Berlinetta '94", name: "J. Ikura", first: "Junichi", last: "Ikura", nat: "JPN", team: "Team Gainer" },
      { no: 14, car: "Silvia K's Type S (S14) '94", name: "T. Kozai", first: "Tetsuo", last: "Kozai", nat: "JPN", team: "Alta Racing Team" },
      { no: 19, car: "Celica GT-Four (ST205) '95", name: "M. Orido", first: "Manabu", last: "Orido", nat: "JPN", team: "Racing Project Bandoh" },
      { no: 86, car: "Sprinter Trueno 1600GT APEX (AE86) '83", name: "M. Tanaka", first: "Minoru", last: "Tanaka", nat: "JPN", team: "KRAFT" }
    ] },

  { id: 'HIST-NSCR', tier: 'HIST', short: "NASCAR", tagline: "Stock cars, big engines, and bigger egos on the high banks. Take on the legends of the seventies on their own turf.", name: "1971 NASCAR Winston Cup Series", start: { of: 20 }, perCircuit: 1,
    races: [
      { track: "Northern Isle Speedway", laps: 110, alt: [110, 220, 445] },
      { track: "Daytona - Tri-Oval", laps: 50, alt: [50, 100, 200] },
      { track: "Blue Moon Bay - Full", laps: 30, alt: [30, 60, 125] },
      { track: "SS Route X", laps: 3, alt: [3, 6, 13] },
      { track: "Willow Springs - Big Willow", laps: 25, alt: [25, 50, 100] },
      { track: "Broad Bean", laps: 60, alt: [60, 120, 240] },
      { track: "High Speed Ring", laps: 45, alt: [45, 90, 185] },
      { track: "Lake Louise - Tri-Oval", laps: 65, alt: [65, 130, 260] }
    ],
    rules: { restriction: "Stock cars: no superchargers, weight reduction, or aero", pp: 580, tire: "RH", tireMax: false, conditions: "No superchargers, no weight reduction, no aero parts", detail: "Every car runs Racing Hard tires and holds to a 580 PP limit. Superchargers, weight reduction, and aero parts are not allowed. Not enforced by the app; this is a reminder." },
    grid: [
      { no: 40, car: "Superbird '70", name: "P. Hamilton", first: "Pete", last: "Hamilton", nat: "USA", team: "Petty Enterprises" },
      { no: 43, car: "Superbird '70", name: "R. Petty", first: "Richard", last: "Petty", nat: "USA", team: "Petty Enterprises" },
      { no: 6, car: "Superbird '70", name: "B. Baker", first: "Buddy", last: "Baker", nat: "USA", team: "Owens Racing" },
      { no: 71, car: "Charger R/T 426 Hemi '68", name: "B. Isaac", first: "Bobby", last: "Isaac", nat: "USA", team: "Nord Krauskopf" },
      { no: 30, car: "Charger R/T 426 Hemi '68", name: "D. Marcis", first: "Dave", last: "Marcis", nat: "USA", team: "Marcis Auto Racing" },
      { no: 99, car: "Challenger R/T '70", name: "R. Brickhouse", first: "Richard", last: "Brickhouse", nat: "USA", team: "Ray Nichels" },
      { no: 12, car: "Chevelle SS 454 '70", name: "B. Allison", first: "Bobby", last: "Allison", nat: "USA", team: "Howard & Egerton Racing" },
      { no: 8, car: "Super Bee '70", name: "B. Watson", first: "Bobby", last: "Watson", nat: "USA", team: "Ranier-Lundy Racing" },
      { no: 54, car: "Chevelle SS 454 '70", name: "L. Pond", first: "Lennie", last: "Pond", nat: "USA", team: "Ronnie Elder" },
      { no: 72, car: "Chevelle SS 454 '70", name: "B. Parsons", first: "Benny", last: "Parsons", nat: "USA", team: "L.G. DeWitt Racing" },
      { no: 39, car: "Chevelle SS 454 '70", name: "F. Hassler", first: "Friday", last: "Hassler", nat: "USA", team: "James Hanley" },
      { no: 55, car: "Camaro Z28 '69", name: "T. Lund", first: "Tiny", last: "Lund", nat: "USA", team: "Ronnie Hopkins" },
      { no: 17, car: "Mustang Boss 429 '69", name: "D. Pearson", first: "David", last: "Pearson", nat: "USA", team: "Holman-Moody" },
      { no: 98, car: "Mustang Boss 429 '69", name: "L. Yarbrough", first: "LeeRoy", last: "Yarbrough", nat: "USA", team: "Junior Johnson" },
      { no: 11, car: "Mustang Mach 1 '71", name: "A. Foyt", first: "A. J.", last: "Foyt", nat: "USA", team: "Wood Brothers" },
      { no: 21, car: "Mustang Mach 1 '71", name: "C. Yarborough", first: "Cale", last: "Yarborough", nat: "USA", team: "Wood Brothers" },
      { no: 36, car: "GTO 'The Judge' '69", name: "H. Bailey", first: "H. B.", last: "Bailey", nat: "USA", team: "H. B. Bailey" },
      { no: 22, car: "Challenger R/T '70", name: "D. Brooks", first: "Dick", last: "Brooks", nat: "USA", team: "Crawford Racing" },
      { no: 48, car: "GTO 'The Judge' '69", name: "J. Hylton", first: "James", last: "Hylton", nat: "USA", team: "Hylton Engineering" },
      { no: 70, car: "GTO 'The Judge' '69", name: "J. McDuffie", first: "John", last: "McDuffie", nat: "USA", team: "McDuffie Racing" }
    ] },

  { id: 'HIST-F1', tier: 'HIST', short: "F1", tagline: "The era of active suspension and traction control, with the biggest names in the sport on the grid. Rewrite the season the way it should have gone.", name: "1993 Formula 1 World Championship", start: { of: 20 }, perCircuit: 1,
    races: [
      { track: "Watkins Glen - Long", laps: 14, alt: [14, 28, 57] },
      { track: "Interlagos", laps: 18, alt: [18, 36, 71] },
      { track: "Goodwood", laps: 20, alt: [20, 40, 80] },
      { track: "Deep Forest Raceway", laps: 18, alt: [18, 36, 72] },
      { track: "Barcelona - Full", laps: 16, alt: [16, 32, 65] },
      { track: "Eiger Nordwand", laps: 25, alt: [25, 50, 100] },
      { track: "Gilles Villeneuve", laps: 17, alt: [17, 34, 69] },
      { track: "Lago Maggiore - West", laps: 18, alt: [18, 37, 74] },
      { track: "Brands Hatch - GP", laps: 20, alt: [20, 40, 79] },
      { track: "N\u00fcrburgring - GP", laps: 15, alt: [15, 30, 60] },
      { track: "Red Bull Ring - Full", laps: 18, alt: [18, 36, 71] },
      { track: "Spa-Francorchamps", laps: 11, alt: [11, 22, 44] },
      { track: "Monza - Full", laps: 13, alt: [13, 26, 53] },
      { track: "Trial Mountain Rev", laps: 14, alt: [14, 28, 57] },
      { track: "Suzuka Circuit", laps: 13, alt: [13, 26, 53] },
      { track: "Mount Panorama", laps: 12, alt: [12, 24, 48] }
    ],
    // chassis is the row's car; engine is the real 1993 label; nose is the in-game nose (A, B or stock); swap = engine swapped in (the chassis default is not used)
    teams: {
      "McLaren-Ford": { engine: "Ford HBE7/HBA8 3.5 V8", nose: "B", swap: true },
      "Williams-Renault": { engine: "Renault RS5 3.5 V10", nose: "stock", swap: true },
      "Ferrari": { engine: "Ferrari Tipo 041 3.5 V12", nose: "A", swap: false },
      "Ligier-Renault": { engine: "Renault RS5 3.5 V10", nose: "stock", swap: true },
      "Sauber": { engine: "Ilmor 2175A/B 3.5 V10", nose: "B", swap: true },
      "Jordan-Hart": { engine: "Hart 1035 3.5 V10", nose: "A", swap: true },
      "Benetton-Ford": { engine: "Ford HBA7/HBA8 3.5 V8", nose: "A", swap: false },
      "Footwork-Mugen-Honda": { engine: "Mugen-Honda MF-351HB 3.5 V10", nose: "B", swap: true },
      "Lotus-Ford": { engine: "Ford HBD6 3.5 V8", nose: "B", swap: false },
      "Tyrrell-Yamaha": { engine: "Yamaha OX10A 3.5 V10", nose: "stock", swap: true }
    },
    classes: [{"name":"Formula 1","pp":976,"cars":["F3500-A","F3500-B"]}],
    grid: [
      { no: 8, car: "F3500-A", name: "A. Senna", first: "Ayrton", last: "Senna", nat: "BRA", team: "McLaren-Ford" },
      { no: 7, car: "F3500-A", name: "M. Andretti", first: "Michael", last: "Andretti", nat: "USA", team: "McLaren-Ford" },
      { no: 0, car: "F3500-A", name: "D. Hill", first: "Damon", last: "Hill", nat: "GBR", team: "Williams-Renault" },
      { no: 2, car: "F3500-A", name: "A. Prost", first: "Alain", last: "Prost", nat: "FRA", team: "Williams-Renault" },
      { no: 27, car: "F3500-A", name: "J. Alesi", first: "Jean", last: "Alesi", nat: "FRA", team: "Ferrari" },
      { no: 28, car: "F3500-A", name: "G. Berger", first: "Gerhard", last: "Berger", nat: "AUT", team: "Ferrari" },
      { no: 25, car: "F3500-A", name: "M. Brundle", first: "Martin", last: "Brundle", nat: "GBR", team: "Ligier-Renault" },
      { no: 26, car: "F3500-A", name: "M. Blundell", first: "Mark", last: "Blundell", nat: "GBR", team: "Ligier-Renault" },
      { no: 29, car: "F3500-A", name: "K. Wendlinger", first: "Karl", last: "Wendlinger", nat: "AUT", team: "Sauber" },
      { no: 30, car: "F3500-A", name: "J.J. Lehto", first: "Jyrki Juhani", last: "Lehto", nat: "FIN", team: "Sauber" },
      { no: 14, car: "F3500-A", name: "R. Barrichello", first: "Rubens", last: "Barrichello", nat: "BRA", team: "Jordan-Hart" },
      { no: 15, car: "F3500-A", name: "T. Boutsen", first: "Thierry", last: "Boutsen", nat: "BEL", team: "Jordan-Hart" },
      { no: 5, car: "F3500-B", name: "M. Schumacher", first: "Michael", last: "Schumacher", nat: "DEU", team: "Benetton-Ford" },
      { no: 6, car: "F3500-B", name: "R. Patrese", first: "Riccardo", last: "Patrese", nat: "ITA", team: "Benetton-Ford" },
      { no: 9, car: "F3500-B", name: "D. Warwick", first: "Derek", last: "Warwick", nat: "GBR", team: "Footwork-Mugen-Honda" },
      { no: 10, car: "F3500-B", name: "A. Suzuki", first: "Aguri", last: "Suzuki", nat: "JPN", team: "Footwork-Mugen-Honda" },
      { no: 12, car: "F3500-B", name: "J. Herbert", first: "Johnny", last: "Herbert", nat: "GBR", team: "Lotus-Ford" },
      { no: 11, car: "F3500-B", name: "A. Zanardi", first: "Alex", last: "Zanardi", nat: "ITA", team: "Lotus-Ford" },
      { no: 3, car: "F3500-B", name: "U. Katayama", first: "Ukyo", last: "Katayama", nat: "JPN", team: "Tyrrell-Yamaha" },
      { no: 4, car: "F3500-B", name: "A. de Cesaris", first: "Andrea", last: "de Cesaris", nat: "ITA", team: "Tyrrell-Yamaha" }
    ] }
  );

  // Race length. The sheet gives each race three lengths, [Medium, Long, Real] below, and the Real one is the series' full distance. A fourth, Short, is
  // a twelfth of Real (laps never below 1, or 2 once Real is 8 laps or more; minutes in whole 5s) and is put first unless it would not be shorter than
  // Medium (the one-lap Nurburgring 24h), in which case the list stays [Medium, Long, Real]. A grid so listed has `lens: 4`, which makes the picker
  // read its lists from the END (Real last, then Long, then Medium, then Short) so a race with no Short still answers to all four labels.
  // Medium (index 1) is the default; `defLen` says so.
  D.licenses.championships.forEach(function(c){
    if(c.tier !== 'HIST') return;
    var any = false;
    c.races.forEach(function(r){
      if(!r.alt) return;
      var real = r.alt[r.alt.length - 1], timed = r.altKey === 'minutes', s = timed ? (Math.round(real / 12 / 5) * 5 || 5) : Math.max(real >= 8 ? 2 : 1, Math.round(real / 12));
      if(s < r.alt[0]) r.alt = [s].concat(r.alt);
      any = true;
    });
    if(any){ c.lens = 4; c.defLen = 1; }
  });

  // The car tune a series requires, as the game's own screens list it, in the game's order (the pop-up's "Car setup"). Tires are not here: a series' tire is the one
  // `rules.tire` every series carries. A restrictor or ECU at 100%, and gears left at default, are implied unless a series says so. Each gear is [ratio, top speed at that gear];
  // a car with more gears simply lists more. Where the sheet pairs a value for the AI car and the player's car, the AI value is the one kept.
  var PORSCHE_CUP = { bodyHeight: [88, 89], topSpeed: 'Default', gears: [[3.154, 112], [2.353, 150], [1.850, 191], [1.530, 231], [1.280, 276], [1.101, 321], [0.971, 373]], final: 3.438, pr: 93, weightReduction: 'Stage 1' };
  var TIRES = { 'T1O-F3': 'RS', 'SUP-F2': 'RS', 'SUP-SF': 'RS', 'T3C-EU': 'RH', 'T3C-AP': 'RH', 'T3C-AM': 'RH', 'T1C-SUPERCUP': 'RH' };
  var SF_SETUP = {
    'T3C-EU': PORSCHE_CUP, 'T3C-AP': PORSCHE_CUP, 'T3C-AM': PORSCHE_CUP, 'T1C-SUPERCUP': PORSCHE_CUP,
    'T4C-AM': { antiRollBar: [5, 5], naturalFrequency: [2.85, 2.90], gearsDefault: true, ballast: 112, ballastPos: 0 },
    'T1O-F3': { aero: [1200, 1600], topSpeed: 350, gears: [[4.045, 77], [2.986, 105], [2.257, 139], [1.765, 178], [1.435, 219], [1.189, 283]], final: 3.817, ecu: 71, ballast: 58, ballastPos: 0, pr: 84, antiLag: 'Strong' },
    'SUP-F2': { aero: [1260, 1680], topSpeed: 350, gears: [[3.415, 94], [2.503, 128], [1.909, 168], [1.515, 212], [1.234, 260], [1.036, 331]], final: 3.739, ecu: 99, ballast: 125, ballastPos: 0, antiLag: 'Strong' },
    'SUP-SF': {}
  };
  D.licenses.championships.forEach(function(c){
    if(!SF_SETUP[c.id]) return;
    if(TIRES[c.id]) c.rules = Object.assign({}, c.rules, { tire: TIRES[c.id] });
    if(Object.keys(SF_SETUP[c.id]).length) c.setup = SF_SETUP[c.id];
  });
  // Series that run their car as delivered (PP "stock", the same word a league uses), and the tire a series mandates where its sheet names one.
  [ 'T4C-JP', 'T4C-EU' ].forEach(function(id){
    var c = D.licenses.championships.filter(function(x){ return x.id === id; })[0];
    if(c) c.rules = Object.assign({}, c.rules, { pp: 'stock' });
  });
})(window.GT7Data);

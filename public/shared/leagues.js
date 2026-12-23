// The bet format does not name the league, so it is guessed from the teams.
// Clubs move between divisions: whatever the admin picks when publishing is
// remembered per team and wins over this starting list.
const TEAMS = {
  'Premier League': 'Arsenal, Aston Villa, Bournemouth, Brentford, Brighton, Chelsea, Crystal Palace, Everton, Fulham, Leeds, Liverpool, Manchester City, Man City, Manchester United, Man Utd, Man United, Newcastle, Nottingham Forest, Sunderland, Tottenham, Coventry, Ipswich',
  'La Liga': 'Alaves, Athletic Club, Athletic Bilbao, Atletico Madrid, Barcelona, Celta Vigo, Elche, Espanyol, Getafe, Levante, Osasuna, Rayo Vallecano, Real Betis, Betis, Real Madrid, Real Sociedad, Sevilla, Valencia, Villarreal',
  'Serie A': 'Atalanta, Bologna, Cagliari, Como, Fiorentina, Frosinone, Genoa, Inter, Inter Milan, Juventus, Lazio, Lecce, Milan, AC Milan, Napoli, Parma, Roma, AS Roma, Sassuolo, Torino, Udinese',
  Bundesliga: 'Augsburg, Bayer Leverkusen, Leverkusen, Bayern Munich, Bayern Munchen, Borussia Dortmund, Dortmund, Monchengladbach, Borussia Monchengladbach, Eintracht Frankfurt, Frankfurt, Freiburg, Hamburg, Hamburger SV, Hoffenheim, Koln, FC Koln, Mainz, Mainz 05, RB Leipzig, Leipzig, Schalke 04, Schalke, Stuttgart, Union Berlin, Werder Bremen',
  'Ligue 1': 'Angers, Auxerre, Brest, Le Havre, Lens, Lille, Lorient, Lyon, Marseille, Monaco, Nice, Paris FC, PSG, Paris Saint-Germain, Rennes, Strasbourg, Toulouse',
  Eredivisie: 'Ajax, AZ, AZ Alkmaar, Feyenoord, Fortuna Sittard, Go Ahead Eagles, Groningen, Heerenveen, NEC, NEC Nijmegen, PEC Zwolle, PSV, PSV Eindhoven, Sparta Rotterdam, Twente, Utrecht',
  Championship: 'Birmingham, Blackburn, Bristol City, Charlton, Derby, Middlesbrough, Millwall, Norwich, Portsmouth, Preston, QPR, Sheffield United, Stoke, Swansea, Watford, West Brom, Wrexham',
  'Scottish Premiership': 'Aberdeen, Celtic, Dundee, Dundee United, Falkirk, Hearts, Hibernian, Kilmarnock, Motherwell, Rangers, St Mirren',
  Superliga: 'AGF, Aarhus, Brondby, FC Copenhagen, Copenhagen, Midtjylland, FC Midtjylland, Nordsjaelland, FC Nordsjaelland, OB, Odense, Randers, Silkeborg, Viborg, Sonderjyske',
  'Brasileiro Serie A': 'Atletico Mineiro, Bahia, Botafogo, Corinthians, Cruzeiro, Flamengo, Fluminense, Gremio, Internacional, Palmeiras, Red Bull Bragantino, Santos, Sao Paulo, Vasco da Gama, Vasco, Vitoria',
  MLS: 'Atlanta United, Austin FC, Charlotte FC, Chicago Fire, Columbus Crew, FC Cincinnati, FC Dallas, Inter Miami, LA Galaxy, Los Angeles FC, LAFC, Nashville SC, New York City FC, New York Red Bulls, Orlando City, Philadelphia Union, Portland Timbers, Seattle Sounders, Toronto FC, Vancouver Whitecaps',
};
export const CUPS = ['Champions League', 'Europa League', 'Conference League', 'FA Cup', 'League Cup', 'Domestic cup', 'International'];
export const LEAGUES = [...Object.keys(TEAMS), ...CUPS];

export const teamKey = (name) => String(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/ø/gi, 'o').replace(/æ/gi, 'ae').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const BY_TEAM = new Map();
for (const [league, teams] of Object.entries(TEAMS)) {
  for (const t of teams.split(', ')) BY_TEAM.set(teamKey(t), league);
}

// Returns '' when the two teams point to different leagues, so the admin decides.
export function guessLeague(home, away, learned = {}) {
  const find = (t) => {
    const key = teamKey(t);
    return (Object.hasOwn(learned, key) && learned[key]) || BY_TEAM.get(key) || '';
  };
  const a = find(home), b = find(away);
  if (a && b) return a === b ? a : '';
  return a || b;
}

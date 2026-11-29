// Parser für Quoten-CSVs von football-data.co.uk (z. B. https://www.football-data.co.uk/mmz4281/2627/D1.csv).
// Nimmt bwin-Schlussquoten (BWC*), sonst den Schnitt der Schlussquoten (AvgC*).
// Teamnamen der Bundesliga-Dateien -> Kicktipp-Namen; andere Ligen über eigene Zuordnung (teams).
export const FOOTBALL_DATA_TEAMS = {
  'Augsburg': 'FC Augsburg', 'Bayern Munich': 'FC Bayern München', 'Bochum': 'VfL Bochum', 'Darmstadt': 'SV Darmstadt 98',
  'Dortmund': 'Borussia Dortmund', 'Ein Frankfurt': 'Eintracht Frankfurt', 'Elversberg': 'SV Elversberg', 'FC Koln': '1. FC Köln',
  'Freiburg': 'SC Freiburg', 'Hamburg': 'Hamburger SV', 'Heidenheim': '1. FC Heidenheim 1846', 'Hoffenheim': '1899 Hoffenheim',
  'Holstein Kiel': 'Holstein Kiel', 'Leverkusen': 'Bayer 04 Leverkusen', "M'gladbach": 'Bor. Mönchengladbach', 'Mainz': 'FSV Mainz 05',
  'Paderborn': 'SC Paderborn 07', 'RB Leipzig': 'RB Leipzig', 'Schalke 04': 'FC Schalke 04', 'St Pauli': 'FC St. Pauli',
  'Stuttgart': 'VfB Stuttgart', 'Union Berlin': '1. FC Union Berlin', 'Werder Bremen': 'Werder Bremen', 'Wolfsburg': 'VfL Wolfsburg',
};

export function parseFootballData(csv, teams = FOOTBALL_DATA_TEAMS) {
  const [head, ...lines] = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(l => l.split(','));
  const col = name => head.indexOf(name);
  const unknown = new Set();
  const out = lines.flatMap(r => {
    const name = n => teams[r[col(n)]] ?? (unknown.add(r[col(n)]), null);
    const home = name('HomeTeam'), away = name('AwayTeam');
    const odds = p => ['H', 'D', 'A'].map(k => parseFloat(r[col(p + k)]));
    const [source, [h, d, a]] = [['bwin-Schlussquote', odds('BWC')], ['Schnitt der Schlussquoten', odds('AvgC')]].find(([, q]) => q.every(x => x > 1)) ?? [null, []];
    return home && away && source ? [{ home, away, goals: [+r[col('FTHG')], +r[col('FTAG')]], h, d, a, kind: source }] : [];
  });
  if (unknown.size) throw new Error(`Unbekannte Teamnamen in der CSV: ${[...unknown].join(', ')}`);
  return out;
}

// Gemeinsame Wertung für Browser und Tests. Bonus zählt nicht als Spieltipp.
export const sign = ([h, a]) => Math.sign(h - a);
export const category = (tip, result) => !result ? null : tip[0] === result[0] && tip[1] === result[1] ? 'exact'
  : sign(tip) !== sign(result) ? 'miss' : sign(tip) && tip[0] - tip[1] === result[0] - result[1] ? 'diff' : 'tend';
export function scoreTip(tip, result, scoring) {
  if (!result) return null;
  if (scoring?.type !== 'goal-deduction') return null;
  if (sign(tip) !== sign(result)) return 0;
  return Math.max(scoring.minimum, scoring.maximum - scoring.deduction * (Math.abs(tip[0] - result[0]) + Math.abs(tip[1] - result[1])));
}
export function buildStandings(data) {
  const byMatch = new Map(data.matches.map(m => [m.id, m]));
  const playedDays = [...new Set(data.matches.filter(m => m.result).map(m => m.matchday))].sort((a, b) => a - b);
  const per = new Map(data.players.map(p => [p.id, playedDays.map(() => 0)]));
  for (const t of data.tips) {
    const i = playedDays.indexOf(byMatch.get(t.match)?.matchday);
    if (i >= 0) per.get(t.player)[i] += t.points ?? 0;
  }
  const snapshots = new Map((data.standings ?? []).map(s => [s.matchday, new Map(s.players.map(p => [p.player, p]))]));
  const bonus = new Map(data.players.map(p => [p.id, snapshots.get(playedDays.at(-1))?.get(p.id)?.bonus ?? 0]));
  const cum = new Map(), wins = new Map();
  for (const p of data.players) {
    let points = 0, victories = 0;
    const totals = [], won = [];
    playedDays.forEach((day, i) => {
      points += per.get(p.id)[i];
      const best = Math.max(...[...per.values()].map(a => a[i]));
      const tied = [...per.values()].filter(a => a[i] === best).length;
      const complete = data.matches.filter(m => m.matchday === day).every(m => m.result);
      if (complete && best > 0 && per.get(p.id)[i] === best) victories += 1 / tied;
      const official = snapshots.get(day)?.get(p.id);
      // Kicktipp liefert Bonusstände und gerundete, anteilige Tagessiege je Spieltag.
      totals.push(points + (official?.bonus ?? 0));
      won.push(official?.wins ?? victories);
    });
    cum.set(p.id, totals); wins.set(p.id, won);
  }
  const cmp = (i = -1) => (a, b) => (cum.get(b.id).at(i) ?? 0) - (cum.get(a.id).at(i) ?? 0) || (wins.get(b.id).at(i) ?? 0) - (wins.get(a.id).at(i) ?? 0);
  const order = i => [...data.players].sort(cmp(i));
  const rank = new Map(data.players.map(p => [p.id, []]));
  playedDays.forEach((_, i) => {
    const sorted = order(i);
    sorted.forEach(p => rank.get(p.id).push(1 + sorted.filter(q => cmp(i)(q, p) < 0).length));
  });
  return { per, cum, wins, rank, cmp, order, bonus, playedDays };
}

// Alternative Wertungen für „Was wäre wenn“: Punkte je Tipp aus Tipp, Ergebnis und offiziellem Tipp-Eintrag
export const CLASSIC = { exact: 4, diff: 3, tend: 2, miss: 0 };
export const WHAT_IF_RULES = {
  official: (tip, result, t) => t.points ?? 0,
  classic: (tip, result) => CLASSIC[category(tip, result)],
  tendency: (tip, result) => category(tip, result) === 'miss' ? 0 : 1,
  exact: (tip, result) => category(tip, result) === 'exact' ? 1 : 0,
};
// Tabelle für die Spieltage from..to unter einer Regel. Tagessiege (Tiebreak) werden mit derselben Regel
// neu bestimmt; Bonus = von Kicktipp im Zeitraum gutgeschriebene Bonuspunkte (Differenz der Snapshots).
export function whatIf(data, { rule = 'official', bonus = true, from = 1, to = Infinity } = {}) {
  const points = WHAT_IF_RULES[rule];
  const byMatch = new Map(data.matches.map(m => [m.id, m]));
  const played = [...new Set(data.matches.filter(m => m.result).map(m => m.matchday))].sort((a, b) => a - b);
  const days = played.filter(d => d >= from && d <= to);
  const per = new Map(data.players.map(p => [p.id, days.map(() => 0)]));
  for (const t of data.tips) {
    const m = byMatch.get(t.match), i = days.indexOf(m?.matchday);
    if (i >= 0 && m.result) per.get(t.player)[i] += points(t.tip, m.result, t);
  }
  const wins = new Map(data.players.map(p => [p.id, 0]));
  days.forEach((day, i) => {
    if (!data.matches.filter(m => m.matchday === day).every(m => m.result)) return;
    const best = Math.max(...[...per.values()].map(a => a[i]));
    const winners = data.players.filter(p => per.get(p.id)[i] === best);
    if (best > 0) winners.forEach(p => wins.set(p.id, wins.get(p.id) + 1 / winners.length));
  });
  const snap = day => new Map((data.standings ?? []).find(s => s.matchday === day)?.players.map(p => [p.player, p.bonus ?? 0]) ?? []);
  const end = snap(days.at(-1)), start = snap(played.filter(d => d < from).at(-1));
  const rows = data.players.map(p => {
    const pts = per.get(p.id).reduce((a, b) => a + b, 0);
    const b = bonus && days.length ? (end.get(p.id) ?? 0) - (start.get(p.id) ?? 0) : 0;
    return { id: p.id, name: p.name, per: per.get(p.id), points: pts, bonus: b, total: pts + b, wins: wins.get(p.id) };
  });
  // Rundungstoleranz bei anteiligen Siegen (z. B. 1/3 + 2/3)
  const cmp = (a, b) => b.total - a.total || (Math.abs(b.wins - a.wins) > 1e-9 ? b.wins - a.wins : 0);
  rows.sort(cmp);
  rows.forEach(r => r.rank = 1 + rows.filter(q => cmp(q, r) < 0).length);
  return { days, rows };
}

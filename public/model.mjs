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

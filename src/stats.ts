export const RANKING_MINIMUM_MATCHES = 5;

export type Appearance = { score: number; isWinner: boolean };

export type Summary = {
  matches: number;
  wins: number;
  winRate: number;
  averageScore: number;
  bestScore: number;
  currentStreak: number;
  longestStreak: number;
};

export const summarize = (chronological: Appearance[]): Summary => {
  let currentStreak = 0;
  let longestStreak = 0;
  let wins = 0;
  let total = 0;
  let bestScore = 0;
  for (const { score, isWinner } of chronological) {
    currentStreak = isWinner ? currentStreak + 1 : 0;
    longestStreak = Math.max(longestStreak, currentStreak);
    wins += isWinner ? 1 : 0;
    total += score;
    bestScore = Math.max(bestScore, score);
  }
  const matches = chronological.length;
  return {
    matches,
    wins,
    winRate: matches ? wins / matches : 0,
    averageScore: matches ? total / matches : 0,
    bestScore,
    currentStreak,
    longestStreak,
  };
};

export const groupBy = <T>(items: T[], keyOf: (item: T) => string) => {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const bucket = grouped.get(key);
    if (bucket) bucket.push(item);
    else grouped.set(key, [item]);
  }
  return grouped;
};

export type RankingRow = Summary & { playerId: string; position: number | null };

const byPerformance = (a: Summary, b: Summary) =>
  b.winRate - a.winRate || b.wins - a.wins || b.averageScore - a.averageScore;

export const rank = (appearances: (Appearance & { playerId: string })[]): RankingRow[] => {
  const rows = [...groupBy(appearances, (item) => item.playerId)].map(([playerId, items]) => ({
    playerId,
    ...summarize(items),
  }));
  const ranked = rows.filter((row) => row.matches >= RANKING_MINIMUM_MATCHES).sort(byPerformance);
  const unranked = rows
    .filter((row) => row.matches < RANKING_MINIMUM_MATCHES)
    .sort((a, b) => b.matches - a.matches || byPerformance(a, b));
  let position = 0;
  const positioned = ranked.map((row, index) => {
    const previous = ranked[index - 1];
    if (!previous || byPerformance(previous, row) !== 0) position = index + 1;
    return { ...row, position };
  });
  return [...positioned, ...unranked.map((row) => ({ ...row, position: null }))];
};

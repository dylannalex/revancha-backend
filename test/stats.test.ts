import { describe, expect, it } from 'vitest';
import { rank, summarize } from '../src/stats';

const played = (playerId: string, wins: number, total: number, score = 10) =>
  Array.from({ length: total }, (_, index) => ({ playerId, score, isWinner: index < wins }));

describe('summarize', () => {
  it('computes totals and streaks in chronological order', () => {
    const outcomes = [true, true, false, true].map((isWinner, index) => ({
      isWinner,
      score: 10 + index,
    }));
    expect(summarize(outcomes)).toEqual({
      matches: 4,
      wins: 3,
      winRate: 0.75,
      averageScore: 11.5,
      bestScore: 13,
      currentStreak: 1,
      longestStreak: 2,
    });
  });
});

describe('rank', () => {
  it('orders by win rate and leaves out players below the minimum', () => {
    const table = rank([...played('often', 4, 10), ...played('best', 3, 5), ...played('new', 4, 4)]);
    expect(table.map(({ playerId, position }) => [playerId, position])).toEqual([
      ['best', 1],
      ['often', 2],
      ['new', null],
    ]);
  });

  it('shares a position between identical records', () => {
    const table = rank([...played('a', 2, 5), ...played('b', 2, 5), ...played('c', 1, 5)]);
    expect(table.map((row) => row.position)).toEqual([1, 1, 3]);
  });
});

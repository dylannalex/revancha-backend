import { describe, expect, it } from 'vitest';
import { evaluateResults, findGame, type Game, type ResultInput } from '../src/games';

const catan = findGame('catan') as Game;
const carcassonne = findGame('carcassonne') as Game;
const scores = (...values: number[]): ResultInput[] =>
  values.map((score, index) => ({ playerId: `p${index}`, score }));
const withWinner = (inputs: ResultInput[], winner: number) =>
  inputs.map((input, index) => ({ ...input, isWinner: index === winner }));

describe('catan', () => {
  it('accepts a regular result without warnings', () => {
    expect(evaluateResults(catan, withWinner(scores(10, 8, 6), 0))).toMatchObject({
      ok: true,
      warnings: [],
    });
  });

  it('requires exactly one winner', () => {
    expect(evaluateResults(catan, scores(10, 8, 6))).toEqual({ ok: false, error: 'WINNER_REQUIRED' });
  });

  it('warns about odd results but accepts them', () => {
    expect(evaluateResults(catan, withWinner(scores(8, 11), 0))).toMatchObject({
      ok: true,
      warnings: ['FEW_PLAYERS', 'WINNER_NOT_HIGHEST', 'WINNER_BELOW_TARGET', 'LOSER_REACHED_TARGET'],
    });
  });

  it('computes the score from the breakdown', () => {
    const [first, ...rest] = withWinner(scores(0, 5, 5), 0);
    const evaluation = evaluateResults(catan, [
      { ...first!, breakdown: { settlements: 2, cities: 3, longestRoad: 1 } },
      ...rest,
    ]);
    expect(evaluation).toMatchObject({ ok: true, results: [{ score: 10 }, {}, {}] });
  });

  it('gives the longest road to one player only', () => {
    const inputs = withWinner(scores(10, 5, 5), 0).map((input) => ({
      ...input,
      breakdown: { longestRoad: 1 },
    }));
    expect(evaluateResults(catan, inputs)).toEqual({ ok: false, error: 'INVALID_BREAKDOWN' });
  });

  it('rejects more pieces than the box has', () => {
    const [first, ...rest] = withWinner(scores(10, 5, 5), 0);
    expect(evaluateResults(catan, [{ ...first!, breakdown: { cities: 5 } }, ...rest])).toEqual({
      ok: false,
      error: 'INVALID_BREAKDOWN',
    });
  });

  it('rejects a fifth player', () => {
    expect(evaluateResults(catan, withWinner(scores(10, 1, 1, 1, 1), 0))).toEqual({
      ok: false,
      error: 'PLAYER_COUNT',
    });
  });
});

describe('carcassonne', () => {
  it('shares the victory on a tie and ignores the submitted winner', () => {
    const evaluation = evaluateResults(carcassonne, withWinner(scores(80, 95, 95), 0));
    expect(evaluation).toMatchObject({
      ok: true,
      results: [{ isWinner: false }, { isWinner: true }, { isWinner: true }],
    });
  });

  it('rejects repeated colours and repeated players', () => {
    const red = scores(1, 2).map((input) => ({ ...input, color: 'red' }));
    expect(evaluateResults(carcassonne, red)).toEqual({ ok: false, error: 'INVALID_COLOR' });
    const same = scores(1, 2).map((input) => ({ ...input, playerId: 'same' }));
    expect(evaluateResults(carcassonne, same)).toEqual({ ok: false, error: 'DUPLICATE_PLAYER' });
  });
});

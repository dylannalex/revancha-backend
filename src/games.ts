export type BreakdownCategory = {
  key: string;
  pointsEach: number;
  max: number;
  exclusive?: boolean;
};

export type Game = {
  id: string;
  minPlayers: number;
  maxPlayers: number;
  winner: 'single' | 'highest';
  targetScore: number | null;
  colors: string[];
  breakdown: BreakdownCategory[];
};

export const games: Game[] = [
  {
    id: 'catan',
    minPlayers: 3,
    maxPlayers: 4,
    winner: 'single',
    targetScore: 10,
    colors: ['red', 'blue', 'white', 'orange'],
    breakdown: [
      { key: 'settlements', pointsEach: 1, max: 5 },
      { key: 'cities', pointsEach: 2, max: 4 },
      { key: 'victoryCards', pointsEach: 1, max: 5 },
      { key: 'longestRoad', pointsEach: 2, max: 1, exclusive: true },
      { key: 'largestArmy', pointsEach: 2, max: 1, exclusive: true },
    ],
  },
  {
    id: 'carcassonne',
    minPlayers: 2,
    maxPlayers: 5,
    winner: 'highest',
    targetScore: null,
    colors: ['red', 'blue', 'green', 'yellow', 'black'],
    breakdown: [
      { key: 'cities', pointsEach: 1, max: 999 },
      { key: 'roads', pointsEach: 1, max: 999 },
      { key: 'monasteries', pointsEach: 1, max: 999 },
      { key: 'farms', pointsEach: 1, max: 999 },
    ],
  },
];

export const findGame = (gameId: string) => games.find((game) => game.id === gameId);

export type Result = {
  playerId: string;
  score: number;
  isWinner: boolean;
  color: string | null;
  breakdown: Record<string, number> | null;
};

export type ResultInput = {
  playerId: string;
  score: number;
  isWinner?: boolean | undefined;
  color?: string | null | undefined;
  breakdown?: Record<string, number> | null | undefined;
};

export type Evaluation =
  | { ok: false; error: string }
  | { ok: true; results: Result[]; warnings: string[] };

const breakdownTotal = (game: Game, breakdown: Record<string, number>) =>
  game.breakdown.reduce(
    (total, category) => total + (breakdown[category.key] ?? 0) * category.pointsEach,
    0,
  );

const hasInvalidBreakdown = (game: Game, inputs: ResultInput[]) =>
  inputs.some(({ breakdown }) =>
    Object.entries(breakdown ?? {}).some(([key, amount]) => {
      const category = game.breakdown.find((candidate) => candidate.key === key);
      return !category || amount > category.max;
    }),
  );

const hasRepeatedExclusive = (game: Game, inputs: ResultInput[]) =>
  game.breakdown
    .filter((category) => category.exclusive)
    .some(({ key }) => inputs.filter(({ breakdown }) => (breakdown?.[key] ?? 0) > 0).length > 1);

const hasDuplicates = (values: unknown[]) => new Set(values).size !== values.length;

export const evaluateResults = (game: Game, inputs: ResultInput[]): Evaluation => {
  if (inputs.length < 2 || inputs.length > game.maxPlayers) {
    return { ok: false, error: 'PLAYER_COUNT' };
  }
  if (hasDuplicates(inputs.map((input) => input.playerId))) {
    return { ok: false, error: 'DUPLICATE_PLAYER' };
  }
  const colors = inputs.flatMap((input) => (input.color ? [input.color] : []));
  if (hasDuplicates(colors) || colors.some((color) => !game.colors.includes(color))) {
    return { ok: false, error: 'INVALID_COLOR' };
  }
  if (hasInvalidBreakdown(game, inputs) || hasRepeatedExclusive(game, inputs)) {
    return { ok: false, error: 'INVALID_BREAKDOWN' };
  }

  const scored = inputs.map((input) => ({
    playerId: input.playerId,
    score: input.breakdown ? breakdownTotal(game, input.breakdown) : input.score,
    color: input.color ?? null,
    breakdown: input.breakdown ?? null,
    isWinner: input.isWinner ?? false,
  }));
  const highest = Math.max(...scored.map((result) => result.score));
  const results =
    game.winner === 'highest'
      ? scored.map((result) => ({ ...result, isWinner: result.score === highest }))
      : scored;
  const winners = results.filter((result) => result.isWinner);
  if (game.winner === 'single' && winners.length !== 1) {
    return { ok: false, error: 'WINNER_REQUIRED' };
  }

  const warnings: string[] = [];
  if (inputs.length < game.minPlayers) warnings.push('FEW_PLAYERS');
  if (winners.some((winner) => winner.score < highest)) warnings.push('WINNER_NOT_HIGHEST');
  const target = game.targetScore;
  if (target !== null) {
    if (winners.some((winner) => winner.score < target)) warnings.push('WINNER_BELOW_TARGET');
    if (results.some((result) => !result.isWinner && result.score >= target)) {
      warnings.push('LOSER_REACHED_TARGET');
    }
  }
  return { ok: true, results, warnings };
};

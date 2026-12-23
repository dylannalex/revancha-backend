import type { Context } from 'hono';
import { z } from 'zod';
import { ApiError } from './errors';

export const readBody = async <T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> => {
  const body = await c.req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(400, 'INVALID_INPUT', {
      fields: parsed.error.issues.map((issue) => issue.path.join('.')),
    });
  }
  return parsed.data;
};

export const nameSchema = z.string().trim().min(1).max(40);

const dayInMilliseconds = 24 * 60 * 60 * 1000;

const isPlayableDate = (value: string) => {
  const time = Date.parse(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(time) &&
    new Date(time).toISOString().startsWith(value) &&
    time <= Date.now() + dayInMilliseconds
  );
};

const amount = z.number().int().min(0).max(999);

export const matchDetailsSchema = z.object({
  playedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isPlayableDate),
  durationMinutes: z.number().int().min(1).max(1440).nullish(),
  note: z.string().trim().max(500).nullish(),
  startingPlayerId: z.string().nullish(),
  confirmWarnings: z.boolean().optional(),
  results: z
    .array(
      z.object({
        playerId: z.string(),
        score: amount,
        isWinner: z.boolean().optional(),
        color: z.string().nullish(),
        breakdown: z.record(z.string(), amount).nullish(),
      }),
    )
    .max(10),
});

export type MatchDetails = z.infer<typeof matchDetailsSchema>;

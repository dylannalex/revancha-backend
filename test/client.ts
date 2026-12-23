import { env } from 'cloudflare:workers';
import { expect } from 'vitest';
import app from '../src/index';
import type { Bindings } from '../src/env';

const origin = 'http://localhost:5173';
export const bindings = env as unknown as Bindings;

export const send = async (
  method: string,
  path: string,
  { body, cookie, headers }: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {},
  overrides: Partial<Bindings> = {},
) => {
  const response = await app.request(
    `${origin}/api${path}`,
    {
      method,
      headers: {
        origin,
        'content-type': 'application/json',
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    { ...bindings, ...overrides },
  );
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
};

export const signUp = async (name: string) => {
  const response = await send('POST', '/auth/sign-up/email', {
    body: { name, email: `${crypto.randomUUID()}@example.test`, password: crypto.randomUUID() },
  });
  expect(response.status).toBe(200);
  const cookie = response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  const call = async (method: string, path: string, body?: unknown, expected = 200) => {
    const result = await send(method, path, { body, cookie });
    expect(result.status, `${method} ${path}: ${JSON.stringify(result.body)}`).toBe(expected);
    return result.body;
  };
  return { id: response.body.user.id as string, name, cookie, call };
};

export type Client = Awaited<ReturnType<typeof signUp>>;

export const createGroup = async (admin: Client, ...members: Client[]) => {
  const { id } = await admin.call('POST', '/groups', { name: 'Thursday' }, 201);
  const { inviteCode } = await admin.call('GET', `/groups/${id}`);
  for (const member of members) await member.call('POST', `/invites/${inviteCode}`);
  const group = await admin.call('GET', `/groups/${id}`);
  const playerOf = (client: Client): string =>
    group.players.find((player: { userId: string }) => player.userId === client.id).id;
  return { id: id as string, inviteCode: inviteCode as string, playerOf };
};

export const addGuest = async (client: Client, groupId: string, name: string): Promise<string> =>
  (await client.call('POST', `/groups/${groupId}/guests`, { name }, 201)).id;

export const carcassonne = (scores: Record<string, number>, extra = {}) => ({
  gameId: 'carcassonne',
  playedOn: '2026-12-01',
  results: Object.entries(scores).map(([playerId, score]) => ({ playerId, score })),
  ...extra,
});

export const record = async (client: Client, groupId: string, match: unknown): Promise<string> =>
  (await client.call('POST', `/groups/${groupId}/matches`, match, 201)).id;

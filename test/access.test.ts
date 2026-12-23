import { describe, expect, it } from 'vitest';
import { addGuest, carcassonne, createGroup, record, send, signUp } from './client';

describe('access', () => {
  it('requires a session', async () => {
    expect((await send('GET', '/groups')).status).toBe(401);
  });

  it('rejects writes from another origin', async () => {
    const ana = await signUp('Ana');
    const response = await send('POST', '/groups', {
      cookie: ana.cookie,
      body: { name: 'x' },
      headers: { origin: 'https://evil.example' },
    });
    expect(response.body.error.code).toBe('FORBIDDEN_ORIGIN');
  });

  it('keeps the development sign-in closed outside localhost', async () => {
    const production = { BETTER_AUTH_URL: 'https://revancha.example' };
    const config = await send('GET', '/config', {}, production);
    expect(config.body.signIn).toEqual({ google: false, dev: false });
    const attempt = await send(
      'POST',
      '/auth/sign-up/email',
      {
        body: { name: 'x', email: 'x@example.test', password: crypto.randomUUID() },
        headers: { origin: production.BETTER_AUTH_URL },
      },
      production,
    );
    expect(attempt.status).toBe(400);
  });

  it('hides groups, matches and profiles from outsiders', async () => {
    const [ana, eve] = [await signUp('Ana'), await signUp('Eve')];
    const group = await createGroup(ana);
    const guest = await addGuest(ana, group.id, 'Juan');
    const matchId = await record(ana, group.id, carcassonne({ [group.playerOf(ana)]: 50, [guest]: 40 }));
    await eve.call('GET', `/groups/${group.id}`, undefined, 404);
    await eve.call('GET', `/groups/${group.id}/matches`, undefined, 404);
    await eve.call('GET', `/groups/${group.id}/rankings`, undefined, 404);
    await eve.call('GET', `/matches/${matchId}`, undefined, 404);
    await eve.call('PUT', `/matches/${matchId}`, {}, 404);
    await eve.call('GET', `/users/${ana.id}`, undefined, 404);
    await eve.call('POST', '/friends', { userId: ana.id }, 404);
  });

  it('never exposes emails', async () => {
    const [ana, leo] = [await signUp('Ana'), await signUp('Leo')];
    const group = await createGroup(ana, leo);
    const seen = [
      await leo.call('GET', `/groups/${group.id}`),
      await leo.call('GET', `/users/${ana.id}`),
      await leo.call('GET', '/friends'),
    ];
    expect(JSON.stringify(seen)).not.toContain('@');
  });
});

import { describe, expect, it } from 'vitest';
import { addGuest, bindings, carcassonne, createGroup, record, signUp } from './client';

const setUp = async () => {
  const [ana, leo] = [await signUp('Ana'), await signUp('Leo')];
  const group = await createGroup(ana, leo);
  const guest = await addGuest(ana, group.id, 'Juan');
  return { ana, leo, group, guest, a: group.playerOf(ana), l: group.playerOf(leo) };
};

describe('matches', () => {
  it('counts for everyone as soon as it is recorded', async () => {
    const { ana, leo, group, guest, a, l } = await setUp();
    for (let round = 0; round < 5; round += 1) {
      await record(leo, group.id, carcassonne({ [a]: 80, [l]: 60, ...(round === 0 ? { [guest]: 10 } : {}) }));
    }
    const { matches } = await ana.call('GET', `/groups/${group.id}/matches`);
    expect(matches).toHaveLength(5);
    const { carcassonne: table } = await ana.call('GET', `/groups/${group.id}/rankings`);
    expect(table).toMatchObject([
      { playerId: a, position: 1, wins: 5 },
      { playerId: l, position: 2, wins: 0 },
      { playerId: guest, position: null },
    ]);
  });

  it('asks for confirmation of odd results', async () => {
    const { ana, group, guest, a, l } = await setUp();
    const match = {
      ...carcassonne({ [a]: 8, [l]: 5, [guest]: 3 }),
      gameId: 'catan',
    };
    match.results[0] = { ...match.results[0]!, isWinner: true } as never;
    const body = await ana.call('POST', `/groups/${group.id}/matches`, match, 422);
    expect(body.error).toEqual({ code: 'NEEDS_CONFIRMATION', warnings: ['WINNER_BELOW_TARGET'] });
    await record(ana, group.id, { ...match, confirmWarnings: true });
  });

  it('rejects players of another group, future dates and unknown games', async () => {
    const { ana, group, a } = await setUp();
    const other = await createGroup(ana);
    const path = `/groups/${group.id}/matches`;
    await ana.call('POST', path, carcassonne({ [a]: 1, [other.playerOf(ana)]: 2 }), 400);
    await ana.call('POST', path, carcassonne({ [a]: 1 }, { playedOn: '2999-01-01' }), 400);
    await ana.call('POST', path, carcassonne({ [a]: 1 }, { playedOn: '2026-02-30' }), 400);
    await ana.call('POST', path, carcassonne({ [a]: 1 }, { gameId: 'chess' }), 400);
  });

  it('keeps who changed what, and rejects edits over an old version', async () => {
    const { ana, leo, group, guest, a, l } = await setUp();
    const matchId = await record(ana, group.id, carcassonne({ [a]: 80, [l]: 60 }));
    const edit = {
      ...carcassonne({ [a]: 80, [guest]: 95 }, { note: 'Recounted' }),
      version: 1,
    };
    await leo.call('PUT', `/matches/${matchId}`, edit, 204);
    const stale = await ana.call('PUT', `/matches/${matchId}`, edit, 409);
    expect(stale.error.code).toBe('STALE_MATCH');
    const { history, version } = await ana.call('GET', `/matches/${matchId}`);
    expect(version).toBe(2);
    expect(history[1]).toMatchObject({ type: 'edited', actorPlayerId: l });
    expect(history[1].changes).toEqual([
      { field: 'note', from: null, to: 'Recounted' },
      { field: 'player', playerId: l, from: 60, to: null },
      { field: 'isWinner', playerId: a, from: true, to: false },
      { field: 'player', playerId: guest, from: null, to: 95 },
    ]);
  });

  it('lets one of two simultaneous edits win', async () => {
    const { ana, leo, group, a, l } = await setUp();
    const matchId = await record(ana, group.id, carcassonne({ [a]: 80, [l]: 60 }));
    const outcomes = await Promise.allSettled([
      ana.call('PUT', `/matches/${matchId}`, { ...carcassonne({ [a]: 1, [l]: 2 }), version: 1 }, 204),
      leo.call('PUT', `/matches/${matchId}`, { ...carcassonne({ [a]: 3, [l]: 4 }), version: 1 }, 204),
    ]);
    expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect((await ana.call('GET', `/matches/${matchId}`)).history).toHaveLength(2);
  });

  it('records nothing when an edit changes nothing', async () => {
    const { ana, group, a, l } = await setUp();
    const match = carcassonne({ [a]: 80, [l]: 60 });
    const matchId = await record(ana, group.id, match);
    await ana.call('PUT', `/matches/${matchId}`, { ...match, version: 1 }, 204);
    expect((await ana.call('GET', `/matches/${matchId}`)).history).toHaveLength(1);
  });

  it('deletes and restores, only by the author or an admin', async () => {
    const { ana, leo, group, a, l } = await setUp();
    const matchId = await record(ana, group.id, carcassonne({ [a]: 80, [l]: 60 }));
    await leo.call('DELETE', `/matches/${matchId}`, undefined, 403);
    await ana.call('DELETE', `/matches/${matchId}`, undefined, 204);
    expect(await ana.call('GET', `/groups/${group.id}/rankings`)).toEqual({});
    expect((await ana.call('GET', `/users/${leo.id}`)).stats).toEqual({});
    const trash = await leo.call('GET', `/groups/${group.id}/matches?deleted=true`);
    expect(trash.matches).toMatchObject([{ id: matchId, deleted: true }]);
    await ana.call('POST', `/matches/${matchId}/restore`, undefined, 204);
    const { history } = await leo.call('GET', `/matches/${matchId}`);
    expect(history.map((event: { type: string }) => event.type)).toEqual([
      'created',
      'deleted',
      'restored',
    ]);
  });

  it('pages through long histories', async () => {
    const { ana, group, a, l } = await setUp();
    for (let round = 0; round < 31; round += 1) {
      await record(ana, group.id, carcassonne({ [a]: round, [l]: 60 }));
    }
    const first = await ana.call('GET', `/groups/${group.id}/matches`);
    expect([first.matches.length, first.nextOffset]).toEqual([30, 30]);
    const second = await ana.call('GET', `/groups/${group.id}/matches?offset=30`);
    expect([second.matches.length, second.nextOffset]).toEqual([1, null]);
  });

  it('has a history nobody can alter', async () => {
    const { ana, group, a, l } = await setUp();
    await record(ana, group.id, carcassonne({ [a]: 80, [l]: 60 }));
    await expect(bindings.DB.exec('DELETE FROM match_events')).rejects.toThrow(/immutable/);
    await expect(bindings.DB.exec("UPDATE match_events SET type = 'edited'")).rejects.toThrow(/immutable/);
  });
});

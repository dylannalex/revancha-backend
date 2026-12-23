import { describe, expect, it } from 'vitest';
import { addGuest, carcassonne, createGroup, record, send, signUp } from './client';

describe('groups', () => {
  it('invalidates the old invite when it is regenerated', async () => {
    const [ana, leo] = [await signUp('Ana'), await signUp('Leo')];
    const group = await createGroup(ana);
    await ana.call('POST', `/groups/${group.id}/invite-code`);
    await leo.call('POST', `/invites/${group.inviteCode}`, undefined, 404);
  });

  it('reserves administration for admins', async () => {
    const [ana, leo] = [await signUp('Ana'), await signUp('Leo')];
    const group = await createGroup(ana, leo);
    await leo.call('PATCH', `/groups/${group.id}`, { name: 'Mine' }, 403);
    await leo.call('POST', `/groups/${group.id}/invite-code`, undefined, 403);
    await leo.call('DELETE', `/groups/${group.id}/members/${group.playerOf(ana)}`, undefined, 403);
    await leo.call('PATCH', `/groups/${group.id}/members/${group.playerOf(leo)}`, { role: 'admin' }, 403);
  });

  it('does not let the only admin leave, and restores a member who returns', async () => {
    const [ana, leo] = [await signUp('Ana'), await signUp('Leo')];
    const group = await createGroup(ana, leo);
    const [anaPlayer, leoPlayer] = [group.playerOf(ana), group.playerOf(leo)];
    await ana.call('DELETE', `/groups/${group.id}/members/${anaPlayer}`, undefined, 409);
    await ana.call('PATCH', `/groups/${group.id}/members/${leoPlayer}`, { role: 'admin' }, 204);
    await ana.call('DELETE', `/groups/${group.id}/members/${anaPlayer}`, undefined, 204);
    await ana.call('GET', `/groups/${group.id}`, undefined, 404);
    await ana.call('POST', `/invites/${group.inviteCode}`);
    expect((await ana.call('GET', `/groups/${group.id}`)).me).toEqual({
      playerId: anaPlayer,
      role: 'member',
    });
  });

  it('refuses two open guests with the same name', async () => {
    const ana = await signUp('Ana');
    const group = await createGroup(ana);
    await addGuest(ana, group.id, 'Juan');
    await ana.call('POST', `/groups/${group.id}/guests`, { name: ' juan ' }, 409);
  });
});

describe('guest association', () => {
  it('moves the history after approval and gives it back when undone', async () => {
    const [ana, juan] = [await signUp('Ana'), await signUp('Juan R')];
    const group = await createGroup(ana);
    const guest = await addGuest(ana, group.id, 'Juan');
    const matchId = await record(ana, group.id, carcassonne({ [group.playerOf(ana)]: 50, [guest]: 90 }));
    await juan.call('POST', `/invites/${group.inviteCode}`);
    const claimed = await juan.call('POST', `/groups/${group.id}/claims`, { guestId: guest }, 201);
    expect(claimed).toEqual({ linked: false });
    expect((await juan.call('GET', `/users/${juan.id}`)).stats).toEqual({});

    const view = await ana.call('GET', `/groups/${group.id}`);
    const claimPath = `/groups/${group.id}/claims/${view.claims[0].id}/approve`;
    await juan.call('POST', claimPath, undefined, 403);
    await ana.call('POST', claimPath, undefined, 204);
    expect((await juan.call('GET', `/users/${juan.id}`)).stats.carcassonne).toMatchObject({
      matches: 1,
      wins: 1,
      bestScore: 90,
    });
    const juanPlayer = view.players.find((p: { userId: string }) => p.userId === juan.id).id;
    const match = await juan.call('GET', `/matches/${matchId}`);
    expect(match.results[1].playerId).toBe(juanPlayer);

    const { version, results } = match;
    await juan.call(
      'PUT',
      `/matches/${matchId}`,
      { version, results, playedOn: '2026-12-02', startingPlayerId: juanPlayer },
      204,
    );
    await ana.call('DELETE', `/groups/${group.id}/guests/${guest}/link`, undefined, 204);
    const undone = await ana.call('GET', `/matches/${matchId}`);
    expect(undone.results[1].playerId).toBe(guest);
    expect(undone.startingPlayerId).toBe(guest);
    expect((await juan.call('GET', `/users/${juan.id}`)).stats).toEqual({});
  });

  it('refuses to link a guest who played against the same person', async () => {
    const ana = await signUp('Ana');
    const group = await createGroup(ana);
    const guest = await addGuest(ana, group.id, 'Juan');
    await record(ana, group.id, carcassonne({ [group.playerOf(ana)]: 50, [guest]: 90 }));
    const body = await ana.call('POST', `/groups/${group.id}/claims`, { guestId: guest }, 409);
    expect(body.error.code).toBe('PLAYED_TOGETHER');
  });
});

describe('friends and profiles', () => {
  it('requests, accepts and adds a friend to a group without a link', async () => {
    const [ana, leo, mia] = [await signUp('Ana'), await signUp('Leo'), await signUp('Mia')];
    const group = await createGroup(ana, mia);
    const { friendCode } = await leo.call('GET', '/friends');
    await ana.call('POST', `/friend-codes/${friendCode}`, undefined, 204);
    await ana.call('POST', `/groups/${group.id}/members`, { userId: leo.id }, 403);
    expect((await leo.call('GET', '/friends')).received).toMatchObject([{ id: ana.id }]);
    await ana.call('POST', '/friends', { userId: leo.id }, 204);
    expect((await ana.call('GET', '/friends')).friends).toEqual([]);
    await leo.call('POST', '/friends', { userId: ana.id }, 204);
    await ana.call('POST', `/groups/${group.id}/members`, { userId: leo.id }, 204);
    await leo.call('GET', `/groups/${group.id}`);
  });

  it('compares the matches two people shared', async () => {
    const [ana, leo] = [await signUp('Ana'), await signUp('Leo')];
    const group = await createGroup(ana, leo);
    const guest = await addGuest(ana, group.id, 'Juan');
    const [a, l] = [group.playerOf(ana), group.playerOf(leo)];
    await record(ana, group.id, carcassonne({ [a]: 50, [l]: 40 }));
    await record(ana, group.id, carcassonne({ [a]: 60, [l]: 60 }));
    await record(ana, group.id, carcassonne({ [a]: 60, [guest]: 10 }));
    const profile = await ana.call('GET', `/users/${leo.id}`);
    expect(profile.versus).toEqual({ carcassonne: { matches: 2, myWins: 2, theirWins: 1 } });
    expect(profile.stats.carcassonne.matches).toBe(2);
  });

  it('deletes an account but keeps its matches', async () => {
    const [ana, leo] = [await signUp('Ana'), await signUp('Leo')];
    const group = await createGroup(ana, leo);
    const leoPlayer = group.playerOf(leo);
    const matchId = await record(leo, group.id, carcassonne({ [group.playerOf(ana)]: 50, [leoPlayer]: 40 }));
    await ana.call('DELETE', '/me', undefined, 409);
    await leo.call('DELETE', '/me', undefined, 204);
    expect((await send('GET', '/me', { cookie: leo.cookie })).status).toBe(401);
    expect((await ana.call('GET', `/matches/${matchId}`)).results).toHaveLength(2);
    const { players } = await ana.call('GET', `/groups/${group.id}`);
    expect(players.find((p: { id: string }) => p.id === leoPlayer)).toMatchObject({
      userId: null,
      name: '',
      image: null,
      status: 'deleted',
    });
  });
});

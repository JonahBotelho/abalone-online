import { AccountClient } from '../../../web/src/realtime/accountClient';

afterEach(() => vi.unstubAllGlobals());

it('opens one shared guest session and keeps the server identity when registering', async () => {
  const localStorage = new Map<string, string>();
  const events = new EventTarget();
  vi.stubGlobal('window', Object.assign(events, { localStorage: {
    getItem: (key: string) => localStorage.get(key) ?? null,
    setItem: (key: string, value: string) => localStorage.set(key, value),
    removeItem: (key: string) => localStorage.delete(key),
  } }));
  const guest = { playerId: 'server-player-id', isGuest: true, email: null };
  const registered = { ...guest, isGuest: false, email: 'player@example.test' };
  const respond = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockImplementationOnce(async () => Response.json({ player: guest, accessToken: 'guest-token' }))
    .mockImplementationOnce(async () => Response.json({ player: guest, accessToken: 'fresh-guest-token' }))
    .mockImplementationOnce(async () => Response.json({ player: registered, accessToken: 'account-token' }));
  vi.stubGlobal('fetch', respond);

  const account = new AccountClient();
  const onProfile = vi.fn();
  const unsubscribe = account.subscribe(onProfile);
  await account.resumeKnownSession();
  expect(respond).not.toHaveBeenCalled();

  expect(await Promise.all([account.hubToken(), account.hubToken()])).toEqual(['guest-token', 'guest-token']);
  expect(respond).toHaveBeenCalledTimes(1);
  expect(respond.mock.calls[0][1]).toMatchObject({ method: 'POST', credentials: 'include' });
  expect(onProfile).toHaveBeenLastCalledWith(guest);

  const profile = await account.authenticate('register', registered.email, 'test-password');
  expect(profile.playerId).toBe(guest.playerId);
  expect(onProfile).toHaveBeenLastCalledWith(registered);
  expect(respond.mock.calls[2][1].headers).toMatchObject({ Authorization: 'Bearer fresh-guest-token' });
  unsubscribe();
});

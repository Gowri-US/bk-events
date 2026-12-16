import { AuthService } from './auth.service.js';
import { TokenService } from './token.service.js';
import { table, testEnv } from './testing/fakes.js';

const USER = { id: 'u1', status: 'ACTIVE', deletedAt: null, roles: [{ role: { key: 'CUSTOMER' } }] };

async function setup() {
  const env = testEnv();
  const tokens = new TokenService(env);
  await tokens.onModuleInit();
  const authSession = table();
  const prisma: any = {
    authSession,
    user: { findUnique: async () => USER },
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  const svc = new AuthService(prisma, tokens, {} as any, {} as any, env);

  const first = tokens.newRefreshToken();
  await authSession.create({
    data: {
      id: 'sess-1',
      userId: 'u1',
      app: 'CUSTOMER',
      familyId: 'fam-1',
      refreshTokenHash: tokens.hashRefreshToken(first),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  return { svc, tokens, authSession, first };
}

describe('AuthService refresh rotation', () => {
  it('rotates: old token retired, new token works, family and expiry preserved', async () => {
    const { svc, tokens, authSession, first } = await setup();
    const pair = await svc.refresh(first, {});
    expect(pair.refresh_token).not.toBe(first);

    const [old, fresh] = authSession.rows;
    expect(old.revokedAt).toBeInstanceOf(Date);
    expect(old.replacedBy).toBe(fresh.id);
    expect(fresh.familyId).toBe('fam-1');
    expect(fresh.expiresAt).toEqual(old.expiresAt);

    const claims = await tokens.verifyAccess(pair.access_token);
    expect(claims).toMatchObject({ userId: 'u1', sessionId: fresh.id, roles: ['CUSTOMER'] });
    await expect(svc.refresh(pair.refresh_token, {})).resolves.toBeTruthy();
  });

  it('detects reuse of a rotated token and revokes the whole family', async () => {
    const { svc, authSession, first } = await setup();
    const pair = await svc.refresh(first, {});

    await expect(svc.refresh(first, {})).rejects.toMatchObject({ code: 'REFRESH_REUSED', status: 401 });
    expect(authSession.rows.every((r) => r.revokedAt)).toBe(true);
    await expect(svc.refresh(pair.refresh_token, {})).rejects.toMatchObject({ code: 'REFRESH_REUSED' });
  });

  it('lets only one of two concurrent refreshes win', async () => {
    const { svc, first } = await setup();
    const results = await Promise.allSettled([svc.refresh(first, {}), svc.refresh(first, {})]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('rejects unknown and expired tokens', async () => {
    const { svc, authSession, first } = await setup();
    await expect(svc.refresh('rt_nope', {})).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    authSession.rows[0].expiresAt = new Date(Date.now() - 1);
    await expect(svc.refresh(first, {})).rejects.toMatchObject({ code: 'TOKEN_EXPIRED' });
  });

  it('keeps a just-rotated session valid for its outstanding access token, but not a logged-out one', async () => {
    const { svc, first } = await setup();
    await svc.refresh(first, {});
    expect(await svc.isSessionActive('sess-1')).toBe(true);
    await svc.logout({ userId: 'u1', app: 'CUSTOMER', roles: [], sessionId: 'sess-1' }, false);
    // logout revokes the family; rotated row still has replacedBy, the live row is now revoked
    const live = (await svc.listSessions({ userId: 'u1', app: 'CUSTOMER', roles: [], sessionId: 'x' })).length;
    expect(live).toBe(0);
  });
});

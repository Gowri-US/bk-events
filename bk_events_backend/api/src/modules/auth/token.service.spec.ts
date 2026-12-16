import { TokenService } from './token.service.js';
import { testEnv } from './testing/fakes.js';

const user = { userId: 'u1', app: 'CUSTOMER' as const, roles: ['CUSTOMER'], sessionId: 's1' };

describe('TokenService', () => {
  let tokens: TokenService;

  beforeEach(async () => {
    tokens = new TokenService(testEnv({ ACCESS_TOKEN_TTL_SEC: '60' }));
    await tokens.onModuleInit();
  });

  afterEach(() => vi.useRealTimers());

  it('round-trips access token claims', async () => {
    const jwt = await tokens.signAccess(user);
    expect(await tokens.verifyAccess(jwt)).toEqual(user);
  });

  it('rejects tampered tokens', async () => {
    const [h, p, s] = (await tokens.signAccess(user)).split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'admin', sid: 's1', roles: ['SUPER_ADMIN'], iss: 'bk-events' })).toString('base64url');
    await expect(tokens.verifyAccess(`${h}.${forged}.${s}`)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(p).toBeTruthy();
  });

  it('rejects tokens signed by another key', async () => {
    const other = new TokenService(testEnv());
    await other.onModuleInit();
    await expect(tokens.verifyAccess(await other.signAccess(user))).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('reports expiry as TOKEN_EXPIRED', async () => {
    const jwt = await tokens.signAccess(user);
    vi.useFakeTimers({ now: Date.now() + 61_000 });
    await expect(tokens.verifyAccess(jwt)).rejects.toMatchObject({ code: 'TOKEN_EXPIRED', status: 401 });
  });

  it('refresh tokens are random and hashed deterministically', () => {
    const a = tokens.newRefreshToken();
    expect(a).toMatch(/^rt_[\w-]{43}$/);
    expect(a).not.toBe(tokens.newRefreshToken());
    expect(tokens.hashRefreshToken(a)).toBe(tokens.hashRefreshToken(a));
    expect(tokens.hashRefreshToken(a)).not.toContain(a.slice(3));
  });
});

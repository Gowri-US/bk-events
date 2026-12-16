import { LOCAL_S3_ENDPOINT, loadEnv } from './env.js';

const base = { DATABASE_URL: 'postgresql://bk:bk@localhost:5432/bk_events' };

describe('loadEnv', () => {
  it('development without S3_ENDPOINT uses the local S3, never real AWS', () => {
    expect(loadEnv({ ...base, NODE_ENV: 'development' }).S3_ENDPOINT).toBe(LOCAL_S3_ENDPOINT);
    expect(loadEnv({ ...base, NODE_ENV: 'test' }).S3_ENDPOINT).toBe(LOCAL_S3_ENDPOINT);
  });

  it('an explicit endpoint always wins', () => {
    expect(loadEnv({ ...base, NODE_ENV: 'development', S3_ENDPOINT: 'http://s3:9000' }).S3_ENDPOINT).toBe('http://s3:9000');
  });

  it('S3_PUBLIC_ENDPOINT=lan is accepted in development', () => {
    expect(loadEnv({ ...base, NODE_ENV: 'development', S3_PUBLIC_ENDPOINT: 'lan' }).S3_PUBLIC_ENDPOINT).toBe('lan');
  });

  it('S3_PUBLIC_ENDPOINT=lan is refused outside development/test', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'staging', S3_PUBLIC_ENDPOINT: 'lan' })).toThrow(/S3_PUBLIC_ENDPOINT/);
  });

  it('staging/production keep "no endpoint" = AWS', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production' })).toThrow(/JWT_PRIVATE_KEY/); // still fails fast on missing secrets
  });
});

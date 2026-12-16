import { OtpService } from './otp.service.js';
import { SmsProvider } from './sms/sms.provider.js';
import { table, testEnv } from './testing/fakes.js';

const PHONE = '+919847012345';

function setup() {
  const otpRequest = table();
  const sent: string[] = [];
  const sms = { sendOtp: async (_p: string, code: string) => void sent.push(code), sendText: async () => {} } as SmsProvider;
  const svc = new OtpService({ otpRequest } as any, sms, testEnv());
  return { svc, otpRequest, sent };
}

describe('OtpService', () => {
  afterEach(() => vi.useRealTimers());

  it('stores only a hash of the code and sends the code by SMS', async () => {
    const { svc, otpRequest, sent } = setup();
    await svc.send(PHONE, 'LOGIN', '1.2.3.4');
    expect(sent[0]).toMatch(/^\d{6}$/);
    expect(otpRequest.rows[0].codeHash).toHaveLength(64);
    expect(JSON.stringify(otpRequest.rows[0])).not.toContain(`"${sent[0]}"`);
  });

  it('limits sends to 3 per phone per 10 minutes', async () => {
    const { svc } = setup();
    for (let i = 0; i < 3; i++) await svc.send(PHONE, 'LOGIN');
    await expect(svc.send(PHONE, 'LOGIN')).rejects.toMatchObject({ code: 'RATE_LIMITED', status: 429 });
  });

  it('accepts the right code once', async () => {
    const { svc, sent } = setup();
    await svc.send(PHONE, 'LOGIN');
    await expect(svc.verify(PHONE, 'LOGIN', sent[0])).resolves.toBeUndefined();
    await expect(svc.verify(PHONE, 'LOGIN', sent[0])).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });

  it('counts wrong attempts and locks after 3', async () => {
    const { svc, sent } = setup();
    await svc.send(PHONE, 'LOGIN');
    const wrong = sent[0] === '000000' ? '111111' : '000000';
    await expect(svc.verify(PHONE, 'LOGIN', wrong)).rejects.toMatchObject({
      code: 'OTP_INVALID',
      details: [{ field: 'code', issue: 'attempts_left:2' }],
    });
    await expect(svc.verify(PHONE, 'LOGIN', wrong)).rejects.toMatchObject({ code: 'OTP_INVALID' });
    await expect(svc.verify(PHONE, 'LOGIN', wrong)).rejects.toMatchObject({ code: 'OTP_INVALID' });
    await expect(svc.verify(PHONE, 'LOGIN', sent[0])).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('rejects expired codes', async () => {
    const { svc, sent } = setup();
    await svc.send(PHONE, 'LOGIN');
    vi.useFakeTimers({ now: Date.now() + 301_000 });
    await expect(svc.verify(PHONE, 'LOGIN', sent[0])).rejects.toMatchObject({ code: 'OTP_EXPIRED', status: 410 });
  });

  it('does not accept a code issued for another purpose', async () => {
    const { svc, sent } = setup();
    await svc.send(PHONE, 'DELETE_ACCOUNT');
    await expect(svc.verify(PHONE, 'LOGIN', sent[0])).rejects.toMatchObject({ code: 'OTP_INVALID' });
  });
});

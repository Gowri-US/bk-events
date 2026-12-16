import { platformsOf } from './admin-customers.service.js';

describe('platformsOf (admin "platform used")', () => {
  it('lists distinct sign-in platforms, sorted', () => {
    expect(
      platformsOf([
        { app: 'CUSTOMER', platform: 'web', userAgent: null },
        { app: 'CUSTOMER', platform: 'android', userAgent: null },
        { app: 'VENDOR', platform: 'android', userAgent: null },
      ]),
    ).toEqual(['android', 'web']);
  });

  it('ignores admin console sessions', () => {
    expect(platformsOf([{ app: 'ADMIN', platform: 'web', userAgent: 'Mozilla/5.0' }])).toEqual([]);
  });

  it('falls back to the user agent for sessions created before the platform column', () => {
    expect(platformsOf([{ app: 'CUSTOMER', platform: null, userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }])).toEqual(['web']);
    expect(platformsOf([{ app: 'CUSTOMER', platform: null, userAgent: 'Dart/3.12 (dart:io)' }])).toEqual(['mobile']);
    expect(platformsOf([{ app: 'CUSTOMER', platform: null, userAgent: null }])).toEqual([]);
  });
});

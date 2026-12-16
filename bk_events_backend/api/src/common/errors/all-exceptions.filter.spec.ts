import { ArgumentsHost, BadRequestException, HttpStatus } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter.js';
import { AppError } from './app-error.js';

function run(exception: unknown) {
  const out: { status?: number; body?: any } = {};
  const res = {
    setHeader: () => res,
    status: (s: number) => ((out.status = s), res),
    json: (b: unknown) => ((out.body = b), res),
  };
  const host = {
    switchToHttp: () => ({ getRequest: () => ({ headers: { 'x-request-id': 'req_1' } }), getResponse: () => res }),
  } as unknown as ArgumentsHost;
  new AllExceptionsFilter().catch(exception, host);
  return out;
}

describe('AllExceptionsFilter', () => {
  it('renders AppError in canonical format', () => {
    const { status, body } = run(AppError.conflict('HOLD_EXPIRED', 'Hold expired'));
    expect(status).toBe(409);
    expect(body).toEqual({ error: { code: 'HOLD_EXPIRED', message: 'Hold expired', details: [], request_id: 'req_1' } });
  });

  it('maps PostgreSQL exclusion violation (23P01) wrapped by the driver adapter to SLOT_UNAVAILABLE', () => {
    const err = Object.assign(new Error('db'), { cause: { code: '23P01' } });
    const { status, body } = run(err);
    expect(status).toBe(HttpStatus.CONFLICT);
    expect(body.error.code).toBe('SLOT_UNAVAILABLE');
  });

  it('maps validation errors with details', () => {
    const { status, body } = run(new BadRequestException(['guest_count must be positive']));
    expect(status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.details).toEqual([{ issue: 'guest_count must be positive' }]);
  });

  it('hides internals for unknown errors', () => {
    const { status, body } = run(new Error('secret stack'));
    expect(status).toBe(500);
    expect(body.error.message).toBe('Something went wrong');
  });
});

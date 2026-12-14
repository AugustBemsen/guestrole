import type { ArgumentsHost } from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import type { EmailService } from '../modules/emails/email.service';
import { AppExceptionFilter } from './app-exception.filter';

function setup() {
  const reply = vi.fn();
  const adapter = { reply, isHeadersSent: () => false, end: vi.fn() };
  const alert = vi.fn().mockResolvedValue(undefined);
  const filter = new AppExceptionFilter(
    { httpAdapter: adapter } as unknown as HttpAdapterHost,
    { alert } as unknown as EmailService,
  );
  const req = { method: 'GET', route: { path: '/api/things/:id' } };
  const res = {};
  const host = {
    getType: () => 'http',
    getArgByIndex: (i: number) => [req, res][i],
    getArgs: () => [req, res],
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ArgumentsHost;
  return { filter, host, reply, alert };
}

function pgError(code: string, message: string) {
  const err = new QueryFailedError('SELECT 1', [], new Error(message));
  Object.assign(err, { code });
  return err;
}

describe('AppExceptionFilter', () => {
  it.each([
    ['22P02', 'invalid input syntax for type uuid: "someone@example.com"'],
    ['22007', 'invalid input syntax for type timestamp'],
    ['22003', 'value out of range'],
    ['2201W', 'LIMIT must not be negative'],
    ['22021', 'invalid byte sequence'],
  ])('answers 400 for data exception %s, without an alert or the value', (code, message) => {
    const { filter, host, reply, alert } = setup();
    filter.catch(pgError(code, message), host);
    const [, body, status] = reply.mock.calls[0]!;
    expect(status).toBe(400);
    expect(JSON.stringify(body)).not.toContain('example.com');
    expect(body).toMatchObject({ message: 'Invalid input', statusCode: 400 });
    expect(alert).not.toHaveBeenCalled();
  });

  it('answers 409 for a unique violation', () => {
    const { filter, host, reply, alert } = setup();
    filter.catch(pgError('23505', 'duplicate key'), host);
    expect(reply.mock.calls[0]![2]).toBe(409);
    expect(alert).not.toHaveBeenCalled();
  });

  it('still alerts on other database errors', () => {
    const { filter, host, reply, alert } = setup();
    filter.catch(pgError('42P01', 'relation does not exist'), host);
    expect(reply.mock.calls[0]![2]).toBe(500);
    expect(alert).toHaveBeenCalledWith(
      'server_error',
      expect.stringContaining('GET /api/things/:id QueryFailedError'),
      expect.any(String),
    );
  });
});

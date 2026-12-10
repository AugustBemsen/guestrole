import {
  type ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { BaseExceptionFilter, HttpAdapterHost } from '@nestjs/core';
import type { Request } from 'express';
import { QueryFailedError } from 'typeorm';
import { EmailService } from '../modules/emails/email.service';

/**
 * The app's exception filter.
 *
 * - Postgres unique violations (23505) become 409s instead of 500s.
 * - Postgres data exceptions (class 22: a value that can't be cast, out of range, a negative LIMIT…) become
 *   400s. Endpoints validate their input first; this is the safety net, so a value a validator missed is the
 *   client's error, not a 500 and an admin alert. Logged as a warning with the SQLSTATE only (the database
 *   message can echo the value).
 * - Any other server error (5xx, or an exception that is not an HTTP error) raises an admin alert (GR-34):
 *   A-ALERT `server_error`, at most one per route and error type per hour (the alert key carries the hour).
 *   The route is the pattern (`/api/cast/:token`), never the real URL, and the detail goes through the log
 *   redaction, so no tokens or emails reach the alert.
 */
@Catch()
@Injectable()
export class AppExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(AppExceptionFilter.name);

  constructor(
    adapterHost: HttpAdapterHost,
    private readonly emails: EmailService,
  ) {
    super(adapterHost.httpAdapter);
  }

  override catch(exception: unknown, host: ArgumentsHost) {
    if (
      exception instanceof QueryFailedError &&
      (exception as { code?: string }).code === '23505'
    ) {
      return super.catch(new ConflictException('A record with this value already exists'), host);
    }
    if (exception instanceof QueryFailedError && isDataException(exception)) {
      const route =
        host.getType() === 'http'
          ? ((host.switchToHttp().getRequest<Request>().route as { path?: string } | undefined)
              ?.path ?? 'unmatched')
          : host.getType();
      this.logger.warn(
        `Rejected input on ${route}: SQLSTATE ${(exception as { code?: string }).code}`,
      );
      return super.catch(new BadRequestException('Invalid input'), host);
    }
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    if (status >= 500 && host.getType() === 'http') {
      const req = host.switchToHttp().getRequest<Request>();
      const route = (req.route as { path?: string } | undefined)?.path ?? 'unmatched';
      const name = exception instanceof Error ? exception.name : 'UnknownError';
      const message = exception instanceof Error ? exception.message : String(exception);
      const hour = new Date().toISOString().slice(0, 13);
      // Never blocks or fails the response.
      void this.emails.alert(
        'server_error',
        `${req.method} ${route} ${name} ${hour}`,
        `${status} ${message}`,
      );
    }
    return super.catch(exception, host);
  }
}

/** SQLSTATE class 22 (data exception): the database could not use a value it was given. */
function isDataException(error: QueryFailedError): boolean {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code.startsWith('22');
}

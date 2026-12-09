import { type ArgumentsHost, Catch, ConflictException, type ExceptionFilter } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';

/** Turns Postgres unique violations (23505) into 409s instead of 500s. */
@Catch(QueryFailedError)
export class QueryFailedFilter extends BaseExceptionFilter implements ExceptionFilter {
  catch(exception: QueryFailedError & { code?: string; detail?: string }, host: ArgumentsHost) {
    if (exception.code === '23505') {
      return super.catch(new ConflictException('A record with this value already exists'), host);
    }
    return super.catch(exception, host);
  }
}

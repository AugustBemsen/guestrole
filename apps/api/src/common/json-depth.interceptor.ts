import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Observable } from 'rxjs';

/** No request body this API accepts nests deeper than a few levels; 32 leaves plenty of room. */
export const MAX_JSON_DEPTH = 32;

/**
 * GR-54: a deeply nested JSON body (`{"a":{"a":{…}}}` a few thousand levels, well under the 100 kB body limit)
 * made class-transformer recurse until "Maximum call stack size exceeded": a 500 and an admin alert on every
 * route with a body. Runs before the ValidationPipe and answers 400 instead. Iterative, so it can't overflow.
 */
@Injectable()
export class JsonDepthInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() === 'http') {
      const body = context.switchToHttp().getRequest<{ body?: unknown }>().body;
      if (jsonDepth(body, MAX_JSON_DEPTH) > MAX_JSON_DEPTH) {
        throw new BadRequestException('Request body is nested too deeply');
      }
    }
    return next.handle();
  }
}

/** Depth of a parsed JSON value, counting stops once it passes `limit`. */
export function jsonDepth(value: unknown, limit = Number.POSITIVE_INFINITY): number {
  let max = 0;
  const stack: [unknown, number][] = [[value, 0]];
  while (stack.length) {
    const [node, depth] = stack.pop()!;
    if (node === null || typeof node !== 'object') continue;
    const level = depth + 1;
    if (level > max) max = level;
    if (max > limit) return max;
    for (const child of Object.values(node)) stack.push([child, level]);
  }
  return max;
}

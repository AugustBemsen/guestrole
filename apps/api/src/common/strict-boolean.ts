import { Transform } from 'class-transformer';

/**
 * Keeps a boolean body field exactly as the client sent it. The global
 * ValidationPipe uses `enableImplicitConversion`, which turns any string into
 * `true` for a `boolean` property ("false" and "no" included), so without this
 * `@IsBoolean()` and `@Equals(true)` would accept them. Use on every boolean
 * DTO field, consents above all.
 */
export const StrictBoolean = () =>
  Transform(({ obj, key }: { obj: Record<string, unknown>; key: string }) => obj[key]);

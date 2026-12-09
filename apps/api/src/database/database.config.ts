import { join } from 'node:path';
import type { DataSourceOptions } from 'typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';

/**
 * One source of TypeORM options for the app (TypeOrmModule) and the CLI
 * (data-source.ts). Entities are camelCase, columns snake_case via the naming
 * strategy. Schema changes only ever go through migrations.
 */
export function buildDataSourceOptions(env: NodeJS.ProcessEnv = process.env): DataSourceOptions {
  const ssl = env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false;
  return {
    type: 'postgres',
    // gen_random_uuid() is built into Postgres 13+, no extension needed.
    uuidExtension: 'pgcrypto',
    url: env.DATABASE_URL ?? 'postgres://guestrole:guestrole@localhost:5432/guestrole',
    ssl,
    namingStrategy: new SnakeNamingStrategy(),
    synchronize: false,
    logging: env.DATABASE_LOGGING === 'true',
    entities: [join(__dirname, '..', '**', '*.entity.{ts,js}')],
    migrations: [join(__dirname, '..', '..', 'migrations', '[0-9]*-*.{ts,js}')],
    migrationsRun: env.DATABASE_MIGRATIONS_RUN !== 'false',
    extra: { max: Number(env.DATABASE_POOL_MAX ?? 10), connectionTimeoutMillis: 10_000 },
  };
}

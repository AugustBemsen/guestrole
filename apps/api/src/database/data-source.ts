import 'reflect-metadata';
import { config } from 'dotenv';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from './database.config';

// The TypeORM CLI runs outside Nest, so load the repo-root .env here too.
config({ path: join(__dirname, '..', '..', '..', '..', '.env') });

export default new DataSource(buildDataSourceOptions());

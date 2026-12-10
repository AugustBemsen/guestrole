/**
 * GR-32: create an admin account for the support console, or set a new password for one.
 *
 *   ADMIN_PASSWORD='…' pnpm admin:create --email support@example.com
 *   pnpm admin:create --email support@example.com < password.txt
 *
 * The password comes from ADMIN_PASSWORD or the first line of stdin, never from the command line (shell history).
 * At least 12 characters. An existing admin gets the new password and every session ends. A creator's email is
 * refused: admins are separate accounts. Needs DATABASE_* in the repo-root .env.
 */
import 'reflect-metadata';
import { UserRole } from '@guestrole/shared';
import * as argon2 from 'argon2';
import dataSource from '../src/database/data-source';

const MIN_ADMIN_PASSWORD = 12;

function emailArg(argv: string[]): string | undefined {
  const i = argv.indexOf('--email');
  const raw = i >= 0 ? argv[i + 1] : argv.find((a) => a.startsWith('--email='))?.slice(8);
  return raw?.trim().toLowerCase();
}

async function readPassword(): Promise<string> {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0] ?? '';
}

async function main(): Promise<number> {
  const email = emailArg(process.argv.slice(2));
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('Usage: ADMIN_PASSWORD=… pnpm admin:create --email <email>');
    return 2;
  }
  const password = await readPassword();
  if (password.length < MIN_ADMIN_PASSWORD) {
    console.error(
      `Give a password of at least ${MIN_ADMIN_PASSWORD} characters in ADMIN_PASSWORD or on stdin.`,
    );
    return 2;
  }
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  await dataSource.initialize();
  try {
    const [existing]: { id: string; role: UserRole }[] = await dataSource.query(
      `SELECT "id", "role" FROM "users" WHERE lower("email") = $1`,
      [email],
    );
    if (existing && existing.role !== UserRole.Admin) {
      console.error('That email belongs to a creator account. Use a separate email for the admin.');
      return 1;
    }
    if (existing) {
      await dataSource.query(
        `UPDATE "users" SET "password_hash" = $2, "session_version" = "session_version" + 1,
                "updated_at" = now() WHERE "id" = $1`,
        [existing.id, passwordHash],
      );
      console.log(`Admin ${existing.id}: password changed, sessions ended.`);
      return 0;
    }
    const [created]: { id: string }[] = await dataSource.query(
      `INSERT INTO "users" ("email", "password_hash", "role", "email_verified_at")
       VALUES ($1, $2, $3, now()) RETURNING "id"`,
      [email, passwordHash, UserRole.Admin],
    );
    console.log(`Admin ${created.id} created.`);
    return 0;
  } finally {
    await dataSource.destroy();
  }
}

main().then(
  (code) => process.exit(code),
  (err: Error) => {
    console.error(err.message);
    process.exit(1);
  },
);

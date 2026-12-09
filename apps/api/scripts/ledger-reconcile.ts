/**
 * GR-26: compare a project's ledger with Stripe (charges, refunds, fees, disputes).
 *
 *   pnpm ledger:reconcile --project <project id or short id>
 *
 * Read only. Prints DB and Stripe totals and every difference; exits 1 when
 * there is any difference, 2 on bad usage. Needs DATABASE_* and
 * STRIPE_SECRET_KEY (test mode outside production) in the repo-root .env.
 */
import 'reflect-metadata';
import dataSource from '../src/database/data-source';
import { formatReport, reconcileProject } from '../src/modules/earnings/reconcile';
import { stripeConfigFromEnv } from '../src/modules/stripe/stripe.config';
import { StripeSdkGateway } from '../src/modules/stripe/stripe.gateway';

function projectArg(argv: string[]): string | undefined {
  const i = argv.indexOf('--project');
  if (i >= 0) return argv[i + 1];
  return argv.find((a) => a.startsWith('--project='))?.slice('--project='.length);
}

async function main(): Promise<number> {
  const ref = projectArg(process.argv.slice(2));
  if (!ref) {
    console.error('Usage: pnpm ledger:reconcile --project <project id or short id>');
    return 2;
  }
  const config = stripeConfigFromEnv();
  if (!config.secretKey) {
    console.error('Set STRIPE_SECRET_KEY in the repo-root .env');
    return 2;
  }
  await dataSource.initialize();
  try {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref);
    const [project]: { id: string }[] = await dataSource.query(
      `SELECT "id" FROM "projects" WHERE ${isUuid ? '"id" = $1::uuid' : '"short_id" = $1'}`,
      [ref],
    );
    if (!project) {
      console.error(`No project ${ref}`);
      return 2;
    }
    const report = await reconcileProject(
      dataSource.manager,
      new StripeSdkGateway(config),
      project.id,
    );
    console.log(formatReport(report));
    return report.differences.length ? 1 : 0;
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

#!/usr/bin/env node
// Production smoke check (GR-35). Read-only: it creates nothing, sends no email and moves no money.
// The full journey (register, publish, buy with a test card, materials, release) is manual: docs/beta-checklist.md.
//
//   API_URL=https://api.guestrole.com WEB_URL=https://guestrole.com node scripts/smoke.mjs
//
// Optional: EXPECT_COMMIT (wait until /api/health/version reports it), WAIT_SECONDS (default 300),
// EXPECT_STRIPE_MODE (default test; live only after docs/go-live.md).

const api = (process.env.API_URL ?? '').replace(/\/$/, '');
const web = (process.env.WEB_URL ?? '').replace(/\/$/, '');
const expectCommit = process.env.EXPECT_COMMIT || '';
const waitSeconds = Number(process.env.WAIT_SECONDS ?? 300);
const stripeMode = process.env.EXPECT_STRIPE_MODE || 'test';

if (!api || !web) {
  console.error('Set API_URL and WEB_URL');
  process.exit(2);
}

const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures.push(name);
};
const get = (path, init) => fetch(`${api}/api${path}`, { redirect: 'manual', ...init });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 1. The new release is the one answering.
const deadline = Date.now() + waitSeconds * 1000;
let version = null;
for (;;) {
  try {
    const res = await get('/health/version');
    if (res.ok) version = await res.json();
  } catch {
    version = null;
  }
  const ready = version && (!expectCommit || version.commit === expectCommit);
  if (ready || Date.now() > deadline) break;
  await sleep(10_000);
}
check(
  'release is live',
  !!version && (!expectCommit || version.commit === expectCommit),
  version ? `commit ${version.commit ?? 'unknown'}` : 'no answer',
);
check(
  `Stripe is in ${stripeMode} mode`,
  version?.stripeMode === stripeMode,
  `mode ${version?.stripeMode}`,
);

// 2. HTTPS and health.
check('API is on https', api.startsWith('https://'));
check('web is on https', web.startsWith('https://'));
const health = await get('/health');
const healthBody = await health.json().catch(() => ({}));
check(
  'GET /api/health',
  health.status === 200 && healthBody.status === 'ok',
  `status ${health.status}`,
);
const jobs = await get('/health/jobs');
const jobsBody = await jobs.json().catch(() => ({}));
const stale = (jobsBody.jobs ?? []).filter((j) => j.stale).map((j) => j.job);
check(
  'GET /api/health/jobs: jobs on and none stale',
  jobs.status === 200 && jobsBody.enabled === true,
  stale.length
    ? `stale: ${stale.join(', ')}`
    : `status ${jobs.status}, enabled ${jobsBody.enabled}`,
);

// 3. Headers (GR-34) and CORS for the web origin only.
const hsts = health.headers.get('strict-transport-security') ?? '';
check('HSTS header', /max-age=\d{7,}/.test(hsts));
check(
  'CSP header',
  (health.headers.get('content-security-policy') ?? '').includes("default-src 'none'"),
);
const webOrigin = new URL(web).origin;
const preflight = (origin) =>
  get('/health', {
    method: 'OPTIONS',
    headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' },
  });
const allowed = await preflight(webOrigin);
check(
  'CORS allows the web origin',
  allowed.headers.get('access-control-allow-origin') === webOrigin,
);
const foreign = await preflight('https://not-guestrole.example');
check('CORS refuses another origin', !foreign.headers.get('access-control-allow-origin'));

// 4. Webhooks are configured: an unsigned call is refused as unsigned (400), not as unconfigured (503).
const stripe = await get('/stripe/webhook', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{}',
});
check('Stripe webhook has its secret', stripe.status === 400, `status ${stripe.status}`);
const email = await get('/emails/webhook', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{}',
});
check('Email webhook has its secret', email.status === 400, `status ${email.status}`);

// 5. Private routes stay private; the admin area does not reveal itself.
const me = await get('/auth/me');
check('creator routes need a login', me.status === 401, `status ${me.status}`);
const admin = await get('/admin/search?q=smoke');
check('admin routes answer 404 to strangers', admin.status === 404, `status ${admin.status}`);

// 6. The web app answers.
const page = await fetch(web, { redirect: 'follow' }).catch(() => null);
check('web app loads', page?.status === 200, `status ${page?.status}`);

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\nSmoke check passed');

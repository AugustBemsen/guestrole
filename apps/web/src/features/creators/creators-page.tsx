import { CrudOperator } from '@guestrole/api-client';
import { useCreators } from '@guestrole/queries';
import { useUiStore } from '../../lib/ui-store';

export function CreatorsPage() {
  const onlyReady = useUiStore((s) => s.onlyStripeReadyCreators);
  const toggleOnlyReady = useUiStore((s) => s.toggleOnlyStripeReadyCreators);

  // Ask the API for only the columns this list renders.
  const creators = useCreators({
    fields: ['displayName', 'slug', 'stripeReady'],
    filter: onlyReady ? [{ field: 'stripeReady', operator: CrudOperator.Eq, value: true }] : [],
    sort: [{ field: 'createdAt', order: 'DESC' }],
    limit: 25,
  });

  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">Creators</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyReady} onChange={toggleOnlyReady} />
          Only ready for payouts
        </label>
      </div>

      {creators.isPending && <p className="text-sm text-gray-500">Loading…</p>}
      {creators.isError && <p className="text-sm text-red-600">Could not load creators.</p>}
      {creators.data && (
        <ul className="divide-y rounded border">
          {creators.data.data.length === 0 && (
            <li className="p-3 text-sm text-gray-500">
              No creators yet. Run <code>pnpm db:seed</code> for a local example.
            </li>
          )}
          {creators.data.data.map((c) => (
            <li key={c.id} className="flex justify-between p-3">
              <span>{c.displayName}</span>
              <span className="text-sm text-gray-500">
                {c.slug ? `/${c.slug}` : 'no profile link yet'}
                {c.stripeReady === false && ' · payouts not set up'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

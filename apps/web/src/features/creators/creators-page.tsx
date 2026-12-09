import {
  crudQuery,
  getListCreatorsQueryKey,
  useCreateCreator,
  useListCreators,
  type Creator,
} from '@guestrole/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useUiStore } from '../../lib/ui-store';

export function CreatorsPage() {
  const showInactive = useUiStore((s) => s.showInactiveCreators);
  const toggleInactive = useUiStore((s) => s.toggleShowInactiveCreators);

  // Ask the API for only the columns this list renders.
  const params = crudQuery<Creator>({
    fields: ['displayName', 'handle', 'isActive'],
    filter: showInactive ? [] : [['isActive', '$eq', true]],
    sort: [['createdAt', 'DESC']],
    limit: 25,
  });
  const creators = useListCreators(params);

  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">Creators</h2>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={showInactive} onChange={toggleInactive} />
          Show inactive
        </label>
      </div>

      <NewCreatorForm />

      {creators.isPending && <p className="text-sm text-gray-500">Loading…</p>}
      {creators.isError && <p className="text-sm text-red-600">Could not load creators.</p>}
      {creators.data && (
        <ul className="divide-y rounded border">
          {creators.data.data.data.length === 0 && (
            <li className="p-3 text-sm text-gray-500">No creators yet.</li>
          )}
          {creators.data.data.data.map((c) => (
            <li key={c.id} className="flex justify-between p-3">
              <span>{c.displayName}</span>
              <span className="text-sm text-gray-500">
                @{c.handle}
                {c.isActive === false && ' · inactive'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function NewCreatorForm() {
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const create = useCreateCreator({
    mutation: {
      onSuccess: () => {
        setDisplayName('');
        setHandle('');
        return queryClient.invalidateQueries({ queryKey: getListCreatorsQueryKey() });
      },
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate({ data: { displayName, handle } });
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-wrap gap-2">
      <input
        className="rounded border px-3 py-2"
        placeholder="Display name"
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        required
      />
      <input
        className="rounded border px-3 py-2"
        placeholder="handle"
        value={handle}
        onChange={(e) => setHandle(e.target.value.toLowerCase())}
        required
      />
      <button
        className="rounded bg-black px-4 py-2 text-white disabled:opacity-50"
        disabled={create.isPending}
      >
        Add creator
      </button>
      {create.isError && (
        <p className="w-full text-sm text-red-600">Could not save. Is the handle taken?</p>
      )}
    </form>
  );
}

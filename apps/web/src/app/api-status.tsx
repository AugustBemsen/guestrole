import { useHealthCheck } from '@guestrole/api-client';

export function ApiStatus() {
  const health = useHealthCheck({ query: { refetchInterval: 15_000 } });
  const up = health.data?.status === 200 && health.data.data.status === 'ok';
  const label = health.isPending ? 'checking…' : up ? 'API up' : 'API down';
  return (
    <span className="flex items-center gap-2 text-sm" data-testid="api-status">
      <span className={`h-2 w-2 rounded-full ${up ? 'bg-green-500' : 'bg-red-500'}`} />
      {label}
    </span>
  );
}

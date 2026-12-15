import { ApiError } from '@guestrole/api-client';
import { useMe } from '@guestrole/queries';
import type { SessionUser } from '@guestrole/types';
import { Button } from '@guestrole/ui';
import { Navigate, useLocation } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';

/**
 * Gate for every dashboard route. Signed out (401, after the client's one
 * refresh attempt) goes to /login with `next` set to the page asked for.
 */
export function RequireCreator({ children }: { children: (user: SessionUser) => ReactNode }) {
  const me = useMe();
  // Captured once: during the redirect the router already reports /login, and
  // reading it live would nest next=/login?next=… forever.
  const href = useLocation({ select: (l) => l.href });
  const [next] = useState(href);

  if (me.isPending) {
    return (
      <p role="status" className="p-6 text-body text-ink-muted">
        Loading your studio…
      </p>
    );
  }
  if (me.isError) {
    if (me.error instanceof ApiError && me.error.status === 401) {
      return <Navigate to="/login" search={{ next }} replace />;
    }
    return (
      <div role="alert" className="flex flex-col items-start gap-3 p-6">
        <p className="text-body text-ink">We couldn't load your account. Please try again.</p>
        <Button variant="outline" size="sm" onClick={() => void me.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  return <>{children(me.data)}</>;
}

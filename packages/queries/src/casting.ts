import { apiClient } from '@guestrole/api-client';
import type { PublicCastingPage, PublicCreatorPage, PublicRolePage } from '@guestrole/types';
import { useQuery } from '@tanstack/react-query';
import { PUBLIC_CASTING_QUERY_KEY } from './keys';

const enc = encodeURIComponent;
/** The API caches these for 10 seconds; spots left must not be older than that. */
const STALE_MS = 10_000;

/** F02 creator profile. Answers for an old slug too: compare `creator.slug` with the URL and replace it. */
export function usePublicCreator(slug: string | undefined) {
  return useQuery({
    queryKey: [...PUBLIC_CASTING_QUERY_KEY, slug],
    queryFn: () => apiClient.get<PublicCreatorPage>(`/public/creators/${enc(slug!)}`),
    enabled: Boolean(slug),
    staleTime: STALE_MS,
    retry: false,
  });
}

/** F01 casting page. 404 for unknown pages and drafts. */
export function useCastingPage(slug: string | undefined, shortId: string | undefined) {
  return useQuery({
    queryKey: [...PUBLIC_CASTING_QUERY_KEY, slug, shortId],
    queryFn: () =>
      apiClient.get<PublicCastingPage>(`/public/creators/${enc(slug!)}/projects/${enc(shortId!)}`),
    enabled: Boolean(slug && shortId),
    staleTime: STALE_MS,
    retry: false,
  });
}

/** F03 role details. */
export function usePublicRole(
  slug: string | undefined,
  shortId: string | undefined,
  roleId: string | undefined,
) {
  return useQuery({
    queryKey: [...PUBLIC_CASTING_QUERY_KEY, slug, shortId, roleId],
    queryFn: () =>
      apiClient.get<PublicRolePage>(
        `/public/creators/${enc(slug!)}/projects/${enc(shortId!)}/roles/${enc(roleId!)}`,
      ),
    enabled: Boolean(slug && shortId && roleId),
    staleTime: STALE_MS,
    retry: false,
  });
}

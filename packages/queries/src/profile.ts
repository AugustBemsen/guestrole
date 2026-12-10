import { apiClient } from '@guestrole/api-client';
import type {
  AvatarUploadTicket,
  CreatorProfile,
  SlugAvailability,
  UpdateProfileInput,
} from '@guestrole/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CREATORS_QUERY_KEY,
  ME_QUERY_KEY,
  PROFILE_QUERY_KEY,
  SLUG_AVAILABILITY_QUERY_KEY,
} from './keys';

/** The signed-in creator's own profile (C06 setup, C11 settings). */
export function useMyProfile(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: PROFILE_QUERY_KEY,
    queryFn: () => apiClient.get<CreatorProfile>('/creators/me/profile'),
    enabled: options?.enabled,
  });
}

/**
 * Live slug check for C06. Pass the debounced value (300 ms); `undefined` or a value under 3 characters skips the
 * request. The save re-checks, so a 409 `slug_taken` is still possible.
 */
export function useSlugAvailability(slug: string | undefined) {
  const value = slug?.trim().toLowerCase();
  return useQuery({
    queryKey: [...SLUG_AVAILABILITY_QUERY_KEY, value],
    queryFn: () =>
      apiClient.get<SlugAvailability>(`/slug-available?slug=${encodeURIComponent(value!)}`),
    enabled: Boolean(value && value.length >= 3),
    staleTime: 10_000,
  });
}

function useProfileCacheUpdate() {
  const queryClient = useQueryClient();
  return (profile: CreatorProfile) => {
    queryClient.setQueryData(PROFILE_QUERY_KEY, profile);
    // The slug and name show up in the session and on public creator reads too.
    void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: CREATORS_QUERY_KEY });
    void queryClient.invalidateQueries({ queryKey: SLUG_AVAILABILITY_QUERY_KEY });
  };
}

/** Save C06 or C11. The first save sends the welcome email. */
export function useUpdateProfile() {
  const onSaved = useProfileCacheUpdate();
  return useMutation({
    mutationFn: (input: UpdateProfileInput) =>
      apiClient.put<CreatorProfile>('/creators/me/profile', input),
    onSuccess: onSaved,
  });
}

/** Upload a new avatar (JPEG, PNG or WebP, 5 MB max): signed upload, then server-side check. */
export function useAvatarUpload() {
  const onSaved = useProfileCacheUpdate();
  return useMutation({
    mutationFn: async (file: File) => {
      const { key, upload } = await apiClient.post<AvatarUploadTicket>(
        '/creators/me/avatar/upload-url',
        { mime: file.type, sizeBytes: file.size },
      );
      // The signed URL is the storage provider's, not the API's, so it goes outside apiClient.
      const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: file });
      if (!put.ok) throw new Error('upload_failed');
      return apiClient.post<CreatorProfile>('/creators/me/avatar', { key });
    },
    onSuccess: onSaved,
  });
}

export function useRemoveAvatar() {
  const onSaved = useProfileCacheUpdate();
  return useMutation({
    mutationFn: () => apiClient.delete<CreatorProfile>('/creators/me/avatar'),
    onSuccess: onSaved,
  });
}

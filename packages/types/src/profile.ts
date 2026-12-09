import type { CreatorLink } from './creators';
import type { SignedUpload } from './participants';

/** The signed-in creator's own profile, `GET /creators/me/profile` (GR-7, C06 and C11). */
export interface CreatorProfile {
  id: string;
  slug: string | null;
  displayName: string;
  bio: string | null;
  links: CreatorLink[];
  avatarUrl: string | null;
  /** C06 done: the creator saved their profile at least once. */
  profileCompleted: boolean;
}

/** `PUT /creators/me/profile`. Omit `bio` or `links` to keep them; `bio: null` clears it. */
export interface UpdateProfileInput {
  /** 3 to 30 of a-z, 0-9 and `-`, starting with a letter, not ending with `-`. */
  slug: string;
  displayName: string;
  /** At most 280 characters. */
  bio?: string | null;
  /** At most 5, http(s) URLs. */
  links?: CreatorLink[];
}

export type SlugUnavailableReason = 'invalid' | 'reserved' | 'taken';

/** `GET /slug-available?slug=`. Your own current or past slugs count as available. */
export type SlugAvailability =
  | { slug: string; available: true }
  | { slug: string; available: false; reason: SlugUnavailableReason };

/** `error` codes the profile endpoints answer with. */
export type ProfileErrorCode =
  | 'slug_invalid'
  | 'slug_reserved'
  | 'slug_taken'
  | 'not_uploaded'
  | 'not_your_upload'
  | 'file_type_mismatch';

export interface AvatarUploadTicket {
  key: string;
  upload: SignedUpload;
}

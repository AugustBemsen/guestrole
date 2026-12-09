import type { BaseRecord } from './common';

/** `apps/api/src/modules/creators/creator.entity.ts` */
export interface Creator extends BaseRecord {
  displayName: string;
  /** Unique, 2 to 40 of a-z 0-9 _ - */
  handle: string;
  bio: string | null;
  isActive: boolean;
}

export interface CreateCreatorInput {
  displayName: string;
  handle: string;
  bio?: string | null;
  isActive?: boolean;
}

export type UpdateCreatorInput = Partial<CreateCreatorInput>;

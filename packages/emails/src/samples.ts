import type { EmailTemplateData } from './registry.js';

/** Example data per template, for previews and snapshot tests. */
export const SAMPLE_DATA: EmailTemplateData = {
  'C-E01': { verifyUrl: 'https://guestrole.test/verify?t=sample' },
  'C-E02': { resetUrl: 'https://guestrole.test/reset?t=sample' },
  'C-E03': { changed: 'password', supportEmail: 'support@guestrole.test' },
  'C-E04': { homeUrl: 'https://guestrole.test/studio' },
  'C-E05': { manageUrl: 'https://guestrole.test/studio/payouts' },
  'C-E06': {
    kind: 'sold',
    project: 'The Midnight Heist',
    role: 'Getaway Driver',
    amountCents: 2500,
    currency: 'usd',
    projectUrl: 'https://guestrole.test/studio/projects/p1',
  },
  'C-E07': {
    project: 'The Midnight Heist',
    role: 'Getaway Driver',
    slots: ['photo_selfie', 'photo_left'],
    projectUrl: 'https://guestrole.test/studio/projects/p1',
  },
  'C-E08': {
    project: 'The Midnight Heist',
    spotsSold: 7,
    totalSpots: 10,
    incompleteMaterials: 2,
    unclaimedGifts: 1,
    projectUrl: 'https://guestrole.test/studio/projects/p1',
  },
  'C-E12': {
    project: 'The Midnight Heist',
    refunds: 3,
    refundTotals: [{ currency: 'usd', amountCents: 7500 }],
    earningsUrl: 'https://guestrole.test/studio/earnings',
  },
  F01: {
    role: 'Getaway Driver',
    project: 'The Midnight Heist',
    orderRef: 'GR-7F3A2C',
    passUrl: 'https://guestrole.test/order/o1/status?t=sample',
    castUrl: 'https://guestrole.test/cast/sample',
    brand: { creatorName: 'Demo Creator' },
  },
  F02: { project: 'The Midnight Heist' },
  F03: {
    role: 'Getaway Driver',
    project: 'The Midnight Heist',
    castingUrl: 'https://guestrole.test/demo-creator',
  },
  X05: {
    project: 'The Midnight Heist',
    creator: 'Demo Creator',
    refund: { amountCents: 2500, currency: 'usd' },
  },
  X06: {
    project: 'The Midnight Heist',
    refund: { amountCents: 2500, currency: 'usd' },
    recipientNotified: true,
  },
  X07: { amountCents: 2500, currency: 'usd', orderRef: 'GR-7F3A2C' },
  X08: { amountCents: 2500, currency: 'usd', orderRef: 'GR-7F3A2C' },
  'F-LINK': {
    role: 'Getaway Driver',
    project: 'The Midnight Heist',
    castUrl: 'https://guestrole.test/cast/sample',
  },
  P04: {
    project: 'The Midnight Heist',
    creator: 'Demo Creator',
    castUrl: 'https://guestrole.test/cast/sample',
    brand: { creatorName: 'Demo Creator' },
  },
};

import 'reflect-metadata';
import { ProjectStatus, SpotState } from '@guestrole/shared';
import dataSource from '../data-source';
import { Creator } from '../../modules/creators/creator.entity';
import { Project } from '../../modules/projects/entities/project.entity';
import { Role } from '../../modules/roles/entities/role.entity';
import { Spot } from '../../modules/roles/entities/spot.entity';
import { User } from '../../modules/users/entities/user.entity';

const SEED_EMAIL = 'demo-creator@guestrole.local';

/**
 * Local dev data: one verified creator with a draft project and two roles
 * (with their spots). Safe to re-run: it does nothing if the demo user exists.
 * The demo user has no usable password; sign up a real one once auth (GR-6)
 * lands, or set one with the reset flow.
 */
async function seed() {
  await dataSource.initialize();
  try {
    const existing = await dataSource.getRepository(User).findOneBy({ email: SEED_EMAIL });
    if (existing) {
      console.log('Seed data already present, skipping.');
      return;
    }

    await dataSource.transaction(async (em) => {
      const user = await em.save(
        em.create(User, {
          email: SEED_EMAIL,
          // Not a valid argon2 hash, so nobody can log in with it.
          passwordHash: '!seed-no-login',
          emailVerifiedAt: new Date(),
          termsVersionAccepted: '2026-12',
          guidelinesVersionAccepted: '2026-12',
        }),
      );
      const creator = await em.save(
        em.create(Creator, {
          userId: user.id,
          slug: 'demo-creator',
          displayName: 'Demo Creator',
          bio: 'Seeded for local development.',
          links: [{ label: 'Website', url: 'https://example.com' }],
        }),
      );
      const project = await em.save(
        em.create(Project, {
          creatorId: creator.id,
          status: ProjectStatus.Draft,
          type: 'short_film',
          title: 'The Midnight Heist',
          description: 'A short heist film. Fans are cast as the crew.',
          closesAt: new Date(Date.now() + 14 * 24 * 3600 * 1000),
          releaseEstimateOriginal: '2027-02-15',
          releaseEstimateCurrent: '2027-02-15',
        }),
      );
      const roles = [
        { name: 'Getaway Driver', priceCents: 2500, totalSpots: 1 },
        { name: 'Crowd Extra', priceCents: 900, totalSpots: 5 },
      ];
      for (const r of roles) {
        const role = await em.save(
          em.create(Role, {
            projectId: project.id,
            name: r.name,
            typeLabel: 'Speaking part',
            description: `${r.name} in The Midnight Heist.`,
            promisedAppearance: 'At least 3 seconds on screen.',
            priceCents: r.priceCents,
            totalSpots: r.totalSpots,
            consentVersion: '2026-12',
          }),
        );
        await em.insert(
          Spot,
          Array.from({ length: r.totalSpots }, (_, i) => ({
            roleId: role.id,
            spotNumber: i + 1,
            state: SpotState.Available,
          })),
        );
      }
    });
    console.log('Seeded demo creator, draft project and two roles.');
  } finally {
    await dataSource.destroy();
  }
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});

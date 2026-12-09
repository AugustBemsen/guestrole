import { Controller } from '@nestjs/common';
import { Crud, type CrudController } from '@dataui/crud';
import { Creator } from './creator.entity';
import { CreatorsService } from './creators.service';

/**
 * Public, read-only creator profiles with @dataui/crud query params:
 *   ?fields=slug,displayName     only these columns
 *   ?filter=slug||$eq||ada       filters (repeatable, AND)
 *   ?sort=createdAt,DESC&limit=10&page=2
 * Writes go through the creator's own Studio endpoints (GR-7), never here.
 * Private columns (user, avatar key, Stripe account) can never be selected.
 */
@Crud({
  model: { type: Creator },
  routes: { only: ['getManyBase', 'getOneBase'] },
  query: {
    allow: ['id', 'slug', 'displayName', 'bio', 'links', 'stripeReady', 'createdAt', 'updatedAt'],
    exclude: [
      'userId',
      'avatarKey',
      'stripeAccountId',
      'stripeRequirementsDue',
      'stripeRequirementsEmailedAt',
    ],
    join: {},
    sort: [{ field: 'createdAt', order: 'DESC' }],
  },
})
@Controller('creators')
export class CreatorsController implements CrudController<Creator> {
  constructor(public readonly service: CreatorsService) {}
}

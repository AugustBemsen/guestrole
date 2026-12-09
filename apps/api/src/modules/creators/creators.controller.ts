import { Controller } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Crud, type CrudController } from '@dataui/crud';
import { Creator } from './creator.entity';
import { CreatorsService } from './creators.service';

/**
 * Full CRUD with @dataui/crud query params on GET:
 *   ?fields=id,handle            only these columns
 *   ?filter=isActive||$eq||true  filters (repeatable, AND)
 *   ?or=handle||$cont||ad        OR filters
 *   ?sort=createdAt,DESC&limit=10&page=2
 * See README for the full operator list.
 */
@Crud({
  model: { type: Creator },
  query: {
    sort: [{ field: 'createdAt', order: 'DESC' }],
  },
})
@ApiTags('creators')
@Controller('creators')
export class CreatorsController implements CrudController<Creator> {
  constructor(public readonly service: CreatorsService) {}
}

import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { TypeOrmCrudService } from '@dataui/crud-typeorm';
import { Repository } from 'typeorm';
import { Creator } from './creator.entity';

@Injectable()
export class CreatorsService extends TypeOrmCrudService<Creator> {
  constructor(@InjectRepository(Creator) repo: Repository<Creator>) {
    super(repo);
  }
}

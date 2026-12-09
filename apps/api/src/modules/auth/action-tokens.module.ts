import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ActionTokensService } from './action-tokens.service';
import { ActionToken } from './entities/action-token.entity';

@Global()
@Module({
  imports: [TypeOrmModule.forFeature([ActionToken])],
  providers: [ActionTokensService],
  exports: [ActionTokensService],
})
export class ActionTokensModule {}

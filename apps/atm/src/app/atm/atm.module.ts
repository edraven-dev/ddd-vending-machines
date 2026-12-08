import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { AtmGrpcController } from './atm-grpc.controller';
import { AtmController } from './atm.controller';
import { AtmFactory } from './atm.factory';
import { AtmService } from './atm.service';
import { CommandHandlers } from './commands/handlers';
import { QueryHandlers } from './queries/handlers';

@Module({
  imports: [CqrsModule],
  controllers: [AtmController, AtmGrpcController],
  providers: [...CommandHandlers, ...QueryHandlers, AtmFactory, AtmService],
})
export class AtmModule {}

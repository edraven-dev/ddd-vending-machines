import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { AtmService } from './application/atm.service';
import { CommandHandlers } from './application/commands';
import { QueryHandlers } from './application/queries';
import { AtmFactory } from './domain/atm.factory';
import { AtmGrpcController } from './infrastructure/grpc/atm-grpc.controller';
import { AtmController } from './infrastructure/http/atm.controller';

@Module({
  imports: [CqrsModule],
  controllers: [AtmController, AtmGrpcController],
  providers: [...CommandHandlers, ...QueryHandlers, AtmFactory, AtmService],
})
export class AtmModule {}

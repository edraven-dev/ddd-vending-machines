import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { CommandHandlers } from './application/commands';
import { QueryHandlers } from './application/queries';
import { SnackMachineService } from './application/snack-machine.service';
import { SnackMachineFactory } from './domain/snack-machine.factory';
import { SnackMachineGrpcController } from './infrastructure/grpc/snack-machine-grpc.controller';
import { SnackMachineController } from './infrastructure/http/snack-machine.controller';

@Module({
  imports: [CqrsModule],
  controllers: [SnackMachineController, SnackMachineGrpcController],
  providers: [...CommandHandlers, ...QueryHandlers, SnackMachineFactory, SnackMachineService],
})
export class SnackMachineModule {}

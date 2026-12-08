import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { CommandHandlers } from './commands/handlers';
import { QueryHandlers } from './queries/handlers';
import { SnackMachineGrpcController } from './snack-machine-grpc.controller';
import { SnackMachineController } from './snack-machine.controller';
import { SnackMachineFactory } from './snack-machine.factory';
import { SnackMachineService } from './snack-machine.service';

@Module({
  imports: [CqrsModule],
  controllers: [SnackMachineController, SnackMachineGrpcController],
  providers: [...CommandHandlers, ...QueryHandlers, SnackMachineFactory, SnackMachineService],
})
export class SnackMachineModule {}

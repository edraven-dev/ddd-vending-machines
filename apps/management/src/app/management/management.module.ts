import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import type { AtmProtoService, SnackMachineProtoService } from '@vending-machines/proto';
import { positiveIntegerFromEnv } from '@vending-machines/shared/env';
import { join } from 'node:path';
import {
  BullConfig,
  PRUNE_HEAD_OFFICES_QUEUE_NAME,
  PRUNE_INBOX_QUEUE_NAME,
  RETRY_CASH_MOVES_QUEUE_NAME,
} from '../config/bull.config';
import { TimeLimitedQueue, TimeLimitedWorker } from '../config/time-limited-bull';
import { BalanceChangedHandler } from './balance-changed.handler';
import { CashMovesService } from './cash-moves.service';
import { CommandHandlers } from './commands/handlers';
import { HeadOfficeFactory } from './head-office.factory';
import { ManagementController } from './management.controller';
import { ManagementService } from './management.service';
import { AtmProtoServiceClient } from './proto-clients/atm-proto-service.client';
import { SnackMachineProtoServiceClient } from './proto-clients/snack-machine-proto-service.client';
import { PruneHeadOfficesProcessor } from './prune-head-offices.processor';
import { PruneInboxProcessor } from './prune-inbox.processor';
import { QueryHandlers } from './queries/handlers';
import { RetryCashMovesProcessor } from './retry-cash-moves.processor';

const grpcDeadlineMs = positiveIntegerFromEnv('GRPC_DEADLINE_MS', 5_000);

BullModule.workerClass = TimeLimitedWorker;
BullModule.queueClass = TimeLimitedQueue;

@Module({
  imports: [
    BullModule.registerQueueAsync(
      { name: PRUNE_HEAD_OFFICES_QUEUE_NAME, useClass: BullConfig },
      { name: PRUNE_INBOX_QUEUE_NAME, useClass: BullConfig },
      { name: RETRY_CASH_MOVES_QUEUE_NAME, useClass: BullConfig },
    ),
    CqrsModule,
  ],
  controllers: [ManagementController],
  providers: [
    ...CommandHandlers,
    ...QueryHandlers,
    HeadOfficeFactory,
    ManagementService,
    CashMovesService,
    PruneHeadOfficesProcessor,
    PruneInboxProcessor,
    RetryCashMovesProcessor,
    BalanceChangedHandler,
    {
      provide: AtmProtoServiceClient,
      useValue: new AtmProtoServiceClient(
        ClientProxyFactory.create({
          transport: Transport.GRPC,
          options: {
            package: 'atm',
            protoPath: join(import.meta.dirname, 'assets/atm/atm.proto'),
            url: process.env.ATM_GRPC_URL || 'localhost:40051',
          },
        }).getService<AtmProtoService>('AtmProtoService'),
        grpcDeadlineMs,
      ),
    },
    {
      provide: SnackMachineProtoServiceClient,
      useValue: new SnackMachineProtoServiceClient(
        ClientProxyFactory.create({
          transport: Transport.GRPC,
          options: {
            package: 'snack_machine',
            protoPath: join(import.meta.dirname, 'assets/snack-machine/snack-machine.proto'),
            url: process.env.SNACK_MACHINE_GRPC_URL || 'localhost:40052',
          },
        }).getService<SnackMachineProtoService>('SnackMachineProtoService'),
        grpcDeadlineMs,
      ),
    },
  ],
})
export class ManagementModule {}

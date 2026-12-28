import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { ConfigService } from '@vending-machines/config';
import type { AtmProtoService, SnackMachineProtoService } from '@vending-machines/proto';
import { join } from 'node:path';
import { CashMovesService } from './application/cash-moves.service';
import { CommandHandlers } from './application/commands';
import { BalanceChangedHandler } from './application/events/balance-changed.handler';
import { PruneHeadOfficesService } from './application/prune-head-offices.service';
import { QueryHandlers } from './application/queries';
import type { ManagementEnv } from './config/management.env';
import { HeadOfficeFactory } from './domain/head-office.factory';
import { ATM_PROTO_SERVICE, AtmProtoServiceClient } from './infrastructure/grpc/atm-proto-service.client';
import {
  SNACK_MACHINE_PROTO_SERVICE,
  SnackMachineProtoServiceClient,
} from './infrastructure/grpc/snack-machine-proto-service.client';
import { ManagementController } from './infrastructure/http/management.controller';
import {
  BullConfig,
  PRUNE_HEAD_OFFICES_QUEUE_NAME,
  PRUNE_INBOX_QUEUE_NAME,
  RETRY_CASH_MOVES_QUEUE_NAME,
} from './infrastructure/jobs/bull.config';
import { ManagementService } from './infrastructure/jobs/management.service';
import { PruneHeadOfficesProcessor } from './infrastructure/jobs/prune-head-offices.processor';
import { PruneInboxProcessor } from './infrastructure/jobs/prune-inbox.processor';
import { RetryCashMovesProcessor } from './infrastructure/jobs/retry-cash-moves.processor';
import { TimeLimitedQueue, TimeLimitedWorker } from './infrastructure/jobs/time-limited-bull';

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
    PruneHeadOfficesService,
    PruneHeadOfficesProcessor,
    PruneInboxProcessor,
    RetryCashMovesProcessor,
    BalanceChangedHandler,
    AtmProtoServiceClient,
    SnackMachineProtoServiceClient,
    {
      provide: ATM_PROTO_SERVICE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<ManagementEnv, true>) =>
        ClientProxyFactory.create({
          transport: Transport.GRPC,
          options: {
            package: 'atm',
            protoPath: join(import.meta.dirname, 'assets/atm/atm.proto'),
            url: config.get('ATM_GRPC_URL', { infer: true }),
          },
        }).getService<AtmProtoService>('AtmProtoService'),
    },
    {
      provide: SNACK_MACHINE_PROTO_SERVICE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<ManagementEnv, true>) =>
        ClientProxyFactory.create({
          transport: Transport.GRPC,
          options: {
            package: 'snack_machine',
            protoPath: join(import.meta.dirname, 'assets/snack-machine/snack-machine.proto'),
            url: config.get('SNACK_MACHINE_GRPC_URL', { infer: true }),
          },
        }).getService<SnackMachineProtoService>('SnackMachineProtoService'),
    },
  ],
})
export class ManagementModule {}

import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { ConfigService } from '@vending-machines/config';
import type { AtmProtoService, SnackMachineProtoService } from '@vending-machines/proto';
import { join } from 'node:path';
import type { ManagementEnv } from '../../config/management.env';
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
      inject: [ConfigService],
      useFactory: (config: ConfigService<ManagementEnv, true>) =>
        new AtmProtoServiceClient(
          ClientProxyFactory.create({
            transport: Transport.GRPC,
            options: {
              package: 'atm',
              protoPath: join(import.meta.dirname, 'assets/atm/atm.proto'),
              url: config.get('ATM_GRPC_URL', { infer: true }),
            },
          }).getService<AtmProtoService>('AtmProtoService'),
          config.get('GRPC_DEADLINE_MS', { infer: true }),
        ),
    },
    {
      provide: SnackMachineProtoServiceClient,
      inject: [ConfigService],
      useFactory: (config: ConfigService<ManagementEnv, true>) =>
        new SnackMachineProtoServiceClient(
          ClientProxyFactory.create({
            transport: Transport.GRPC,
            options: {
              package: 'snack_machine',
              protoPath: join(import.meta.dirname, 'assets/snack-machine/snack-machine.proto'),
              url: config.get('SNACK_MACHINE_GRPC_URL', { infer: true }),
            },
          }).getService<SnackMachineProtoService>('SnackMachineProtoService'),
          config.get('GRPC_DEADLINE_MS', { infer: true }),
        ),
    },
  ],
})
export class ManagementModule {}

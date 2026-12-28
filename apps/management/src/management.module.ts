import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { CashMovesService } from './application/cash-moves.service';
import { CommandHandlers } from './application/commands';
import { BalanceChangedHandler } from './application/events/balance-changed.handler';
import { PruneHeadOfficesService } from './application/prune-head-offices.service';
import { QueryHandlers } from './application/queries';
import { HeadOfficeFactory } from './domain/head-office.factory';
import { AtmGatewayProvider, AtmProtoServiceProvider } from './infrastructure/grpc/grpc-atm.gateway';
import {
  SnackMachineGatewayProvider,
  SnackMachineProtoServiceProvider,
} from './infrastructure/grpc/grpc-snack-machine.gateway';
import { ManagementController } from './infrastructure/http/management.controller';
import {
  BullConfig,
  PRUNE_HEAD_OFFICES_QUEUE_NAME,
  PRUNE_INBOX_QUEUE_NAME,
  RETRY_CASH_MOVES_QUEUE_NAME,
} from './infrastructure/jobs/bull.config';
import { JobSchedulerService } from './infrastructure/jobs/job-scheduler.service';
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
    JobSchedulerService,
    CashMovesService,
    PruneHeadOfficesService,
    PruneHeadOfficesProcessor,
    PruneInboxProcessor,
    RetryCashMovesProcessor,
    BalanceChangedHandler,
    AtmGatewayProvider,
    SnackMachineGatewayProvider,
    AtmProtoServiceProvider,
    SnackMachineProtoServiceProvider,
  ],
})
export class ManagementModule {}

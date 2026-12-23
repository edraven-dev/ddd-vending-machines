import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import type { SnackMachineProtoService } from '@vending-machines/proto';
import { UnloadMoneyDto } from '@vending-machines/shared';
import { lastValueFrom } from 'rxjs';
import type { ManagementEnv } from '../../../config/management.env';
import { withDeadline } from './grpc-deadline';
import { mapGrpcErrors } from './map-grpc-errors';

export const SNACK_MACHINE_PROTO_SERVICE = Symbol('SNACK_MACHINE_PROTO_SERVICE');

@Injectable()
export class SnackMachineProtoServiceClient {
  private readonly deadlineMs: number;

  constructor(
    @Inject(SNACK_MACHINE_PROTO_SERVICE) private readonly service: SnackMachineProtoService,
    config: ConfigService<ManagementEnv, true>,
    private readonly logger: Logger,
  ) {
    this.deadlineMs = config.get('GRPC_DEADLINE_MS', { infer: true });
  }

  unloadMoney(id: string, operationId: string): Promise<UnloadMoneyDto> {
    return lastValueFrom(
      this.service.unloadMoney({ id, operationId }, withDeadline(this.deadlineMs)).pipe(mapGrpcErrors(this.logger)),
    );
  }

  createSnackMachine(id: string): Promise<void> {
    return lastValueFrom(
      this.service.createSnackMachine({ id }, withDeadline(this.deadlineMs)).pipe(mapGrpcErrors(this.logger)),
    );
  }

  deleteSnackMachine(id: string): Promise<void> {
    return lastValueFrom(
      this.service.deleteSnackMachine({ id }, withDeadline(this.deadlineMs)).pipe(mapGrpcErrors(this.logger)),
    );
  }
}

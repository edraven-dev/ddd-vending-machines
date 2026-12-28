import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import type { SnackMachineProtoService } from '@vending-machines/proto';
import { UnloadMoneyDto } from '@vending-machines/shared/nest';
import { lastValueFrom } from 'rxjs';
import type { ManagementEnv } from '../../../config/management.env';
import { withDeadline } from './grpc-deadline';
import { mapGrpcErrors } from './map-grpc-errors';

export const SNACK_MACHINE_PROTO_SERVICE = Symbol('SNACK_MACHINE_PROTO_SERVICE');

@Injectable()
export class SnackMachineProtoServiceClient {
  constructor(
    @Inject(SNACK_MACHINE_PROTO_SERVICE) private readonly service: SnackMachineProtoService,
    private readonly config: ConfigService<ManagementEnv, true>,
    private readonly logger: Logger,
  ) {}

  unloadMoney(id: string, operationId: string): Promise<UnloadMoneyDto> {
    return lastValueFrom(
      this.service.unloadMoney({ id, operationId }, withDeadline(this.config)).pipe(mapGrpcErrors(this.logger)),
    );
  }

  createSnackMachine(id: string): Promise<void> {
    return lastValueFrom(
      this.service.createSnackMachine({ id }, withDeadline(this.config)).pipe(mapGrpcErrors(this.logger)),
    );
  }

  deleteSnackMachine(id: string): Promise<void> {
    return lastValueFrom(
      this.service.deleteSnackMachine({ id }, withDeadline(this.config)).pipe(mapGrpcErrors(this.logger)),
    );
  }
}

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import type { AtmProtoService, LoadMoneyRequest } from '@vending-machines/proto';
import { lastValueFrom } from 'rxjs';
import type { ManagementEnv } from '../../../config/management.env';
import { withDeadline } from './grpc-deadline';
import { mapGrpcErrors } from './map-grpc-errors';

export const ATM_PROTO_SERVICE = Symbol('ATM_PROTO_SERVICE');

@Injectable()
export class AtmProtoServiceClient {
  private readonly deadlineMs: number;

  constructor(
    @Inject(ATM_PROTO_SERVICE) private readonly service: AtmProtoService,
    config: ConfigService<ManagementEnv, true>,
    private readonly logger: Logger,
  ) {
    this.deadlineMs = config.get('GRPC_DEADLINE_MS', { infer: true });
  }

  loadMoney(request: LoadMoneyRequest): Promise<void> {
    return lastValueFrom(
      this.service.loadMoney(request, withDeadline(this.deadlineMs)).pipe(mapGrpcErrors(this.logger)),
    );
  }

  createAtm(id: string): Promise<void> {
    return lastValueFrom(
      this.service.createAtm({ id }, withDeadline(this.deadlineMs)).pipe(mapGrpcErrors(this.logger)),
    );
  }

  deleteAtm(id: string): Promise<void> {
    return lastValueFrom(
      this.service.deleteAtm({ id }, withDeadline(this.deadlineMs)).pipe(mapGrpcErrors(this.logger)),
    );
  }
}

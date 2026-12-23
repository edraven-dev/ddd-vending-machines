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
  constructor(
    @Inject(ATM_PROTO_SERVICE) private readonly service: AtmProtoService,
    private readonly config: ConfigService<ManagementEnv, true>,
    private readonly logger: Logger,
  ) {}

  loadMoney(request: LoadMoneyRequest): Promise<void> {
    return lastValueFrom(this.service.loadMoney(request, withDeadline(this.config)).pipe(mapGrpcErrors(this.logger)));
  }

  createAtm(id: string): Promise<void> {
    return lastValueFrom(this.service.createAtm({ id }, withDeadline(this.config)).pipe(mapGrpcErrors(this.logger)));
  }

  deleteAtm(id: string): Promise<void> {
    return lastValueFrom(this.service.deleteAtm({ id }, withDeadline(this.config)).pipe(mapGrpcErrors(this.logger)));
  }
}

import { Inject, Injectable, Logger, Provider } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import type { AtmProtoService } from '@vending-machines/proto';
import type { Id, Money } from '@vending-machines/shared';
import { join } from 'node:path';
import { lastValueFrom } from 'rxjs';
import { AtmGateway } from '../../application/ports/atm.gateway';
import type { ManagementEnv } from '../../config/management.env';
import { connectPerCall } from './grpc-connection';
import { withDeadline } from './grpc-deadline';
import { ignoreAlreadyExists, mapGrpcErrors } from './map-grpc-errors';

export const ATM_PROTO_SERVICE = Symbol('ATM_PROTO_SERVICE');

@Injectable()
export class GrpcAtmGateway implements AtmGateway {
  constructor(
    @Inject(ATM_PROTO_SERVICE) private readonly service: AtmProtoService,
    private readonly config: ConfigService<ManagementEnv, true>,
    private readonly logger: Logger,
  ) {}

  create({ value: id }: Id, number: number): Promise<void> {
    return lastValueFrom(
      this.service
        .createAtm({ id, number }, withDeadline(this.config))
        .pipe(ignoreAlreadyExists, mapGrpcErrors(this.logger)),
    );
  }

  delete({ value: id }: Id): Promise<void> {
    return lastValueFrom(this.service.deleteAtm({ id }, withDeadline(this.config)).pipe(mapGrpcErrors(this.logger)));
  }

  loadMoney(id: Id, money: Money, operationId: Id): Promise<void> {
    const request = { id: id.value, money: money.toCoinsAndNotes(), operationId: operationId.value };
    return lastValueFrom(this.service.loadMoney(request, withDeadline(this.config)).pipe(mapGrpcErrors(this.logger)));
  }
}

export const AtmGatewayProvider: Provider = {
  provide: AtmGateway,
  useClass: GrpcAtmGateway,
};

export const AtmProtoServiceProvider: Provider = {
  provide: ATM_PROTO_SERVICE,
  inject: [ConfigService],
  useFactory: (config: ConfigService<ManagementEnv, true>): AtmProtoService => {
    const connect = connectPerCall<AtmProtoService>('AtmProtoService', {
      package: 'atm',
      protoPath: join(import.meta.dirname, 'assets/atm/atm.proto'),
      url: config.get('ATM_GRPC_URL', { infer: true }),
    });
    return {
      loadMoney: (...args) => connect((atm) => atm.loadMoney(...args)),
      createAtm: (...args) => connect((atm) => atm.createAtm(...args)),
      deleteAtm: (...args) => connect((atm) => atm.deleteAtm(...args)),
    };
  },
};

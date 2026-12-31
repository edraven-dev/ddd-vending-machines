import { Inject, Injectable, Logger, Provider } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import type { SnackMachineProtoService } from '@vending-machines/proto';
import type { CoinsAndNotes, Id } from '@vending-machines/shared';
import { join } from 'node:path';
import { lastValueFrom } from 'rxjs';
import { SnackMachineGateway } from '../../application/ports/snack-machine.gateway';
import type { ManagementEnv } from '../../config/management.env';
import { connectPerCall } from './grpc-connection';
import { withDeadline } from './grpc-deadline';
import { ignoreAlreadyExists, mapGrpcErrors } from './map-grpc-errors';

export const SNACK_MACHINE_PROTO_SERVICE = Symbol('SNACK_MACHINE_PROTO_SERVICE');

@Injectable()
export class GrpcSnackMachineGateway implements SnackMachineGateway {
  constructor(
    @Inject(SNACK_MACHINE_PROTO_SERVICE) private readonly service: SnackMachineProtoService,
    private readonly config: ConfigService<ManagementEnv, true>,
    private readonly logger: Logger,
  ) {}

  create({ value: id }: Id, number: number): Promise<void> {
    return lastValueFrom(
      this.service
        .createSnackMachine({ id, number }, withDeadline(this.config))
        .pipe(ignoreAlreadyExists, mapGrpcErrors(this.logger)),
    );
  }

  delete({ value: id }: Id): Promise<void> {
    return lastValueFrom(
      this.service.deleteSnackMachine({ id }, withDeadline(this.config)).pipe(mapGrpcErrors(this.logger)),
    );
  }

  async unloadMoney({ value: id }: Id, { value: operationId }: Id): Promise<CoinsAndNotes> {
    const { money } = await lastValueFrom(
      this.service.unloadMoney({ id, operationId }, withDeadline(this.config)).pipe(mapGrpcErrors(this.logger)),
    );
    return money;
  }
}

export const SnackMachineGatewayProvider: Provider = {
  provide: SnackMachineGateway,
  useClass: GrpcSnackMachineGateway,
};

export const SnackMachineProtoServiceProvider: Provider = {
  provide: SNACK_MACHINE_PROTO_SERVICE,
  inject: [ConfigService],
  useFactory: (config: ConfigService<ManagementEnv, true>): SnackMachineProtoService => {
    const connect = connectPerCall<SnackMachineProtoService>('SnackMachineProtoService', {
      package: 'snack_machine',
      protoPath: join(import.meta.dirname, 'assets/snack-machine/snack-machine.proto'),
      url: config.get('SNACK_MACHINE_GRPC_URL', { infer: true }),
    });
    return {
      unloadMoney: (...args) => connect((snackMachine) => snackMachine.unloadMoney(...args)),
      createSnackMachine: (...args) => connect((snackMachine) => snackMachine.createSnackMachine(...args)),
      deleteSnackMachine: (...args) => connect((snackMachine) => snackMachine.deleteSnackMachine(...args)),
    };
  },
};

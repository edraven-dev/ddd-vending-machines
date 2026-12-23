import { Injectable, Logger } from '@nestjs/common';
import type { SnackMachineProtoService } from '@vending-machines/proto';
import { UnloadMoneyDto } from '@vending-machines/shared';
import { lastValueFrom } from 'rxjs';
import { withDeadline } from './grpc-deadline';
import { mapGrpcErrors } from './map-grpc-errors';

@Injectable()
export class SnackMachineProtoServiceClient {
  private readonly mapErrors = mapGrpcErrors(new Logger(SnackMachineProtoServiceClient.name));
  private readonly service: SnackMachineProtoService;
  private readonly deadlineMs: number;

  constructor(service: SnackMachineProtoService, deadlineMs: number) {
    this.service = service;
    this.deadlineMs = deadlineMs;
  }

  unloadMoney(id: string, operationId: string): Promise<UnloadMoneyDto> {
    return lastValueFrom(
      this.service.unloadMoney({ id, operationId }, withDeadline(this.deadlineMs)).pipe(this.mapErrors),
    );
  }

  createSnackMachine(id: string): Promise<void> {
    return lastValueFrom(this.service.createSnackMachine({ id }, withDeadline(this.deadlineMs)).pipe(this.mapErrors));
  }

  deleteSnackMachine(id: string): Promise<void> {
    return lastValueFrom(this.service.deleteSnackMachine({ id }, withDeadline(this.deadlineMs)).pipe(this.mapErrors));
  }
}

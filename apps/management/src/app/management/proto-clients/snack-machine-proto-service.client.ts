import { Injectable } from '@nestjs/common';
import type { SnackMachineProtoService } from '@vending-machines/proto';
import { UnloadMoneyDto } from '@vending-machines/shared';
import { lastValueFrom } from 'rxjs';
import { withDeadline } from './grpc-deadline';
import { mapGrpcErrors } from './map-grpc-errors';

@Injectable()
export class SnackMachineProtoServiceClient {
  private readonly service: SnackMachineProtoService;
  private readonly deadlineMs: number;

  constructor(service: SnackMachineProtoService, deadlineMs: number) {
    this.service = service;
    this.deadlineMs = deadlineMs;
  }

  unloadMoney(id: string, operationId: string): Promise<UnloadMoneyDto> {
    return lastValueFrom(
      this.service.unloadMoney({ id, operationId }, withDeadline(this.deadlineMs)).pipe(mapGrpcErrors),
    );
  }

  createSnackMachine(id: string): Promise<void> {
    return lastValueFrom(this.service.createSnackMachine({ id }, withDeadline(this.deadlineMs)).pipe(mapGrpcErrors));
  }

  deleteSnackMachine(id: string): Promise<void> {
    return lastValueFrom(this.service.deleteSnackMachine({ id }, withDeadline(this.deadlineMs)).pipe(mapGrpcErrors));
  }
}

import { Injectable, Logger } from '@nestjs/common';
import type { AtmProtoService, LoadMoneyRequest } from '@vending-machines/proto';
import { lastValueFrom } from 'rxjs';
import { withDeadline } from './grpc-deadline';
import { mapGrpcErrors } from './map-grpc-errors';

@Injectable()
export class AtmProtoServiceClient {
  private readonly mapErrors = mapGrpcErrors(new Logger(AtmProtoServiceClient.name));
  private readonly service: AtmProtoService;
  private readonly deadlineMs: number;

  constructor(service: AtmProtoService, deadlineMs: number) {
    this.service = service;
    this.deadlineMs = deadlineMs;
  }

  loadMoney(request: LoadMoneyRequest): Promise<void> {
    return lastValueFrom(this.service.loadMoney(request, withDeadline(this.deadlineMs)).pipe(this.mapErrors));
  }

  createAtm(id: string): Promise<void> {
    return lastValueFrom(this.service.createAtm({ id }, withDeadline(this.deadlineMs)).pipe(this.mapErrors));
  }

  deleteAtm(id: string): Promise<void> {
    return lastValueFrom(this.service.deleteAtm({ id }, withDeadline(this.deadlineMs)).pipe(this.mapErrors));
  }
}

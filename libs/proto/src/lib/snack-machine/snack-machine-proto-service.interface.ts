import type { CallOptions } from '@grpc/grpc-js';
import type { UnloadMoneyDto } from '@vending-machines/shared/nest';
import type { Observable } from 'rxjs';

export interface UnloadMoneyRequest {
  id: string;
  operationId: string;
}

export interface CreateSnackMachineRequest {
  operationId: string;
}

export interface CreateSnackMachineResponse {
  id: string;
}

export interface DeleteSnackMachineRequest {
  id: string;
}

export interface SnackMachineProtoService {
  unloadMoney(request: UnloadMoneyRequest, options?: CallOptions): Observable<UnloadMoneyDto>;
  createSnackMachine(request: CreateSnackMachineRequest, options?: CallOptions): Observable<CreateSnackMachineResponse>;
  deleteSnackMachine(request: DeleteSnackMachineRequest, options?: CallOptions): Observable<void>;
}

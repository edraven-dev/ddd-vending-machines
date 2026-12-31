import type { CallOptions } from '@grpc/grpc-js';
import type { CoinsAndNotes } from '@vending-machines/shared';
import type { Observable } from 'rxjs';

export interface UnloadMoneyRequest {
  id: string;
  operationId: string;
}

export interface UnloadMoneyResponse {
  money: CoinsAndNotes;
}

export interface CreateSnackMachineResponse {
  id: string;
}

export interface DeleteSnackMachineRequest {
  id: string;
}

export interface SnackMachineProtoService {
  unloadMoney(request: UnloadMoneyRequest, options?: CallOptions): Observable<UnloadMoneyResponse>;
  createSnackMachine(request: object, options?: CallOptions): Observable<CreateSnackMachineResponse>;
  deleteSnackMachine(request: DeleteSnackMachineRequest, options?: CallOptions): Observable<void>;
}

import type { CallOptions } from '@grpc/grpc-js';
import type { CoinsAndNotes } from '@vending-machines/shared';
import type { Observable } from 'rxjs';

export interface LoadMoneyRequest {
  id: string;
  money: CoinsAndNotes;
  operationId: string;
}

export interface CreateAtmRequest {
  operationId: string;
}

export interface CreateAtmResponse {
  id: string;
}

export interface DeleteAtmRequest {
  id: string;
}

export interface AtmProtoService {
  loadMoney(request: LoadMoneyRequest, options?: CallOptions): Observable<void>;
  createAtm(request: CreateAtmRequest, options?: CallOptions): Observable<CreateAtmResponse>;
  deleteAtm(request: DeleteAtmRequest, options?: CallOptions): Observable<void>;
}

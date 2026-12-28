import { setLogger } from '@grpc/grpc-js';
import { Injectable, Logger } from '@nestjs/common';

// Without it, grpc-js prints its errors with console.error
@Injectable()
export class GrpcLogger {
  constructor(logger: Logger) {
    setLogger(logger);
  }
}

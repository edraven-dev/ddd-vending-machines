import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { GrpcOptions, Transport } from '@nestjs/microservices';
import { GrpcExceptionFilter } from './grpc-exception.filter';

export const connectGrpcMicroservice = (app: INestApplication, options: GrpcOptions['options']) =>
  app
    .connectMicroservice<GrpcOptions>({ transport: Transport.GRPC, options }, { deferInitialization: true })
    .useGlobalPipes(new StandardSchemaValidationPipe())
    .useGlobalFilters(new GrpcExceptionFilter());

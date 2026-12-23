import {
  ExceptionFilter,
  NestHybridApplicationOptions,
  PipeTransform,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { GrpcOptions, Transport } from '@nestjs/microservices';
import { GrpcExceptionFilter } from './grpc-exception.filter';

export interface GrpcMicroservice {
  useGlobalPipes(...pipes: PipeTransform[]): GrpcMicroservice;
  useGlobalFilters(...filters: ExceptionFilter[]): GrpcMicroservice;
}

export interface GrpcHybridApp {
  connectMicroservice(options: GrpcOptions, hybridOptions: NestHybridApplicationOptions): GrpcMicroservice;
}

export const connectGrpcMicroservice = (app: GrpcHybridApp, options: GrpcOptions['options']) =>
  app
    .connectMicroservice(
      { transport: Transport.GRPC, options: { ...options, gracefulShutdown: true } },
      { deferInitialization: true },
    )
    .useGlobalPipes(new StandardSchemaValidationPipe())
    .useGlobalFilters(new GrpcExceptionFilter());

import {
  CanActivate,
  ExceptionFilter,
  ExecutionContext,
  NestHybridApplicationOptions,
  PipeTransform,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { GrpcOptions, GrpcExceptionFilter as NestGrpcExceptionFilter, Transport } from '@nestjs/microservices';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import type { EventEmitter } from 'node:events';
import { GrpcExceptionFilter } from './grpc-exception.filter';

export interface GrpcMicroservice {
  useGlobalGuards(...guards: CanActivate[]): GrpcMicroservice;
  useGlobalPipes(...pipes: PipeTransform[]): GrpcMicroservice;
  useGlobalFilters(...filters: ExceptionFilter[]): GrpcMicroservice;
}

export interface GrpcHybridApp {
  connectMicroservice(options: GrpcOptions, hybridOptions: NestHybridApplicationOptions): GrpcMicroservice;
}

// Nest doesn't answer a call whose deadline has passed, and without an answer nothing else ends its span
const endSpanOfCancelledCall: CanActivate = {
  canActivate: (context: ExecutionContext) => {
    const span = trace.getActiveSpan();
    // grpc-js emits this after every call
    context.getArgByIndex<EventEmitter>(2).once('cancelled', () => {
      if (span?.isRecording()) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: 'cancelled' }).end();
      }
    });
    return true;
  },
};

export const connectGrpcMicroservice = (app: GrpcHybridApp, options: GrpcOptions['options']) =>
  app
    .connectMicroservice(
      { transport: Transport.GRPC, options: { ...options, gracefulShutdown: true } },
      { deferInitialization: true },
    )
    .useGlobalGuards(endSpanOfCancelledCall)
    .useGlobalPipes(new StandardSchemaValidationPipe())
    // Nest's filter gives an unexpected error the code UNKNOWN. Without a code, its span would count as successful
    .useGlobalFilters(new NestGrpcExceptionFilter(), new GrpcExceptionFilter());

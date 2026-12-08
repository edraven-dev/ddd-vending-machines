import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { GrpcExceptionFilter } from '@vending-machines/shared';

export const connectGrpcMicroservice = (
  app: INestApplication,
  { protoPath, url }: { protoPath: string; url: string },
) =>
  app
    .connectMicroservice<MicroserviceOptions>(
      { transport: Transport.GRPC, options: { package: 'snack_machine', protoPath, url } },
      { deferInitialization: true },
    )
    .useGlobalPipes(new StandardSchemaValidationPipe())
    .useGlobalFilters(new GrpcExceptionFilter());

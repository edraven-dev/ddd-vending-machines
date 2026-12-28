import { GrpcInstrumentation } from '@opentelemetry/instrumentation-grpc';
import { logCrashes, PinoLogger } from '@vending-machines/logger';
import { startTelemetry, stopTelemetry } from '@vending-machines/telemetry';

const logger = new PinoLogger();
logCrashes(logger, stopTelemetry);
startTelemetry('snack-machine', logger, { '@grpc/grpc-js': new GrpcInstrumentation() });

// Loaded only now, so that its packages are patched. Not awaited: if the bundler moved shared code into this file, both
// would wait for each other
void import('./bootstrap').then(({ bootstrap }) => bootstrap(logger));

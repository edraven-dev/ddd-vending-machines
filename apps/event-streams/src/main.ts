import { logCrashes, PinoLogger } from '@vending-machines/logger';
import { startTelemetry, stopTelemetry } from '@vending-machines/telemetry';

const logger = new PinoLogger();
logCrashes(logger, stopTelemetry);
startTelemetry('event-streams', logger);

// Loaded only now, so that its packages are patched. Not awaited: if the bundler moved shared code into this file, both
// would wait for each other
void import('./bootstrap').then(({ bootstrap }) => bootstrap(logger));

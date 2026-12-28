import type { LoggerService } from '@nestjs/common';
import { context, diag, DiagLogLevel, ROOT_CONTEXT } from '@opentelemetry/api';
import {
  diagLogLevelFromString,
  getStringFromEnv,
  setGlobalErrorHandler,
  W3CTraceContextPropagator,
} from '@opentelemetry/core';
import { defaultResource, resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK, type NodeSDKConfiguration } from '@opentelemetry/sdk-node';
import { NoopSpanProcessor } from '@opentelemetry/sdk-trace';
import { closeWithin } from '@vending-machines/shared/shutdown';
import { createRequire } from 'node:module';
import { format } from 'node:util';
import { createInstrumentations } from './instrumentations';

const STOP_TIMEOUT_MS = 3_000;
const FAILURE_WARNING_INTERVAL_MS = 5 * 60_000;

type Instrumentation = NodeSDKConfiguration['instrumentations'][number];

let sdk: NodeSDK | undefined;

// The SDK reports a problem in the context of the request it is busy with, which has nothing to do with it
const outsideOfRequests = (log: () => void): void => context.with(ROOT_CONTEXT, log);

const logMessages = (logger: LoggerService): void => {
  const write =
    (level: 'error' | 'warn' | 'log' | 'debug' | 'verbose') =>
    (...message: unknown[]) =>
      outsideOfRequests(() => logger[level]?.(format(...message), startTelemetry.name));
  diag.setLogger(
    {
      error: write('error'),
      warn: write('warn'),
      info: write('log'),
      debug: write('debug'),
      verbose: write('verbose'),
    },
    {
      logLevel: diagLogLevelFromString(getStringFromEnv('OTEL_LOG_LEVEL')) ?? DiagLogLevel.WARN,
      suppressOverrideMessage: true,
    },
  );
};

const logFailures = (logger: LoggerService): void => {
  let nextWarningAt = 0;
  setGlobalErrorHandler((error) => {
    if (Date.now() < nextWarningAt) {
      return;
    }
    nextWarningAt = Date.now() + FAILURE_WARNING_INTERVAL_MS;
    outsideOfRequests(() => logger.warn('Sending telemetry failed', error, startTelemetry.name));
  });
};

/**
 * Starts the traces and metrics of an app. An instrumentation patches a package while it loads, so call this before the
 * app is imported.
 *
 * @param extra - what only some apps need: the name of a package and its instrumentation
 */
export const startTelemetry = (
  serviceName: string,
  logger: LoggerService,
  extra: Record<string, Instrumentation> = {},
): void => {
  logFailures(logger);
  logMessages(logger);
  const sendsNothing = getStringFromEnv('OTEL_EXPORTER_OTLP_ENDPOINT') === undefined;
  try {
    sdk = new NodeSDK({
      resource: defaultResource().merge(resourceFromAttributes({ 'service.name': serviceName })),
      textMapPropagator: new W3CTraceContextPropagator(),
      instrumentations: [...createInstrumentations(), ...Object.values(extra)],
      logRecordProcessors: [],
      // The spans still give the log lines their trace id
      ...(sendsNothing && { spanProcessors: [new NoopSpanProcessor()], metricReaders: [] }),
    });
    // With OTEL_LOG_LEVEL set, the constructor has switched the messages to plain text
    logMessages(logger);
    sdk.start();
  } catch (error) {
    // Over gRPC, the SDK throws when the address of the collector is no URL
    logger.error('Starting the telemetry failed', error, startTelemetry.name);
  }

  // Nest loads these packages with import, which the instrumentations don't see. Both ways share one copy
  const require = createRequire(import.meta.url);
  createRequire(require.resolve('@nestjs/platform-express'))('express');
  for (const packageName of Object.keys(extra)) {
    require(packageName);
  }
};

/** Sends what is left. */
export const stopTelemetry = (logger: LoggerService): Promise<void> =>
  closeWithin(
    STOP_TIMEOUT_MS,
    sdk?.shutdown().catch((error: unknown) => logger.warn('Sending the last telemetry failed', error)),
    'telemetry',
    logger,
  );

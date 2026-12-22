import { z } from 'zod';
import * as eventDeclarations from '../event-declarations';

const versionedPayloadSchemas = Object.values(eventDeclarations).map(({ eventType, schemaVersion, payloadSchema }) => ({
  version: `${eventType}@${schemaVersion}`,
  payloadSchema,
}));

describe('Event schema versions', () => {
  it.each(versionedPayloadSchemas)(
    '$version should keep the payload schema it was recorded with',
    ({ payloadSchema }) => {
      expect(z.toJSONSchema(payloadSchema)).toMatchSnapshot();
    },
  );
});

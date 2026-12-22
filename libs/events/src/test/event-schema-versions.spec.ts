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

  it.each(Object.values(eventDeclarations).map((eventClass) => [eventClass.name, eventClass] as const))(
    '%s should have an upcaster for each version before its own',
    (_name, { schemaVersion, upcasters = {} }) => {
      const olderVersions = Array.from({ length: schemaVersion - 1 }, (_, index) => `${index + 1}`);

      expect(Object.keys(upcasters)).toStrictEqual(olderVersions);
    },
  );
});

import { Logger } from '@nestjs/common';

// Specs spy on the static methods. The calls of Logger instances pass these by, so send them there, with their scope last
Object.defineProperty(Logger.prototype, 'localInstance', { get: () => Logger });

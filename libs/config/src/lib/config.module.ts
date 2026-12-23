import type { DynamicModule } from '@nestjs/common';
import { ConfigModule as NestConfigModule } from '@nestjs/config';
import type { z } from 'zod';

export class ConfigModule {
  static forRoot(env: z.ZodType<Record<string, unknown>>): Promise<DynamicModule> {
    return NestConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      // Otherwise a variable that the schema leaves out keeps its raw value, e.g. '' for an empty optional one
      skipProcessEnv: true,
      validationSchema: env,
    });
  }
}

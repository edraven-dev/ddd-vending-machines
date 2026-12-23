import { MikroORM } from '@mikro-orm/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { PostgreSqlDriver } from '@mikro-orm/postgresql';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import { runMigrations } from '@vending-machines/shared/database';
import type { EventStoreEnv } from '../../config/event-store.env';
import ormConfig from '../../database/mikro-orm-app.config';
import EventStoreEntity from './event-store/event-store.entity';
import { EventStoreRepositoryProvider } from './event-store/event-store.repository';

@Global()
@Module({
  imports: [
    MikroOrmModule.forRootAsync({
      driver: PostgreSqlDriver,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EventStoreEnv, true>) => ({ ...ormConfig(config), autoLoadEntities: true }),
    }),
    MikroOrmModule.forFeature([EventStoreEntity]),
  ],
  providers: [EventStoreRepositoryProvider],
  exports: [EventStoreRepositoryProvider],
})
export class DatabaseModule implements OnModuleInit {
  constructor(
    private readonly orm: MikroORM,
    private readonly config: ConfigService<EventStoreEnv, true>,
  ) {}

  async onModuleInit(): Promise<void> {
    if (this.config.get('NODE_ENV', { infer: true }) !== 'test') {
      await runMigrations(this.orm);
    } else {
      await this.orm.schema.update();
    }
  }
}

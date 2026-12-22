import { MikroORM } from '@mikro-orm/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { runMigrations } from '@vending-machines/shared/database';
import ormConfig from '../../database/mikro-orm-app.config';
import EventStoreEntity from './event-store/event-store.entity';
import { EventStoreRepositoryProvider } from './event-store/event-store.repository';

@Global()
@Module({
  imports: [
    MikroOrmModule.forRoot({ ...ormConfig, autoLoadEntities: true }),
    MikroOrmModule.forFeature([EventStoreEntity]),
  ],
  providers: [EventStoreRepositoryProvider],
  exports: [EventStoreRepositoryProvider],
})
export class DatabaseModule implements OnModuleInit {
  constructor(private readonly orm: MikroORM) {}

  async onModuleInit(): Promise<void> {
    if (process.env.NODE_ENV !== 'test') {
      await runMigrations(this.orm);
    } else {
      await this.orm.schema.update();
    }
  }
}

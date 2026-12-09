import { MikroORM } from '@mikro-orm/core';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import { Global, Module, OnModuleInit } from '@nestjs/common';
import { OutboxModule } from '@vending-machines/events/outbox';
import ormConfig from '../../database/mikro-orm-app.config';
import SnackMachineEntity from './snack-machine/snack-machine.entity';
import { SnackMachineRepositoryProvider } from './snack-machine/snack-machine.repository';
import SnackEntity from './snack/snack.entity';

@Global()
@Module({
  imports: [
    MikroOrmModule.forRoot({ ...ormConfig, autoLoadEntities: true }),
    MikroOrmModule.forFeature([SnackMachineEntity, SnackEntity]),
    OutboxModule,
  ],
  providers: [SnackMachineRepositoryProvider],
  exports: [SnackMachineRepositoryProvider],
})
export class DatabaseModule implements OnModuleInit {
  constructor(private readonly orm: MikroORM) {}

  async onModuleInit(): Promise<void> {
    if (process.env.NODE_ENV !== 'test') {
      await this.orm.migrator.up();
    } else {
      await this.orm.schema.update();
    }
  }
}

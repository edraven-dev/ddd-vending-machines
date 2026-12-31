import { DeferMode, PrimaryKeyProp } from '@mikro-orm/core';
import { Entity, Index, ManyToOne, PrimaryKey } from '@mikro-orm/decorators/legacy';
import SnackMachineEntity from './snack-machine.entity';

@Entity({ tableName: 'snack_machine_creation' })
export default class SnackMachineCreationEntity {
  [PrimaryKeyProp]?: 'operationId';

  @PrimaryKey({ type: 'uuid' })
  operationId!: string;

  @Index()
  @ManyToOne(() => SnackMachineEntity, {
    mapToPk: true,
    fieldName: 'snack_machine_id',
    deleteRule: 'cascade',
    // The operation is recorded before its snack machine is saved
    deferMode: DeferMode.INITIALLY_DEFERRED,
  })
  snackMachineId!: string;
}

import { Type } from '@nestjs/common';
import { ICommandHandler } from '@nestjs/cqrs';
import { AddAtmHandler } from './add-atm.handler';
import { AddSnackMachineHandler } from './add-snack-machine.handler';
import { CreateHeadOfficeHandler } from './create-head-office.handler';
import { DeleteHeadOfficeHandler } from './delete-head-office.handler';
import { LoadCashToAtmHandler } from './load-cash-to-atm.handler';
import { UnloadCashFromSnackMachineHandler } from './unload-cash-from-snack-machine.handler';

export const CommandHandlers: Type<ICommandHandler>[] = [
  AddAtmHandler,
  AddSnackMachineHandler,
  CreateHeadOfficeHandler,
  DeleteHeadOfficeHandler,
  LoadCashToAtmHandler,
  UnloadCashFromSnackMachineHandler,
];

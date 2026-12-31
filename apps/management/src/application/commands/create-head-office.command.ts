import { Command } from '@nestjs/cqrs';
import type { HeadOffice } from '../../domain/head-office';

/** Returns the head office: a query after the command could fail and hide a head office that exists. */
export class CreateHeadOfficeCommand extends Command<HeadOffice> {}

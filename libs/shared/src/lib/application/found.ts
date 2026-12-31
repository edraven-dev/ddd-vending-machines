import type { Id } from '../id';
import { EntityNotFoundException } from './entity-not-found.exception';

/** What a repository found, or an `EntityNotFoundException` if it found nothing */
export const found = <T extends object>(entity: T | null, name: string, id: Id): T => {
  if (!entity) {
    throw new EntityNotFoundException(`${name} with id ${id.value} not found`);
  }
  return entity;
};

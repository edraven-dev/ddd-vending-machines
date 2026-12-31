import { EntityNotFoundException } from '../lib/application/entity-not-found.exception';
import { found } from '../lib/application/found';
import { Id } from '../lib/id';

describe('found', () => {
  const id = Id.generate();

  it('should return what was found', () => {
    const atm = { id };

    expect(found(atm, 'Atm', id)).toBe(atm);
  });

  it('should say what was not found', () => {
    expect(() => found(null, 'Atm', id)).toThrow(new EntityNotFoundException(`Atm with id ${id.value} not found`));
  });
});

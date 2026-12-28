import { type EntityManager, MikroORM, RequestContext } from '@mikro-orm/core';
import { MikroOrmUnitOfWork } from '../lib/database/mikro-orm-unit-of-work';

describe('MikroOrmUnitOfWork', () => {
  let contextInTransaction: EntityManager | undefined;
  const transactional = vi.fn<(work: () => Promise<unknown>) => Promise<unknown>>(async (work) => {
    contextInTransaction = RequestContext.getEntityManager();
    try {
      return await work();
    } finally {
      contextInTransaction = undefined;
    }
  });
  const em = { name: 'default', fork: () => ({ name: 'default' }), transactional };
  const orm: MikroORM = Object.setPrototypeOf({ em }, MikroORM.prototype);
  const unitOfWork = new MikroOrmUnitOfWork(orm);

  it('should run the work in one transaction', async () => {
    const work = vi.fn<() => Promise<boolean>>(async () => RequestContext.getEntityManager() === contextInTransaction);

    await expect(unitOfWork.run(work)).resolves.toBe(true);

    expect(work).toHaveBeenCalledOnce();
    expect(transactional).toHaveBeenCalledOnce();
  });

  it('should give the work a context of its own, also within the one of a request', async () => {
    const context = async () => RequestContext.getEntityManager();

    const [ofTheRequest, ofTheWork, ofTheNextWork] = await RequestContext.create(orm.em, async () => [
      await context(),
      await unitOfWork.run(context),
      await unitOfWork.run(context),
    ]);

    expect(ofTheWork).toBeDefined();
    expect(ofTheWork).not.toBe(ofTheRequest);
    expect(ofTheNextWork).not.toBe(ofTheWork);
  });

  it('should pass on the error of the work', async () => {
    const error = new Error('Not enough money');

    await expect(
      unitOfWork.run(async () => {
        throw error;
      }),
    ).rejects.toBe(error);
  });
});

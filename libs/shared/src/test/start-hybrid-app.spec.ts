import { startHybridApp } from '../lib/nest/start-hybrid-app';

describe('startHybridApp', () => {
  const steps: string[] = [];
  const app = {
    init: vi.fn<() => Promise<unknown>>(async () => steps.push('init')),
    startAllMicroservices: vi.fn<() => Promise<unknown>>(async () => steps.push('start microservices')),
    listen: vi.fn<(port: number | string) => Promise<unknown>>(async () => steps.push('listen')),
  };

  beforeEach(() => {
    steps.length = 0;
  });

  it('should initialise the application before it starts the microservices, then listen for HTTP', async () => {
    await startHybridApp(app, 3000);

    expect(steps).toStrictEqual(['init', 'start microservices', 'listen']);
    expect(app.listen).toHaveBeenCalledWith(3000);
  });

  it('should start neither the microservices nor HTTP when the application fails to initialise', async () => {
    const failure = new Error("PRECONDITION_FAILED - inequivalent arg 'alternate-exchange'");
    app.init.mockRejectedValueOnce(failure);

    await expect(startHybridApp(app, 3000)).rejects.toBe(failure);

    expect(app.startAllMicroservices).not.toHaveBeenCalled();
    expect(app.listen).not.toHaveBeenCalled();
  });
});

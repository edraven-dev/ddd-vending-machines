import { type INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { AmqpService, type Listener } from '@vending-machines/events/amqp';
import { randomUUIDv7 } from 'node:crypto';
import { EventStreamsController } from '../../../infrastructure/http/event-streams.controller';
import { DomainEvents } from '../../../infrastructure/messaging/domain-events';

describe('EventStreamsController - e2e', () => {
  const atmId = randomUUIDv7();
  const headOfficeId = randomUUIDv7();
  const amqpService = { listen: vi.fn<AmqpService['listen']>() };
  let app: INestApplication;
  let listener: Listener;

  const open = async (query = `?aggregateIds=${headOfficeId},${atmId}`): Promise<Response> =>
    fetch(`${await app.getUrl()}/event-streams${query}`);

  const receive = (event: Record<string, unknown>): void => listener.handler(Buffer.from(JSON.stringify(event)));

  const sentTo = async (stream: Response): Promise<unknown[]> =>
    [...(await stream.text()).matchAll(/^data: (.+)$/gm)].map(([, data]) => JSON.parse(data));

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      controllers: [EventStreamsController],
      providers: [
        DomainEvents,
        { provide: APP_PIPE, useClass: StandardSchemaValidationPipe },
        { provide: AmqpService, useValue: amqpService },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    assert(amqpService.listen.mock.lastCall, 'it should listen');
    [listener] = amqpService.listen.mock.lastCall;
  });

  afterEach(async () => {
    vi.useRealTimers();
    await app.close();
  });

  it('should send the events of the aggregates asked for, and end once it may have missed some', async () => {
    const stream = await open(`?aggregateIds=${headOfficeId},${atmId.toUpperCase()}`);
    const other = await open(`?aggregateIds=${headOfficeId}`);

    receive({ eventType: 'atm.balance-changed', aggregateId: atmId });
    receive({ eventType: 'atm.created', aggregateId: randomUUIDv7() });
    receive({ eventType: 'head-office.balance-changed', aggregateId: headOfficeId });
    listener.onListening();

    expect(stream.headers.get('content-type')).toBe('text/event-stream');
    await expect(sentTo(stream)).resolves.toEqual([
      { eventType: 'atm.balance-changed', aggregateId: atmId },
      { eventType: 'head-office.balance-changed', aggregateId: headOfficeId },
    ]);
    await expect(sentTo(other)).resolves.toEqual([
      { eventType: 'head-office.balance-changed', aggregateId: headOfficeId },
    ]);
    expect(amqpService.listen).toHaveBeenCalledWith(expect.objectContaining({ routingKey: 'event.#' }));
  });

  it('should also pass on a type of event that no app has yet, and never more than its type and id', async () => {
    const stream = await open();

    receive({ eventType: 'atm.repainted', aggregateId: atmId, schemaVersion: 7, payload: { colour: 'green' } });
    listener.onListening();

    await expect(sentTo(stream)).resolves.toEqual([{ eventType: 'atm.repainted', aggregateId: atmId }]);
  });

  it('should refuse a message that is no event, and go on', async () => {
    const stream = await open();

    expect(() => listener.handler(Buffer.from('no event'))).toThrow(SyntaxError);
    expect(() => receive({ eventType: 'atm.created' })).toThrow('aggregateId');
    receive({ eventType: 'atm.deleted', aggregateId: atmId });
    listener.onListening();

    await expect(sentTo(stream)).resolves.toEqual([{ eventType: 'atm.deleted', aggregateId: atmId }]);
  });

  it('should ping every 20 s', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const stream = await open();

    vi.advanceTimersByTime(59_999);
    listener.onListening();

    expect((await stream.text()).match(/^event: ping$/gm)).toHaveLength(2);
  });

  it('should end every stream when the app stops, and a later one at once', async () => {
    const stream = await open();

    app.get(DomainEvents).onModuleDestroy();

    await expect(sentTo(stream)).resolves.toEqual([]);
    await expect(sentTo(await open())).resolves.toEqual([]);
  });

  it.each(['', '?aggregateIds=', '?aggregateIds=not-an-id', `?aggregateIds=${atmId},`])(
    'should answer 400 to "%s"',
    async (query) => {
      const response = await open(query);

      expect(response.status).toBe(400);
    },
  );
});

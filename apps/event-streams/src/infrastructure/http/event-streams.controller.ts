import { Controller, type MessageEvent, Query, Sse } from '@nestjs/common';
import { interval, map, merge, type Observable, takeUntil } from 'rxjs';
import { z } from 'zod';
import { DomainEvents } from '../messaging/domain-events';

const PING_INTERVAL_MS = 20_000;

const aggregateIdsSchema = z
  .string()
  .transform((ids) => ids.split(','))
  .pipe(z.array(z.uuidv7().toLowerCase()));

@Controller('event-streams')
export class EventStreamsController {
  constructor(private readonly domainEvents: DomainEvents) {}

  @Sse()
  stream(@Query('aggregateIds', { schema: aggregateIdsSchema }) aggregateIds: string[]): Observable<MessageEvent> {
    const events = this.domainEvents.of(aggregateIds).pipe(map((event) => ({ data: event })));
    // Otherwise proxies close a quiet stream, and a page can't tell that its connection is dead
    const pings = interval(PING_INTERVAL_MS).pipe(map(() => ({ type: 'ping', data: '' })));
    return merge(events, pings).pipe(takeUntil(this.domainEvents.interrupted));
  }
}

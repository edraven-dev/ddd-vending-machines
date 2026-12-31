import { Controller, type MessageEvent, Query, Sse } from '@nestjs/common';
import { interval, map, merge, type Observable, takeUntil } from 'rxjs';
import { z } from 'zod';
import { LiveEvents } from '../messaging/live-events';

const PING_INTERVAL_MS = 20_000;

const aggregateIdsSchema = z
  .string()
  .transform((ids) => ids.split(','))
  .pipe(z.array(z.uuidv7().toLowerCase()));

@Controller('event-store')
export class EventStoreController {
  constructor(private readonly liveEvents: LiveEvents) {}

  @Sse('events')
  streamEvents(
    @Query('aggregateIds', { schema: aggregateIdsSchema }) aggregateIds: string[],
  ): Observable<MessageEvent> {
    const events = this.liveEvents
      .of(aggregateIds)
      .pipe(map(({ eventType, aggregateId }) => ({ data: { eventType, aggregateId } })));
    // Otherwise proxies close a quiet stream, and a page can't tell that its connection is dead
    const pings = interval(PING_INTERVAL_MS).pipe(map(() => ({ type: 'ping', data: '' })));
    return merge(events, pings).pipe(takeUntil(this.liveEvents.interrupted));
  }
}

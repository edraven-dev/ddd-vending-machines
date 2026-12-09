import { messageOf } from '../lib/amqp/amqp.util';

describe('messageOf', () => {
  it('should return the message of an error', () => {
    expect(messageOf(new Error('Socket closed'))).toBe('Socket closed');
  });

  it('should join the messages of the errors that an aggregate error without a message holds', () => {
    const error = new AggregateError([
      new Error('connect ECONNREFUSED ::1:5672'),
      new Error('connect ECONNREFUSED 127.0.0.1:5672'),
    ]);

    expect(messageOf(error)).toBe('connect ECONNREFUSED ::1:5672, connect ECONNREFUSED 127.0.0.1:5672');
  });

  it('should keep the message of an aggregate error that has one', () => {
    expect(messageOf(new AggregateError([new Error('connect ECONNREFUSED ::1:5672')], 'No address works'))).toBe(
      'No address works',
    );
  });

  it('should fall back to the name of an error without a message', () => {
    expect(messageOf(new TypeError())).toBe('TypeError');
    expect(messageOf(new AggregateError([]))).toBe('AggregateError');
  });

  it('should inspect a value that is not an error', () => {
    expect(messageOf('closed')).toBe("'closed'");
  });
});

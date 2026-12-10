import { AggregateRoot } from '../lib/aggregate-root';
import { Entity } from '../lib/entity';
import { Id } from '../lib/id';

class TestEntity extends Entity {}
class OtherEntity extends Entity {}
class TestAggregate extends AggregateRoot {}
class OtherAggregate extends AggregateRoot {}

const uuid = '019a7f3e-8c41-7d2a-b5e6-3f9d1c2b4a60';
const otherUuid = '019a7f3e-8c41-7d2a-b5e6-3f9d1c2b4a61';

describe('Entity', () => {
  it('should equal itself', () => {
    const entity = new TestEntity(Id.from(uuid));

    expect(entity.equals(entity)).toBe(true);
  });

  it('should equal another instance of the same class with an equal id', () => {
    expect(new TestEntity(Id.from(uuid)).equals(new TestEntity(Id.from(uuid)))).toBe(true);
  });

  it('should not equal an instance with another id', () => {
    expect(new TestEntity(Id.from(uuid)).equals(new TestEntity(Id.from(otherUuid)))).toBe(false);
  });

  it('should not equal an instance of another class with an equal id, in either direction', () => {
    expect(new TestEntity(Id.from(uuid)).equals(new OtherEntity(Id.from(uuid)))).toBe(false);
    expect(new OtherEntity(Id.from(uuid)).equals(new TestEntity(Id.from(uuid)))).toBe(false);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['its bare UUID', uuid],
    ['its Id', Id.from(uuid)],
    ['a plain object with its id', { id: Id.from(uuid) }],
  ])('should not equal %s', (_name, other) => {
    expect(new TestEntity(Id.from(uuid)).equals(other)).toBe(false);
  });
});

describe('AggregateRoot', () => {
  it('should be an Entity', () => {
    expect(new TestAggregate(Id.from(uuid))).toBeInstanceOf(Entity);
  });

  it('should be usable as a type', () => {
    const id = Id.from(uuid);
    const aggregate: AggregateRoot = new TestAggregate(id);

    expect(aggregate.id).toBe(id);
  });

  it('should equal itself', () => {
    const aggregate = new TestAggregate(Id.from(uuid));

    expect(aggregate.equals(aggregate)).toBe(true);
  });

  it('should equal another instance of the same class with an equal id', () => {
    expect(new TestAggregate(Id.from(uuid)).equals(new TestAggregate(Id.from(uuid)))).toBe(true);
  });

  it('should not equal another aggregate type with an equal id, in either direction', () => {
    expect(new TestAggregate(Id.from(uuid)).equals(new OtherAggregate(Id.from(uuid)))).toBe(false);
    expect(new OtherAggregate(Id.from(uuid)).equals(new TestAggregate(Id.from(uuid)))).toBe(false);
  });

  it('should not equal an entity with an equal id, in either direction', () => {
    expect(new TestAggregate(Id.from(uuid)).equals(new TestEntity(Id.from(uuid)))).toBe(false);
    expect(new TestEntity(Id.from(uuid)).equals(new TestAggregate(Id.from(uuid)))).toBe(false);
  });

  it('should equal an instance of the same class with an equal id whatever events either applied', () => {
    const aggregate = new TestAggregate(Id.from(uuid));
    aggregate.apply({ name: 'TestEvent' });

    expect(aggregate.equals(new TestAggregate(Id.from(uuid)))).toBe(true);
    expect(new TestAggregate(Id.from(uuid)).equals(aggregate)).toBe(true);
  });

  describe('events', () => {
    it('should start without events', () => {
      expect(new TestAggregate(Id.generate()).getUncommittedEvents()).toStrictEqual([]);
    });

    it('should keep the events it applied, in order', () => {
      const aggregate = new TestAggregate(Id.generate());
      const first = { name: 'FirstEvent' };
      const second = { name: 'SecondEvent' };

      aggregate.apply(first);
      aggregate.apply(second);

      expect(aggregate.getUncommittedEvents()).toStrictEqual([first, second]);
    });

    it('should hand out a copy that later events and uncommit leave alone', () => {
      const aggregate = new TestAggregate(Id.generate());
      const event = { name: 'TestEvent' };
      aggregate.apply(event);

      const events = aggregate.getUncommittedEvents();
      aggregate.apply({ name: 'LaterEvent' });
      aggregate.uncommit();

      expect(events).toStrictEqual([event]);
    });

    it('should forget its events once uncommitted', () => {
      const aggregate = new TestAggregate(Id.generate());
      aggregate.apply({ name: 'TestEvent' });

      aggregate.uncommit();

      expect(aggregate.getUncommittedEvents()).toStrictEqual([]);
    });

    it('should not publish its events itself', () => {
      expect('commit' in new TestAggregate(Id.generate())).toBe(false);
    });
  });
});

import { withoutValues } from '../lib/instrumentations';

describe('withoutValues', () => {
  it.each([
    {
      sql: `insert into "atm" ("id", "money_one_cent_count") values ('01a2bdf7-17cb-7791-b6e7-54c0be8f44ab', 12)`,
      expected: 'insert into "atm" ("id", "money_one_cent_count") values (?, ?)',
    },
    {
      sql: `select "a0".* from "atm" as "a0" where "a0"."id" in ('a', 'b') and "a0"."rate" > -1.5 limit 100`,
      expected: 'select "a0".* from "atm" as "a0" where "a0"."id" in (?, ?) and "a0"."rate" > -? limit ?',
    },
    {
      sql: `update "outbox" set "content" = 'it''s 5 o''clock', "retry_at" = null where "position" = 7`,
      expected: 'update "outbox" set "content" = ?, "retry_at" = null where "position" = ?',
    },
    {
      sql: String.raw`insert into "outbox" ("content", "event_type") values (E'{"path":"C:\\'', 5"}', 'a.b')`,
      expected: 'insert into "outbox" ("content", "event_type") values (?, ?)',
    },
    {
      sql: `insert into "outbox" ("content") values ('first line\nsecond line')`,
      expected: 'insert into "outbox" ("content") values (?)',
    },
  ])('should leave only the structure of $sql', ({ sql, expected }) => {
    expect(withoutValues(sql)).toBe(expected);
  });

  it('should replace a value of many megabytes', () => {
    expect(withoutValues(`select '${'a'.repeat(20_000_000)}'`)).toBe('select ?');
  });
});

import { Embeddable, Property } from '@mikro-orm/decorators/legacy';

@Embeddable()
export class MoneyEmbeddable {
  @Property({ type: 'int' })
  oneCentCount!: number;

  @Property({ type: 'int' })
  tenCentCount!: number;

  @Property({ type: 'int' })
  quarterCount!: number;

  @Property({ type: 'int' })
  oneDollarCount!: number;

  @Property({ type: 'int' })
  fiveDollarCount!: number;

  @Property({ type: 'int' })
  twentyDollarCount!: number;
}

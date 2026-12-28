import { DomainExceptionFilterProvider } from '@vending-machines/shared/nest';
import { AppModule } from '../app.module';

describe('AppModule', () => {
  it('should register the filter that turns the errors of the use cases into HTTP answers', () => {
    expect(Reflect.getMetadata('providers', AppModule)).toContain(DomainExceptionFilterProvider);
  });
});

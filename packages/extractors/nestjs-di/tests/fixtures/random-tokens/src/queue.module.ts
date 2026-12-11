// A dynamic module like `BullModule.registerQueue`: Nest names each queue's `mixin()` options holder, and the options
// token of a ConfigurableModuleBuilder without a moduleName, at random on every boot.
import { ConfigurableModuleBuilder, DynamicModule, Inject, Module, mixin } from '@nestjs/common';
export interface QueueOptions { prefix: string }
const { ConfigurableModuleClass, MODULE_OPTIONS_TOKEN } = new ConfigurableModuleBuilder<QueueOptions>().build();
function optionsHolder() {
  class QueueOptionsHolder { constructor(@Inject(MODULE_OPTIONS_TOKEN) readonly options: QueueOptions) {} }
  return mixin(QueueOptionsHolder);
}
@Module({})
export class QueueModule extends ConfigurableModuleClass {
  static registerQueue(options: QueueOptions, ...names: string[]): DynamicModule {
    const base = super.register(options);
    const queues = names.map(name => ({ name, holder: optionsHolder() }));
    return {
      ...base,
      providers: [
        ...(base.providers ?? []),
        ...queues.flatMap(({ name, holder }) => [
          holder,
          { provide: `Queue_${name}`, useFactory: (options: unknown) => options, inject: [holder] },
        ]),
      ],
      exports: names.map(name => `Queue_${name}`),
    };
  }
}

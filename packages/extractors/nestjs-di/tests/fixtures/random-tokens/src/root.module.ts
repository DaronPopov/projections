import { Inject, Injectable, Module } from '@nestjs/common';
import { QueueModule } from './queue.module';
@Injectable() export class Mailer { constructor(@Inject('Queue_email') readonly queue: unknown) {} }
@Module({ imports: [QueueModule.registerQueue({ prefix: 'mail' }, 'email')], providers: [Mailer] })
export class MailModule {}
@Injectable() export class Notifier { constructor(@Inject('Queue_sms') readonly sms: unknown, @Inject('Queue_push') readonly push: unknown) {} }
@Module({ imports: [QueueModule.registerQueue({ prefix: 'notify' }, 'sms', 'push')], providers: [Notifier] })
export class NotifyModule {}
@Module({ imports: [MailModule, NotifyModule] })
export class RootModule {}

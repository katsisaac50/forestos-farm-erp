import { Module } from '@nestjs/common';
import { CommonModule } from '../common/common.module';
import { MongooseModule } from '@nestjs/mongoose';

import {
  IntegrationOutboxEvent,
  IntegrationOutboxEventSchema,
} from './integration-outbox.schema';
import {
  IntegrationInboxRecord,
  IntegrationInboxRecordSchema,
} from './integration-inbox.schema';

import { IntegrationOutboxService } from './integration-outbox.service';
import { IntegrationOutboxDeliveryService } from './integration-outbox-delivery.service';
import { IntegrationOutboxHandlerRegistry } from './integration-outbox-handler.registry';
import { IntegrationOutboxWorkerService } from './integration-outbox-worker.service';
import { IntegrationInboxService } from './integration-inbox.service';

@Module({
  imports: [
    CommonModule,
    MongooseModule.forFeature([
      {
        name: IntegrationOutboxEvent.name,
        schema: IntegrationOutboxEventSchema,
      },
      {
        name: IntegrationInboxRecord.name,
        schema: IntegrationInboxRecordSchema,
      },
    ]),
  ],
  providers: [
    IntegrationOutboxService,
    IntegrationOutboxDeliveryService,
    IntegrationOutboxHandlerRegistry,
    IntegrationOutboxWorkerService,
    IntegrationInboxService,
  ],
  exports: [
    IntegrationOutboxService,
    IntegrationOutboxDeliveryService,
    IntegrationOutboxHandlerRegistry,
    IntegrationOutboxWorkerService,
    IntegrationInboxService,
  ],
})
export class IntegrationOutboxModule {}

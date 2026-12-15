import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import {
  IntegrationOutboxEvent,
  IntegrationOutboxEventSchema,
} from './integration-outbox.schema';

import { IntegrationOutboxService } from './integration-outbox.service';
import { IntegrationOutboxDeliveryService } from './integration-outbox-delivery.service';
import { IntegrationOutboxHandlerRegistry } from './integration-outbox-handler.registry';
import { IntegrationOutboxWorkerService } from './integration-outbox-worker.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      {
        name: IntegrationOutboxEvent.name,
        schema: IntegrationOutboxEventSchema,
      },
    ]),
  ],
  providers: [IntegrationOutboxService, IntegrationOutboxDeliveryService, IntegrationOutboxHandlerRegistry, IntegrationOutboxWorkerService],
  exports: [IntegrationOutboxService, IntegrationOutboxDeliveryService, IntegrationOutboxHandlerRegistry, IntegrationOutboxWorkerService],
})
export class IntegrationOutboxModule {}

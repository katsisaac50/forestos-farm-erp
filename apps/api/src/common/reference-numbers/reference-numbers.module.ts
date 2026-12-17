import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Organization, OrganizationSchema } from '../../organizations/organization.schema';
import { ReferenceNumberService } from './reference-number.service';
import { ReferenceSequence, ReferenceSequenceSchema } from './reference-sequence.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ReferenceSequence.name, schema: ReferenceSequenceSchema },
      { name: Organization.name, schema: OrganizationSchema },
    ]),
  ],
  providers: [ReferenceNumberService],
  exports: [ReferenceNumberService],
})
export class ReferenceNumbersModule {}

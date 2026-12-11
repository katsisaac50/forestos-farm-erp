import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { OrganizationsModule } from '../organizations/organizations.module';
import { AuditModule } from '../audit/audit.module';
import { FieldInspectionsController } from './field-inspections.controller';
import { FieldInspectionsService } from './field-inspections.service';
import { FieldInspection, FieldInspectionSchema } from './field-inspection.schema';
@Module({
  imports: [MongooseModule.forFeature([{ name: FieldInspection.name, schema: FieldInspectionSchema }]), OrganizationsModule, AuditModule],
  controllers: [FieldInspectionsController],
  providers: [FieldInspectionsService],
})
export class FieldInspectionsModule {}

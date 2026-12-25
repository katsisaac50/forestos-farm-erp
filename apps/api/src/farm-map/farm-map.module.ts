import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { Plantation, PlantationSchema } from '../plantations/plantation.schema';
import { FarmMapController } from './farm-map.controller';
import { FarmMapService } from './farm-map.service';
import { FarmMapFeature, FarmMapFeatureSchema } from './farm-map.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: FarmMapFeature.name, schema: FarmMapFeatureSchema },
      { name: Plantation.name, schema: PlantationSchema },
    ]),
    OrganizationsModule,
    AuditModule,
  ],
  controllers: [FarmMapController],
  providers: [FarmMapService],
  exports: [FarmMapService],
})
export class FarmMapModule {}

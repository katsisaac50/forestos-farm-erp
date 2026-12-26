
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { Plantation, PlantationSchema } from '../plantations/plantation.schema';
import { TreeInventoryService } from './tree-inventory.service';
import { TreeInventoryController } from './tree-inventory.controller';
import {
  PlantationRow,
  PlantationRowSchema,
  PlantationRowSequence,
  PlantationRowSequenceSchema,
  PlantingCohort,
  PlantingCohortSchema,
  CensusCampaign,
  CensusCampaignSchema,
  CensusRow,
  CensusRowSchema,
  SamplePlot,
  SamplePlotSchema,
  PlotMeasurement,
  PlotMeasurementSchema,
  InventorySnapshot,
  InventorySnapshotSchema,
  MortalityObservation,
  MortalityObservationSchema,
  ReplantingEvent,
  ReplantingEventSchema,
} from './tree-inventory.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Plantation.name, schema: PlantationSchema },
      { name: PlantationRow.name, schema: PlantationRowSchema },
      {
        name: PlantationRowSequence.name,
        schema: PlantationRowSequenceSchema,
      },
      { name: PlantingCohort.name, schema: PlantingCohortSchema },
      { name: CensusCampaign.name, schema: CensusCampaignSchema },
      { name: CensusRow.name, schema: CensusRowSchema },
      { name: SamplePlot.name, schema: SamplePlotSchema },
      { name: PlotMeasurement.name, schema: PlotMeasurementSchema },
      { name: InventorySnapshot.name, schema: InventorySnapshotSchema },
      { name: MortalityObservation.name, schema: MortalityObservationSchema },
      { name: ReplantingEvent.name, schema: ReplantingEventSchema },
    ]),
    AuditModule,
    OrganizationsModule,
  ],
  controllers: [TreeInventoryController],
  providers: [TreeInventoryService],
  exports: [TreeInventoryService],
})
export class TreeInventoryModule {}

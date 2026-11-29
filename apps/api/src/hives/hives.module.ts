import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Hive, HiveSchema } from './hive.schema';
import { HivesService } from './hives.service';
import { HivesController } from './hives.controller';
import { OrganizationsModule } from '../organizations/organizations.module';
import { AccountingModule } from '../accounting/accounting.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Hive.name, schema: HiveSchema }]),
    OrganizationsModule,
    AccountingModule,
  ],
  controllers: [HivesController],
  providers: [HivesService],
  exports: [HivesService],
})
export class HivesModule {}
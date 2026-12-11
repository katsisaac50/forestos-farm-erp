import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ManagementTask, ManagementTaskSchema } from './tasks.schema';
import { TaskSequence, TaskSequenceSchema } from './task-sequence.schema';
import { FarmWorker, FarmWorkerSchema } from '../workforce/workforce.schema';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';
import { OrganizationsModule } from '../organizations/organizations.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ManagementTask.name, schema: ManagementTaskSchema },
      { name: TaskSequence.name, schema: TaskSequenceSchema },
      { name: FarmWorker.name, schema: FarmWorkerSchema },
    ]),
    OrganizationsModule,
    AuditModule,
  ],
  controllers: [TasksController],
  providers: [TasksService],
})
export class TasksModule {}

// import {Module} from '@nestjs/common';import {MongooseModule} from '@nestjs/mongoose';import {ManagementTask,ManagementTaskSchema} from './tasks.schema';import {TasksController} from './tasks.controller';import {TasksService} from './tasks.service';
// @Module({imports:[MongooseModule.forFeature([{name:ManagementTask.name,schema:ManagementTaskSchema}])],controllers:[TasksController],providers:[TasksService]}) export class TasksModule{}

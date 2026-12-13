import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ManagementTask, ManagementTaskSchema } from './tasks.schema';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';
import { OrganizationsModule } from '../organizations/organizations.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: ManagementTask.name, schema: ManagementTaskSchema }]),
    OrganizationsModule,
  ],
  controllers: [TasksController],
  providers: [TasksService],
})
export class TasksModule {}

// import {Module} from '@nestjs/common';import {MongooseModule} from '@nestjs/mongoose';import {ManagementTask,ManagementTaskSchema} from './tasks.schema';import {TasksController} from './tasks.controller';import {TasksService} from './tasks.service';
// @Module({imports:[MongooseModule.forFeature([{name:ManagementTask.name,schema:ManagementTaskSchema}])],controllers:[TasksController],providers:[TasksService]}) export class TasksModule{}

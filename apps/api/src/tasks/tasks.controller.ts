import {
  BadRequestException,
  Body,
  ForbiddenException,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { TasksService } from './tasks.service';
import { ArchiveTaskDto, CreateTaskDto, UpdateTaskDto } from './dto';
import { OrganizationAccessService } from '../organizations/organization-access.service';

@Controller('tasks')
export class TasksController {
  constructor(
    private readonly service: TasksService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private actorEmail(req: any): string {
    const email = req.user?.email;
    if (typeof email !== 'string' || !email.trim()) {
      throw new ForbiddenException('Authenticated actor email is required.');
    }
    return email.trim();
  }

  private async context(req: any, organizationId?: string) {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;
    if (!userId) throw new BadRequestException('Authenticated user ID is missing');
    if (!organizationId) {
      throw new BadRequestException('Set X-Organization-Id to an organization you belong to');
    }
    return this.organizationAccess.resolveContext(String(userId), organizationId);
  }

  @Get('assignable-workers')
  async assignableWorkers(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.listAssignableWorkers(
      await this.context(req, organizationId),
    );
  }

  @Get('archived')
  async archived(@Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.findArchived(await this.context(req, organizationId));
  }

  @Get()
  async all(@Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.findAll(await this.context(req, organizationId));
  }

  @Post()
  async create(
    @Body() dto: CreateTaskDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.create(dto, await this.context(req, organizationId));
  }

  @Patch(':id/archive')
  async archive(
    @Param('id') id: string,
    @Body() dto: ArchiveTaskDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.archive(
      id,
      dto,
      await this.context(req, organizationId),
      this.actorEmail(req),
    );
  }

  @Patch(':id/restore')
  async restore(
    @Param('id') id: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.restore(
      id,
      await this.context(req, organizationId),
      this.actorEmail(req),
    );
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateTaskDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.update(id, dto, await this.context(req, organizationId));
  }
}

// import {Body,Controller,Get,Patch,Param,Post} from '@nestjs/common';import {TasksService} from './tasks.service';import {CreateTaskDto} from './dto';
// @Controller('tasks') export class TasksController {constructor(private service:TasksService){} @Get() all(){return this.service.findAll();}@Post() create(@Body() dto:CreateTaskDto){return this.service.create(dto);}@Patch(':id') update(@Param('id') id:string,@Body() dto:Partial<CreateTaskDto>){return this.service.update(id,dto);}}

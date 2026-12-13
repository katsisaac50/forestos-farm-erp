import { Body, BadRequestException, Controller, Get, Headers, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { WorkforceService } from './workforce.service';

@Controller('workforce')
@Roles('owner')
export class WorkforceController {
  constructor(
    private readonly service: WorkforceService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private async org(req: any, id?: string): Promise<string> {
    if (!id) throw new BadRequestException('X-Organization-Id header required');
    const context = await this.organizationAccess.resolveContext(req.user?.sub, id);
    return context.organizationId;
  }

  @Get('dashboard')
  async dashboard(@Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.dashboard(await this.org(req, organizationId));
  }

  @Get('workers')
  async workers(@Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.listWorkers(await this.org(req, organizationId));
  }

  @Post('workers')
  async createWorker(@Body() body: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.createWorker(body, req.user, await this.org(req, organizationId));
  }

  @Get('tasks')
  async tasks(@Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.listTasks(await this.org(req, organizationId));
  }

  @Post('tasks')
  async createTask(@Body() body: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.createTask(body, req.user, await this.org(req, organizationId));
  }

  @Patch('tasks/:id')
  async updateTask(
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.updateTask(id, body, req.user, await this.org(req, organizationId));
  }

  @Get('entries')
  async entries(
    @Req() req: any,
    @Query('taskId') taskId?: string,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.listEntries(await this.org(req, organizationId), taskId);
  }

  @Post('entries')
  async createEntry(@Body() body: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.createEntry(body, req.user, await this.org(req, organizationId));
  }
}
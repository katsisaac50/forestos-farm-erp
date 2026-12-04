import { BadRequestException, Body, Controller, Get, Headers, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { MaintenanceService } from './maintenance.service';

@Controller('maintenance')
@Roles('owner')
export class MaintenanceController {
  constructor(
    private readonly service: MaintenanceService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private async org(req: any, id?: string): Promise<string> {
    if (!id) throw new BadRequestException('X-Organization-Id header required');
    const context = await this.organizationAccess.resolveContext(req.user?.sub, id);
    return context.organizationId;
  }

  private actor(req: any): string {
    return req.user?.sub || req.user?.email || 'owner';
  }

  @Get('dashboard')
  async dashboard(@Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.dashboard(await this.org(req, organizationId));
  }

  @Get('assets')
  async assets(@Req() req: any, @Query() q: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.listAssets(await this.org(req, organizationId), q);
  }

  @Post('assets')
  async createAsset(@Body() b: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.createAsset(b, this.actor(req), await this.org(req, organizationId));
  }

  @Patch('assets/:id')
  async updateAsset(@Param('id') id: string, @Body() b: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.updateAsset(id, b, await this.org(req, organizationId));
  }

  @Get('records')
  async records(@Req() req: any, @Query('assetId') id?: string, @Headers('x-organization-id') organizationId?: string) {
    return this.service.listRecords(await this.org(req, organizationId), id);
  }

  @Post('records')
  async createRecord(@Body() b: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.createRecord(b, this.actor(req), await this.org(req, organizationId));
  }

  @Patch('records/:id')
  async updateRecord(@Param('id') id: string, @Body() b: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.updateRecord(id, b, this.actor(req), await this.org(req, organizationId));
  }

  @Get('parts')
  async parts(@Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.listParts(await this.org(req, organizationId));
  }

  @Post('parts')
  async createPart(@Body() b: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.createPart(b, this.actor(req), await this.org(req, organizationId));
  }

  @Patch('parts/:id')
  async adjustPart(@Param('id') id: string, @Body() b: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.adjustPart(id, b, this.actor(req), await this.org(req, organizationId));
  }
}
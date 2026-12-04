import { BadRequestException, Body, Controller, Get, Headers, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import { MaintenanceService } from './maintenance.service';

@Controller('maintenance')
@Roles('owner')
export class MaintenanceController {
  constructor(private readonly service: MaintenanceService) {}

  private org(id?: string): string {
    if (!id) throw new BadRequestException('X-Organization-Id header required');
    return id;
  }
  private actor(req: any): string {
    return req.user?.sub || req.user?.email || 'owner';
  }

  @Get('dashboard')
  dashboard(@Headers('x-organization-id') organizationId?: string) {
    return this.service.dashboard(this.org(organizationId));
  }

  @Get('assets')
  assets(@Query() q: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.listAssets(this.org(organizationId), q);
  }

  @Post('assets')
  createAsset(@Body() b: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.createAsset(b, this.actor(req), this.org(organizationId));
  }

  @Patch('assets/:id')
  updateAsset(@Param('id') id: string, @Body() b: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.updateAsset(id, b, this.org(organizationId));
  }

  @Get('records')
  records(@Query('assetId') id?: string, @Headers('x-organization-id') organizationId?: string) {
    return this.service.listRecords(this.org(organizationId), id);
  }

  @Post('records')
  createRecord(@Body() b: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.createRecord(b, this.actor(req), this.org(organizationId));
  }

  @Patch('records/:id')
  updateRecord(@Param('id') id: string, @Body() b: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.updateRecord(id, b, this.actor(req), this.org(organizationId));
  }

  @Get('parts')
  parts(@Headers('x-organization-id') organizationId?: string) {
    return this.service.listParts(this.org(organizationId));
  }

  @Post('parts')
  createPart(@Body() b: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.createPart(b, this.actor(req), this.org(organizationId));
  }

  @Patch('parts/:id')
  adjustPart(@Param('id') id: string, @Body() b: any, @Req() req: any, @Headers('x-organization-id') organizationId?: string) {
    return this.service.adjustPart(id, b, this.actor(req), this.org(organizationId));
  }
}
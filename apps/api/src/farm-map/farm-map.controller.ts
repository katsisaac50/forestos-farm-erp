import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { OrganizationContext } from '../organizations/organization-context';
import { FarmMapService } from './farm-map.service';
import { CreateFarmMapFeatureDto, RestoreFarmMapBoundaryDto, UpdateFarmMapBoundaryDto } from './dto';

@Controller('farm-map')
export class FarmMapController {
  constructor(
    private readonly service: FarmMapService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private async context(req: any, organizationId?: string): Promise<OrganizationContext> {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;
    if (!userId) throw new BadRequestException('Authenticated user ID is missing.');
    if (!organizationId) throw new BadRequestException('Set X-Organization-Id to an organisation you belong to.');
    return this.organizationAccess.resolveContext(String(userId), organizationId);
  }

  @Get()
  async list(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
    @Query('includeArchived') includeArchived?: string,
  ) {
    const context = await this.context(req, organizationId);
    return this.service.list(context, includeArchived === 'true');
  }

  @Post()
  async create(
    @Body() dto: CreateFarmMapFeatureDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    return this.service.create(
      dto,
      context,
      req.user?.email || req.user?.username || String(context.userId),
    );
  }


  @Patch(':id/boundary')
  async updateBoundary(
    @Param('id') id: string,
    @Body() dto: UpdateFarmMapBoundaryDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    return this.service.updateBoundary(
      id,
      dto,
      context,
      req.user?.email || req.user?.username || String(context.userId),
    );
  }


  @Post(':id/boundary/restore/:revision')
  async restoreBoundary(
    @Param('id') id: string,
    @Param('revision') revision: string,
    @Body() dto: RestoreFarmMapBoundaryDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    return this.service.restoreBoundary(
      id,
      Number(revision),
      dto,
      context,
      req.user?.email || req.user?.username || String(context.userId),
    );
  }

  @Post(':id/archive')
  async archive(
    @Param('id') id: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    return this.service.archive(
      id,
      context,
      req.user?.email || req.user?.username || String(context.userId),
    );
  }
}

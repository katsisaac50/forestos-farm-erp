import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';

import {
  hasOrganizationRole,
  OrganizationContext,
} from '../organizations/organization-context';
import { OrganizationAccessService } from '../organizations/organization-access.service';

import {
  CreatePlantationRowDto,
  CreatePlantingCohortDto,
  CreateCensusCampaignDto,
  RejectCensusCampaignDto,
  CreateCensusRowDto,
  CreateSamplePlotDto,
  CreatePlotMeasurementDto,
  CreateMortalityObservationDto,
  RejectCensusRowDto,
  CreateReplantingEventDto,
} from './tree-inventory.dto';

import { TreeInventoryService } from './tree-inventory.service';

@Controller('tree-inventory')
export class TreeInventoryController {
  constructor(
    private readonly service: TreeInventoryService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private readonly readRoles = [
    'owner',
    'admin',
    'manager',
    'finance',
    'field_worker',
    'viewer',
  ];

  private readonly managementRoles = [
    'owner',
    'admin',
    'manager',
  ];

  private readonly fieldEntryRoles = [
    'owner',
    'admin',
    'manager',
    'field_worker',
  ];

  private authorize(
    context: OrganizationContext,
    allowedRoles: string[],
  ): void {
    if (!hasOrganizationRole(context, allowedRoles)) {
      throw new ForbiddenException(
        'Your organization membership does not permit this operation',
      );
    }
  }

  private async context(
    req: any,
    organizationId?: string,
  ): Promise<OrganizationContext> {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;

    if (!userId) {
      throw new BadRequestException('Authenticated user ID is missing');
    }

    if (!organizationId) {
      throw new BadRequestException('Set X-Organization-Id');
    }

    return this.organizationAccess.resolveContext(
      userId,
      organizationId,
    );
  }

  // Permanent plantation row register

  @Get('plantation-rows')
  async listPlantationRows(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
    @Query('blockId') blockId?: string,
    @Query('status') status?: 'active' | 'retired',
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);
    if (status && !['active', 'retired'].includes(status)) {
      throw new BadRequestException('Invalid plantation row status');
    }
    return this.service.listPlantationRows(context, blockId, status);
  }

  @Post('plantation-rows')
  async createPlantationRow(
    @Body() dto: CreatePlantationRowDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.managementRoles);
    return this.service.createPlantationRow(dto, req.user, context);
  }

  // Planting cohorts

  @Get('cohorts')
  async listCohorts(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);

    return this.service.listCohorts(context);
  }

  @Post('cohorts')
  async createCohort(
    @Body() dto: CreatePlantingCohortDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.managementRoles);

    return this.service.createCohort(dto, req.user, context);
  }

  // Census campaigns

  @Get('campaigns')
  async listCampaigns(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);

    return this.service.listCampaigns(context);
  }

  @Post('campaigns')
  async createCampaign(
    @Body() dto: CreateCensusCampaignDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.managementRoles);

    return this.service.createCampaign(dto, req.user, context);
  }

  @Post('campaigns/:id/submit')
  async submitCampaign(
    @Param('id') id: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.managementRoles);

    return this.service.submitCampaign(id, req.user, context);
  }

  @Post('campaigns/:id/start-review')
  async startCampaignReview(
    @Param('id') id: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.managementRoles);

    return this.service.startCampaignReview(id, req.user, context);
  }

  @Post('campaigns/:id/approve')
  async approveCampaign(
    @Param('id') id: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.managementRoles);

    return this.service.approveCampaign(id, req.user, context);
  }

  @Post('campaigns/:id/reject')
  async rejectCampaign(
    @Param('id') id: string,
    @Body() dto: RejectCensusCampaignDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.managementRoles);

    return this.service.rejectCampaign(id, dto, req.user, context);
  }

  // Approved inventory snapshots (immutable historical records)

  @Get('inventory-snapshots')
  async listInventorySnapshots(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
    @Query('blockId') blockId?: string,
    @Query('campaignId') campaignId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);

    return this.service.listInventorySnapshots(context, {
      blockId,
      campaignId,
    });
  }

  // Row-level census

  @Get('census-rows')
  async listCensusRows(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
    @Query('campaignId') campaignId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);

    return this.service.listCensusRows(context, campaignId);
  }

  @Post('census-rows')
  async createCensusRow(
    @Body() dto: CreateCensusRowDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.fieldEntryRoles);

    return this.service.createCensusRow(dto, req.user, context);
  }

  @Post('census-rows/:id/verify')
  async verifyCensusRow(
    @Param('id') id: string,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.managementRoles);

    return this.service.verifyCensusRow(
      id,
      req.user,
      context,
    );
  }

  @Post('census-rows/:id/reject')
  async rejectCensusRow(
    @Param('id') id: string,
    @Body() dto: RejectCensusRowDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.managementRoles);

    return this.service.rejectCensusRow(
      id,
      dto.reason,
      req.user,
      context,
    );
  }

  // Permanent sample plots

  @Get('sample-plots')
  async listSamplePlots(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
    @Query('blockId') blockId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);

    return this.service.listSamplePlots(context, blockId);
  }

  @Post('sample-plots')
  async createSamplePlot(
    @Body() dto: CreateSamplePlotDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.managementRoles);

    return this.service.createSamplePlot(dto, req.user, context);
  }

  // Historical plot measurements

  @Get('plot-measurements')
  async listPlotMeasurements(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
    @Query('plotId') plotId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);

    return this.service.listPlotMeasurements(context, plotId);
  }

  @Post('plot-measurements')
  async createPlotMeasurement(
    @Body() dto: CreatePlotMeasurementDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.fieldEntryRoles);

    return this.service.createPlotMeasurement(dto, req.user, context);
  }

    // Mortality observations

  @Get('mortality-observations')
  async listMortalityObservations(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
    @Query('blockId') blockId?: string,
    @Query('cohortId') cohortId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);

    return this.service.listMortalityObservations(context, {
      blockId,
      cohortId,
    });
  }

  @Post('mortality-observations')
  async createMortalityObservation(
    @Body() dto: CreateMortalityObservationDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.fieldEntryRoles);

    return this.service.createMortalityObservation(
      dto,
      req.user,
      context,
    );
  }

  // Replanting events

  @Get('replanting-events')
  async listReplantingEvents(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
    @Query('blockId') blockId?: string,
    @Query('status') status?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);

    return this.service.listReplantingEvents(context, {
      blockId,
      status,
    });
  }

  @Post('replanting-events')
  async createReplantingEvent(
    @Body() dto: CreateReplantingEventDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.fieldEntryRoles);

    return this.service.createReplantingEvent(dto, req.user, context);
  }
}
import {
  BadRequestException,
  ForbiddenException,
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
import { hasOrganizationRole, OrganizationContext } from '../organizations/organization-context';
import { HarvestService } from './harvest.service';

@Controller('harvest')
export class HarvestController {
  constructor(
    private service: HarvestService,
    private organizationAccess: OrganizationAccessService,
  ) {}

  private readonly readRoles = [
    'owner',
    'admin',
    'manager',
    'finance',
    'field_worker',
    'viewer',
  ];

  private readonly planManagementRoles = ['owner', 'admin', 'manager'];

  private readonly costManagementRoles = [
    'owner',
    'admin',
    'manager',
    'finance',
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
  private async context(req: any, organizationId?: string): Promise<OrganizationContext> {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;

    if (!userId) {
      throw new BadRequestException('Authenticated user ID is missing');
    }

    if (!organizationId) {
      throw new BadRequestException('Set X-Organization-Id');
    }

    return this.organizationAccess.resolveContext(userId, organizationId);
  }

  @Get('plans')
  async plans(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);
    return this.service.listPlans(context);
  }

  @Post('plans')
  async createPlan(
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.planManagementRoles);
    return this.service.createPlan(body, req.user, context);
  }

  @Patch('plans/:id')
  async updatePlan(
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.planManagementRoles);
    return this.service.updatePlan(id, body, req.user, context);
  }

  @Get('quotes')
  async quotes(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);
    return this.service.listQuotes(context);
  }

  @Post('quotes')
  async createQuote(
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.planManagementRoles);
    return this.service.createQuote(body, req.user, context);
  }

  @Get('costs')
  async costs(
    @Query('planId') planId: string | undefined,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);
    return this.service.listCosts(planId, context);
  }

  @Post('costs')
  async createCost(
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.costManagementRoles);
    return this.service.createCost(body, req.user, context);
  }

  @Get('scenario/:planId')
  async scenario(
    @Param('planId') planId: string,
    @Query('quoteId') quoteId: string | undefined,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    const context = await this.context(req, organizationId);
    this.authorize(context, this.readRoles);
    return this.service.scenario(planId, quoteId, context);
  }
}
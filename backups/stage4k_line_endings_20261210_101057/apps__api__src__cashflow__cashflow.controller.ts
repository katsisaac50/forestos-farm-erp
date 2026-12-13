import { BadRequestException, Body, Controller, Get, Headers, Post, Req } from '@nestjs/common';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { requireFinanceOrganizationAccess } from '../organizations/organization-authorization';
import { CashflowService } from './cashflow.service';

@Controller('cashflow')
export class CashflowController {
  constructor(
    private readonly service: CashflowService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private async context(req: any, organizationId?: string) {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;
    if (!userId) throw new BadRequestException('Authenticated user ID is missing');
    if (!organizationId) {
      throw new BadRequestException('Set X-Organization-Id to an organization you belong to');
    }
    return requireFinanceOrganizationAccess(await this.organizationAccess.resolveContext(String(userId), organizationId));
  }

  @Get('dashboard')
  async dashboard(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.dashboard(await this.context(req, organizationId));
  }

  @Get('positions')
  async positions(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.listPositions(await this.context(req, organizationId));
  }

  @Post('positions')
  async createPosition(
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.createPosition(body, req.user, await this.context(req, organizationId));
  }

  @Get('plans')
  async plans(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.listPlans(await this.context(req, organizationId));
  }

  @Post('plans')
  async createPlan(
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.createPlan(body, req.user, await this.context(req, organizationId));
  }

  @Get('decisions')
  async decisions(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.listDecisions(await this.context(req, organizationId));
  }

  @Post('decisions')
  async createDecision(
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.createDecision(body, req.user, await this.context(req, organizationId));
  }
}
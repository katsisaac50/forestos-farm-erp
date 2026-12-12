import { BadRequestException, Body, Controller, Get, Headers, Param, Patch, Post, Req } from '@nestjs/common';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { requireFinanceOrganizationAccess } from '../organizations/organization-authorization';
import { OrganizationContext } from '../organizations/organization-context';
import { InvestmentService } from './investment.service';

@Controller('investment')
export class InvestmentController {
  constructor(
    private readonly service: InvestmentService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private async financeContext(req: any, organizationId?: string): Promise<OrganizationContext> {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;
    if (!userId) throw new BadRequestException('Authenticated user ID is missing');
    if (!organizationId) {
      throw new BadRequestException('Set X-Organization-Id to an organization you belong to');
    }

    const context = await this.organizationAccess.resolveContext(String(userId), organizationId);
    return requireFinanceOrganizationAccess(context);
  }

  @Get('dashboard')
  async dashboard(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.dashboard(await this.financeContext(req, organizationId));
  }

  @Get('scenarios')
  async scenarios(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.listScenarios(await this.financeContext(req, organizationId));
  }

  @Post('scenarios')
  async createScenario(
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.createScenario(body, req.user, await this.financeContext(req, organizationId));
  }

  @Patch('scenarios/:id/status')
  async updateStatus(
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.updateStatus(id, body, req.user, await this.financeContext(req, organizationId));
  }

  @Post('decisions')
  async createDecision(
    @Body() body: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.createDecision(body, req.user, await this.financeContext(req, organizationId));
  }
}
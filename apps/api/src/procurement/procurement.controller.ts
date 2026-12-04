import { Body, Controller, Get, Headers, Param, Patch, Post, Query, Req, BadRequestException } from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { ProcurementService } from './procurement.service';

@Controller('procurement')
@Roles('owner')
export class ProcurementController {
  constructor(
    private readonly service: ProcurementService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private async org(req: any, organizationId?: string): Promise<string> {
    if (!organizationId) throw new BadRequestException('X-Organization-Id header required');
    const context = await this.organizationAccess.resolveContext(req.user?.sub, organizationId);
    return context.organizationId;
  }

  @Get('dashboard')
  async dashboard(@Req() req: any, @Headers('x-organization-id') organizationId?: string): Promise<any> {
    return this.service.dashboard(await this.org(req, organizationId));
  }

  @Get('suppliers')
  async suppliers(@Req() req: any, @Query() q: any, @Headers('x-organization-id') organizationId?: string): Promise<any[]> {
    return this.service.listSuppliers(q, await this.org(req, organizationId));
  }

  @Post('suppliers')
  async createSupplier(
    @Body() b: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ): Promise<any> {
    return this.service.createSupplier(b, req.user?.sub || req.user?.email || 'owner', await this.org(req, organizationId));
  }

  @Patch('suppliers/:id')
  async updateSupplier(
    @Param('id') id: string,
    @Body() b: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ): Promise<any> {
    return this.service.updateSupplier(id, b, await this.org(req, organizationId));
  }

  @Get('requests')
  async requests(@Req() req: any, @Headers('x-organization-id') organizationId?: string): Promise<any[]> {
    return this.service.listRequests(await this.org(req, organizationId));
  }

  @Post('requests')
  async createRequest(
    @Body() b: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ): Promise<any> {
    return this.service.createRequest(b, req.user?.sub || req.user?.email || 'owner', await this.org(req, organizationId));
  }

  @Patch('requests/:id')
  async updateRequest(
    @Param('id') id: string,
    @Body() b: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ): Promise<any> {
    return this.service.updateRequest(id, b, await this.org(req, organizationId));
  }

  @Get('orders')
  async orders(@Req() req: any, @Headers('x-organization-id') organizationId?: string): Promise<any[]> {
    return this.service.listOrders(await this.org(req, organizationId));
  }

  @Post('orders')
  async createOrder(
    @Body() b: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ): Promise<any> {
    return this.service.createOrder(b, req.user?.sub || req.user?.email || 'owner', await this.org(req, organizationId));
  }

  @Patch('orders/:id')
  async updateOrder(
    @Param('id') id: string,
    @Body() b: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ): Promise<any> {
    return this.service.updateOrder(id, b, await this.org(req, organizationId));
  }

  @Get('receipts')
  async receipts(
    @Req() req: any,
    @Query('orderId') id?: string,
    @Headers('x-organization-id') organizationId?: string,
  ): Promise<any[]> {
    return this.service.listReceipts(id, await this.org(req, organizationId));
  }

  @Post('receipts')
  async createReceipt(
    @Body() b: any,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ): Promise<any> {
    return this.service.createReceipt(b, req.user?.sub || req.user?.email || 'owner', await this.org(req, organizationId));
  }
}
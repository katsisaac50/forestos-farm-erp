import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  Query,
  Req,
} from '@nestjs/common';
import { Roles } from '../auth/roles.decorator';
import { OrganizationAccessService } from '../organizations/organization-access.service';
import { FinancialExceptionsService } from './financial-exceptions.service';

@Controller('financial-exceptions')
@Roles('owner')
export class FinancialExceptionsController {
  constructor(
    private readonly service: FinancialExceptionsService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private async context(req: any, organizationId?: string) {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;

    if (!userId) {
      throw new BadRequestException('Authenticated user ID is missing');
    }

    if (!organizationId) {
      throw new BadRequestException(
        'Set X-Organization-Id to an organization you belong to',
      );
    }

    return this.organizationAccess.resolveContext(
      String(userId),
      organizationId,
    );
  }

  @Get()
  report(
    @Query('month') month: string | undefined,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.context(req, organizationId).then((context) =>
      this.service.report(month, context),
    );
  }
}
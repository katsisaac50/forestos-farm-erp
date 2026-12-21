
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
import { requireFinanceOrganizationAccess } from '../organizations/organization-authorization';
import { OrganizationContext } from '../organizations/organization-context';
import { CreateEvidenceDto } from './create-evidence.dto';
import { ReviewEvidenceDto } from './review-evidence.dto';
import { FinancialEvidenceService } from './financial-evidence.service';

@Controller('financial-evidence')
export class FinancialEvidenceController {
  constructor(
    private readonly service: FinancialEvidenceService,
    private readonly organizationAccess: OrganizationAccessService,
  ) {}

  private async context(
    req: any,
    organizationId?: string,
  ): Promise<OrganizationContext> {
    const userId = req.user?.sub || req.user?.userId || req.user?.id;

    if (!userId) {
      throw new BadRequestException('Authenticated user ID is missing');
    }

    if (!organizationId) {
      throw new BadRequestException(
        'Set X-Organization-Id to an organization you belong to',
      );
    }

    return requireFinanceOrganizationAccess(
      await this.organizationAccess.resolveContext(
        String(userId),
        organizationId,
      ),
    );
  }

  private actor(req: any): string {
    const user = req?.user || {};
    const identity = [user.email, user.username, user.sub].find(
      (value) => typeof value === 'string' && value.trim().length > 0,
    );

    if (!identity) {
      throw new BadRequestException('Authenticated user identity is missing');
    }

    return identity.trim().toLowerCase();
  }

  @Get()
  async list(
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
    @Query('month') month?: string,
    @Query('status') status?: string,
  ) {
    return this.service.list(
      await this.context(req, organizationId),
      month,
      status,
    );
  }

  @Post()
  async create(
    @Body() dto: CreateEvidenceDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.create(
      await this.context(req, organizationId),
      dto,
      this.actor(req),
    );
  }

  @Patch(':evidenceId/review')
  async review(
    @Param('evidenceId') evidenceId: string,
    @Body() dto: ReviewEvidenceDto,
    @Req() req: any,
    @Headers('x-organization-id') organizationId?: string,
  ) {
    return this.service.review(
      await this.context(req, organizationId),
      evidenceId,
      dto,
      this.actor(req),
    );
  }
}

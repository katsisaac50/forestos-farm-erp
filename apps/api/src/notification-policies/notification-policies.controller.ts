import {BadRequestException,Body,Controller,Get,Headers,Param,Patch,Post,Query,Req} from '@nestjs/common';
import {Roles} from '../auth/roles.decorator';
import {OrganizationAccessService} from '../organizations/organization-access.service';
import {NotificationPoliciesService} from './notification-policies.service';
@Controller('notification-policies')
@Roles('owner')
export class NotificationPoliciesController{
 constructor(private service:NotificationPoliciesService,private organizationAccess:OrganizationAccessService){}

 @Post('evaluate')
 async evaluate(
  @Body() body:any,
  @Req() req:any,
  @Headers('x-organization-id') organizationId?:string,
 ){
  const userId=String(req.user?.sub||'').trim();
  const requestedOrganizationId=String(organizationId||'').trim();
  const actorEmail=String(req.user?.email||'').trim().toLowerCase();

  if(!userId)throw new BadRequestException('Authenticated user ID is required');
  if(!requestedOrganizationId)throw new BadRequestException('Set X-Organization-Id to an organization you belong to');
  if(!actorEmail)throw new BadRequestException('Authenticated user email is missing');

  const context=await this.organizationAccess.resolveContext(userId,requestedOrganizationId);
  return this.service.evaluate(context,actorEmail,true);
 }
 @Get() list(){return this.service.list()}
 @Post() create(@Body() body:any,@Req() req:any){return this.service.create(body,this.actor(req))}
 @Patch(':policyKey') update(@Param('policyKey') key:string,@Body() body:any,@Req() req:any){return this.service.update(key,body,this.actor(req))}
 @Get(':policyKey/history') history(@Param('policyKey') key:string,@Query('limit') limit?:string){return this.service.history(key,limit===undefined?100:Number(limit))}
 private actor(req:any){const u=req.user||{};return String(u.email||u.username||u.sub||'unknown').toLowerCase()}
}

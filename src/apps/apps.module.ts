import { Module } from '@nestjs/common';
import { CreditsModule } from '../credits/credits.module.js';
import { GatewayModule } from '../gateway/gateway.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AppsController } from './apps.controller.js';
import { SitesController } from './sites.controller.js';
import { AppsService } from './apps.service.js';

@Module({
  imports: [CreditsModule, GatewayModule, WorkspacesModule],
  controllers: [AppsController, SitesController],
  providers: [AppsService],
})
export class AppsModule {}

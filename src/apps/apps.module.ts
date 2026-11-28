import { Module } from '@nestjs/common';
import { GatewayModule } from '../gateway/gateway.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AppsController } from './apps.controller.js';
import { AppsService } from './apps.service.js';

@Module({
  imports: [GatewayModule, WorkspacesModule],
  controllers: [AppsController],
  providers: [AppsService],
})
export class AppsModule {}

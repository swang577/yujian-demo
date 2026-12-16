import { Module } from '@nestjs/common';
import { AiAdvisorAdminController } from './ai-advisor.admin.controller';
import { AiAdvisorController } from './ai-advisor.controller';
import { AiAdvisorRetention } from './ai-advisor.retention';
import { AiAdvisorService } from './ai-advisor.service';

@Module({
  controllers: [AiAdvisorController, AiAdvisorAdminController],
  providers: [AiAdvisorService, AiAdvisorRetention],
})
export class AiAdvisorModule {}

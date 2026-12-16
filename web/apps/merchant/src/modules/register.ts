import { listModules, registerModule } from '@aiyundong/module-sdk';
import { aiAdvisorModule } from './ai-advisor';
import { clubsModule } from './clubs';
import { classesModule } from './classes';
import { coachingModule } from './coaching';
import { communityModule } from './community';
import { eventsModule } from './events';
import { courtBookingModule } from './court-booking';
import { frontDeskModule } from './front-desk';
import { gearCatalogModule } from './gear-catalog';
import { merchantReportsModule } from './merchant-reports';
import { packagesModule } from './packages';
import { reviewsModule } from './reviews';
import { schedulingModule } from './scheduling';
import { venueRecordsModule } from './venue-records';
import { stringingModule } from './stringing';

const modules = [
  clubsModule,
  eventsModule,
  schedulingModule,
  courtBookingModule,
  coachingModule,
  classesModule,
  packagesModule,
  frontDeskModule,
  stringingModule,
  merchantReportsModule,
  venueRecordsModule,
  gearCatalogModule,
  communityModule,
  reviewsModule,
  aiAdvisorModule,
];

const ids = new Set(modules.map((module) => module.id));

export function ensureMerchantModules(): void {
  const present = new Set(listModules().map((module) => module.id));
  if ([...ids].every((id) => present.has(id))) {
    return;
  }
  for (const module of modules) {
    registerModule(module);
  }
}

export function merchantModules() {
  ensureMerchantModules();
  return listModules();
}

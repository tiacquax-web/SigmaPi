import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../auth/entities/user.entity.js';
import { Tenant } from './tenant.entity.js';
import { OwnTenantController, PlatformTenantsController, PublicBrandingController } from './tenants.controller.js';
import { TenantsService } from './tenants.service.js';

/** Global: guards, e-mails e limites consultam a empresa da requisição. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([Tenant, User])],
  controllers: [PublicBrandingController, OwnTenantController, PlatformTenantsController],
  providers: [TenantsService],
  exports: [TenantsService],
})
export class TenantsModule {}

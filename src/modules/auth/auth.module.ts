import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { AuthController, UsersController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { UserAccess } from './entities/user-access.entity.js';
import { User } from './entities/user.entity.js';

/** Global: o AdminKeyGuard é usado em todos os módulos de gestão. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([User, UserAccess])],
  controllers: [AuthController, UsersController],
  providers: [AuthService, AdminKeyGuard],
  exports: [AuthService, AdminKeyGuard],
})
export class AuthModule {}

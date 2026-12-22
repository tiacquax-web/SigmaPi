import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { AuthService, SessionUser } from './auth.service.js';
import { ChangePasswordDto, CreateUserDto, LoginDto, SetupDto, UpdateUserDto } from './dto/auth.dto.js';
import { CondoScoped, MinRole, UserRole } from './roles.js';

type AuthedRequest = { user: SessionUser & { id: string | null; homeTenantId: string; isPlatformAdmin: boolean } };

@ApiTags('Login')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tenants: TenantsService,
  ) {}

  /** Diz ao painel se precisa mostrar a tela de primeiro acesso. */
  @Get('status')
  async status() {
    return { needsSetup: await this.auth.needsSetup() };
  }

  @Post('setup')
  setup(@Body() dto: SetupDto) {
    return this.auth.setup(dto);
  }

  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @ApiBearerAuth()
  @UseGuards(AdminKeyGuard)
  @MinRole(UserRole.READER)
  @CondoScoped()
  @Get('me')
  async me(@Req() req: AuthedRequest) {
    const tenant = await this.tenants.get(req.user.tenantId);
    return {
      ...req.user,
      tenant: this.tenants.publicBranding(tenant),
      /** Equipe da plataforma dentro de uma empresa cliente. */
      actingAsTenant: req.user.tenantId !== req.user.homeTenantId,
    };
  }

  @ApiBearerAuth()
  @UseGuards(AdminKeyGuard)
  @MinRole(UserRole.READER)
  @CondoScoped()
  @Post('password')
  changePassword(@Req() req: AuthedRequest, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(req.user.id ?? '', dto);
  }
}

@ApiTags('Gestão: Usuários')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@MinRole(UserRole.ADMIN)
@Controller('admin/users')
export class UsersController {
  constructor(private readonly auth: AuthService) {}

  @Get()
  list() {
    return this.auth.listUsers();
  }

  @Post()
  create(@Body() dto: CreateUserDto) {
    return this.auth.createUser(dto);
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateUserDto, @Req() req: AuthedRequest) {
    return this.auth.updateUser(id, dto, req.user.id ?? undefined);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @Req() req: AuthedRequest) {
    return this.auth.removeUser(id, req.user.id ?? undefined);
  }
}

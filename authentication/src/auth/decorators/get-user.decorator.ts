import { 
  ExecutionContext, 
  createParamDecorator, 
  SetMetadata, 
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
export const GetUser = createParamDecorator(
  (data: string | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest();
    const user = request.user;

    return data ? user[data] : user;
  },
);

// Public decorator - marks endpoint as public (no auth required)
export const Public = () => SetMetadata('isPublic', true);

// Roles decorator - requires specific roles
export const Roles = (...roles: UserRole[]) => SetMetadata('roles', roles);

// Combined decorators for common use cases
export const Auth = () => SetMetadata('auth', true);
export const AdminOnly = () => Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN);
export const SuperAdminOnly = () => Roles(UserRole.SUPER_ADMIN);
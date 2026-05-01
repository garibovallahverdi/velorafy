import { Module } from '@nestjs/common';
import { UsersService } from './user.service';
import { UsersController } from './user.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditService } from '@/auth/services/audit.service';

@Module({
  imports: [PrismaModule],
  controllers: [UsersController],
  providers: [UsersService,AuditService ],
  exports: [UsersService],
})
export class UsersModule {}
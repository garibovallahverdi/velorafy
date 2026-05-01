// src/grpc-auth.module.ts
import { Module } from '@nestjs/common';
import { GrpcAuthService } from './grpc-auth.service';
import { GrpcAuthController } from './grpc-auth.controller';
import { PrismaService } from '@/prisma/prisma.service';

@Module({
  providers: [GrpcAuthService, PrismaService],
  controllers: [GrpcAuthController],
  exports: [GrpcAuthService],
})
export class GrpcAuthModule {}

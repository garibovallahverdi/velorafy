// src/grpc-auth.service.ts
import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';

// gRPC tarafında doğru status kodları için RpcException kullanmak daha sağlıklı:
import { RpcException } from '@nestjs/microservices';
import { status } from '@grpc/grpc-js';

@Injectable()
export class GrpcAuthService {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
     
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        username: true,
        userType: true,
      },
    });

    if (!user) {
      // NotFoundException yerine gRPC'ye uygun NOT_FOUND kodu dönelim
      throw new RpcException({ code: status.NOT_FOUND, message: `User with ID ${id} not found.` });
    }

    return user;
  }
}

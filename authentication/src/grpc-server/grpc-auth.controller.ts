// src/grpc-auth.controller.ts
import { Controller } from '@nestjs/common';
import { GrpcMethod } from '@nestjs/microservices';
import { GrpcAuthService } from './grpc-auth.service';

interface FindUserRequest {
  id: string;
}

interface UserReply {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  username: string;
}

@Controller()
export class GrpcAuthController {
  constructor(private readonly grpcAuthService: GrpcAuthService) {}

  // user.proto: service UserService { rpc FindOne(FindUserRequest) returns (UserReply) }
  @GrpcMethod('UserService', 'FindOne')
  async findOne(data: FindUserRequest): Promise<UserReply> {
    const user = await this.grpcAuthService.findById(data.id);
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      username: user.username,
    };
  }
}

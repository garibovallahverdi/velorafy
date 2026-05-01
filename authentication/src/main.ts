import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import { join } from 'path';

import { AppModule } from './app.module';
import { GrpcOptions, MicroserviceOptions, Transport } from '@nestjs/microservices';
import { NestExpressApplication } from '@nestjs/platform-express';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
      logger: ['error', 'warn', 'log', 'debug', 'verbose'],
    })  
  const configService = app.get(ConfigService);
  const logger = new Logger('AuthService');
 
  // app.use(
  //   helmet({
  //     contentSecurityPolicy: {
  //       directives: {
  //         defaultSrc: ["'self'"],
  //         styleSrc: ["'self'", "'unsafe-inline'"],
  //         scriptSrc: ["'self'"],
  //         imgSrc: ["'self'", 'data:', 'https:'],
  //       },
  //     },
  //   }),
  // );

  app.enableCors({
    origin: true,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  const grpcOptions: GrpcOptions = {
    transport: Transport.GRPC,
    options: {
      package: 'users',
      protoPath: join(__dirname, './grpc-server/user.proto'),
      url: '0.0.0.0:50051',
      loader: {
        keepCase: true,
        longs: String,
        enums: String,
        defaults: true,
        oneofs: true,
      },
      // Basic gRPC configuration to avoid keepalive issues
      maxReceiveMessageLength: 4 * 1024 * 1024,
      maxSendMessageLength: 4 * 1024 * 1024,
    },
  };

  app.connectMicroservice<MicroserviceOptions>(grpcOptions);
  logger.log('gRPC microservice configuration completed');

  app.setGlobalPrefix('api/v1');

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Authentication API')
    .setDescription('Complete NestJS Authentication Service with JWT, 2FA, and Device Management')
    .setVersion('1.0')
    .addBearerAuth()
    .addTag('Authentication', 'User authentication endpoints')
    .setContact('Your Name', 'https://yourwebsite.com', 'your.email@example.com')
    .setLicense('MIT', 'https://opensource.org/licenses/MIT')
    .build();

  if (configService.get<string>('NODE_ENV') === 'development') {
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
        tagsSorter: 'alpha',
        operationsSorter: 'alpha',
      },
    });
  }

  await app.startAllMicroservices();

  // Stripe webhook needs the raw body for HMAC signature verification.
  // We attach a route-scoped raw parser BEFORE the global JSON parser so
  // `req.rawBody` is a Buffer only on this endpoint; everything else stays
  // JSON-parsed as before.
  app.useBodyParser('json', {
    limit: '50mb',
    verify: (req: any, _res: any, buf: Buffer) => {
      const url = String(req?.originalUrl || req?.url || '');
      if (url.includes('/billing/stripe/webhook')) {
        req.rawBody = Buffer.from(buf);
      }
    },
  });
  app.useBodyParser('urlencoded', { limit: '50mb', extended: true });

  const port = configService.get<number>('PORT', 3001);
  await app.listen(port);

  console.log(`Application running on: http://localhost:${port}`);
  if (configService.get<string>('NODE_ENV') === 'development') {
    console.log(`Swagger docs available at: http://localhost:${port}/api/docs`);
  }
  console.log(`API endpoints available at: http://localhost:${port}/api/v1`);
}

bootstrap();

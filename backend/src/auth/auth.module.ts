import { Body, Controller, HttpCode, Module, Post } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiOkResponse, ApiCreatedResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { integerSetting } from '../config/runtime-config';
import { requiredEnv } from '../indexing/indexing-config';
import { MongoModule } from '../storage/mongo.module';
import { LoginDto } from './auth.dto';
import { JwtAuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { MongoUserRepository, USER_REPOSITORY } from './user.repository';

export function accessTokens(secret: string, expiresIn: number): JwtService {
  const issuer = 'contractiq';
  const audience = 'contractiq-api';
  return new JwtService({
    secret,
    signOptions: { algorithm: 'HS256', issuer, audience, expiresIn },
    verifyOptions: { algorithms: ['HS256'], issuer, audience },
  });
}

const tokenResponse = {
  schema: { example: { accessToken: '<jwt>', tokenType: 'Bearer' } },
};

@ApiTags('Authentication')
@Controller('auth')
@Throttle({
  default: { limit: () => integerSetting('AUTH_RATE_LIMIT_MAX', 5, 1, 100) },
})
class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @ApiCreatedResponse(tokenResponse)
  register(@Body() credentials: LoginDto) {
    return this.auth.register(credentials);
  }

  @Post('login')
  @HttpCode(200)
  @ApiOkResponse(tokenResponse)
  login(@Body() credentials: LoginDto) {
    return this.auth.login(credentials);
  }
}

@Module({
  imports: [MongoModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtAuthGuard,
    { provide: USER_REPOSITORY, useClass: MongoUserRepository },
    {
      provide: JwtService,
      useFactory: () => {
        const secret = requiredEnv(process.env, 'JWT_SECRET');
        if (Buffer.byteLength(secret) < 32)
          throw new Error('JWT_SECRET must be at least 32 bytes');
        return accessTokens(
          secret,
          integerSetting('JWT_TTL_SECONDS', 900, 60, 3600),
        );
      },
    },
  ],
  exports: [JwtAuthGuard, JwtService],
})
export class AuthModule {}

import {
  applyDecorators,
  createParamDecorator,
  Injectable,
  UnauthorizedException,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiBearerAuth, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { isUUID } from 'class-validator';
import type { Request } from 'express';

type AuthenticatedRequest = Request & { ownerId?: string };

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = /^Bearer ([^\s,]+)$/i.exec(
      request.headers.authorization ?? '',
    )?.[1];
    if (!token)
      throw new UnauthorizedException('A valid bearer token is required');
    try {
      const claims = await this.jwt.verifyAsync<{
        sub?: unknown;
        exp?: unknown;
      }>(token);
      if (
        typeof claims.sub !== 'string' ||
        !isUUID(claims.sub, '4') ||
        typeof claims.exp !== 'number'
      ) {
        throw new Error('Invalid claims');
      }
      request.ownerId = claims.sub;
      return true;
    } catch {
      throw new UnauthorizedException('A valid bearer token is required');
    }
  }
}

export const OwnerId = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const owner = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>().ownerId;
    if (!owner) throw new UnauthorizedException();
    return owner;
  },
);

export const Authenticated = () =>
  applyDecorators(
    UseGuards(JwtAuthGuard),
    ApiBearerAuth(),
    ApiUnauthorizedResponse({
      description: 'Missing, invalid, or expired bearer token',
    }),
  );

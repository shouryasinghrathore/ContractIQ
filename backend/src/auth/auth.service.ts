import {
  ConflictException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { LoginDto } from './auth.dto';
import { USER_REPOSITORY, type UserRepository } from './user.repository';

const fallbackSalt = randomBytes(16).toString('hex');

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      Buffer.from(salt, 'hex'),
      64,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, key) => {
        if (error) reject(error);
        else resolve(key);
      },
    );
  });
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    private readonly jwt: JwtService,
  ) {}

  async register(input: LoginDto) {
    const id = randomUUID();
    const salt = randomBytes(16).toString('hex');
    const email = input.email.toLowerCase();
    const passwordHash = (await derive(input.password, salt)).toString('hex');
    if (!(await this.users.create({ _id: id, email, salt, passwordHash }))) {
      throw new ConflictException('Unable to register this account');
    }
    return this.issue(id);
  }

  async login(input: LoginDto) {
    const user = await this.users.findByEmail(input.email.toLowerCase());
    const supplied = await derive(input.password, user?.salt ?? fallbackSalt);
    const stored = user
      ? Buffer.from(user.passwordHash, 'hex')
      : Buffer.alloc(64);
    if (
      stored.length !== supplied.length ||
      !timingSafeEqual(stored, supplied) ||
      !user
    ) {
      throw new UnauthorizedException('Invalid credentials');
    }
    return this.issue(user._id);
  }

  private async issue(id: string) {
    return {
      accessToken: await this.jwt.signAsync({ sub: id }),
      tokenType: 'Bearer',
    };
  }
}

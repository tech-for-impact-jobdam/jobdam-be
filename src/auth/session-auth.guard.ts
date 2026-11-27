import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import type { MemberRole } from '../db/enums.js';
import { unauthenticated } from './auth-error.js';
import { readCookie } from './auth-input.js';
import { SessionService } from './session.service.js';

export const sessionCookie = '__Host-jobdam_session';

export type AuthenticatedRequest = Request & {
  user: { memberId: number; role: MemberRole };
};

@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = await this.sessions.current(
      readCookie(req.headers.cookie, sessionCookie),
      req.get('X-Dev-Api-Key'),
    );
    if (!user) throw unauthenticated();
    req.user = user;
    return true;
  }
}

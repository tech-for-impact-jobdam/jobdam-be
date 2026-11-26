import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import { member, sessions } from '../db/schema.js';
import { unauthenticated } from './auth-error.js';
import { digest, token } from './tokens.js';

export type AuthTransaction = Parameters<
  Parameters<Database['transaction']>[0]
>[0];

@Injectable()
export class SessionService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async issue(tx: AuthTransaction, memberId: number) {
    const sessionId = token();
    await tx
      .insert(sessions)
      .values({ tokenHash: digest(sessionId), memberId });
    await tx
      .update(member)
      .set({ lastLoginAt: new Date() })
      .where(eq(member.id, memberId));
    return sessionId;
  }

  async current(sessionId: string | null) {
    if (!sessionId) return null;
    const [account] = await this.db
      .select({ memberId: member.id, role: member.role })
      .from(sessions)
      .innerJoin(member, eq(sessions.memberId, member.id))
      .where(eq(sessions.tokenHash, digest(sessionId)));
    return account ?? null;
  }

  async revoke(sessionId: string | null) {
    if (!sessionId) throw unauthenticated();
    const [result] = await this.db
      .delete(sessions)
      .where(eq(sessions.tokenHash, digest(sessionId)));
    if (!result.affectedRows) throw unauthenticated();
  }
}

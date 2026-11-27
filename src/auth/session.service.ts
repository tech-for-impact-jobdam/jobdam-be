import { Inject, Injectable } from '@nestjs/common';
import { and, eq, notLike } from 'drizzle-orm';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import { member, sessions } from '../db/schema.js';
import { unauthenticated } from './auth-error.js';
import { canUseTestAccounts } from './dev-test-phones.js';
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

  async current(sessionId: string | null, apiKey?: string) {
    if (!sessionId) return null;
    const [account] = await this.db
      .select({ memberId: member.id, role: member.role })
      .from(sessions)
      .innerJoin(member, eq(sessions.memberId, member.id))
      .where(
        and(
          eq(sessions.tokenHash, digest(sessionId)),
          canUseTestAccounts(apiKey)
            ? undefined
            : notLike(member.phone, '000%'),
        ),
      );
    return account ?? null;
  }

  async revoke(sessionId: string | null, apiKey?: string) {
    if (!sessionId || !(await this.current(sessionId, apiKey)))
      throw unauthenticated();
    const [result] = await this.db
      .delete(sessions)
      .where(eq(sessions.tokenHash, digest(sessionId)));
    if (!result.affectedRows) throw unauthenticated();
  }
}

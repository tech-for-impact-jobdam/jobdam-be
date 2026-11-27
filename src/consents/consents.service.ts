import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, lt, or } from 'drizzle-orm';
import { invalid, unauthenticated } from '../auth/auth-error.js';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import { consentEvent, member } from '../db/schema.js';

const purposes = ['TERMS', 'PRIVACY', 'MARKETING', 'PUBLIC_PROFILE'] as const;
const newestFirst = [desc(consentEvent.createdAt), desc(consentEvent.id)];

@Injectable()
export class ConsentsService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async current(memberId: number) {
    const [account] = await this.db
      .select({
        terms: member.termsAgreedAt,
        privacy: member.privacyAgreedAt,
        marketing: member.marketingAgreedAt,
      })
      .from(member)
      .where(eq(member.id, memberId));
    if (!account) throw unauthenticated();
    return {
      consents: {
        terms: account.terms !== null,
        privacy: account.privacy !== null,
        marketing: account.marketing !== null,
      },
    };
  }

  async setMarketing(memberId: number, marketing: boolean) {
    return this.db.transaction(async (tx) => {
      const [account] = await tx
        .select({
          agreedAt: member.marketingAgreedAt,
          joinedAt: member.createdAt,
        })
        .from(member)
        .where(eq(member.id, memberId))
        .for('update');
      if (!account) throw unauthenticated();
      if ((account.agreedAt !== null) === marketing) {
        const [latest] = await tx
          .select({ at: consentEvent.createdAt })
          .from(consentEvent)
          .where(
            and(
              eq(consentEvent.memberId, memberId),
              eq(consentEvent.purpose, 'MARKETING'),
            ),
          )
          .orderBy(...newestFirst)
          .limit(1);
        return {
          consents: { marketing },
          changedAt: latest?.at ?? account.agreedAt ?? account.joinedAt,
        };
      }

      // Match MySQL DATETIME precision so a retry returns the identical timestamp.
      const changedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
      await tx
        .update(member)
        .set({ marketingAgreedAt: marketing ? changedAt : null })
        .where(eq(member.id, memberId));
      await tx.insert(consentEvent).values({
        memberId,
        purpose: 'MARKETING',
        granted: marketing,
        version: 'marketing-v1',
        createdAt: changedAt,
      });
      return { consents: { marketing }, changedAt };
    });
  }

  async events(memberId: number, limit: number, cursorId?: number) {
    const scope = and(
      eq(consentEvent.memberId, memberId),
      inArray(consentEvent.purpose, [...purposes]),
    );
    let before;
    if (cursorId !== undefined) {
      const [anchor] = await this.db
        .select({ at: consentEvent.createdAt })
        .from(consentEvent)
        .where(and(scope, eq(consentEvent.id, cursorId)));
      if (!anchor) invalid('cursor');
      before = or(
        lt(consentEvent.createdAt, anchor.at),
        and(
          eq(consentEvent.createdAt, anchor.at),
          lt(consentEvent.id, cursorId),
        ),
      );
    }
    const rows = await this.db
      .select({
        id: consentEvent.id,
        purpose: consentEvent.purpose,
        granted: consentEvent.granted,
        version: consentEvent.version,
        at: consentEvent.createdAt,
      })
      .from(consentEvent)
      .where(and(scope, before))
      .orderBy(...newestFirst)
      .limit(limit + 1);
    const items = rows
      .slice(0, limit)
      .map(({ purpose, granted, version, at }) => ({
        purpose,
        granted,
        version,
        at,
      }));
    return {
      items,
      nextCursor: rows.length > limit ? String(rows[limit - 1].id) : null,
    };
  }
}

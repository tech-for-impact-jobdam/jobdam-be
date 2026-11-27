import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { AuthError } from '../auth/auth-error.js';
import type { AuthenticatedRequest } from '../auth/session-auth.guard.js';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import {
  businessInquiry,
  businessProfile,
  member,
  seniorProfile,
} from '../db/schema.js';
import { isPublicId, readInquiry, readSearch } from './business-input.js';
import {
  talentDetail,
  talentList,
  type BusinessTransaction,
} from './public-talents.js';

type User = AuthenticatedRequest['user'];
const forbidden = () =>
  new AuthError(403, 'FORBIDDEN', '수요처 계정의 권한을 확인해 주세요.');
const unavailable = () =>
  new AuthError(
    404,
    'TALENT_NOT_AVAILABLE',
    '조회할 수 있는 공개 인재가 없습니다.',
  );
async function account(
  tx: BusinessTransaction,
  user: User,
  approved: boolean,
  lock = false,
) {
  if (user.role !== 'BUSINESS') throw forbidden();
  const query = tx
    .select({
      id: businessProfile.id,
      approvedAt: businessProfile.approvedAt,
      name: member.name,
      phone: member.phone,
      companyName: businessProfile.companyName,
      email: businessProfile.email,
      terms: member.termsAgreedAt,
      privacy: member.privacyAgreedAt,
      marketing: member.marketingAgreedAt,
    })
    .from(businessProfile)
    .innerJoin(member, eq(businessProfile.memberId, member.id))
    .where(eq(member.id, user.memberId));
  const [row] = await (lock ? query.for('update') : query);
  if (!row || row.name === null || (approved && !row.approvedAt))
    throw forbidden();
  return { ...row, name: row.name };
}
const receiptFields = {
  id: businessInquiry.id,
  requestedPublicId: businessInquiry.requestedPublicId,
  createdAt: businessInquiry.createdAt,
  bodyHash: businessInquiry.bodyHash,
};
function receipt(
  row: Pick<
    typeof businessInquiry.$inferSelect,
    'id' | 'requestedPublicId' | 'createdAt'
  >,
) {
  return {
    id: String(row.id),
    inquiryType: row.requestedPublicId ? 'TARGETED' : 'GENERAL',
    publicId: row.requestedPublicId,
    status: 'RECEIVED',
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class BusinessService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}
  me(user: User) {
    return this.db.transaction(async (tx) => {
      const a = await account(tx, user, false);
      return {
        name: a.name,
        phone: a.phone,
        companyName: a.companyName,
        email: a.email,
        consents: {
          terms: !!a.terms,
          privacy: !!a.privacy,
          marketing: !!a.marketing,
        },
      };
    });
  }
  list(user: User, query: Record<string, unknown>) {
    return this.db.transaction(
      async (tx) => {
        await account(tx, user, true);
        return talentList(tx, readSearch(query));
      },
      { isolationLevel: 'repeatable read' },
    );
  }
  detail(user: User, publicId: string) {
    return this.db.transaction(
      async (tx) => {
        await account(tx, user, true);
        if (!isPublicId(publicId)) throw unavailable();
        const result = await talentDetail(tx, publicId);
        if (!result) throw unavailable();
        return result;
      },
      { isolationLevel: 'repeatable read' },
    );
  }
  create(user: User, body: unknown, key?: string) {
    return this.db.transaction(async (tx) => {
      // 같은 수요처의 접수·재시도는 계정 행에서 직렬화한다.
      const a = await account(tx, user, true, true);
      const input = readInquiry(body, key);
      const [previous] = await tx
        .select(receiptFields)
        .from(businessInquiry)
        .where(
          and(
            eq(businessInquiry.businessProfileId, a.id),
            eq(businessInquiry.requestKeyHash, input.requestKeyHash),
          ),
        );
      if (previous) {
        if (previous.bodyHash !== input.bodyHash)
          throw new AuthError(
            409,
            'IDEMPOTENCY_KEY_CONFLICT',
            '같은 요청 키로 다른 본문이 접수되었습니다.',
          );
        return receipt(previous);
      }
      let target: { id: number; organizationId: number | null } | undefined;
      if (input.publicId !== null) {
        if (!isPublicId(input.publicId)) throw unavailable();
        [target] = await tx
          .select({
            id: seniorProfile.id,
            organizationId: seniorProfile.organizationId,
          })
          .from(seniorProfile)
          .where(
            and(
              eq(seniorProfile.publicId, input.publicId),
              eq(seniorProfile.isPublic, true),
            ),
          )
          .for('share');
        if (!target) throw unavailable();
        if (target.organizationId === null)
          throw new AuthError(
            409,
            'NO_RECEIVING_ORG',
            '이 인재의 문의를 받을 소속 기관이 없습니다.',
          );
      }
      const [created] = await tx
        .insert(businessInquiry)
        .values({
          businessProfileId: a.id,
          seniorProfileId: target?.id ?? null,
          organizationId: target?.organizationId ?? null,
          contactName: a.name,
          contactPhone: a.phone,
          contactEmail: a.email,
          supportRequested: input.supportRequested,
          content: input.content,
          requestedPublicId: input.publicId,
          requestKeyHash: input.requestKeyHash,
          bodyHash: input.bodyHash,
          status: 'RECEIVED',
        })
        .$returningId();
      const [row] = await tx
        .select(receiptFields)
        .from(businessInquiry)
        .where(eq(businessInquiry.id, created.id));
      return receipt(row);
    });
  }
}

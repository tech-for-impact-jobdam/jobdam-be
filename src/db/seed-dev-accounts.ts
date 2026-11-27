import { eq } from 'drizzle-orm';
import { createAccount } from '../auth/create-account.js';
import { devLoginPhone } from '../auth/dev-test-phones.js';
import { lockOtpScope } from '../auth/otp.service.js';
import type { Database } from './database.tokens.js';
import { MEMBER_ROLES } from './enums.js';
import { member } from './schema.js';

export async function seedDevAccounts(db: Database) {
  return db.transaction(
    async (tx) => {
      await lockOtpScope(tx, 'dev-test-account-seed');
      let created = 0;
      for (const role of MEMBER_ROLES) {
        for (let slot = 0; slot < 10; slot++) {
          const phone = devLoginPhone(role, slot);
          const [existing] = await tx
            .select({ role: member.role })
            .from(member)
            .where(eq(member.phone, phone));
          if (existing) {
            if (existing.role !== role)
              throw new Error(`Dev seed role mismatch for ${phone}`);
            continue;
          }
          await createAccount(
            tx,
            role,
            phone,
            {
              name: `Dev ${role} ${slot}`,
              affiliation:
                role === 'ORG_STAFF'
                  ? `Dev 테스트 시니어클럽 ${slot}`
                  : `Dev 테스트 수요처 ${slot}`,
              email: null,
              marketing: false,
            },
            new Date(),
          );
          created++;
        }
      }
      return created;
    },
    { isolationLevel: 'read committed' },
  );
}

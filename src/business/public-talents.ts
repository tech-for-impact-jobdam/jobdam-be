import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import { digest } from '../auth/tokens.js';
import type { Database } from '../db/database.tokens.js';
import {
  seniorProfile,
  seniorProfileAnswer,
  seniorRegion,
  region,
  seniorExperience,
  profileItem,
} from '../db/schema.js';
import type { readSearch } from './business-input.js';

export type BusinessTransaction = Parameters<
  Parameters<Database['transaction']>[0]
>[0];
const profileFields = {
  id: seniorProfile.id,
  publicId: seniorProfile.publicId,
  regionAny: seniorProfile.regionAny,
  name: seniorProfile.name,
  phone: seniorProfile.phone,
  address: seniorProfile.address,
  addressDetail: seniorProfile.addressDetail,
  emergencyPhone: seniorProfile.emergencyContactPhone,
};
type PublicSource = Pick<
  typeof seniorProfile.$inferSelect,
  | 'id'
  | 'publicId'
  | 'regionAny'
  | 'name'
  | 'phone'
  | 'address'
  | 'addressDetail'
> & { emergencyPhone: string | null };
type Talent = {
  publicId: string;
  careerSummary: string;
  skills: string[];
  wishes: { tasks: string[]; regions: string[]; timeSlots: string[] };
};
const unique = (values: string[]) => [...new Set(values)];
function safeLabel(raw: string, profile: PublicSource) {
  const label = raw.trim();
  const compact = (value: string) =>
    value
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s().-]/g, '');
  const normalized = compact(label);
  if (
    !normalized ||
    /www\./i.test(label) ||
    /[@＠]|https?:|\d{7}/i.test(normalized)
  )
    return false;
  return ![
    profile.name,
    profile.phone,
    profile.emergencyPhone,
    profile.address,
    profile.addressDetail,
  ].some((v) => v && compact(v) && normalized.includes(compact(v)));
}

// 동일한 공개 필드로 목록·상세·검색을 구성한다. 인터뷰, 증빙, 경력 설명 원문은 읽지 않는다.
async function project(
  tx: BusinessTransaction,
  profiles: PublicSource[],
): Promise<Talent[]> {
  if (!profiles.length) return [];
  const ids = profiles.map((p) => p.id);
  const experiences = await tx
    .select({
      id: seniorExperience.seniorProfileId,
      title: seniorExperience.title,
      skills: seniorExperience.skills,
    })
    .from(seniorExperience)
    .where(inArray(seniorExperience.seniorProfileId, ids))
    .orderBy(seniorExperience.id);
  const answers = await tx
    .select({
      id: seniorProfileAnswer.seniorProfileId,
      group: profileItem.questionCode,
      label: profileItem.label,
    })
    .from(seniorProfileAnswer)
    .innerJoin(
      profileItem,
      eq(profileItem.id, seniorProfileAnswer.profileItemId),
    )
    .where(
      and(
        inArray(seniorProfileAnswer.seniorProfileId, ids),
        eq(seniorProfileAnswer.level, 1),
        inArray(profileItem.questionCode, ['PREFERRED_TASKS', 'WORK_SLOTS']),
      ),
    )
    .orderBy(profileItem.sortOrder, profileItem.id);
  const regions = await tx
    .select({
      id: seniorRegion.seniorProfileId,
      sido: region.sido,
      sigungu: region.sigungu,
    })
    .from(seniorRegion)
    .innerJoin(region, eq(region.id, seniorRegion.regionId))
    .where(inArray(seniorRegion.seniorProfileId, ids))
    .orderBy(region.sido, region.sigungu);
  return profiles.map((p) => {
    const experience = experiences.filter((e) => e.id === p.id);
    const selected = answers.filter((a) => a.id === p.id);
    const allowed = (s: string) => safeLabel(s, p);
    return {
      publicId: p.publicId,
      careerSummary: unique(
        experience.map((e) => e.title.trim()).filter(allowed),
      ).join(', '),
      skills: unique(
        experience
          .flatMap((e) =>
            (e.skills ?? '').split(/[,;·\n]/).map((s) => s.trim()),
          )
          .filter(allowed),
      ),
      wishes: {
        tasks: selected
          .filter((a) => a.group === 'PREFERRED_TASKS')
          .map((a) => a.label),
        timeSlots: selected
          .filter((a) => a.group === 'WORK_SLOTS')
          .map((a) => a.label),
        regions: p.regionAny
          ? ['지역 무관']
          : unique(
              regions
                .filter((r) => r.id === p.id)
                .map((r) => [r.sido, r.sigungu].filter(Boolean).join(' ')),
            ),
      },
    };
  });
}
export async function talentDetail(tx: BusinessTransaction, publicId: string) {
  const rows = await tx
    .select(profileFields)
    .from(seniorProfile)
    .where(
      and(
        eq(seniorProfile.publicId, publicId),
        eq(seniorProfile.isPublic, true),
      ),
    );
  return (await project(tx, rows))[0];
}
export async function talentList(
  tx: BusinessTransaction,
  search: ReturnType<typeof readSearch>,
) {
  let after = search.after;
  const items: Talent[] = [];
  const batchSize = search.q ? 100 : search.limit + 1;
  while (items.length <= search.limit) {
    const rows = await tx
      .select(profileFields)
      .from(seniorProfile)
      .where(
        and(
          eq(seniorProfile.isPublic, true),
          after ? gt(seniorProfile.publicId, after) : undefined,
        ),
      )
      .orderBy(asc(seniorProfile.publicId))
      .limit(batchSize);
    for (const item of await project(tx, rows)) {
      const values = [
        item.careerSummary,
        ...item.skills,
        ...item.wishes.tasks,
        ...item.wishes.regions,
        ...item.wishes.timeSlots,
      ];
      if (!search.q || values.some((v) => v.toLowerCase().includes(search.q)))
        items.push(item);
      if (items.length > search.limit) break;
    }
    if (rows.length < batchSize) break;
    after = rows[rows.length - 1].publicId;
  }
  const more = items.length > search.limit;
  if (more) items.pop();
  return {
    items,
    nextCursor: more
      ? items[items.length - 1].publicId + '.' + digest(search.q)
      : null,
  };
}

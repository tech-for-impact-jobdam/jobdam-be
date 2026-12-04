import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, lt, sql } from 'drizzle-orm';
import { AuthError } from '../auth/auth-error.js';
import type { AuthenticatedRequest } from '../auth/session-auth.guard.js';
import { DRIZZLE, type Database } from '../db/database.tokens.js';
import {
  seniorProfile as senior,
  seniorExperience as exp,
  seniorProfileAnswer as answer,
  member,
  orgStaff,
  organization,
  seniorRegion,
  jobInterest,
} from '../db/schema.js';
import { encodeCursor } from '../org-jobs/org-jobs.input.js';
import {
  type filters,
  type sections,
  type selection,
} from './org-seniors.input.js';
const notFound = () =>
  new AuthError(404, 'NOT_FOUND', '시니어를 찾을 수 없습니다.');
// 복수 선택 보기는 question_code 단위로 묶는다. 지역·경력은 전용 테이블에 저장된다.
const complete = sql`not exists (
  select 1 from profile_field f where f.is_required = 1 and (
    case f.code
      when 'WORK_REGION' then not (senior_profile.region_any or exists (
        select 1 from senior_region r where r.senior_profile_id = senior_profile.id))
      when 'COMPETENCY' then not exists (
        select 1 from senior_experience e where e.senior_profile_id = senior_profile.id)
      else exists (select 1 from profile_item i where i.profile_field_id = f.id and not exists (
        select 1 from profile_item opt join senior_profile_answer a on a.profile_item_id = opt.id
        where opt.profile_field_id = f.id and opt.question_code = i.question_code and a.senior_profile_id = senior_profile.id))
    end))`;
const profileState = sql<
  'COMPLETE' | 'INCOMPLETE'
>`case when ${complete} then 'COMPLETE' else 'INCOMPLETE' end`;
// 기관에서 연결한 참여 유형은 프로필 작성 완성도와 별개의 행정 데이터다.
// 미완성 프로필도 기관 목록·상세에서 연결 결과를 확인할 수 있어야 한다.
const visibleType = senior.participationType;
const admin = {
  applicationStatus: senior.applicationStatus,
  eligibilityStatus: senior.eligibilityStatus,
};
const scope = (org: number, id: number) =>
  and(eq(senior.organizationId, org), eq(senior.id, id));
@Injectable()
export class OrgSeniorsService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}
  async staff(user: AuthenticatedRequest['user']) {
    const denied = () =>
      new AuthError(403, 'FORBIDDEN', '기관 담당자 권한이 필요합니다.');
    if (user.role !== 'ORG_STAFF') throw denied();
    const [row] = await this.db
      .select({
        org: organization.id,
        organizationName: organization.name,
        name: member.name,
        terms: member.termsAgreedAt,
        privacy: member.privacyAgreedAt,
        marketing: member.marketingAgreedAt,
      })
      .from(orgStaff)
      .innerJoin(organization, eq(organization.id, orgStaff.organizationId))
      .innerJoin(member, eq(member.id, orgStaff.memberId))
      .where(eq(orgStaff.memberId, user.memberId));
    if (!row) throw denied();
    return row;
  }
  async list(org: number, f: ReturnType<typeof filters>) {
    const rows = await this.db
      .select({
        id: senior.id,
        name: senior.name,
        applicationStatus: senior.applicationStatus,
        assignmentStatus: senior.assignmentStatus,
        profileState,
        participationType: visibleType,
        experienceSummary: sql<string>`coalesce((select group_concat(e.title order by e.id separator ', ') from senior_experience e where e.senior_profile_id=senior_profile.id and e.experience_type='CAREER'),'')`,
      })
      .from(senior)
      .where(
        and(
          eq(senior.organizationId, org),
          f.q
            ? sql`(locate(${f.q},${senior.name})>0 or exists(select 1 from senior_experience e where e.senior_profile_id=senior_profile.id and e.experience_type='CAREER' and (locate(${f.q},e.title)>0 or locate(${f.q},e.description)>0 or locate(${f.q},e.skills)>0)))`
            : undefined,
          f.before ? lt(senior.id, f.before) : undefined,
          f.applicationStatus &&
            eq(senior.applicationStatus, f.applicationStatus),
          f.assignmentStatus && eq(senior.assignmentStatus, f.assignmentStatus),
          f.profileState && eq(profileState, f.profileState),
          f.participationType && eq(visibleType, f.participationType),
        ),
      )
      .orderBy(desc(senior.id))
      .limit(f.limit + 1);
    return {
      items: rows
        .slice(0, f.limit)
        .map(({ id, ...row }) => ({ seniorId: String(id), ...row })),
      nextCursor:
        rows.length > f.limit ? encodeCursor(rows[f.limit - 1].id) : null,
    };
  }
  async detail(org: number, id: number, section: (typeof sections)[number]) {
    return this.db.transaction(
      async (tx) => {
        const [row] = await tx
          .select({
            name: senior.name,
            participationType: visibleType,
            programType: senior.programType,
            seniorSelection: senior.seniorSelection,
            ...admin,
            regionAny: senior.regionAny,
            preferredTaskNote: senior.preferredTaskNote,
          })
          .from(senior)
          .where(scope(org, id));
        if (!row) throw notFound();
        const {
          name,
          participationType,
          programType,
          seniorSelection,
          applicationStatus,
          eligibilityStatus,
          regionAny,
          preferredTaskNote,
        } = row;
        const seniorId = String(id);
        if (section === 'ADMIN')
          return {
            seniorId,
            name,
            section,
            participationType,
            programType,
            seniorSelection,
            applicationStatus,
            eligibilityStatus,
          };
        if (section === 'CONDITIONS') {
          const answers = await tx
            .select({
              profileItemId: sql<string>`cast(${answer.profileItemId} as char)`,
              level: answer.level,
              textValue: answer.textValue,
              source: answer.source,
            })
            .from(answer)
            .where(eq(answer.seniorProfileId, id))
            .orderBy(asc(answer.profileItemId));
          return { seniorId, section, answers };
        }
        if (section === 'EVIDENCE') {
          const rows = await tx
            .select({
              experienceId: sql<string>`cast(${exp.id} as char)`,
              experienceType: exp.experienceType,
              title: exp.title,
              source: exp.source,
              fileUrl: exp.fileUrl,
            })
            .from(exp)
            .where(eq(exp.seniorProfileId, id))
            .orderBy(asc(exp.id));
          const responses = await tx
            .select({
              profileItemId: sql<string>`cast(${answer.profileItemId} as char)`,
              source: answer.source,
            })
            .from(answer)
            .where(eq(answer.seniorProfileId, id))
            .orderBy(asc(answer.profileItemId));
          return {
            documents: rows
              .filter((e) => e.fileUrl)
              .map(({ experienceId, experienceType, title, source }) => ({
                experienceId,
                experienceType,
                title,
                source,
              })),
            sources: [
              ...rows.map(({ experienceId, source }) => ({
                experienceId,
                source,
              })),
              ...responses,
            ],
          };
        }
        const experiences = await tx
          .select({
            experienceType: exp.experienceType,
            title: exp.title,
            description: exp.description,
            skills: sql<string>`coalesce(${exp.skills},'')`,
          })
          .from(exp)
          .where(eq(exp.seniorProfileId, id))
          .orderBy(asc(exp.id));
        const regions = await tx
          .select({ id: seniorRegion.regionId })
          .from(seniorRegion)
          .where(eq(seniorRegion.seniorProfileId, id))
          .orderBy(asc(seniorRegion.regionId));
        const interests = await tx
          .select({ id: jobInterest.jobId })
          .from(jobInterest)
          .where(eq(jobInterest.seniorProfileId, id))
          .orderBy(asc(jobInterest.jobId));
        return {
          seniorId,
          name,
          section,
          participationType,
          experiences,
          regionAny,
          regionIds: regions.map((r) => String(r.id)),
          preferredTaskNote,
          interestedJobIds: interests.map((r) => String(r.id)),
        };
      },
      { isolationLevel: 'repeatable read' },
    );
  }
  async patch(org: number, id: number, changes: ReturnType<typeof selection>) {
    return this.db.transaction(async (tx) => {
      const condition = scope(org, id);
      const [row] = await tx
        .select({ id: senior.id })
        .from(senior)
        .where(condition)
        .for('update');
      if (!row) throw notFound();
      await tx.update(senior).set(changes).where(condition);
      const [saved] = await tx.select(admin).from(senior).where(condition);
      return { seniorId: String(id), ...saved };
    });
  }

  async connect(org: number) {
    return this.db.transaction(async (tx) => {
      const profiles = await tx
        .select({ id: senior.id })
        .from(senior)
        .where(eq(senior.organizationId, org))
        .orderBy(asc(senior.id))
        .for('update');
      const participationTypes = shuffledParticipationTypes(profiles.length);
      const participationTypeCounts = emptyParticipationTypeCounts();
      const programTypeCounts = emptyProgramTypeCounts();
      const scores: number[] = [];

      for (const [index, profile] of profiles.entries()) {
        const participationType = participationTypes[index];
        const programType = PARTICIPATION_TO_PROGRAM[participationType];
        const seniorSelection = randomSelectionScore();
        scores.push(seniorSelection);
        participationTypeCounts[participationType]++;
        programTypeCounts[programType]++;
        await tx
          .update(senior)
          .set({ participationType, programType, seniorSelection })
          .where(eq(senior.id, profile.id));
      }

      return {
        connected: true,
        updatedCount: profiles.length,
        participationTypeCounts,
        programTypeCounts,
        scoreSummary: scores.length
          ? {
              min: Math.min(...scores),
              max: Math.max(...scores),
              average:
                Math.round(
                  (scores.reduce((sum, score) => sum + score, 0) /
                    scores.length) *
                    10,
                ) / 10,
            }
          : null,
      };
    });
  }
}

const PARTICIPATION_TYPE_POOL = [
  'TYPE_1',
  'TYPE_2',
  'TYPE_3',
  'TYPE_3',
] as const;
const PARTICIPATION_TO_PROGRAM = {
  TYPE_1: 'PUBLIC_SERVICE',
  TYPE_2: 'COMPETENCY',
  TYPE_3: 'COMMUNITY',
} as const;
const SCORE_POOL = [
  100, 100, 100, 98, 98, 98, 95, 95, 95, 95, 92, 92, 90, 90, 88, 85, 80, 75, 70,
] as const;

type AssignedParticipationType = (typeof PARTICIPATION_TYPE_POOL)[number];
type AssignedProgramType =
  (typeof PARTICIPATION_TO_PROGRAM)[AssignedParticipationType];

function shuffled<T>(values: readonly T[]): T[] {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const swap = Math.floor(Math.random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

function shuffledParticipationTypes(
  count: number,
): AssignedParticipationType[] {
  return shuffled(
    Array.from(
      { length: count },
      (_, index) =>
        PARTICIPATION_TYPE_POOL[index % PARTICIPATION_TYPE_POOL.length],
    ),
  );
}

function randomSelectionScore() {
  return SCORE_POOL[Math.floor(Math.random() * SCORE_POOL.length)];
}

function emptyParticipationTypeCounts(): Record<
  AssignedParticipationType,
  number
> {
  return { TYPE_1: 0, TYPE_2: 0, TYPE_3: 0 };
}

function emptyProgramTypeCounts(): Record<AssignedProgramType, number> {
  return { PUBLIC_SERVICE: 0, COMPETENCY: 0, COMMUNITY: 0 };
}

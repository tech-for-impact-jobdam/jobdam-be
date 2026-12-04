import { and, eq, inArray, sql } from 'drizzle-orm';
import { devLoginPhone } from '../auth/dev-test-phones.js';
import { lockOtpScope } from '../auth/otp.service.js';
import type { Database } from './database.tokens.js';
import type { EducationLevel, HouseholdType } from './enums.js';
import {
  job,
  jobRequirementItem,
  member,
  orgStaff,
  profileItem,
  region,
  seniorExperience,
  seniorProfile,
  seniorProfileAnswer,
  seniorRegion,
} from './schema.js';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

// 시연용 데이터: dev 기관 0번에 유형 미입력 시니어 30명과 3유형 일자리 5개.
// 전화번호는 00093 대역을 쓰고, 첫 번호가 있으면 이미 적용된 것으로 보고 건너뛴다.
const demoPhone = (index: number) =>
  `000930000${String(index).padStart(2, '0')}`;

const gus = ['중구', '동구', '서구', '유성구', '대덕구'] as const;

const names = [
  '김순자',
  '이영수',
  '박정희',
  '최말순',
  '정옥자',
  '강명숙',
  '조영호',
  '윤복순',
  '장성호',
  '임춘자',
  '한경자',
  '오상철',
  '서금순',
  '신동수',
  '권영자',
  '황점순',
  '안병철',
  '송순이',
  '류정자',
  '전광수',
  '홍미자',
  '고재석',
  '문영희',
  '양덕순',
  '손기철',
  '배숙자',
  '백남수',
  '허옥순',
  '남궁철',
  '노정순',
];

const careers = [
  '학교 급식실 조리',
  '아파트 경비',
  '어린이집 보조교사',
  '식당 운영',
  '도서관 자원봉사',
  '택배 분류',
  '요양보호',
  '문구점 운영',
  '공장 생산직',
  '동네 반장',
  '버스 운전',
  '봉제 공장',
  '마트 계산원',
  '경로당 총무',
  '주민센터 행정 보조',
];

const educations: EducationLevel[] = [
  'ELEMENTARY',
  'MIDDLE',
  'HIGH',
  'HIGH',
  'COLLEGE',
  'UNIVERSITY',
];
const households: HouseholdType[] = [
  'ALONE',
  'COUPLE',
  'ALONE',
  'WITH_EARNING_FAMILY',
  'COUPLE',
];

const jobs = [
  {
    title: '[시연] 초등학교 급식 도우미',
    jobCategory: '급식·조리지원',
    jobType: 'TYPE_1',
    programType: 'PUBLIC_SERVICE',
    gu: '중구',
    workDays: ['MON', 'WED', 'FRI'],
    timeSlot: 'MORNING',
    capacity: 6,
    description: '배식 보조, 식판 정리, 식당 청결 유지',
    requirements: { WORK_DAY_MON: 1, POSTURE_STANDING: 1, HAND_GENERAL: 1 },
  },
  {
    title: '[시연] 공원 환경 지킴이',
    jobCategory: '환경정비',
    jobType: 'TYPE_1',
    programType: 'PUBLIC_SERVICE',
    gu: '유성구',
    workDays: ['TUE', 'THU'],
    timeSlot: 'MORNING',
    capacity: 8,
    description: '공원 쓰레기 줍기, 화단 정리, 시설 이상 신고',
    requirements: { WALK_DURATION: 2, WALK_STAIRS: 1 },
  },
  {
    title: '[시연] 복지관 안내·접수',
    jobCategory: '안내·상담',
    jobType: 'TYPE_2',
    programType: 'COMPETENCY',
    gu: '서구',
    workDays: ['MON', 'TUE', 'WED', 'THU'],
    timeSlot: 'AFTERNOON',
    capacity: 4,
    description: '방문객 안내, 프로그램 접수, 전화 응대',
    requirements: { COMM_SERVICE_EXPERIENCE: 1, VISION_CHECK: 1 },
  },
  {
    title: '[시연] 어린이집 보육 보조',
    jobCategory: '돌봄·복지지원',
    jobType: 'TYPE_2',
    programType: 'COMPETENCY',
    gu: '동구',
    workDays: ['MON', 'WED', 'FRI'],
    timeSlot: 'MORNING',
    capacity: 5,
    description: '놀이 지도 보조, 낮잠 준비, 교구 정리',
    requirements: { PREF_TASK_CARE: 1, HAND_FINE: 1 },
  },
  {
    title: '[시연] 마을 반찬가게 운영',
    jobCategory: '제조·판매',
    jobType: 'TYPE_3',
    programType: 'COMMUNITY',
    gu: '대덕구',
    workDays: ['TUE', 'WED', 'THU', 'FRI'],
    timeSlot: 'AFTERNOON',
    capacity: 6,
    description: '반찬 조리, 포장, 매장 판매',
    requirements: { CARRY_WEIGHT: 1, PREF_TASK_MEAL: 1 },
  },
] as const;

const itemCodes = [
  'WORK_DAY_MON',
  'WORK_DAY_TUE',
  'WORK_DAY_WED',
  'WORK_DAY_THU',
  'WORK_DAY_FRI',
  'WORK_SLOT_MORNING',
  'WORK_SLOT_AFTERNOON',
  'WORK_DAYS_PER_WEEK',
  'WORK_HOURS_PER_WEEK',
  'COMMUTE_MAX_TIME',
  'COMMUTE_WALK',
  'COMMUTE_CONSTRAINT',
  'WALK_DURATION',
  'WALK_STAIRS',
  'WALK_SLOPE',
  'POSTURE_STANDING',
  'POSTURE_STANDING_DURATION',
  'POSTURE_SITTING',
  'POSTURE_SITTING_DURATION',
  'POSTURE_BENDING',
  'POSTURE_BENDING_DURATION',
  'CARRY_WEIGHT',
  'CARRY_REPEAT',
  'HAND_GENERAL',
  'HAND_FINE',
  'HAND_REPEAT',
  'VISION_CHECK',
  'COMM_SERVICE_EXPERIENCE',
  'COLLAB_EXPERIENCE',
  'RECORD_UNDERSTAND',
  'OFFICE_SKILL_LEVEL',
  'TOOL_SMARTPHONE',
  'ENV_HARD_OUTDOOR',
  'PREF_TASK_CARE',
  'PREF_TASK_GUIDE',
  'PREF_TASK_MEAL',
  'PREF_TASK_CLEANING',
  'AVOID_LONG_TRAVEL',
] as const;

/** 시니어마다 응답이 다르게 보이도록 번호로 단계를 정한다. 값은 각 항목의 허용 단계 안이다. */
function answerLevel(code: (typeof itemCodes)[number], i: number) {
  switch (code) {
    case 'WORK_DAY_MON':
    case 'WORK_DAY_TUE':
    case 'WORK_DAY_WED':
    case 'WORK_DAY_THU':
    case 'WORK_DAY_FRI':
    case 'WORK_SLOT_MORNING':
    case 'WORK_SLOT_AFTERNOON':
      return 1; // 시연용 후보가 모든 모집 일정과 호환되도록 구성한다.
    case 'WORK_DAYS_PER_WEEK':
    case 'WORK_HOURS_PER_WEEK':
    case 'COMMUTE_MAX_TIME':
    case 'WALK_DURATION':
    case 'POSTURE_STANDING_DURATION':
    case 'POSTURE_SITTING_DURATION':
    case 'POSTURE_BENDING_DURATION':
    case 'CARRY_WEIGHT':
      return 1 + (i % 3); // SINGLE_CHOICE: 1~3
    case 'COMMUTE_WALK':
      return 1; // 모든 시연 인원에게 최소 하나의 통근 수단을 제공한다.
    case 'COMMUTE_CONSTRAINT':
      return 0; // 시연 데이터에서는 통근 제한 없음
    case 'HAND_GENERAL':
    case 'HAND_FINE':
    case 'HAND_REPEAT':
    case 'VISION_CHECK':
    case 'OFFICE_SKILL_LEVEL':
      return (i + code.length) % 3; // SCALE_3: 0~2
    case 'PREF_TASK_CARE':
      return i % 3 === 0 ? 1 : 0;
    case 'PREF_TASK_GUIDE':
      return i % 3 === 1 ? 1 : 0;
    case 'PREF_TASK_MEAL':
      return i % 3 === 2 ? 1 : 0;
    case 'PREF_TASK_CLEANING':
      return i % 4 === 0 ? 1 : 0;
    default:
      // 요일·예/아니오 항목: 대체로 가능, 일부만 불가
      return (i + code.length) % 4 === 0 ? 0 : 1;
  }
}

export function seedDevDemo(db: Database) {
  return db.transaction(
    async (tx) => {
      await lockOtpScope(tx, 'dev-demo-seed');
      const [applied] = await tx
        .select({ id: seniorProfile.id })
        .from(seniorProfile)
        .where(eq(seniorProfile.phone, demoPhone(0)));
      if (applied) {
        await backfillExistingProfiles(tx);
        return;
      }

      const [staff] = await tx
        .select({ org: orgStaff.organizationId })
        .from(orgStaff)
        .innerJoin(member, eq(member.id, orgStaff.memberId))
        .where(eq(member.phone, devLoginPhone('ORG_STAFF', 0)));
      if (!staff) throw new Error('Missing dev ORG_STAFF 0 for demo seed');

      const regions = await tx
        .select({ id: region.id, gu: region.sigungu })
        .from(region)
        .where(
          and(
            eq(region.sido, '대전광역시'),
            eq(region.dong, ''),
            inArray(region.sigungu, [...gus]),
          ),
        );
      const regionId = new Map(regions.map((r) => [r.gu, r.id]));
      const items = await tx
        .select({ id: profileItem.id, code: profileItem.code })
        .from(profileItem)
        .where(inArray(profileItem.code, [...itemCodes]));
      const itemId = new Map(items.map((r) => [r.code, r.id]));
      if (regionId.size !== gus.length || itemId.size !== itemCodes.length)
        throw new Error('Missing reference data for demo seed');

      for (const spec of jobs) {
        const { requirements, gu, ...fields } = spec;
        const [row] = await tx
          .insert(job)
          .values({
            ...fields,
            workDays: [...fields.workDays],
            organizationId: staff.org,
            regionId: regionId.get(gu)!,
            address: `대전광역시 ${gu}`,
            monthlyHours: 30,
            payAmount: 290000,
          })
          .$returningId();
        await tx.insert(jobRequirementItem).values(
          Object.entries(requirements).map(([code, level]) => ({
            jobId: row.id,
            profileItemId: itemId.get(code)!,
            requirementLevel: 'REQUIRED' as const,
            requiredLevel: level,
          })),
        );
      }

      for (const [i, name] of names.entries()) {
        const gu = gus[i % gus.length];
        const [profile] = await tx
          .insert(seniorProfile)
          .values({
            name,
            phone: demoPhone(i),
            organizationId: staff.org,
            birthDate: `${1945 + (i % 15)}-${String((i % 12) + 1).padStart(2, '0')}-15`,
            address: `대전광역시 ${gu}`,
            educationLevel: educations[i % educations.length],
            householdType: households[i % households.length],
            // 시연용 프로필은 필수 정보가 모두 채워져 있으므로 바로 매칭 대상이 된다.
            applicationStatus: 'SELECTED',
            // 시연 조건: 참여유형·사업유형은 입력하지 않는다.
            participationType: null,
            programType: null,
          })
          .$returningId();
        // 희망지역: 사는 구 + 3명 중 1명은 옆 구까지
        const wanted = [
          gu,
          ...(i % 3 === 0 ? [gus[(i + 1) % gus.length]] : []),
        ];
        await tx.insert(seniorRegion).values(
          wanted.map((g) => ({
            seniorProfileId: profile.id,
            regionId: regionId.get(g)!,
          })),
        );
        await tx.insert(seniorExperience).values({
          seniorProfileId: profile.id,
          title: careers[i % careers.length],
          experienceType: 'CAREER',
          source: 'ORG',
        });
        await tx.insert(seniorProfileAnswer).values(
          itemCodes.map((code) => ({
            seniorProfileId: profile.id,
            profileItemId: itemId.get(code)!,
            level: answerLevel(code, i),
            source: 'ORG' as const,
          })),
        );
      }
    },
    { isolationLevel: 'read committed' },
  );
}

async function backfillExistingProfiles(tx: Tx) {
  const phones = Array.from({ length: 30 }, (_, index) => demoPhone(index));
  const profiles = await tx
    .select({ id: seniorProfile.id, phone: seniorProfile.phone })
    .from(seniorProfile)
    .where(inArray(seniorProfile.phone, phones));
  const items = await tx
    .select({ id: profileItem.id, code: profileItem.code })
    .from(profileItem)
    .where(inArray(profileItem.code, [...itemCodes]));
  const itemId = new Map(items.map((item) => [item.code, item.id]));

  for (const profile of profiles) {
    const index = Number(profile.phone.slice(-2));
    await tx
      .update(seniorProfile)
      .set({ applicationStatus: 'SELECTED' })
      .where(eq(seniorProfile.id, profile.id));
    await tx
      .insert(seniorProfileAnswer)
      .values(
        itemCodes.map((code) => ({
          seniorProfileId: profile.id,
          profileItemId: itemId.get(code)!,
          level: answerLevel(code, index),
          source: 'ORG' as const,
        })),
      )
      .onDuplicateKeyUpdate({ set: { id: sql`${seniorProfileAnswer.id}` } });
  }
}

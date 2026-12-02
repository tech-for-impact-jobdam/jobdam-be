// JOB담 MVP DB 스키마 (MySQL 8.0, InnoDB, utf8mb4 / utf8mb4_unicode_ci)
// 규칙: snake_case · 단수 테이블명 · BIGINT AUTO_INCREMENT PK · 상태값 VARCHAR
//       hard delete · 모든 테이블 created_at/updated_at
//
// Drizzle cannot express table/column COMMENTs, so they are kept as TS comments.
// Change the schema only through migration files: `pnpm db:generate` → review →
// `pnpm db:migrate`. Never use `drizzle-kit push`.
import { sql, type SQL } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  datetime,
  decimal,
  foreignKey,
  index,
  int,
  json,
  mysqlTable,
  smallint,
  text,
  time,
  tinyint,
  unique,
  varchar,
} from 'drizzle-orm/mysql-core';
import {
  APPLICATION_STATUSES,
  ASSIGNMENT_REJECT_REASONS,
  ASSIGNMENT_STATUSES,
  BUSINESS_INQUIRY_STATUSES,
  COMMUTE_ROUTE_MODES,
  COMMUTE_STATUSES,
  ELIGIBILITY_STATUSES,
  EXPERIENCE_TYPES,
  INTERVIEW_EXTRACT_STATUSES,
  INTERVIEW_INPUT_MODES,
  JOB_ASSIGNMENT_STATUSES,
  JOB_STATUSES,
  JOB_TIME_SLOTS,
  MATCHING_FEASIBILITIES,
  MATCHING_OPERATIONS,
  MATCHING_RESULT_OUTCOMES,
  MATCHING_RUN_STATUSES,
  MEMBER_ROLES,
  PROFILE_ITEM_COMPARE_RULES,
  PROFILE_ITEM_RESPONSE_TYPES,
  PARTICIPATION_TYPES,
  type ParticipationType,
  PROGRAM_TYPES,
  RECRUITMENT_STATUSES,
  REQUIREMENT_LEVELS,
  type AnswerSource,
  type ApplicationStatus,
  type AssignmentRejectReason,
  type AssignmentStatus,
  type BusinessInquiryStatus,
  type CommuteRouteMode,
  type CommuteStatus,
  type EducationLevel,
  type EligibilityStatus,
  type ExperiencePeriodRange,
  type ExperienceSource,
  type ExperienceType,
  type HouseholdType,
  type InterviewExtractStatus,
  type InterviewInputMode,
  type JobAssignmentStatus,
  type JobStatus,
  type JobTimeSlot,
  type MatchingRunStatus,
  type MatchingFeasibility,
  type MatchingOperation,
  type MatchingResultOutcome,
  type MemberRole,
  type PayType,
  type PhoneAuthType,
  type ProfileItemCompareRule,
  type ProfileItemResponseType,
  type ProgramType,
  type RecruitmentStatus,
  type RequirementLevel,
} from './enums.js';

const id = () => bigint('id', { mode: 'number' }).autoincrement().primaryKey();
const ref = (name: string) => bigint(name, { mode: 'number' });
const createdAt = () =>
  datetime('created_at')
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`);
/**
 * `DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`.
 * drizzle-orm only exposes `.onUpdateNow()` on `timestamp`, but drizzle-kit reads
 * the same `hasOnUpdateNow` flag from any column, so set it on the built DATETIME
 * column. The database fills the value; the app never needs to send it.
 */
const updatedAt = () => {
  const builder = datetime('updated_at')
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`);
  const internal = builder as unknown as {
    build: (table: unknown) => object;
  };
  const build = internal.build.bind(builder);
  internal.build = (table) =>
    Object.assign(build(table), { hasOnUpdateNow: true });
  return builder;
};

/** `column IN ('A','B')` for CHECK constraints, built from the enum arrays. */
const inList = (column: string, values: readonly string[]): SQL =>
  sql.raw(`${column} IN (${values.map((v) => `'${v}'`).join(',')})`);

// ---------------------------------------------------------------------
// 1. 계정·인증
// ---------------------------------------------------------------------

/** 사용자 계정 (전화번호 1개 = 계정 1개 = 역할 1개) */
export const member = mysqlTable(
  'member',
  {
    id: id(),
    /** 숫자만 저장, 로그인 ID */
    phone: varchar('phone', { length: 20 }).notNull(),
    /** 인증 직후에는 NULL, 다음 단계에서 입력 */
    name: varchar('name', { length: 50 }),
    /** SENIOR | ORG_STAFF | BUSINESS */
    role: varchar('role', { length: 20 }).$type<MemberRole>().notNull(),
    /** 필수: 이용약관 */
    termsAgreedAt: datetime('terms_agreed_at').notNull(),
    /** 필수: 개인정보 처리 */
    privacyAgreedAt: datetime('privacy_agreed_at').notNull(),
    /** 선택: 마케팅 수신 */
    marketingAgreedAt: datetime('marketing_agreed_at'),
    lastLoginAt: datetime('last_login_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_member_phone').on(t.phone),
    check('ck_member_role', inList('role', MEMBER_ROLES)),
  ],
);

/** SMS OTP 발송·검증 기록 */
export const phoneVerification = mysqlTable(
  'phone_verification',
  {
    id: id(),
    phone: varchar('phone', { length: 20 }).notNull(),
    /** 인증을 요청한 역할: SENIOR | ORG_STAFF | BUSINESS */
    role: varchar('role', { length: 20 }).$type<MemberRole>().notNull(),
    /** LOGIN(로그인) | SIGNUP(회원가입) */
    authType: varchar('auth_type', { length: 10 }).$type<PhoneAuthType>(),
    // Historical challenges were never issued by this flow and stay inactive.
    deliveryStatus: varchar('delivery_status', { length: 12 })
      .$type<'PENDING' | 'ACTIVE' | 'INACTIVE' | 'FAILED'>()
      .notNull()
      .default('INACTIVE'),
    signupTokenHash: varchar('signup_token_hash', { length: 64 }),
    signupExpiresAt: datetime('signup_token_expires_at'),
    signupUsedAt: datetime('signup_token_used_at'),
    /** 6자리 인증번호의 해시 */
    codeHash: varchar('code_hash', { length: 100 }).notNull(),
    /** 만료 시각 (발송 후 3분) */
    expiresAt: datetime('expires_at').notNull(),
    /** 재발송 가능 시각 (발송 후 60초). 발송 시점의 정책으로 계산해 저장 */
    resendAvailableAt: datetime('resend_available_at').notNull(),
    /** 5회 실패 시 무효 */
    attemptCount: int('attempt_count').notNull().default(0),
    verifiedAt: datetime('verified_at'),
    requestIp: varchar('request_ip', { length: 45 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('idx_phone_verification_phone').on(t.phone, t.createdAt),
    index('idx_phone_verification_ip').on(t.requestIp, t.createdAt),
    check('ck_phone_verification_role', inList('role', MEMBER_ROLES)),
    unique('uk_verification_signup_token').on(t.signupTokenHash),
    check(
      'ck_verification_role_intent',
      sql`(role = 'SENIOR' AND auth_type IS NULL) OR (role IN ('ORG_STAFF','BUSINESS') AND auth_type IS NOT NULL AND auth_type IN ('LOGIN','SIGNUP'))`,
    ),
  ],
);

// ---------------------------------------------------------------------
// Authentication state shared by all BE instances.
export const otpRequestLock = mysqlTable(
  'otp_request_lock',
  {
    scope: varchar('scope', { length: 64 }).primaryKey(),
    touchedAt: datetime('touched_at').notNull(),
  },
  (t) => [index('idx_otp_lock_touched').on(t.touchedAt)],
);

export const sessions = mysqlTable(
  'sessions',
  {
    tokenHash: varchar('token_hash', { length: 64 }).primaryKey(),
    memberId: ref('member_id')
      .notNull()
      .references(() => member.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [index('idx_sessions_member').on(t.memberId)],
);

export const signupReceipt = mysqlTable(
  'signup_receipt',
  {
    verificationId: ref('verification_id')
      .primaryKey()
      .references(() => phoneVerification.id, { onDelete: 'cascade' }),
    requestKeyHash: varchar('request_key_hash', { length: 64 }).notNull(),
    bodyHash: varchar('body_hash', { length: 64 }).notNull(),
    sessionHash: varchar('session_hash', { length: 64 })
      .notNull()
      .references(() => sessions.tokenHash, { onDelete: 'cascade' }),
    sealedSession: varchar('sealed_session', { length: 128 }).notNull(),
    expiresAt: datetime('expires_at').notNull(),
  },
  (t) => [index('idx_signup_receipt_expiry').on(t.expiresAt)],
);

export const consentEvent = mysqlTable(
  'consent_event',
  {
    id: id(),
    memberId: ref('member_id')
      .notNull()
      .references(() => member.id, { onDelete: 'cascade' }),
    purpose: varchar('purpose', { length: 24 })
      .$type<'TERMS' | 'PRIVACY' | 'MARKETING' | 'PUBLIC_PROFILE'>()
      .notNull(),
    granted: boolean('granted').notNull(),
    version: varchar('version', { length: 32 }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('idx_consent_event_member').on(t.memberId, t.createdAt, t.id)],
);

// 2. 기준 코드
// ---------------------------------------------------------------------

/** 근무지역 코드 (구 단위가 기본, 필요하면 동까지) */
export const region = mysqlTable(
  'region',
  {
    id: id(),
    /** 예: 대전광역시 */
    sido: varchar('sido', { length: 20 }).notNull(),
    /** 예: 중구 */
    sigungu: varchar('sigungu', { length: 20 }).notNull(),
    /** 행정동. 빈 값이면 구 전체 */
    dong: varchar('dong', { length: 30 }).notNull().default(''),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('uk_region').on(t.sido, t.sigungu, t.dong)],
);

/** 프로필 문항 정의 (17개 공통 매칭 필드 포함) */
export const profileField = mysqlTable(
  'profile_field',
  {
    id: id(),
    /** 예: WALKING, HAND_WORK */
    code: varchar('code', { length: 40 }).notNull(),
    /** 예: 보행·이동 */
    name: varchar('name', { length: 50 }).notNull(),
    /** 화면 그룹 */
    category: varchar('category', { length: 40 }).notNull(),
    /** 공통 매칭 필드 번호 1~17, 매칭에 안 쓰면 NULL */
    matchNo: tinyint('match_no'),
    /** 프로필 완성도 계산 기준 */
    isRequired: boolean('is_required').notNull().default(false),
    sortOrder: int('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_profile_field_code').on(t.code),
    unique('uk_profile_field_match_no').on(t.matchNo),
  ],
);

/** 문항의 하위 항목 (응답 1개 = 숫자 단계 1개) */
export const profileItem = mysqlTable(
  'profile_item',
  {
    id: id(),
    /** 소속 문항 */
    profileFieldId: ref('profile_field_id').notNull(),
    /** 예: WALK_DURATION, HAND_FINE */
    code: varchar('code', { length: 40 }).notNull(),
    /** 항목 이름 (복수 선택에서는 보기 문구) */
    label: varchar('label', { length: 100 }).notNull(),
    /** 같은 값끼리 한 질문 페이지에 표시 */
    questionCode: varchar('question_code', { length: 40 }).notNull(),
    /** YES_NO | SCALE_3 | SINGLE_CHOICE | MULTI_CHOICE */
    responseType: varchar('response_type', { length: 20 })
      .$type<ProfileItemResponseType>()
      .notNull(),
    /** GTE | EQ | CONFLICT | CUSTOM | NONE */
    compareRule: varchar('compare_rule', { length: 20 })
      .$type<ProfileItemCompareRule>()
      .notNull()
      .default('NONE'),
    sortOrder: int('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_profile_item_code').on(t.code),
    index('idx_profile_item_field').on(t.profileFieldId, t.sortOrder),
    foreignKey({
      name: 'fk_profile_item_field',
      columns: [t.profileFieldId],
      foreignColumns: [profileField.id],
    }),
    check(
      'ck_profile_item_response',
      inList('response_type', PROFILE_ITEM_RESPONSE_TYPES),
    ),
    check(
      'ck_profile_item_compare',
      inList('compare_rule', PROFILE_ITEM_COMPARE_RULES),
    ),
  ],
);

/** 단일 선택 항목의 보기 (예/아니오·3단계 척도·복수 선택은 단계가 고정이라 행 없음) */
export const profileItemOption = mysqlTable(
  'profile_item_option',
  {
    id: id(),
    profileItemId: ref('profile_item_id').notNull(),
    /** 응답으로 저장되는 단계 값 */
    level: tinyint('level').notNull(),
    /** 보기 문구 */
    label: varchar('label', { length: 100 }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_profile_item_option').on(t.profileItemId, t.level),
    foreignKey({
      name: 'fk_profile_item_option_item',
      columns: [t.profileItemId],
      foreignColumns: [profileItem.id],
    }).onDelete('cascade'),
  ],
);

// ---------------------------------------------------------------------
// 3. 중개기관·민간 수요처
// ---------------------------------------------------------------------

/** 중개기관 (시니어클럽) */
export const organization = mysqlTable(
  'organization',
  {
    id: id(),
    /** 예: 대전중구시니어클럽 */
    name: varchar('name', { length: 100 }).notNull(),
    phone: varchar('phone', { length: 20 }),
    postalCode: varchar('postal_code', { length: 10 }),
    address: varchar('address', { length: 200 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('uk_organization_name').on(t.name)],
);

/** 중개기관 실무자 (자유 가입, 같은 기관 실무자는 동일 권한) */
export const orgStaff = mysqlTable(
  'org_staff',
  {
    id: id(),
    memberId: ref('member_id').notNull(),
    organizationId: ref('organization_id').notNull(),
    /** 연락용 업무 이메일 (선택). 로그인에는 쓰지 않음 */
    email: varchar('email', { length: 100 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_org_staff_member').on(t.memberId),
    index('idx_org_staff_organization').on(t.organizationId),
    foreignKey({
      name: 'fk_org_staff_member',
      columns: [t.memberId],
      foreignColumns: [member.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_org_staff_organization',
      columns: [t.organizationId],
      foreignColumns: [organization.id],
    }),
  ],
);

/** 민간 수요처 (가입 후 바로 인재풀 열람) */
export const businessProfile = mysqlTable(
  'business_profile',
  {
    id: id(),
    memberId: ref('member_id').notNull(),
    companyName: varchar('company_name', { length: 100 }).notNull(),
    /** 사업자등록번호 (수집 여부 미정) */
    businessNumber: varchar('business_number', { length: 20 }),
    /** 연락용 업무 이메일 (선택). 로그인에는 쓰지 않음 */
    email: varchar('email', { length: 100 }),
    /** 현재 미사용. 수요처 승인 절차를 도입하면 사용 */
    approvedAt: datetime('approved_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_business_profile_member').on(t.memberId),
    foreignKey({
      name: 'fk_business_profile_member',
      columns: [t.memberId],
      foreignColumns: [member.id],
    }).onDelete('cascade'),
  ],
);

// ---------------------------------------------------------------------
// 4. 시니어 프로필
// ---------------------------------------------------------------------

/** 시니어 엑셀 일괄 등록 이력 */
export const seniorImportBatch = mysqlTable(
  'senior_import_batch',
  {
    id: id(),
    organizationId: ref('organization_id').notNull(),
    /** 올린 실무자 (탈퇴 시 NULL) */
    orgStaffId: ref('org_staff_id'),
    fileName: varchar('file_name', { length: 255 }).notNull(),
    totalCount: int('total_count').notNull().default(0),
    /** 새로 등록한 시니어 수 */
    insertedCount: int('inserted_count').notNull().default(0),
    /** 같은 전화번호가 있어 기본정보를 갱신한 시니어 수 */
    updatedCount: int('updated_count').notNull().default(0),
    failCount: int('fail_count').notNull().default(0),
    /** [{row, reason}] 실패 행 목록 */
    errorDetail:
      json('error_detail').$type<{ row: number; reason: string }[]>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('idx_senior_import_batch_org').on(t.organizationId, t.createdAt),
    foreignKey({
      name: 'fk_senior_import_batch_org',
      columns: [t.organizationId],
      foreignColumns: [organization.id],
    }),
    foreignKey({
      name: 'fk_senior_import_batch_staff',
      columns: [t.orgStaffId],
      foreignColumns: [orgStaff.id],
    }).onDelete('set null'),
  ],
);

/** 시니어 프로필 (기본정보·상태) */
export const seniorProfile = mysqlTable(
  'senior_profile',
  {
    id: id(),
    publicId: varchar('public_id', { length: 34 })
      .notNull()
      .default(sql`(concat('p_', lower(hex(random_bytes(16)))))`),
    /** 엑셀 등록 시 NULL, 같은 번호로 로그인하면 연결 */
    memberId: ref('member_id'),
    /** 소속 시니어클럽 */
    organizationId: ref('organization_id'),
    importBatchId: ref('import_batch_id'),
    name: varchar('name', { length: 50 }).notNull(),
    phone: varchar('phone', { length: 20 }).notNull(),
    birthDate: date('birth_date', { mode: 'string' }),
    postalCode: varchar('postal_code', { length: 10 }),
    /** 도로명 주소 */
    address: varchar('address', { length: 200 }),
    addressDetail: varchar('address_detail', { length: 100 }),
    emergencyContactRelation: varchar('emergency_contact_relation', {
      length: 30,
    }),
    emergencyContactPhone: varchar('emergency_contact_phone', { length: 20 }),
    /** ELEMENTARY | MIDDLE | HIGH | COLLEGE | UNIVERSITY | GRADUATE */
    educationLevel: varchar('education_level', {
      length: 20,
    }).$type<EducationLevel>(),
    /** ALONE | COUPLE | WITH_DEPENDENT_FAMILY | WITH_EARNING_FAMILY | OTHER */
    householdType: varchar('household_type', {
      length: 30,
    }).$type<HouseholdType>(),
    /** 참여 사업유형: PUBLIC_SERVICE | COMPETENCY | COMMUNITY */
    programType: varchar('program_type', { length: 20 }).$type<ProgramType>(),
    participationType: varchar('participation_type', {
      length: 10,
    }).$type<ParticipationType>(),
    /** 선발 점수 (중개기관 입력). 입력 전 NULL */
    seniorSelection: int('senior_selection'),
    hasPriorParticipation: boolean('has_prior_participation'),
    /** 이전 참여 사업명·기간 */
    priorParticipationNote: varchar('prior_participation_note', {
      length: 255,
    }),
    /**
     * 이번 사업의 신청 상태: NOT_APPLIED(프로필은 있으나 미신청) | RECEIVED(접수)
     * | SCREENING(심사) | SELECTED(선발) | WAITLISTED(대기) | REJECTED(탈락)
     */
    applicationStatus: varchar('application_status', { length: 20 })
      .$type<ApplicationStatus>()
      .notNull()
      .default('NOT_APPLIED'),
    /** UNASSIGNED | PENDING | CONFIRMED (job_assignment에서 파생) */
    assignmentStatus: varchar('assignment_status', { length: 20 })
      .$type<AssignmentStatus>()
      .notNull()
      .default('UNASSIGNED'),
    /** 민간 수요처 공개 여부 */
    isPublic: boolean('is_public').notNull().default(false),
    publicAgreedAt: datetime('public_agreed_at'),
    /** 인터뷰·AI 처리 동의 시점 */
    aiConsentAt: datetime('ai_consent_at'),
    /** 근무 시작 가능일 */
    availableFrom: date('available_from', { mode: 'string' }),
    /** 희망 근무지역 상관없음 */
    regionAny: boolean('region_any').notNull().default(false),
    /** 하고 싶은 일 추가 설명 */
    preferredTaskNote: varchar('preferred_task_note', { length: 500 }),
    /** 피하고 싶은 일 추가 설명 */
    avoidedTaskNote: varchar('avoided_task_note', { length: 500 }),
    /** 공식 참여 자격: UNCHECKED | ELIGIBLE | INELIGIBLE (기관 입력) */
    eligibilityStatus: varchar('eligibility_status', { length: 20 })
      .$type<EligibilityStatus>()
      .notNull()
      .default('UNCHECKED'),
    /** 선택정보 수집·이용 동의 시점 */
    optionalConsentAt: datetime('optional_consent_at'),
    /** 행정정보 공동이용 동의 시점 */
    adminConsentAt: datetime('admin_consent_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_senior_profile_public_id').on(t.publicId),
    check(
      'ck_senior_participation_type',
      inList('participation_type', PARTICIPATION_TYPES),
    ),
    unique('uk_senior_profile_member').on(t.memberId),
    unique('uk_senior_profile_phone').on(t.phone),
    index('idx_senior_profile_org_assignment').on(
      t.organizationId,
      t.assignmentStatus,
    ),
    index('idx_senior_profile_org_application').on(
      t.organizationId,
      t.applicationStatus,
    ),
    index('idx_senior_profile_org_name').on(t.organizationId, t.name),
    index('idx_senior_profile_public').on(t.isPublic),
    foreignKey({
      name: 'fk_senior_profile_member',
      columns: [t.memberId],
      foreignColumns: [member.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_senior_profile_organization',
      columns: [t.organizationId],
      foreignColumns: [organization.id],
    }),
    foreignKey({
      name: 'fk_senior_profile_import_batch',
      columns: [t.importBatchId],
      foreignColumns: [seniorImportBatch.id],
    }).onDelete('set null'),
    check(
      'ck_senior_profile_eligibility',
      inList('eligibility_status', ELIGIBILITY_STATUSES),
    ),
    check(
      'ck_senior_profile_application',
      inList('application_status', APPLICATION_STATUSES),
    ),
    check(
      'ck_senior_profile_assignment',
      inList('assignment_status', ASSIGNMENT_STATUSES),
    ),
  ],
);

/** 시니어 희망 근무지역 (매칭 필드 1) */
export const seniorRegion = mysqlTable(
  'senior_region',
  {
    id: id(),
    seniorProfileId: ref('senior_profile_id').notNull(),
    regionId: ref('region_id').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_senior_region').on(t.seniorProfileId, t.regionId),
    index('idx_senior_region_region').on(t.regionId, t.seniorProfileId),
    foreignKey({
      name: 'fk_senior_region_senior',
      columns: [t.seniorProfileId],
      foreignColumns: [seniorProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_senior_region_region',
      columns: [t.regionId],
      foreignColumns: [region.id],
    }),
  ],
);

/** 항목별 응답 (하위 항목 1개 = 1행 = 숫자 단계 1개) */
export const seniorProfileAnswer = mysqlTable(
  'senior_profile_answer',
  {
    id: id(),
    seniorProfileId: ref('senior_profile_id').notNull(),
    profileItemId: ref('profile_item_id').notNull(),
    /** YES_NO·MULTI_CHOICE: 0/1, SCALE_3: 0 아니다/1 보통이다/2 그렇다, SINGLE_CHOICE: 보기의 level */
    level: tinyint('level').notNull(),
    /**
     * 후속 입력: 기타 내용, 경험 설명.
     * COMMUTE_CONSTRAINT(통근 어려움)는 예/아니오만 받는다. 예(1)면 비대면 근무만 가능.
     */
    textValue: varchar('text_value', { length: 1000 }),
    /** SELF | INTERVIEW | AI | ORG | IMPORT */
    source: varchar('source', { length: 20 })
      .$type<AnswerSource>()
      .notNull()
      .default('SELF'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_senior_profile_answer').on(t.seniorProfileId, t.profileItemId),
    index('idx_senior_profile_answer_item').on(t.profileItemId, t.level),
    foreignKey({
      name: 'fk_senior_profile_answer_senior',
      columns: [t.seniorProfileId],
      foreignColumns: [seniorProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_senior_profile_answer_item',
      columns: [t.profileItemId],
      foreignColumns: [profileItem.id],
    }),
    check('ck_senior_profile_answer_level', sql`level >= 0`),
  ],
);

/** 인터뷰 답변 원문 (말하기 질문 1개의 답 = 1행, 기관 검토용·외부 비공개) */
export const seniorInterview = mysqlTable(
  'senior_interview',
  {
    id: id(),
    seniorProfileId: ref('senior_profile_id').notNull(),
    /** 어떤 말하기 질문에 대한 답인지 */
    questionCode: varchar('question_code', { length: 40 }),
    /** TEXT | VOICE (음성은 변환 텍스트만 저장) */
    inputMode: varchar('input_mode', { length: 10 })
      .$type<InterviewInputMode>()
      .notNull()
      .default('TEXT'),
    /** 답변 원문 */
    rawText: text('raw_text').notNull(),
    /** LLM 추출 상태: PENDING | DONE | FAILED */
    extractStatus: varchar('extract_status', { length: 20 })
      .$type<InterviewExtractStatus>()
      .notNull()
      .default('PENDING'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('idx_senior_interview_senior').on(t.seniorProfileId, t.createdAt),
    foreignKey({
      name: 'fk_senior_interview_senior',
      columns: [t.seniorProfileId],
      foreignColumns: [seniorProfile.id],
    }).onDelete('cascade'),
    check(
      'ck_senior_interview_mode',
      inList('input_mode', INTERVIEW_INPUT_MODES),
    ),
    check(
      'ck_senior_interview_extract',
      inList('extract_status', INTERVIEW_EXTRACT_STATUSES),
    ),
  ],
);

/** 경력·경험·교육·자격을 한 테이블에 (매칭 필드 16, 17) */
export const seniorExperience = mysqlTable(
  'senior_experience',
  {
    id: id(),
    seniorProfileId: ref('senior_profile_id').notNull(),
    /** CAREER(공식 경력) | LIFE(생활·비공식 경험) | EDUCATION(교육 이수) | LICENSE(자격·면허) */
    experienceType: varchar('experience_type', { length: 20 })
      .$type<ExperienceType>()
      .notNull(),
    /** 직무·역할, 활동명, 교육과정명, 자격증명 */
    title: varchar('title', { length: 100 }).notNull(),
    /** 직장·기관, 교육기관, 발급기관 */
    organizationName: varchar('organization_name', { length: 100 }),
    /** UNDER_3Y | 3_TO_10Y | OVER_10Y */
    periodRange: varchar('period_range', {
      length: 20,
    }).$type<ExperiencePeriodRange>(),
    /** 취득·이수 연도 */
    acquiredYear: smallint('acquired_year'),
    /** 교육기간·이수시간 */
    periodNote: varchar('period_note', { length: 100 }),
    /** 실제로 한 일 (LLM이 원문에서 정리) */
    description: text('description'),
    /** 경험에서 확인한 수행 작업·역량 */
    skills: varchar('skills', { length: 500 }),
    /** 작업 분야 (profile_item의 PREF_TASK_* 항목) */
    categoryItemId: ref('category_item_id'),
    /** 증빙 사진 (자격증·이수증·경력증명서) */
    fileUrl: varchar('file_url', { length: 500 }),
    /** SELF | INTERVIEW | OCR | ORG | IMPORT */
    source: varchar('source', { length: 20 })
      .$type<ExperienceSource>()
      .notNull()
      .default('SELF'),
    /** 추출 근거가 된 인터뷰 원문 */
    interviewId: ref('interview_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('idx_senior_experience_senior').on(
      t.seniorProfileId,
      t.experienceType,
    ),
    index('idx_senior_experience_category').on(t.categoryItemId),
    foreignKey({
      name: 'fk_senior_experience_senior',
      columns: [t.seniorProfileId],
      foreignColumns: [seniorProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_senior_experience_category',
      columns: [t.categoryItemId],
      foreignColumns: [profileItem.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'fk_senior_experience_interview',
      columns: [t.interviewId],
      foreignColumns: [seniorInterview.id],
    }).onDelete('set null'),
    check(
      'ck_senior_experience_type',
      inList('experience_type', EXPERIENCE_TYPES),
    ),
  ],
);

// ---------------------------------------------------------------------
// 5. 일자리
// ---------------------------------------------------------------------

/** 일자리 (중개기관이 등록) */
export const job = mysqlTable(
  'job',
  {
    id: id(),
    organizationId: ref('organization_id').notNull(),
    /** 일자리명 */
    title: varchar('title', { length: 100 }).notNull(),
    /** 직무분야. 예: 돌봄·복지지원 */
    jobCategory: varchar('job_category', { length: 50 }),
    jobType: varchar('job_type', { length: 10 }).$type<ParticipationType>(),
    /** 사업유형: PUBLIC_SERVICE | COMPETENCY | COMMUNITY */
    programType: varchar('program_type', { length: 20 })
      .$type<ProgramType>()
      .notNull(),
    /** 구체적인 수행 작업 */
    description: text('description'),
    /** 근무지역 (매칭 필드 1) */
    regionId: ref('region_id').notNull(),
    postalCode: varchar('postal_code', { length: 10 }),
    address: varchar('address', { length: 200 }),
    addressDetail: varchar('address_detail', { length: 100 }),
    /** ["MON","WED","FRI"] (매칭 필드 2) */
    workDays: json('work_days').$type<string[]>().notNull(),
    /** 근무 시간대: MORNING | AFTERNOON | EVENING */
    timeSlot: varchar('time_slot', { length: 20 }).$type<JobTimeSlot>(),
    workStartTime: time('work_start_time'),
    workEndTime: time('work_end_time'),
    monthlyHours: int('monthly_hours'),
    scheduleNote: varchar('schedule_note', { length: 255 }),
    /** 활동비 (원) */
    payAmount: decimal('pay_amount', {
      precision: 10,
      scale: 0,
      mode: 'number',
    }),
    /** MONTHLY | HOURLY */
    payType: varchar('pay_type', { length: 10 })
      .$type<PayType>()
      .notNull()
      .default('MONTHLY'),
    /** 활동비 안내 문구. 예: 기관 확인 */
    payNote: varchar('pay_note', { length: 100 }),
    /** 제공 가능한 지원·업무 조정 */
    supportNote: varchar('support_note', { length: 500 }),
    /** 교육·자격·경험 등 서술형 요건 (매칭 필드 16, 17) */
    qualificationNote: varchar('qualification_note', { length: 500 }),
    /** 총 정원 */
    capacity: int('capacity').notNull(),
    /** 기배치 인원 (시스템 밖에서 이미 배치된 수) */
    occupiedCount: int('occupied_count').notNull().default(0),
    /** DRAFT(임시저장) | OPEN | CLOSED */
    status: varchar('status', { length: 20 })
      .$type<JobStatus>()
      .notNull()
      .default('OPEN'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('idx_job_org_status').on(t.organizationId, t.status),
    index('idx_job_status_program').on(t.status, t.programType),
    index('idx_job_region').on(t.regionId),
    foreignKey({
      name: 'fk_job_organization',
      columns: [t.organizationId],
      foreignColumns: [organization.id],
    }),
    foreignKey({
      name: 'fk_job_region',
      columns: [t.regionId],
      foreignColumns: [region.id],
    }),
    check('ck_job_type', inList('job_type', PARTICIPATION_TYPES)),
    check('ck_job_program_type', inList('program_type', PROGRAM_TYPES)),
    check('ck_job_status', inList('status', JOB_STATUSES)),
    check('ck_job_time_slot', inList('time_slot', JOB_TIME_SLOTS)),
    check(
      'ck_job_capacity',
      sql`capacity >= 0 AND occupied_count >= 0 AND occupied_count <= capacity`,
    ),
  ],
);

/** 일자리 요구조건 (하위 항목당 1행: 필수·우대와 요구 단계) */
export const jobRequirementItem = mysqlTable(
  'job_requirement_item',
  {
    id: id(),
    jobId: ref('job_id').notNull(),
    /** 시니어 응답과 같은 하위 항목 */
    profileItemId: ref('profile_item_id').notNull(),
    /** REQUIRED(필수) | PREFERRED(우대). 해당 없음은 행을 두지 않음 */
    requirementLevel: varchar('requirement_level', { length: 20 })
      .$type<RequirementLevel>()
      .notNull(),
    /** 요구 단계. 시니어 응답 level과 compare_rule로 비교 */
    requiredLevel: tinyint('required_level').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_job_requirement_item').on(t.jobId, t.profileItemId),
    index('idx_job_requirement_item_item').on(t.profileItemId),
    foreignKey({
      name: 'fk_job_requirement_item_job',
      columns: [t.jobId],
      foreignColumns: [job.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_job_requirement_item_item',
      columns: [t.profileItemId],
      foreignColumns: [profileItem.id],
    }),
    check(
      'ck_job_requirement_item_requirement',
      inList('requirement_level', REQUIREMENT_LEVELS),
    ),
    check('ck_job_requirement_item_level', sql`required_level >= 0`),
  ],
);

/** 관심 일자리 (등록 = INSERT, 취소 = DELETE) */
export const jobInterest = mysqlTable(
  'job_interest',
  {
    id: id(),
    seniorProfileId: ref('senior_profile_id').notNull(),
    jobId: ref('job_id').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_job_interest').on(t.seniorProfileId, t.jobId),
    index('idx_job_interest_job').on(t.jobId),
    foreignKey({
      name: 'fk_job_interest_senior',
      columns: [t.seniorProfileId],
      foreignColumns: [seniorProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_job_interest_job',
      columns: [t.jobId],
      foreignColumns: [job.id],
    }).onDelete('cascade'),
  ],
);

// ---------------------------------------------------------------------
// 6. 매칭·배정
// ---------------------------------------------------------------------

/** 기관이 관리하는 모집 단위 */
export const recruitment = mysqlTable(
  'recruitment',
  {
    id: id(),
    organizationId: ref('organization_id').notNull(),
    code: varchar('code', { length: 50 }).notNull(),
    name: varchar('name', { length: 100 }).notNull(),
    programType: varchar('program_type', { length: 30 })
      .$type<ProgramType>()
      .notNull(),
    status: varchar('status', { length: 20 })
      .$type<RecruitmentStatus>()
      .notNull()
      .default('OPEN'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_recruitment_organization_code').on(t.organizationId, t.code),
    index('idx_recruitment_organization_status').on(t.organizationId, t.status),
    foreignKey({
      name: 'fk_recruitment_organization',
      columns: [t.organizationId],
      foreignColumns: [organization.id],
    }),
    check('ck_recruitment_program_type', inList('program_type', PROGRAM_TYPES)),
    check('ck_recruitment_status', inList('status', RECRUITMENT_STATUSES)),
  ],
);

/** 지도 API에서 정규화한 통근 결과 캐시 */
export const commuteEstimate = mysqlTable(
  'commute_estimate',
  {
    id: id(),
    originKey: varchar('origin_key', { length: 128 }).notNull(),
    destinationKey: varchar('destination_key', { length: 128 }).notNull(),
    routeMode: varchar('route_mode', { length: 20 })
      .$type<CommuteRouteMode>()
      .notNull(),
    departureTime: time('departure_time').notNull(),
    workDaysHash: varchar('work_days_hash', { length: 128 }).notNull(),
    provider: varchar('provider', { length: 50 }).notNull(),
    providerVersion: varchar('provider_version', { length: 50 }).notNull(),
    status: varchar('status', { length: 20 })
      .$type<CommuteStatus>()
      .notNull()
      .default('SUCCESS'),
    durationMinutes: int('duration_minutes'),
    totalWalkMinutes: int('total_walk_minutes'),
    longestWalkMinutes: int('longest_walk_minutes'),
    transfers: int('transfers'),
    stairs: boolean('stairs'),
    slope: boolean('slope'),
    routeDetail: json('route_detail').$type<Record<string, unknown>>(),
    calculatedAt: datetime('calculated_at').notNull(),
    expiresAt: datetime('expires_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_commute_estimate_cache').on(
      t.originKey,
      t.destinationKey,
      t.routeMode,
      t.departureTime,
      t.workDaysHash,
      t.provider,
      t.providerVersion,
    ),
    index('idx_commute_estimate_expiry').on(t.expiresAt),
    check(
      'ck_commute_estimate_route_mode',
      inList('route_mode', COMMUTE_ROUTE_MODES),
    ),
    check('ck_commute_estimate_status', inList('status', COMMUTE_STATUSES)),
  ],
);

/** 실행과 독립적인 시니어–일자리 조합 계산 캐시 */
export const matchingCandidate = mysqlTable(
  'matching_candidate',
  {
    id: id(),
    seniorProfileId: ref('senior_profile_id').notNull(),
    jobId: ref('job_id').notNull(),
    commuteEstimateId: ref('commute_estimate_id'),
    feasibility: varchar('feasibility', { length: 20 })
      .$type<MatchingFeasibility>()
      .notNull(),
    commuteScore: decimal('commute_score', {
      precision: 5,
      scale: 2,
      mode: 'number',
    }),
    skillScore: decimal('skill_score', {
      precision: 5,
      scale: 2,
      mode: 'number',
    }),
    preferenceScore: decimal('preference_score', {
      precision: 5,
      scale: 2,
      mode: 'number',
    }),
    environmentScore: decimal('environment_score', {
      precision: 5,
      scale: 2,
      mode: 'number',
    }),
    fitScore: decimal('fit_score', { precision: 5, scale: 2, mode: 'number' }),
    detail: json('detail').$type<Record<string, unknown>>(),
    policyVersion: varchar('policy_version', { length: 50 }).notNull(),
    embeddingModelVersion: varchar('embedding_model_version', {
      length: 100,
    }).notNull(),
    inputHash: varchar('input_hash', { length: 128 }).notNull(),
    evaluatedAt: datetime('evaluated_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_matching_candidate_input').on(
      t.seniorProfileId,
      t.jobId,
      t.policyVersion,
      t.embeddingModelVersion,
      t.inputHash,
    ),
    unique('uk_matching_candidate_identity').on(
      t.id,
      t.seniorProfileId,
      t.jobId,
    ),
    index('idx_matching_candidate_senior').on(t.seniorProfileId),
    index('idx_matching_candidate_job').on(t.jobId),
    foreignKey({
      name: 'fk_matching_candidate_senior',
      columns: [t.seniorProfileId],
      foreignColumns: [seniorProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_matching_candidate_job',
      columns: [t.jobId],
      foreignColumns: [job.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_matching_candidate_commute',
      columns: [t.commuteEstimateId],
      foreignColumns: [commuteEstimate.id],
    }).onDelete('set null'),
    check(
      'ck_matching_candidate_feasibility',
      inList('feasibility', MATCHING_FEASIBILITIES),
    ),
  ],
);

/** 일괄 최적 매칭 실행 (최초 매칭·재매칭 모두 1행) */
export const matchingRun = mysqlTable(
  'matching_run',
  {
    id: id(),
    organizationId: ref('organization_id').notNull(),
    /** 실행한 실무자 (탈퇴 시 NULL) */
    orgStaffId: ref('org_staff_id'),
    recruitmentId: ref('recruitment_id').notNull(),
    /** CHECK | OPTIMIZE | RECOMPUTE */
    operation: varchar('operation', { length: 20 })
      .$type<MatchingOperation>()
      .notNull(),
    /** RUNNING | COMPLETED | FAILED */
    status: varchar('status', { length: 20 })
      .$type<MatchingRunStatus>()
      .notNull()
      .default('RUNNING'),
    /** 재계산·최적화의 기준 실행. 최초 실행은 NULL */
    parentRunId: ref('parent_run_id'),
    /** 대상 시니어 수 */
    seniorCount: int('senior_count').notNull().default(0),
    /** 대상 일자리 수 */
    jobCount: int('job_count').notNull().default(0),
    completedAt: datetime('completed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('idx_matching_run_org').on(t.organizationId, t.createdAt),
    index('idx_matching_run_recruitment').on(t.recruitmentId, t.createdAt),
    unique('uk_matching_run_organization_recruitment_id').on(
      t.organizationId,
      t.recruitmentId,
      t.id,
    ),
    foreignKey({
      name: 'fk_matching_run_org',
      columns: [t.organizationId],
      foreignColumns: [organization.id],
    }),
    foreignKey({
      name: 'fk_matching_run_staff',
      columns: [t.orgStaffId],
      foreignColumns: [orgStaff.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'fk_matching_run_recruitment',
      columns: [t.recruitmentId],
      foreignColumns: [recruitment.id],
    }),
    foreignKey({
      name: 'fk_matching_run_parent',
      columns: [t.organizationId, t.recruitmentId, t.parentRunId],
      foreignColumns: [t.organizationId, t.recruitmentId, t.id],
    }),
    check(
      'ck_matching_run_operation',
      inList('operation', MATCHING_OPERATIONS),
    ),
    check('ck_matching_run_status', inList('status', MATCHING_RUN_STATUSES)),
  ],
);

/** 실행 당시 대상 시니어 스냅샷 */
export const matchingRunSenior = mysqlTable(
  'matching_run_senior',
  {
    matchingRunId: ref('matching_run_id').notNull(),
    seniorProfileId: ref('senior_profile_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('uk_matching_run_senior').on(t.matchingRunId, t.seniorProfileId),
    foreignKey({
      name: 'fk_matching_run_senior_run',
      columns: [t.matchingRunId],
      foreignColumns: [matchingRun.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_matching_run_senior_profile',
      columns: [t.seniorProfileId],
      foreignColumns: [seniorProfile.id],
    }).onDelete('cascade'),
  ],
);

/** 실행 당시 대상 일자리 스냅샷 */
export const matchingRunJob = mysqlTable(
  'matching_run_job',
  {
    matchingRunId: ref('matching_run_id').notNull(),
    jobId: ref('job_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('uk_matching_run_job').on(t.matchingRunId, t.jobId),
    foreignKey({
      name: 'fk_matching_run_job_run',
      columns: [t.matchingRunId],
      foreignColumns: [matchingRun.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_matching_run_job_job',
      columns: [t.jobId],
      foreignColumns: [job.id],
    }).onDelete('cascade'),
  ],
);

/** 실행별 후보 연결·제외 상태 */
export const matchingRunCandidate = mysqlTable(
  'matching_run_candidate',
  {
    matchingRunId: ref('matching_run_id').notNull(),
    matchingCandidateId: ref('matching_candidate_id').notNull(),
    candidateRank: int('candidate_rank'),
    isExcluded: boolean('is_excluded').notNull().default(false),
    exclusionReason: varchar('exclusion_reason', {
      length: 30,
    }).$type<AssignmentRejectReason>(),
    exclusionNote: varchar('exclusion_note', { length: 500 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_matching_run_candidate').on(
      t.matchingRunId,
      t.matchingCandidateId,
    ),
    index('idx_matching_run_candidate_excluded').on(
      t.matchingRunId,
      t.isExcluded,
    ),
    foreignKey({
      name: 'fk_matching_run_candidate_run',
      columns: [t.matchingRunId],
      foreignColumns: [matchingRun.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_matching_run_candidate_candidate',
      columns: [t.matchingCandidateId],
      foreignColumns: [matchingCandidate.id],
    }).onDelete('cascade'),
    check(
      'ck_matching_run_candidate_exclusion',
      sql`(
        (is_excluded = 0 AND exclusion_reason IS NULL AND exclusion_note IS NULL)
        OR
        (is_excluded = 1 AND exclusion_reason IS NOT NULL AND (
          (exclusion_reason = 'OTHER' AND exclusion_note IS NOT NULL AND CHAR_LENGTH(TRIM(exclusion_note)) > 0)
          OR (exclusion_reason <> 'OTHER' AND exclusion_note IS NULL)
        ))
      )`,
    ),
    check(
      'ck_matching_run_candidate_exclusion_reason',
      inList('exclusion_reason', ASSIGNMENT_REJECT_REASONS),
    ),
  ],
);

/** 추천 배정안 (실행 1회 × 시니어 1명 = 1행) */
export const matchingResult = mysqlTable(
  'matching_result',
  {
    id: id(),
    matchingRunId: ref('matching_run_id').notNull(),
    matchingCandidateId: ref('matching_candidate_id'),
    seniorProfileId: ref('senior_profile_id').notNull(),
    /** NULL = 매칭 불가 (사유는 detail) */
    jobId: ref('job_id'),
    outcome: varchar('outcome', { length: 20 })
      .$type<MatchingResultOutcome>()
      .notNull(),
    /** 적합도 0~100 */
    score: decimal('score', { precision: 5, scale: 2, mode: 'number' }),
    /** {reasons, unmet, to_check, unmatched_reason} */
    detail: json('detail').$type<Record<string, unknown>>(),
    /** 실무자가 배정안을 직접 조정했는지 */
    isAdjusted: boolean('is_adjusted').notNull().default(false),
    /** 조정·보류 사유 */
    adjustNote: varchar('adjust_note', { length: 500 }),
    /** 실무자 검토 완료 여부 */
    isReviewed: boolean('is_reviewed').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_matching_result').on(t.matchingRunId, t.seniorProfileId),
    index('idx_matching_result_senior').on(t.seniorProfileId),
    index('idx_matching_result_job').on(t.jobId),
    foreignKey({
      name: 'fk_matching_result_run',
      columns: [t.matchingRunId],
      foreignColumns: [matchingRun.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_matching_result_senior',
      columns: [t.seniorProfileId],
      foreignColumns: [seniorProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_matching_result_job',
      columns: [t.jobId],
      foreignColumns: [job.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_matching_result_candidate',
      columns: [t.matchingCandidateId, t.seniorProfileId, t.jobId],
      foreignColumns: [
        matchingCandidate.id,
        matchingCandidate.seniorProfileId,
        matchingCandidate.jobId,
      ],
    }),
    check(
      'ck_matching_result_outcome_job',
      sql`(
      (outcome = 'ASSIGNED' AND job_id IS NOT NULL)
      OR (outcome = 'UNASSIGNED' AND job_id IS NULL AND matching_candidate_id IS NULL)
    )`,
    ),
    check(
      'ck_matching_result_outcome',
      inList('outcome', MATCHING_RESULT_OUTCOMES),
    ),
  ],
);

/** 배정 제안·확정·거절 이력 */
export const jobAssignment = mysqlTable(
  'job_assignment',
  {
    id: id(),
    seniorProfileId: ref('senior_profile_id').notNull(),
    jobId: ref('job_id').notNull(),
    /** 근거가 된 추천 */
    matchingResultId: ref('matching_result_id'),
    /**
     * DRAFT(알고리즘 임시 배치안) | PENDING_APPROVAL(기관 검토 중)
     * | PROPOSED(기관 승인 → 시니어 수락 대기) | ACCEPTED(시니어 수락)
     * | REJECTED(시니어 거절) | CANCELED(진행 중 배정·제안 취소).
     * PENDING_APPROVAL·PROPOSED·ACCEPTED는 일자리 정원을 차지한다
     * (CAPACITY_HOLDING_ASSIGNMENT_STATUSES).
     */
    status: varchar('status', { length: 20 })
      .$type<JobAssignmentStatus>()
      .notNull()
      .default('DRAFT'),
    /** 제안한 실무자 (탈퇴 시 NULL) */
    proposedBy: ref('proposed_by'),
    /** 시니어에게 제안한 시각. NULL 허용 */
    proposedAt: datetime('proposed_at').default(sql`CURRENT_TIMESTAMP`),
    /** 시니어가 제안에 응답해야 하는 기한. 제안 전에는 NULL */
    responseDeadline: datetime('response_deadline'),
    respondedAt: datetime('responded_at'),
    /** 시니어 거절 사유 코드 (ASSIGNMENT_REJECT_REASONS). 거절 전에는 NULL */
    rejectReason: varchar('reject_reason', {
      length: 30,
    }).$type<AssignmentRejectReason>(),
    /** 거절 사유가 OTHER일 때 시니어가 직접 입력한 내용 */
    rejectReasonNote: varchar('reject_reason_note', { length: 255 }),
    /** 제안과 함께 전달하는 안내·검토 근거 */
    proposalNote: varchar('proposal_note', { length: 500 }),
    /** 제안 시점의 일자리 정보 (이력 표시용) */
    jobSnapshot: json('job_snapshot').$type<Record<string, unknown>>(),
    /** 진행 중 제안은 시니어당 1건만 허용하기 위한 계산 컬럼 */
    activeSeniorId: ref('active_senior_id').generatedAlwaysAs(
      sql`CASE WHEN status IN ('PENDING_APPROVAL','PROPOSED','ACCEPTED') THEN senior_profile_id END`,
      { mode: 'virtual' },
    ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_job_assignment_active_senior').on(t.activeSeniorId),
    index('idx_job_assignment_job_status').on(t.jobId, t.status),
    index('idx_job_assignment_senior_status').on(t.seniorProfileId, t.status),
    index('idx_job_assignment_status_deadline').on(
      t.status,
      t.responseDeadline,
    ),
    foreignKey({
      name: 'fk_job_assignment_senior',
      columns: [t.seniorProfileId],
      foreignColumns: [seniorProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_job_assignment_job',
      columns: [t.jobId],
      foreignColumns: [job.id],
    }),
    foreignKey({
      name: 'fk_job_assignment_result',
      columns: [t.matchingResultId],
      foreignColumns: [matchingResult.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'fk_job_assignment_staff',
      columns: [t.proposedBy],
      foreignColumns: [orgStaff.id],
    }).onDelete('set null'),
    check(
      'ck_job_assignment_status',
      inList('status', JOB_ASSIGNMENT_STATUSES),
    ),
    check(
      'ck_job_assignment_reject_reason',
      inList('reject_reason', ASSIGNMENT_REJECT_REASONS),
    ),
  ],
);

// ---------------------------------------------------------------------
// 시니어별 요청 키에 대해 최초 커밋한 제안 응답을 재생한다.
export const offerResponseReceipt = mysqlTable(
  'offer_response_receipt',
  {
    id: id(),
    seniorProfileId: ref('senior_profile_id')
      .notNull()
      .references(() => seniorProfile.id, { onDelete: 'cascade' }),
    offerId: ref('offer_id')
      .notNull()
      .references(() => jobAssignment.id, { onDelete: 'cascade' }),
    keyHash: varchar('key_hash', { length: 64 }).notNull(),
    bodyHash: varchar('body_hash', { length: 64 }).notNull(),
    result: json('result')
      .$type<{
        offerId: string;
        status: string;
        assignmentStatus: string;
        respondedAt: string;
      }>()
      .notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique('uk_offer_response_key').on(t.seniorProfileId, t.keyHash)],
);

// 7. 민간 수요처 문의
// ---------------------------------------------------------------------

/** 민간 수요처 고용 문의 */
export const businessInquiry = mysqlTable(
  'business_inquiry',
  {
    id: id(),
    businessProfileId: ref('business_profile_id').notNull(),
    // 기존 문의는 키가 없다. 신규 문의는 최초 접수 결과를 재생할 수 있도록 보관한다.
    requestKeyHash: varchar('request_key_hash', { length: 64 }),
    bodyHash: varchar('body_hash', { length: 64 }),
    requestedPublicId: varchar('requested_public_id', { length: 34 }),
    /** 관심 인재 (시니어 탈퇴 시 NULL) */
    seniorProfileId: ref('senior_profile_id'),
    /** 문의를 받는 기관 (접수 시점 시니어의 소속 기관). NULL = 인재를 지정하지 않은 일반 문의 */
    organizationId: ref('organization_id'),
    /** 담당자명 */
    contactName: varchar('contact_name', { length: 50 }).notNull(),
    /** 회신받을 연락처 */
    contactPhone: varchar('contact_phone', { length: 20 }).notNull(),
    /** 회신받을 이메일 */
    contactEmail: varchar('contact_email', { length: 100 }),
    /** 고용지원사업 상담 요청 여부 */
    supportRequested: boolean('support_requested').notNull().default(false),
    /** 필요한 업무·근무조건 */
    content: text('content').notNull(),
    /** RECEIVED(신규) | IN_PROGRESS(연락 중) | COMPLETED(연계 완료) | CLOSED(종료) */
    status: varchar('status', { length: 20 })
      .$type<BusinessInquiryStatus>()
      .notNull()
      .default('RECEIVED'),
    /** NULL = 안 읽음 */
    readAt: datetime('read_at'),
    /** 읽음 처리한 실무자 */
    readBy: ref('read_by'),
    /** 기관 연계 진행 메모 */
    memo: text('memo'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('uk_business_inquiry_request').on(
      t.businessProfileId,
      t.requestKeyHash,
    ),
    index('idx_business_inquiry_org').on(
      t.organizationId,
      t.status,
      t.createdAt,
    ),
    index('idx_business_inquiry_business').on(t.businessProfileId, t.createdAt),
    index('idx_business_inquiry_senior').on(t.seniorProfileId),
    foreignKey({
      name: 'fk_business_inquiry_business',
      columns: [t.businessProfileId],
      foreignColumns: [businessProfile.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'fk_business_inquiry_senior',
      columns: [t.seniorProfileId],
      foreignColumns: [seniorProfile.id],
    }).onDelete('set null'),
    foreignKey({
      name: 'fk_business_inquiry_org',
      columns: [t.organizationId],
      foreignColumns: [organization.id],
    }),
    foreignKey({
      name: 'fk_business_inquiry_reader',
      columns: [t.readBy],
      foreignColumns: [orgStaff.id],
    }).onDelete('set null'),
    check(
      'ck_business_inquiry_status',
      inList('status', BUSINESS_INQUIRY_STATUSES),
    ),
  ],
);

// Status/code values stored as VARCHAR. Each array matches the CHECK constraint
// of the same column in schema.ts; change both together through a migration.

export const MEMBER_ROLES = ['SENIOR', 'ORG_STAFF', 'BUSINESS'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export const PROFILE_ITEM_RESPONSE_TYPES = [
  'YES_NO',
  'SCALE_3',
  'SINGLE_CHOICE',
  'MULTI_CHOICE',
] as const;
export type ProfileItemResponseType =
  (typeof PROFILE_ITEM_RESPONSE_TYPES)[number];

export const PROFILE_ITEM_COMPARE_RULES = [
  'GTE',
  'EQ',
  'CONFLICT',
  'CUSTOM',
  'NONE',
] as const;
export type ProfileItemCompareRule =
  (typeof PROFILE_ITEM_COMPARE_RULES)[number];

/** phone_verification.auth_type: 인증번호를 로그인용으로 보냈는지, 가입용으로 보냈는지 */
export const PHONE_AUTH_TYPES = ['LOGIN', 'SIGNUP'] as const;
export type PhoneAuthType = (typeof PHONE_AUTH_TYPES)[number];

export const ELIGIBILITY_STATUSES = [
  'UNCHECKED',
  'ELIGIBLE',
  'INELIGIBLE',
] as const;
export type EligibilityStatus = (typeof ELIGIBILITY_STATUSES)[number];

export const APPLICATION_STATUSES = [
  'NOT_APPLIED',
  'RECEIVED',
  'SCREENING',
  'SELECTED',
  'WAITLISTED',
  'REJECTED',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const ASSIGNMENT_STATUSES = [
  'UNASSIGNED',
  'PENDING',
  'CONFIRMED',
] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export const INTERVIEW_INPUT_MODES = ['TEXT', 'VOICE'] as const;
export type InterviewInputMode = (typeof INTERVIEW_INPUT_MODES)[number];

export const INTERVIEW_EXTRACT_STATUSES = [
  'PENDING',
  'DONE',
  'FAILED',
] as const;
export type InterviewExtractStatus =
  (typeof INTERVIEW_EXTRACT_STATUSES)[number];

export const EXPERIENCE_TYPES = [
  'CAREER',
  'LIFE',
  'EDUCATION',
  'LICENSE',
] as const;
export type ExperienceType = (typeof EXPERIENCE_TYPES)[number];

export const PARTICIPATION_TYPES = ['TYPE_1', 'TYPE_2', 'TYPE_3'] as const;
export type ParticipationType = (typeof PARTICIPATION_TYPES)[number];

export const PROGRAM_TYPES = [
  'PUBLIC_SERVICE',
  'COMPETENCY',
  'COMMUNITY',
] as const;
export type ProgramType = (typeof PROGRAM_TYPES)[number];

export const JOB_STATUSES = ['DRAFT', 'OPEN', 'CLOSED'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOB_TIME_SLOTS = ['MORNING', 'AFTERNOON', 'EVENING'] as const;
export type JobTimeSlot = (typeof JOB_TIME_SLOTS)[number];

export const REQUIREMENT_LEVELS = ['REQUIRED', 'PREFERRED'] as const;
export type RequirementLevel = (typeof REQUIREMENT_LEVELS)[number];

export const MATCHING_RUN_STATUSES = [
  'RUNNING',
  'COMPLETED',
  'FAILED',
] as const;
export type MatchingRunStatus = (typeof MATCHING_RUN_STATUSES)[number];

export const MATCHING_OPERATIONS = ['CHECK', 'OPTIMIZE', 'RECOMPUTE'] as const;
export type MatchingOperation = (typeof MATCHING_OPERATIONS)[number];

export const MATCHING_FEASIBILITIES = [
  'FEASIBLE',
  'REVIEW',
  'INFEASIBLE',
] as const;
export type MatchingFeasibility = (typeof MATCHING_FEASIBILITIES)[number];

export const MATCHING_RESULT_OUTCOMES = ['ASSIGNED', 'UNASSIGNED'] as const;
export type MatchingResultOutcome = (typeof MATCHING_RESULT_OUTCOMES)[number];

export const RECRUITMENT_STATUSES = ['OPEN', 'CLOSED'] as const;
export type RecruitmentStatus = (typeof RECRUITMENT_STATUSES)[number];

export const COMMUTE_ROUTE_MODES = ['TRANSIT', 'WALK', 'CAR'] as const;
export type CommuteRouteMode = (typeof COMMUTE_ROUTE_MODES)[number];

export const COMMUTE_STATUSES = ['SUCCESS', 'FAILED'] as const;
export type CommuteStatus = (typeof COMMUTE_STATUSES)[number];

/**
 * job_assignment.status
 * - DRAFT: 알고리즘이 임시 배치안 생성
 * - PENDING_APPROVAL: 중개기관 검토 중
 * - PROPOSED: 기관 승인 완료 → 시니어에게 제안 전달, 수락 대기
 * - ACCEPTED: 시니어 수락 / REJECTED: 시니어 거절
 * - CANCELED: 진행 중이던 배정이나 제안이 취소됨
 */
export const JOB_ASSIGNMENT_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'PROPOSED',
  'ACCEPTED',
  'REJECTED',
  'CANCELED',
] as const;
export type JobAssignmentStatus = (typeof JOB_ASSIGNMENT_STATUSES)[number];

/**
 * job_assignment.reject_reason (시니어 거절 사유, 드롭다운 선택값을 그대로 저장)
 * - WORK_CONTENT: 업무 내용 / COMMUTE: 통근 / SCHEDULE: 근무 일정
 * - PERFORMANCE: 업무 수행 부담 / NO_LONGER_WILLING: 더 이상 참여 의사 없음
 * - OTHER: 기타 (상세 내용은 reject_reason_note)
 */
export const ASSIGNMENT_REJECT_REASONS = [
  'WORK_CONTENT',
  'COMMUTE',
  'SCHEDULE',
  'PERFORMANCE',
  'NO_LONGER_WILLING',
  'OTHER',
] as const;
export type AssignmentRejectReason = (typeof ASSIGNMENT_REJECT_REASONS)[number];

/**
 * 일자리 정원을 차지하는 "진행 중 배정" 상태.
 * 남은 정원 = job.capacity - job.occupied_count
 *           - COUNT(job_assignment WHERE job_id = ? AND status IN 아래 값)
 * 수락 대기(PROPOSED)와 기관 검토 중(PENDING_APPROVAL) 배정도 정원을 차지한다.
 */
export const CAPACITY_HOLDING_ASSIGNMENT_STATUSES = [
  'PENDING_APPROVAL',
  'PROPOSED',
  'ACCEPTED',
] as const satisfies readonly JobAssignmentStatus[];

export const BUSINESS_INQUIRY_STATUSES = [
  'RECEIVED',
  'IN_PROGRESS',
  'COMPLETED',
  'CLOSED',
] as const;
export type BusinessInquiryStatus = (typeof BUSINESS_INQUIRY_STATUSES)[number];

// Documented in column comments only (no CHECK constraint in the schema).
export const EDUCATION_LEVELS = [
  'ELEMENTARY',
  'MIDDLE',
  'HIGH',
  'COLLEGE',
  'UNIVERSITY',
  'GRADUATE',
] as const;
export type EducationLevel = (typeof EDUCATION_LEVELS)[number];

export const HOUSEHOLD_TYPES = [
  'ALONE',
  'COUPLE',
  'WITH_DEPENDENT_FAMILY',
  'WITH_EARNING_FAMILY',
  'OTHER',
] as const;
export type HouseholdType = (typeof HOUSEHOLD_TYPES)[number];

export const ANSWER_SOURCES = [
  'SELF',
  'INTERVIEW',
  'AI',
  'ORG',
  'IMPORT',
] as const;
export type AnswerSource = (typeof ANSWER_SOURCES)[number];

export const EXPERIENCE_SOURCES = [
  'SELF',
  'INTERVIEW',
  'OCR',
  'ORG',
  'IMPORT',
] as const;
export type ExperienceSource = (typeof EXPERIENCE_SOURCES)[number];

export const EXPERIENCE_PERIOD_RANGES = [
  'UNDER_3Y',
  '3_TO_10Y',
  'OVER_10Y',
] as const;
export type ExperiencePeriodRange = (typeof EXPERIENCE_PERIOD_RANGES)[number];

export const PAY_TYPES = ['MONTHLY', 'HOURLY'] as const;
export type PayType = (typeof PAY_TYPES)[number];

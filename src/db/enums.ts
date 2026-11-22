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

export const BUSINESS_APPROVAL_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
] as const;
export type BusinessApprovalStatus =
  (typeof BUSINESS_APPROVAL_STATUSES)[number];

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

export const JOB_ASSIGNMENT_STATUSES = [
  'PROPOSED',
  'ACCEPTED',
  'REJECTED',
  'CANCELED',
] as const;
export type JobAssignmentStatus = (typeof JOB_ASSIGNMENT_STATUSES)[number];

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

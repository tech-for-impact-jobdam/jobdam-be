import { AuthError } from '../auth/auth-error.js';
import {
  EXPERIENCE_TYPES,
  type ExperienceType,
  type InterviewInputMode,
} from '../db/enums.js';
import type { seniorExperience, seniorProfile } from '../db/schema.js';
import { invalid, numericId, validate } from '../org-jobs/org-jobs.input.js';
import {
  EVIDENCE_DOC_TYPES,
  EVIDENCE_MAX_BYTES,
  type EvidenceDocType,
} from './evidence-ocr.js';
import { isFileKey } from './evidence-storage.js';
import { AUDIO_MAX_BYTES } from './audio.js';
import {
  answersBody,
  basicInfoBody,
  consentsBody,
  experiencePatchBody,
  experiencesCreateBody,
  extractBody,
  followUpBody,
  interviewBody,
  regionsBody,
  SELF_ANSWER_SOURCES,
  SELF_EXPERIENCE_SOURCES,
  SPEAKING_QUESTIONS,
} from './senior-profile.contract.js';

export const notFound = () =>
  new AuthError(404, 'NOT_FOUND', '대상을 찾을 수 없습니다.');

type Body = Record<string, unknown>;
const KST_OFFSET = 9 * 60 * 60 * 1000;
/** "과거 날짜"·"올해" 판단은 한국 시간 기준 (명세 1장) */
export const todayKst = () =>
  new Date(Date.now() + KST_OFFSET).toISOString().slice(0, 10);

/** 앞뒤 공백을 지우고 빈 문자열은 null로 */
function clean(value: unknown) {
  if (typeof value !== 'string') return value as null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}
function isCalendarDate(value: string) {
  const parsed = new Date(value + 'T00:00:00Z');
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

type ProfileInsert = typeof seniorProfile.$inferInsert;
export type BasicInfoPatch = Partial<
  Pick<
    ProfileInsert,
    | 'name'
    | 'birthDate'
    | 'postalCode'
    | 'address'
    | 'addressDetail'
    | 'emergencyContactRelation'
    | 'emergencyContactPhone'
    | 'educationLevel'
    | 'householdType'
    | 'programType'
    | 'hasPriorParticipation'
    | 'priorParticipationNote'
    | 'availableFrom'
    | 'preferredTaskNote'
    | 'avoidedTaskNote'
  >
>;

export function readBasicInfo(body: unknown): BasicInfoPatch {
  validate(basicInfoBody, body, '');
  const raw = body as Body;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw))
    result[key] = typeof value === 'string' ? clean(value) : value;
  if (result.birthDate != null) {
    const value = result.birthDate as string;
    if (!isCalendarDate(value) || value >= todayKst()) invalid('birthDate');
  }
  if (
    result.availableFrom != null &&
    !isCalendarDate(result.availableFrom as string)
  )
    invalid('availableFrom');
  if (result.emergencyContactPhone != null) {
    const digits = (result.emergencyContactPhone as string).replace(/-/g, '');
    if (!/^\d{9,11}$/.test(digits)) invalid('emergencyContactPhone');
    result.emergencyContactPhone = digits;
  }
  return result as BasicInfoPatch;
}

export type ConsentsPatch = Partial<
  Record<
    'aiProcessing' | 'optionalInfo' | 'adminInfo' | 'publicProfile',
    boolean
  >
>;
export function readConsents(body: unknown): ConsentsPatch {
  validate(consentsBody, body, '');
  return body as ConsentsPatch;
}

export function readRegions(body: unknown) {
  validate(regionsBody, body, '');
  const raw = body as { regionAny: boolean; regionIds: string[] };
  const regionIds = [
    ...new Set(raw.regionIds.map((id, i) => numericId(id, `regionIds[${i}]`))),
  ];
  if (raw.regionAny && regionIds.length)
    invalid('regionIds', '어디든 괜찮아요를 고르면 지역을 보낼 수 없습니다.');
  return { regionAny: raw.regionAny, regionIds };
}

export type AnswerInput = {
  itemCode: string;
  level: number;
  textValue: string | null;
  source: (typeof SELF_ANSWER_SOURCES)[number];
};
export function readAnswers(body: unknown): AnswerInput[] {
  validate(answersBody, body, '');
  const seen = new Set<string>();
  return (body as { answers: Body[] }).answers.map((answer, i) => {
    const itemCode = (answer.itemCode as string).trim();
    if (seen.has(itemCode))
      invalid(`answers[${i}].itemCode`, '같은 항목을 두 번 보낼 수 없습니다.');
    seen.add(itemCode);
    return {
      itemCode,
      level: answer.level as number,
      textValue: clean(answer.textValue ?? null) as string | null,
      source: (answer.source as AnswerInput['source']) ?? 'SELF',
    };
  });
}

export function readInterview(body: unknown) {
  validate(interviewBody, body, '');
  const raw = body as Body;
  return {
    questionCode: raw.questionCode as (typeof SPEAKING_QUESTIONS)[number],
    inputMode: raw.inputMode as InterviewInputMode,
    rawText: (raw.rawText as string).trim(),
  };
}

export function readFollowUpRequest(body: unknown) {
  validate(followUpBody, body, '');
  const raw = body as {
    questionCode: (typeof SPEAKING_QUESTIONS)[number];
    turns: { question: string; answer: string }[];
  };
  return {
    questionCode: raw.questionCode,
    turns: raw.turns.map((turn) => ({
      question: turn.question.trim(),
      answer: turn.answer.trim(),
    })),
  };
}

/** interviewIds를 생략하면 undefined (명세 5.5) */
export function readExtractRequest(body: unknown) {
  validate(extractBody, body ?? {}, '');
  const ids = (body as { interviewIds?: unknown[] } | undefined)?.interviewIds;
  if (!ids) return undefined;
  if (new Set(ids).size !== ids.length)
    invalid('interviewIds', '같은 ID를 두 번 보낼 수 없습니다.');
  return ids.map((id, i) => numericId(id, `interviewIds[${i}]`));
}

type ExperienceInsert = typeof seniorExperience.$inferInsert;
export type ExperienceFields = Partial<
  Pick<
    ExperienceInsert,
    | 'title'
    | 'organizationName'
    | 'periodRange'
    | 'acquiredYear'
    | 'periodNote'
    | 'description'
    | 'skills'
  >
> & { categoryItemCode?: string | null; fileKey?: string | null };
export type ExperienceCreate = ExperienceFields & {
  experienceType: ExperienceType;
  title: string;
  source: (typeof SELF_EXPERIENCE_SOURCES)[number];
  interviewId: number | null;
};

// 유형에 맞지 않는 필드에 값을 보내면 거부한다 (명세 6.1).
const typeOnly: Record<string, readonly ExperienceType[]> = {
  periodRange: ['CAREER', 'LIFE'],
  acquiredYear: ['EDUCATION', 'LICENSE'],
  periodNote: ['EDUCATION'],
};
function experienceFields(
  raw: Body,
  type: ExperienceType,
  path: string,
): ExperienceFields {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (['experienceType', 'source', 'interviewId'].includes(key)) continue;
    result[key] = typeof value === 'string' ? clean(value) : value;
    if (result[key] != null && typeOnly[key] && !typeOnly[key].includes(type))
      invalid(path + key, `${type} 유형에는 넣을 수 없는 값입니다.`);
  }
  const year = result.acquiredYear;
  if (typeof year === 'number' && year > Number(todayKst().slice(0, 4)))
    invalid(path + 'acquiredYear');
  return result as ExperienceFields;
}

export function readExperiencesCreate(body: unknown): ExperienceCreate[] {
  validate(experiencesCreateBody, body, '');
  return (body as { experiences: Body[] }).experiences.map((raw, i) => {
    const path = `experiences[${i}].`;
    const experienceType = raw.experienceType as ExperienceType;
    const source = (raw.source as ExperienceCreate['source']) ?? 'SELF';
    const interviewId =
      raw.interviewId == null
        ? null
        : numericId(raw.interviewId, path + 'interviewId');
    if ((source === 'INTERVIEW') !== (interviewId !== null))
      invalid(
        path + 'interviewId',
        'source가 INTERVIEW일 때만 interviewId를 보냅니다.',
      );
    const fields = experienceFields(raw, experienceType, path);
    return {
      ...fields,
      title: fields.title!,
      experienceType,
      source,
      interviewId,
    };
  });
}

export function readExperiencePatch(
  body: unknown,
  type: ExperienceType,
): ExperienceFields {
  validate(experiencePatchBody, body, '');
  return experienceFields(body as Body, type, '');
}

export function readTypeFilter(query: Record<string, unknown>) {
  for (const key of Object.keys(query)) if (key !== 'type') invalid(key);
  if (query.type === undefined) return undefined;
  if (typeof query.type !== 'string') invalid('type');
  const types = query.type.split(',').map((value) => value.trim());
  for (const type of types)
    if (!(EXPERIENCE_TYPES as readonly string[]).includes(type))
      invalid('type');
  return types as ExperienceType[];
}

export function experienceId(value: string) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw notFound();
  return Number(value);
}

export const fileTooLarge = (message = '사진은 10MB 이하로 올려 주세요.') =>
  new AuthError(413, 'FILE_TOO_LARGE', message);
export const AUDIO_TOO_LARGE = '녹음은 10MB 이하로 올려 주세요.';
export const AUDIO_UNSUPPORTED =
  'WEBM·MP4(M4A)·WAV·MP3·OGG 녹음만 올릴 수 있습니다.';
export const unsupportedFileType = (
  message = 'JPG·PNG·WEBP·HEIC 사진만 올릴 수 있습니다.',
) => new AuthError(415, 'UNSUPPORTED_FILE_TYPE', message);

/** multipart 텍스트 파트(docType, ocr)를 읽는다 (명세 7.2). */
export function readEvidenceUpload(
  file: { buffer: Buffer; size: number } | undefined,
  body: unknown,
) {
  const raw = (body ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(raw))
    if (!['docType', 'ocr'].includes(key)) invalid(key);
  if (!file) invalid('file', '사진을 1장 올려 주세요.');
  if (file.size > EVIDENCE_MAX_BYTES) throw fileTooLarge();
  if (!(EVIDENCE_DOC_TYPES as readonly unknown[]).includes(raw.docType))
    invalid('docType');
  if (raw.ocr !== undefined && raw.ocr !== 'true' && raw.ocr !== 'false')
    invalid('ocr', 'true 또는 false여야 합니다.');
  return {
    data: file.buffer,
    docType: raw.docType as EvidenceDocType,
    ocr: raw.ocr !== 'false',
  };
}

/** 말하기 답변 녹음과 선택 텍스트 파트(questionCode)를 읽는다. 녹음은 메모리에만 둔다. */
export function readTranscribeRequest(
  file: { buffer: Buffer; size: number } | undefined,
  body: unknown,
) {
  const raw = (body ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(raw)) if (key !== 'questionCode') invalid(key);
  if (!file) invalid('file', '녹음을 1개 올려 주세요.');
  if (file.size > AUDIO_MAX_BYTES) throw fileTooLarge(AUDIO_TOO_LARGE);
  if (
    raw.questionCode !== undefined &&
    !(SPEAKING_QUESTIONS as readonly unknown[]).includes(raw.questionCode)
  )
    invalid('questionCode');
  return {
    data: file.buffer,
    questionCode: raw.questionCode as
      (typeof SPEAKING_QUESTIONS)[number] | undefined,
  };
}

/** 형식이 맞지 않는 키는 존재 여부를 구분하지 않고 404 */
export function evidenceFileKey(value: string) {
  if (!isFileKey(value)) throw notFound();
  return value;
}

import {
  EXPERIENCE_PERIOD_RANGES,
  type ExperiencePeriodRange,
} from '../db/enums.js';
import {
  CATEGORY_ITEM_CODES,
  type SPEAKING_QUESTIONS,
} from './senior-profile.contract.js';

type SpeakingQuestion = (typeof SPEAKING_QUESTIONS)[number];

/** 말하기 질문 문구 (명세 9장 2번, 2026-11-25 확정). 화면 문구는 FE가 가지며 여기서는 맥락으로만 쓴다. */
export const SPEAKING_QUESTION_TEXT: Record<SpeakingQuestion, string> = {
  ROLE: '예전에는 어떤 일을 하셨나요?',
  STORY: '집이나 동네에서 주로 어떤 일을 해오셨나요?',
  TASKS: '그때 주로 어떤 일을 맡으셨나요?',
};

/** 추출 후보로 내보낼 선택형 질문 (명세 5.5) */
export const EXTRACT_ANSWER_QUESTIONS = [
  'LIFE_EXPERIENCE',
  'PREFERRED_TASKS',
  'AVOIDED_TASKS',
] as const;

export const FOLLOW_UP_TIMEOUT_MS = 10_000;
/** 어르신이 확인 화면을 기다리는 시간이라 20초 안에 끝낸다 (명세 5.5). */
export const EXTRACT_TIMEOUT_MS = 20_000;

// ---------------------------------------------------------------------
// 추가 질문 (명세 5.3)
// ---------------------------------------------------------------------

/**
 * 추가 질문을 만들 때 LLM이 따를 규칙.
 * 어떤 질문을 하고 언제 멈출지가 인터뷰 경험과 추출 품질을 정한다.
 * 근거: 기획서 3.1 응답 형식("최대한 단순하게"), 3.1.4 경력·경험 필드와 질문 예시,
 * 2.2 이용자 특성(참여자의 87.7%가 70세 이상), 3.1.3 선호·기피 작업.
 */
const FOLLOW_UP_RULES = [
  '한 문장, 쉬운 존댓말로 40자 안팎으로 쓴다. 전문용어·외래어·줄임말은 쓰지 않는다.',
  '한 번에 한 가지만 묻고, 길게 설명하지 않아도 말로 짧게 답할 수 있게 묻는다.',
  '답변에 빠진 것 하나를 고른다. 우선순위: 실제로 맡은 일 → 그 일을 한 기간 → 일한 곳 → 즐거웠거나 다시 해보고 싶은 일.',
  '기간은 "3년이 안 됐는지, 10년이 넘었는지"처럼 대략 답할 수 있게 묻는다. 정확한 연도를 묻지 않는다.',
  'ROLE은 맡은 일과 기간, TASKS는 구체적인 작업과 쓴 도구, STORY는 그 경험에서 실제로 한 일과 역할을 묻는다.',
  '답변에 이미 나온 내용은 다시 묻지 않는다. 맡은 일이 구체적으로 나왔거나 답변이 "없다·모르겠다"면 null로 둔다.',
  '건강·질병·가족사·재산·종교·정치, 이름·주소·전화번호 같은 개인정보는 묻지 않고, 그런 이야기가 나와도 이어 묻지 않는다.',
  '평가하거나 실수·그만둔 이유를 캐묻지 않는다. 어르신이 해온 일을 인정하는 말투를 쓴다.',
];

export const followUpSchema = {
  type: 'object',
  properties: {
    followUpQuestion: { type: ['string', 'null'] },
  },
  required: ['followUpQuestion'],
  additionalProperties: false,
};

export function followUpPrompt(
  questionCode: SpeakingQuestion,
  turns: { question: string; answer: string }[],
) {
  return {
    system: [
      '당신은 시니어 일자리 상담을 돕는 인터뷰어입니다.',
      '어르신의 답변을 보고 경력·경험을 더 구체적으로 알기 위한 추가 질문을 하나 만듭니다.',
      '더 물을 것이 없으면 followUpQuestion을 null로 둡니다.',
      ...FOLLOW_UP_RULES.map((rule) => `- ${rule}`),
    ].join('\n'),
    user: JSON.stringify({
      questionCode,
      questionMeaning: SPEAKING_QUESTION_TEXT[questionCode],
      turns,
    }),
  };
}

/** 추가 질문은 한 문장이므로 길이를 넘거나 비면 null로 본다. */
export function readFollowUp(output: unknown): string | null {
  const value = (output as { followUpQuestion?: unknown } | null)
    ?.followUpQuestion;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= 200 ? trimmed : null;
}

// ---------------------------------------------------------------------
// 경력·응답 후보 추출 (명세 5.5)
// ---------------------------------------------------------------------

const nullableString = { type: ['string', 'null'] };
const nullableEnum = (values: readonly string[]) => ({
  type: ['string', 'null'],
  enum: [...values, null],
});

export function extractSchema(answerItemCodes: readonly string[]) {
  return {
    type: 'object',
    properties: {
      experiences: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            interviewId: { type: 'string' },
            experienceType: { type: 'string', enum: ['CAREER', 'LIFE'] },
            title: { type: 'string' },
            organizationName: nullableString,
            periodRange: nullableEnum(EXPERIENCE_PERIOD_RANGES),
            description: nullableString,
            skills: nullableString,
            categoryItemCode: nullableEnum(CATEGORY_ITEM_CODES),
          },
          required: [
            'interviewId',
            'experienceType',
            'title',
            'organizationName',
            'periodRange',
            'description',
            'skills',
            'categoryItemCode',
          ],
          additionalProperties: false,
        },
      },
      answers: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            interviewId: { type: 'string' },
            itemCode: { type: 'string', enum: [...answerItemCodes] },
          },
          required: ['interviewId', 'itemCode'],
          additionalProperties: false,
        },
      },
    },
    required: ['experiences', 'answers'],
    additionalProperties: false,
  };
}

export type ExtractInterview = {
  id: number;
  questionCode: string | null;
  rawText: string;
};
export type AnswerItem = { code: string; label: string; questionCode: string };

export function extractPrompt(
  interviews: ExtractInterview[],
  answerItems: AnswerItem[],
  categoryItems: { code: string; label: string }[],
) {
  return {
    system: [
      '당신은 시니어 일자리 상담 기록을 정리하는 도우미입니다.',
      '어르신의 말하기 답변 원문에서 경력·생활경험 후보와 선택형 응답 후보를 뽑습니다.',
      '- 원문에 근거가 있는 것만 뽑고, 알 수 없는 필드는 null로 둡니다. 추측하지 않습니다.',
      '- 여러 답변에 같은 경력이 나오면 하나로 합치고, 가장 많이 설명한 답변의 interviewId를 씁니다.',
      '- experienceType: 일터에서 한 일은 CAREER, 집·동네·봉사·취미 경험은 LIFE.',
      '- title은 어르신이 쓴 말에 가까운 짧은 직무명(예: 조리 보조), 100자 이내.',
      '- periodRange: 3년 미만 UNDER_3Y, 3~10년 3_TO_10Y, 10년 초과 OVER_10Y. 기간을 말하지 않았으면 null.',
      '- description은 맡은 일을 쉼표로 나열(2000자 이내), skills는 할 줄 아는 기술(500자 이내).',
      '- categoryItemCode는 categoryItems 중 가장 가까운 업무 분야, 없으면 null.',
      '- answers는 answerItems 중 원문에서 해당한다고 분명히 말한 항목만 넣습니다.',
      '- 이름·전화번호·주소 같은 개인정보는 어떤 필드에도 넣지 않습니다.',
    ].join('\n'),
    user: JSON.stringify({
      interviews: interviews.map((row) => ({
        interviewId: String(row.id),
        questionCode: row.questionCode,
        rawText: row.rawText,
      })),
      answerItems,
      categoryItems,
    }),
  };
}

export type ExperienceCandidate = {
  experienceType: 'CAREER' | 'LIFE';
  title: string;
  organizationName: string | null;
  periodRange: ExperiencePeriodRange | null;
  description: string | null;
  skills: string | null;
  categoryItemCode: string | null;
  interviewId: string;
};
export type AnswerCandidate = {
  itemCode: string;
  level: 1;
  textValue: null;
  interviewId: string;
};

/** 길이를 넘거나 빈 문자열은 null */
function text(value: unknown, max: number) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : null;
}
function oneOf<T extends string>(value: unknown, allowed: readonly T[]) {
  return allowed.includes(value as T) ? (value as T) : null;
}
const list = (value: unknown) =>
  Array.isArray(value)
    ? value.filter(
        (entry): entry is Record<string, unknown> =>
          entry !== null && typeof entry === 'object',
      )
    : [];

/**
 * LLM 출력을 명세 계약에 맞춘다 (명세 5.5).
 * 선택 필드는 벗어나면 null로, 필수 필드(유형·제목·항목 코드)나 처리 대상이 아닌
 * interviewId는 후보를 버린다. 저장 API로 다시 보낼 수 없는 후보이기 때문이다.
 */
export function readExtract(
  output: unknown,
  interviewIds: readonly number[],
  answerItemCodes: readonly string[],
) {
  const ids = new Set(interviewIds.map(String));
  const root = (output ?? {}) as Record<string, unknown>;
  const experiences: ExperienceCandidate[] = [];
  for (const raw of list(root.experiences)) {
    const experienceType = oneOf(raw.experienceType, ['CAREER', 'LIFE']);
    const title = text(raw.title, 100);
    const interviewId = String(raw.interviewId);
    if (!experienceType || !title || !ids.has(interviewId)) continue;
    experiences.push({
      experienceType,
      title,
      organizationName: text(raw.organizationName, 100),
      periodRange: oneOf(raw.periodRange, EXPERIENCE_PERIOD_RANGES),
      description: text(raw.description, 2000),
      skills: text(raw.skills, 500),
      categoryItemCode: oneOf(raw.categoryItemCode, CATEGORY_ITEM_CODES),
      interviewId,
    });
  }
  const answers: AnswerCandidate[] = [];
  const seen = new Set<string>();
  for (const raw of list(root.answers)) {
    const itemCode = oneOf(raw.itemCode, answerItemCodes);
    const interviewId = String(raw.interviewId);
    if (!itemCode || seen.has(itemCode) || !ids.has(interviewId)) continue;
    seen.add(itemCode);
    answers.push({ itemCode, level: 1, textValue: null, interviewId });
  }
  return { experiences, answers };
}

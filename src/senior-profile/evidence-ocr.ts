import type { OcrLine } from './clova-ocr.client.js';

export const EVIDENCE_DOC_TYPES = ['LICENSE', 'EDUCATION', 'CAREER'] as const;
export type EvidenceDocType = (typeof EVIDENCE_DOC_TYPES)[number];
export const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;
/** 업로드 24시간 뒤까지 경험에 붙이지 않으면 지운다 (명세 7.2). */
export const EVIDENCE_TTL_MS = 24 * 60 * 60 * 1000;
/** 이 값보다 낮게 인식한 필드는 화면에서 "확인 필요"로 강조한다 (명세 7.2). */
const LOW_CONFIDENCE = 0.8;
const RAW_TEXT_MAX = 5000;

/**
 * 확장자나 요청 헤더가 아니라 파일 앞부분으로 형식을 판단한다 (명세 7.2).
 * 허용하지 않는 형식이면 null.
 */
export function sniffImageType(data: Buffer): string | null {
  const ascii = (start: number, end: number) =>
    data.subarray(start, end).toString('latin1');
  if (
    data.length >= 3 &&
    data[0] === 0xff &&
    data[1] === 0xd8 &&
    data[2] === 0xff
  )
    return 'image/jpeg';
  if (
    data.length >= 8 &&
    data
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  )
    return 'image/png';
  if (data.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP')
    return 'image/webp';
  // HEIC: ISO BMFF의 ftyp 상자와 HEIF 계열 브랜드
  if (
    data.length >= 12 &&
    ascii(4, 8) === 'ftyp' &&
    ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'].includes(
      ascii(8, 12),
    )
  )
    return 'image/heic';
  return null;
}

export type OcrCandidate = {
  experienceType: EvidenceDocType;
  title: string | null;
  organizationName: string | null;
  acquiredYear: number | null;
  periodNote: string | null;
};
export type OcrResult =
  | {
      status: 'DONE';
      candidate: OcrCandidate;
      lowConfidenceFields: string[];
      rawText: string;
    }
  | {
      status: 'FAILED' | 'SKIPPED';
      candidate: null;
      lowConfidenceFields: [];
      rawText: null;
    };

// 제목이 아닌 라벨 줄 (번호·성명·생년월일 등)
const LABEL_LINE =
  /^(?:제\s*\d|자격\s*번호|등록\s*번호|발급\s*번호|번호|성\s*명|이\s*름|생\s*년\s*월\s*일|주\s*소|발\s*급|취\s*득|위와|상기|이\s*증|교육\s*기관|기\s*간)/;
const TITLE_HINT: Record<EvidenceDocType, RegExp> = {
  LICENSE:
    /(자격|면허|기사|기능사|기능장|보호사|지도사|관리사|상담사|복지사|조리사|운전)/,
  EDUCATION: /(과정|교육|연수|강좌|훈련)/,
  CAREER: /(직무|직위|직책|담당\s*업무|업무\s*내용)/,
};
// 기관명 뒤에 띄어 쓴 직함(예: "대전중구시니어클럽 관장")은 발급자라 기관명에서 뗀다.
const SIGNER_ROLE =
  /\s+(관장|원장|대표(?:이사)?|이사장|센터장|회장|총장|학장|본부장|지사장)$/;
const ORGANIZATION =
  /(광역시장?|특별시장?|도지사|시장|군수|구청장|청장|장관|공단|공사|협회|연합회|센터|위원회|재단|학원|대학교?|주식회사|\(주\)|㈜|기관|복지관|시니어클럽)(?:\s+(?:관장|원장|대표(?:이사)?|이사장|센터장|회장|총장|학장|본부장|지사장))?\s*(?:\(인\)|직인)?$/;
// "교육과정명 : ..."처럼 라벨이 붙은 줄은 라벨을 뗀다.
const LABEL_PREFIX = /^[가-힣\s]{1,10}[:：]\s*/;
const YEAR = /(19[4-9]\d|20\d\d)\s*[.년/-]/g;
const YEAR_HINT = /(취득|발급|합격|수료|이수|일자)/;
// 생년월일은 취득 연도가 아니다. "생년월일"의 "년월일"이 날짜처럼 보여 따로 뺀다.
const BIRTH_LINE = /(생\s*년\s*월\s*일|출\s*생)/;

function cleanTitle(text: string, docType: EvidenceDocType) {
  let value = text.replace(/\s+/g, ' ').trim();
  if (docType === 'CAREER')
    value = value.replace(
      /^(직무|직위|직책|담당\s*업무|업무\s*내용)\s*[:：]?\s*/,
      '',
    );
  value = value
    .replace(LABEL_PREFIX, '')
    .replace(/\s*(자격증|면허증|수료증|이수증|증명서)$/, '');
  return value && value.length <= 100 ? value : null;
}
function cleanOrganization(text: string) {
  const value = text
    .replace(/\s*(\(인\)|직인)$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(SIGNER_ROLE, '');
  return value && value.length <= 100 ? value : null;
}
function cleanPeriod(text: string) {
  const value = text.replace(/\s+/g, ' ').trim().replace(LABEL_PREFIX, '');
  return value && value.length <= 100 ? value : null;
}

/**
 * OCR 줄에서 경험 후보를 만든다. 서식이 기관마다 달라 규칙으로 찾을 수 있는 것만 채우고
 * 나머지는 null로 둔다. 시니어가 확인 화면에서 고친 값만 저장한다 (명세 7.1).
 */
export function ocrCandidate(
  lines: OcrLine[],
  docType: EvidenceDocType,
  thisYear: number,
): Extract<OcrResult, { status: 'DONE' }> {
  const low = new Set<string>();
  const pick = (field: string, line: OcrLine | undefined) => {
    if (line && line.confidence < LOW_CONFIDENCE) low.add(field);
    return line;
  };

  const titleLine = pick(
    'title',
    lines.find(
      (line) =>
        TITLE_HINT[docType].test(line.text) && !LABEL_LINE.test(line.text),
    ),
  );
  // 발급기관은 보통 문서 아래쪽에 있어 마지막으로 맞는 줄을 쓴다.
  const organizationLine = pick(
    'organizationName',
    [...lines].reverse().find((line) => ORGANIZATION.test(line.text)),
  );

  let acquiredYear: number | null = null;
  if (docType !== 'CAREER') {
    const years = lines.flatMap((line) =>
      (BIRTH_LINE.test(line.text) ? [] : [...line.text.matchAll(YEAR)])
        .map((match) => Number(match[1]))
        .filter((year) => year >= 1940 && year <= thisYear)
        .map((year) => ({ year, line, hinted: YEAR_HINT.test(line.text) })),
    );
    // 취득·발급 같은 말이 있는 줄을 먼저, 없으면 가장 최근 연도
    const chosen =
      years.find((entry) => entry.hinted) ??
      years.sort((a, b) => b.year - a.year)[0];
    if (chosen) {
      acquiredYear = chosen.year;
      pick('acquiredYear', chosen.line);
    }
  }

  const periodLine =
    docType === 'EDUCATION'
      ? pick(
          'periodNote',
          lines.find((line) => /(\d+\s*시간|~|부터)/.test(line.text)),
        )
      : undefined;

  const candidate: OcrCandidate = {
    experienceType: docType,
    title: titleLine ? cleanTitle(titleLine.text, docType) : null,
    organizationName: organizationLine
      ? cleanOrganization(organizationLine.text)
      : null,
    acquiredYear,
    periodNote: periodLine ? cleanPeriod(periodLine.text) : null,
  };
  // 값을 찾지 못한 필드는 강조하지 않는다.
  const lowConfidenceFields = [...low].filter(
    (field) => candidate[field as keyof OcrCandidate] !== null,
  );
  return {
    status: 'DONE',
    candidate,
    lowConfidenceFields,
    rawText: lines
      .map((line) => line.text)
      .join('\n')
      .slice(0, RAW_TEXT_MAX),
  };
}

export const failedOcr = (status: 'FAILED' | 'SKIPPED'): OcrResult => ({
  status,
  candidate: null,
  lowConfidenceFields: [],
  rawText: null,
});

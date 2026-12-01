import { toLines } from './clova-ocr.client.js';
import { ocrCandidate, sniffImageType } from './evidence-ocr.js';

describe('사진 형식 판별 (명세 7.2)', () => {
  const bytes = (...values: number[]) => Buffer.from(values);
  const text = (value: string) => Buffer.from(value, 'latin1');

  it('파일 앞부분으로 허용 형식을 알아낸다', () => {
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(
      sniffImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)),
    ).toBe('image/png');
    expect(sniffImageType(text('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffImageType(text('\0\0\0\x18ftypheic\0\0'))).toBe('image/heic');
  });

  it('확장자만 바꾼 다른 파일은 거부한다', () => {
    expect(sniffImageType(text('%PDF-1.7'))).toBeNull();
    expect(sniffImageType(text('GIF89a'))).toBeNull();
    expect(sniffImageType(Buffer.alloc(0))).toBeNull();
  });
});

describe('CLOVA 인식 결과를 줄로 묶기', () => {
  it('lineBreak로 줄을 나누고 가장 낮은 신뢰도를 줄 신뢰도로 둔다', () => {
    expect(
      toLines([
        { inferText: '요양보호사', inferConfidence: 0.99 },
        { inferText: '자격증', inferConfidence: 0.7, lineBreak: true },
        { inferText: '대전광역시장', inferConfidence: 0.95, lineBreak: true },
        { inferText: 42 },
      ]),
    ).toEqual([
      { text: '요양보호사 자격증', confidence: 0.7 },
      { text: '대전광역시장', confidence: 0.95 },
    ]);
  });
});

describe('OCR 후보 만들기', () => {
  const line = (text: string, confidence = 0.99) => ({ text, confidence });

  it('자격증에서 자격명·발급기관·취득 연도를 찾는다', () => {
    const result = ocrCandidate(
      [
        line('자격번호 제 2018-001234 호'),
        line('요양보호사 1급 자격증'),
        line('성명 홍길동'),
        line('생년월일 1955년 3월 2일'),
        line('취득일 2018년 5월 10일', 0.6),
        line('대전광역시장 (인)'),
      ],
      'LICENSE',
      2026,
    );
    expect(result).toEqual({
      status: 'DONE',
      candidate: {
        experienceType: 'LICENSE',
        title: '요양보호사 1급',
        organizationName: '대전광역시장',
        acquiredYear: 2018,
        periodNote: null,
      },
      lowConfidenceFields: ['acquiredYear'],
      rawText: expect.stringContaining('요양보호사 1급 자격증'),
    });
  });

  it('교육이수증에서 과정명과 교육기간을 찾는다', () => {
    const { candidate } = ocrCandidate(
      [
        line('수료증'),
        line('노인일자리 안전교육 과정'),
        line('교육기간 2025.03.02 ~ 2025.03.06 (20시간)'),
        line('2025년 3월 6일'),
        line('대전중구시니어클럽'),
      ],
      'EDUCATION',
      2026,
    );
    expect(candidate).toMatchObject({
      title: '노인일자리 안전교육 과정',
      organizationName: '대전중구시니어클럽',
      acquiredYear: 2025,
      periodNote: '교육기간 2025.03.02 ~ 2025.03.06 (20시간)',
    });
  });

  // 2026-12-01 실제 CLOVA가 기울고 흐린 수료증 사진에서 돌려준 줄
  it('라벨과 발급자 직함을 떼어 낸다', () => {
    const result = ocrCandidate(
      [
        line('제 2025-0312 호', 0.942),
        line('수료증', 0.998),
        line('성명 : 박예시', 0.719),
        line('교육과정명 : 노인일자리 안전교육 과정', 0.908),
        line('교육기간 : 2025.03.02 ~ 2025.03.06 (20시간)', 0.812),
        line('위 사람은 위 과정을 성실히 이수하였으므로', 0.998),
        line('이 증서를 수여합니다.', 0.998),
        line('2025년 3월 6일', 0.993),
        line('대전중구시니어클럽 관장', 0.997),
      ],
      'EDUCATION',
      2026,
    );
    expect(result.candidate).toEqual({
      experienceType: 'EDUCATION',
      title: '노인일자리 안전교육 과정',
      organizationName: '대전중구시니어클럽',
      acquiredYear: 2025,
      periodNote: '2025.03.02 ~ 2025.03.06 (20시간)',
    });
    expect(result.lowConfidenceFields).toEqual([]);
  });

  it('찾지 못한 값은 null로 두고 강조하지 않는다', () => {
    const result = ocrCandidate([line('알아볼 수 없음', 0.3)], 'CAREER', 2026);
    expect(result.candidate).toEqual({
      experienceType: 'CAREER',
      title: null,
      organizationName: null,
      acquiredYear: null,
      periodNote: null,
    });
    expect(result.lowConfidenceFields).toEqual([]);
  });

  it('미래 연도나 1940년 이전 연도는 취득 연도로 쓰지 않는다', () => {
    const { candidate } = ocrCandidate(
      [line('조리기능사'), line('발급일 2031년 1월 1일'), line('1930년')],
      'LICENSE',
      2026,
    );
    expect(candidate.acquiredYear).toBeNull();
  });
});

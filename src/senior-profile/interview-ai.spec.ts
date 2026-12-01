import { readExtract, readFollowUp } from './interview-ai.js';

describe('추가 질문 출력 정리', () => {
  it('앞뒤 공백을 지우고 비었거나 너무 길면 null로 둔다', () => {
    expect(readFollowUp({ followUpQuestion: '  어디서 일하셨어요? ' })).toBe(
      '어디서 일하셨어요?',
    );
    expect(readFollowUp({ followUpQuestion: '   ' })).toBeNull();
    expect(readFollowUp({ followUpQuestion: '가'.repeat(201) })).toBeNull();
    expect(readFollowUp({ followUpQuestion: null })).toBeNull();
    expect(readFollowUp(null)).toBeNull();
  });
});

describe('추출 출력 정리 (명세 5.5)', () => {
  const codes = ['LIFE_EXP_COOKING', 'PREF_TASK_MEAL'];

  it('선택 필드가 계약을 벗어나면 null로 바꾼다', () => {
    const { experiences } = readExtract(
      {
        experiences: [
          {
            interviewId: '31',
            experienceType: 'CAREER',
            title: ' 조리 보조 ',
            organizationName: '가'.repeat(101),
            periodRange: 'FOREVER',
            description: '',
            skills: '배식',
            categoryItemCode: 'PREF_TASK_UNKNOWN',
          },
        ],
        answers: [],
      },
      [31],
      codes,
    );
    expect(experiences).toEqual([
      {
        experienceType: 'CAREER',
        title: '조리 보조',
        organizationName: null,
        periodRange: null,
        description: null,
        skills: '배식',
        categoryItemCode: null,
        interviewId: '31',
      },
    ]);
  });

  it('저장 API로 보낼 수 없는 후보는 버린다', () => {
    const base = { experienceType: 'LIFE', title: '반찬 만들기' };
    const result = readExtract(
      {
        experiences: [
          { ...base, interviewId: '99' },
          { ...base, interviewId: '31', experienceType: 'LICENSE' },
          { ...base, interviewId: '31', title: '  ' },
          { ...base, interviewId: '31' },
        ],
        answers: [
          { interviewId: '31', itemCode: 'LIFE_EXP_COOKING' },
          { interviewId: '31', itemCode: 'LIFE_EXP_COOKING' },
          { interviewId: '31', itemCode: 'WALK_STAIRS' },
          { interviewId: '99', itemCode: 'PREF_TASK_MEAL' },
        ],
      },
      [31],
      codes,
    );
    expect(result.experiences.map((e) => e.title)).toEqual(['반찬 만들기']);
    expect(result.answers).toEqual([
      {
        itemCode: 'LIFE_EXP_COOKING',
        level: 1,
        textValue: null,
        interviewId: '31',
      },
    ]);
  });

  it('형식이 깨진 출력은 빈 후보로 본다', () => {
    expect(readExtract('not json', [31], codes)).toEqual({
      experiences: [],
      answers: [],
    });
    expect(
      readExtract({ experiences: 'x', answers: [null] }, [31], codes),
    ).toEqual({ experiences: [], answers: [] });
  });
});

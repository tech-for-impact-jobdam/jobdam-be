import { listFilters, encodeCursor, readBody } from './org-jobs.input.js';
const job = {
  title: '안내',
  regionId: '1',
  jobType: 'TYPE_2',
  programType: 'COMMUNITY',
  workDays: ['MON'],
  capacity: 0,
};
it('requires a new classification but preserves omitted patch fields and explicit nullable values', () => {
  expect(readBody(job, 'create')).toEqual({ ...job, regionId: 1 });
  expect(readBody({ scheduleNote: null, requirements: [] }, 'patch')).toEqual({
    scheduleNote: null,
    requirements: [],
  });
  expect(readBody({}, 'patch')).toEqual({});
  expect(() => readBody({ ...job, jobType: undefined }, 'create')).toThrow();
});
it.each([
  { jobType: null },
  { jobType: 'COMMUNITY' },
  { requirements: null },
  { requirements: [{}] },
  { status: 'DRAFT' },
  { workDays: ['MONDAY'] },
  { title: ' ' },
  { timeSlot: 'NIGHT' },
  { workStartTime: '24:00:00' },
  { capacity: -1 },
  { regionId: '9007199254740992' },
  { organizationId: '1' },
  { payAmount: 1.5 },
])('rejects invalid fields %j', (body) => {
  expect(() => readBody(body, 'patch')).toThrow();
});
it('parses keyset pagination and explicit false without truthiness coercion', () => {
  expect(listFilters({}).limit).toBe(10);
  expect(
    listFilters({ cursor: encodeCursor(99), hasVacancy: 'false' }),
  ).toMatchObject({ before: 99, hasVacancy: false });
  for (const query of [
    { cursor: 'abc!' },
    { cursor: 'MQ==' },
    { limit: '0' },
    { limit: '101' },
    { jobType: 'PUBLIC_SERVICE' },
    { hasVacancy: '0' },
  ])
    expect(() => listFilters(query)).toThrow();
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  badgesForState,
  dateKey,
  daysUntilDate,
  periodChallengesForState,
} from '../engine.js';
import {
  decodeClip,
  encodeClip,
  mergeV2Data,
  normalizeWebUrl,
  parsePaperQuestions,
} from '../v2.js';

test('paper parser ignores headers and keeps numbered questions', () => {
  const questions = parsePaperQuestions(`Biology revision paper\n1. What is photosynthesis?\n2. Explain mitosis in cells.\n3) Why is the mitochondrion important?`);
  assert.equal(questions.length, 3);
  assert.match(questions[0].text, /^1\./);
  assert.match(questions[1].text, /^2\./);
  assert.match(questions[2].text, /^3\)/);
  assert.equal(questions.some((question) => question.text.includes('revision paper')), false);
});

test('paper parser falls back to question marks for unnumbered text', () => {
  const questions = parsePaperQuestions('What is a cell? Explain its membrane. Why do plants need light?');
  assert.ok(questions.length >= 2);
});

test('clip payload round-trips Unicode as base64url', () => {
  const clip = { title: 'Cell notes 🧬', url: 'https://example.com/study', text: 'Photosynthesis converts light into chemical energy.' };
  const encoded = encodeClip(clip);
  assert.doesNotMatch(encoded, /[+/=]/);
  const expected = Buffer.from(JSON.stringify(clip), 'utf8').toString('base64url');
  assert.equal(encoded, expected);
  assert.deepEqual(decodeClip(encoded), clip);
  assert.throws(() => decodeClip('not-valid-base64!'), /Invalid|invalid|JSON|base64/i);
});

test('web bookmark URLs reject non-web protocols', () => {
  assert.equal(normalizeWebUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(normalizeWebUrl('javascript:alert(1)'), null);
  assert.equal(normalizeWebUrl('not a url'), null);
});

test('weekly and monthly challenges use period activity and focus logs', () => {
  const now = new Date(2026, 0, 31, 12);
  const activity = {};
  for (let day = 1; day <= 31; day += 1) activity[dateKey(new Date(2026, 0, day, 12))] = day >= 26 ? 2 : 1;
  const focusLog = [
    { at: new Date(2026, 0, 30, 12).toISOString(), minutes: 10 },
    { at: new Date(2026, 0, 31, 12).toISOString(), minutes: 15 },
    { at: new Date(2026, 0, 31, 12).toISOString(), minutes: 100 },
  ];
  const challenges = periodChallengesForState({ xp: 500, activity, focusLog, cards: [{ reps: 25 }] }, now);
  const byTitle = Object.fromEntries(challenges.map((challenge) => [challenge.title, challenge]));
  assert.equal(byTitle['Week warrior'].earned, true);
  assert.equal(byTitle['Recall sprint'].earned, true);
  assert.equal(byTitle['Focus founder'].earned, true);
  assert.equal(byTitle['Month scholar'].earned, true);
  assert.equal(byTitle['Monthly momentum'].earned, true);
  assert.equal(byTitle['Monthly deep work'].earned, true);
  assert.equal(byTitle['Review machine'].earned, true);
  assert.ok(challenges.some((challenge) => challenge.id === 'week-2026-01-26-consistency'));
  assert.ok(challenges.some((challenge) => challenge.id === 'month-2026-01-momentum'));
});

test('v2 remote documents merge with normalized local-first defaults', () => {
  const merged = mergeV2Data(
    { bookmarks: [{ id: 'old' }], profile: { name: 'Local', theme: 'ocean' }, updated_at: '2026-01-01T00:00:00Z' },
    { bookmarks: [], paperAttempts: [{ id: 'remote' }], profile: { name: 'Remote' }, updated_at: '2026-01-02T00:00:00Z' },
  );
  assert.deepEqual(merged.bookmarks, []);
  assert.equal(merged.paperAttempts.length, 1);
  assert.equal(merged.profile.name, 'Remote');
  assert.equal(merged.profile.theme, 'ocean');
  assert.equal(merged.updated_at, '2026-01-02T00:00:00Z');
  assert.deepEqual(merged.restDays, []);
});

test('date helpers preserve day boundaries and invalid-date handling', () => {
  const now = new Date(2026, 0, 10, 12).getTime();
  assert.equal(daysUntilDate(new Date(2026, 0, 12, 12), now), 2);
  assert.equal(daysUntilDate('not-a-date', now), null);
});

test('permanent badge API stays compatible while periodic badges are opt-in', () => {
  const input = {
    xp: 500,
    activity: { '2026-01-05': 4, '2026-01-06': 4, '2026-01-07': 4 },
    focusStats: { sessions: 5 },
    cards: [{ reps: 25 }],
  };
  assert.equal(badgesForState(input).length, 7);
  const withPeriods = badgesForState({ ...input, includePeriodBadges: true }, new Date(2026, 0, 7, 12));
  assert.ok(withPeriods.length > 7);
  assert.ok(withPeriods.some((badge) => badge.id === 'week-2026-01-05-consistency'));
});

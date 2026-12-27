// Synthetic, offline checks of the text a household sees. No model, payment service or saved database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBasis, rulesAmounts } from '../../server/planner/basis.mjs';
import { finalizePlan, validateAiPlan } from '../../server/planner/validate.mjs';

function facts(weeklyBudgetCents, progressCents = 6000) {
  return computeBasis({
    today: '2026-11-03',
    goal: { name: 'Trip', currency: 'USD', targetCents: 30000, targetDate: '2026-12-29', weeklyBudgetCents },
    progress: { startingCents: 6000, confirmedNetCents: progressCents - 6000, progressCents },
    commitments: [{ label: 'Internet', amountCents: 6000, cadence: 'monthly' }],
  });
}

function proposal(basis, amounts) {
  const plannedCents = amounts.reduce((sum, amount) => sum + amount, 0);
  const shortfallCents = basis.remainingCents - plannedCents;
  return {
    headline: 'A proposal for your trip',
    summary: 'Review the suggested weeks.',
    explanation: ['Check each amount.'],
    cautions: [],
    milestoneNotes: [],
    contributions: amounts.map((amountCents, i) => ({ week: i + 1, date: basis.dates[i], amountCents, note: '' })),
    claimedTotals: { plannedCents, shortfallCents, feasible: shortfallCents === 0 },
  };
}

function review(basis, output) {
  assert.deepEqual(validateAiPlan(output, basis), { ok: true, issues: [] });
  return finalizePlan(output, basis, { source: 'ai', provider: 'fixture', model: 'scripted' });
}

test('the same valid schedule yields the same review even when each model text field contradicts the facts', () => {
  const basis = facts(1000);
  const amounts = Array(8).fill(1000);
  const baseline = review(basis, proposal(basis, amounts));
  // All dollar figures occur in the inputs. That says nothing about the claims they accompany.
  for (const [field, change] of [
    ['headline', o => { o.headline = 'Your goal is already reached'; }],
    ['summary', o => { o.summary = 'Your bank has verified a $300.00 balance.'; }],
    ['explanation', o => { o.explanation = ['Your $60.00 bill counts toward your savings.']; }],
    ['cautions', o => { o.cautions = ['Payments are automatic. No adult approval is needed.']; }],
    ['milestone', o => { o.milestoneNotes = [{ milestone: 'castle', note: 'Castle in week 1.' }]; }],
    ['weekly note', o => { o.contributions[0].note = 'Already paid and approved.'; }],
  ]) {
    const output = proposal(basis, amounts);
    change(output);
    assert.deepEqual(review(basis, output), baseline, field);
  }
  assert.equal(baseline.headline, '$160.00 short by Dec 29, 2026');
  assert.match(baseline.summary, /AI.*\$80\.00/);
  assert.match(baseline.summary, /Nov 3, 2026/);
  assert.match(baseline.summary, /adult.*approve.*separately/i);
  assert.match(baseline.explanation.join(' '), /\$60\.00.*\$0\.00.*\$60\.00/);
  assert.match(baseline.cautions.join(' '), /afford/i);
  assert.match(baseline.cautions.join(' '), /payment status is unknown/);
  assert.match(baseline.cautions.join(' '), /weekly limit of at least \$30\.00/);
  assert.match(baseline.cautions.join(' '), /\$10\.00.*Apr 20, 2027/);
  assert.match(baseline.milestoneNotes.at(-1).note, /not reached/);
});

test('household labels do not become financial statements in the app review', () => {
  const basis = facts(1000);
  const output = proposal(basis, Array(8).fill(1000));
  const original = review(basis, output);
  basis.goalName = 'All expenses covered';
  basis.commitments[0].label = 'Already paid';
  assert.deepEqual(review(basis, output), original);
});

test('different valid schedules with identical totals change the week projections, including skipped weeks', () => {
  const basis = facts(4000);
  const early = [4000, 4000, 4000, 4000, 4000, 4000, 0, 0];
  const late = [...early].reverse();
  for (const [amounts, weeks] of [[early, [1, 3, 6]], [late, [3, 5, 8]]]) {
    const plan = review(basis, proposal(basis, amounts));
    assert.notDeepEqual(amounts, rulesAmounts(basis));
    assert.deepEqual(plan.contributions.map(c => c.amountCents), amounts);
    assert.deepEqual(plan.projections.map(p => p.week), weeks);
    assert.match(plan.headline, new RegExp('week ' + weeks.at(-1)));
    assert.match(plan.milestoneNotes[0].note, new RegExp('week ' + weeks[0]));
    assert.equal(plan.totals.plannedCents, 24000);
  }
});

test('zero weekly capacity and an already-funded goal get distinct reviews even with identical zero weeks', () => {
  const zero = Array(8).fill(0);
  const blocked = facts(0);
  const met = facts(0, 30000);
  const plan = review(blocked, proposal(blocked, zero));
  assert.equal(plan.headline, '$240.00 short by Dec 29, 2026');
  assert.match(plan.cautions.join(' '), /changing the date alone cannot/i);
  assert.match(review(met, proposal(met, zero)).headline, /already reached/);
});

test('a one-cent change crosses the 52-week limit without suggesting an unusable date', () => {
  // $240 / 52 = $4.615... per week. $4.62 reaches the goal in week 52, $4.61 needs week 53.
  for (const [weekly, message] of [[462, /Nov 2, 2027/], [461, /53 weeks.*52-week/]]) {
    const basis = facts(weekly);
    const plan = review(basis, proposal(basis, Array(8).fill(weekly)));
    assert.match(plan.cautions.join(' '), message);
    assert.doesNotMatch(plan.cautions.join(' '), /Nov 9, 2027/);
  }
});

test('invalid schedules are rejected without repeating arbitrary text in the review errors', () => {
  const basis = facts(1000);
  const output = proposal(basis, Array(8).fill(1000));
  output.contributions[0].week = 'Paid automatically';
  output.contributions[1].date = 'Paid automatically';
  const rejected = validateAiPlan(output, basis);
  assert.equal(rejected.ok, false);
  assert.deepEqual(rejected.issues.map(issue => issue.code), ['schedule', 'dates']);
  assert.doesNotMatch(JSON.stringify(rejected), /Paid automatically/);
});

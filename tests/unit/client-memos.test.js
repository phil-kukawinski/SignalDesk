// Notes on the review page: which dates a repeating note falls on, how it's described to the team, and
// what a saved note may contain.
const ROOT = require('node:path').resolve(__dirname, '../..');
const assert = require('node:assert');
const { cleanMemo, memoOccurrences, describeRepeat, memoEmailWords } = require(ROOT + '/js/client-memos.js');
const on = (memo, from, to) => memoOccurrences(memo, from, to);

assert.deepEqual(on({ date: '2026-12-10' }, '2026-12-01', '2026-12-31'), ['2026-12-10'], 'a one-time note');
assert.deepEqual(on({ date: '2026-11-10' }, '2026-12-01', '2026-12-31'), [], 'a past one-time note');
assert.deepEqual(on({ date: '2026-12-03', repeat: 'weekly' }, '2026-12-01', '2026-12-31'), ['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24', '2026-12-31']);
assert.deepEqual(on({ date: '2026-11-26', repeat: 'every-other-week' }, '2026-12-01', '2026-12-31'), ['2026-12-10', '2026-12-24'], 'every other week keeps its rhythm from the start date');
assert.deepEqual(on({ date: '2026-01-31', repeat: 'monthly' }, '2026-02-01', '2026-05-31'), ['2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31'], 'the 31st falls back to the month’s last day');
assert.deepEqual(on({ date: '2026-12-08', repeat: 'monthly-weekday' }, '2026-12-01', '2027-03-31'), ['2026-12-08', '2027-01-12', '2027-02-09', '2027-03-09'], 'the second Tuesday');
assert.deepEqual(on({ date: '2026-10-29', repeat: 'monthly-weekday' }, '2026-11-01', '2027-01-31'), ['2026-11-26', '2026-12-31', '2027-01-28'], 'a fifth week means the last one');
assert.deepEqual(on({ date: '2026-12-03', repeat: 'weekly', until: '2026-12-17' }, '2026-12-01', '2026-12-31'), ['2026-12-03', '2026-12-10', '2026-12-17'], 'stops on its end date');
assert.deepEqual(on({ date: '2027-01-07', repeat: 'weekly' }, '2026-12-01', '2026-12-31'), [], 'nothing before it starts');

assert.equal(describeRepeat({ date: '2026-12-08', repeat: 'monthly-weekday' }), 'Monthly on the second Tuesday');
assert.equal(describeRepeat({ date: '2026-11-26', repeat: 'every-other-week', until: '2027-03-01' }), 'Every other Thursday, until Mar 1, 2027');
assert.equal(describeRepeat({ date: '2026-12-22', repeat: 'monthly' }), 'Monthly on the 22nd');
assert.equal(describeRepeat({ date: '2026-12-22' }), '');

assert.equal(cleanMemo({ text: '   ' }), null, 'an empty note isn’t saved');
const pinned = cleanMemo({ text: ' Voice: warm, no emoji ', date: '2026-02-30', repeat: 'weekly', remind: 'day-before' });
assert.deepEqual([pinned.text, pinned.date, pinned.repeat, pinned.remind], ['Voice: warm, no emoji', null, 'none', 'none'], 'a bad date makes a pinned note, without repeats or reminders');
const dated = cleanMemo({ id: 'eblast-1', text: 'Schedule the eblast', date: '2026-12-03', repeat: 'every-other-week', until: '2026-11-01', remind: 'same-day' });
assert.deepEqual([dated.id, dated.until, dated.remind], ['eblast-1', null, 'same-day'], 'an end date before the start is dropped');
assert.equal(cleanMemo({ text: 'x'.repeat(5000) }).text.length, 1000);
assert.equal(memoEmailWords('fr').subject('jeudi 3 décembre'), 'Rappel : jeudi 3 décembre');
assert.equal(memoEmailWords('de'), memoEmailWords('en'));
console.log('client memos: ok');

// Client report highlights and "vs. before" text, worked out from the posts.
const ROOT = require('node:path').resolve(__dirname, '../..');
const assert = require('node:assert');
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', SOCIAL_PROFILE_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64') });
const { reportHighlights, changeText } = require(ROOT + '/api/_lib/reports.js');
const row = (platform, engagements, publishedAt, media = null, text = '') => ({ platform, text, media, publishedAt, metrics: { engagements } });
const report = { rows: [
  row('instagram', 300, '2026-10-06T14:00:00Z', 'https://x/v.mp4', 'Big one'), row('instagram', 120, '2026-10-13T14:00:00Z', 'https://x/v2.mp4'),
  row('facebook', 20, '2026-10-08T14:00:00Z', 'https://x/a.jpg'), row('facebook', 20, '2026-10-09T14:00:00Z', 'https://x/b.jpg'),
  row('facebook', 20, '2026-10-20T14:00:00Z'), row('facebook', 20, '2026-10-27T14:00:00Z')
] };
const lines = reportHighlights(report, { totals: { engagements: 400 } });
assert.deepEqual(lines, [
  'Engagement was up 25% on the period before (500, up from 400).',
  'Instagram drove 84% of engagement from 33% of posts.',
  'The top post (“Big one”) on Instagram earned 300 engagements, 3.6× the average post.',
  'Videos averaged 10.5× the engagement of photo posts.',
  'Posts on Tuesdays did best, averaging 115 engagements each.'
]);
assert.deepEqual(reportHighlights({ rows: [] }), [], 'nothing to say without posts');
assert.equal(reportHighlights(report, { totals: { engagements: 1000 } })[0], 'Engagement was down 50% on the period before (500, from 1,000).');
assert.equal(changeText(124, 100), '+24% vs. before');
assert.equal(changeText(5000, 100), 'up from 100');
assert.equal(changeText(4.2, 3.5, { points: true }), '+0.7 pts vs. before');
assert.equal(changeText(5, 0), '');
// Spanish for clients whose brand kit picks it (Brand kit → Language on client pages).
const spanish = reportHighlights(report, { totals: { engagements: 400 } }, { language: 'es' });
assert.equal(spanish.length, lines.length, 'the same highlights in Spanish');
assert.match(spanish[0], /^Las interacciones subieron un \d+% frente al periodo anterior/);
assert.ok(spanish.every((line) => !/ engagement| posts? /.test(line)), spanish.join(' | '));
assert.equal(changeText(124, 100, { language: 'es' }), '+24% frente al periodo anterior');
const { reportWords } = require(ROOT + '/js/report-words.js');
const es = reportWords('es');
assert.equal(es.periodLabel('November 2026'), 'noviembre de 2026');
assert.equal(es.periodLabel('Last 30 days'), 'Últimos 30 días');
assert.equal(es.periodLabel('December 2026 to date'), 'diciembre de 2026 hasta hoy');
assert.equal(es.periodLabel('Nov 3 – Dec 1'), '3 nov – 1 dic');
assert.equal(es.engagementsCount(1), '1 interacción');
assert.equal(es.viewsCount(null), '— vistas');
assert.equal(reportWords('de'), reportWords('en'), 'anything else is English');
assert.deepEqual(Object.keys(es.kpi), Object.keys(reportWords('en').kpi));
// Canadian French, for clients in Ontario and Quebec.
const french = reportHighlights(report, { totals: { engagements: 400 } }, { language: 'fr' });
assert.equal(french.length, lines.length, 'the same highlights in French');
assert.equal(french[0], 'Les interactions ont augmenté de 25 % par rapport à la période précédente (500, comparativement à 400).');
assert.match(french[2], /soit 3,6 fois la moyenne\.$/);
assert.equal(french[4], 'Les publications du mardi ont le mieux fonctionné, avec 115 interactions en moyenne.');
const fr = reportWords('fr');
assert.deepEqual(Object.keys(fr).sort(), Object.keys(reportWords('en')).sort(), 'French has every report word');
assert.deepEqual(Object.keys(fr.kpi), Object.keys(reportWords('en').kpi));
assert.equal(fr.periodLabel('November 2026'), 'novembre 2026');
assert.equal(fr.periodLabel('Last 90 days'), '90 derniers jours');
assert.equal(fr.periodLabel('Nov 3 – Dec 1'), '3 nov. – 1 déc.');
assert.equal(fr.engagementsCount(0), '0 interaction');
assert.equal(fr.engagementsCount(1234).replace(/\s/g, ' '), '1 234 interactions');
assert.equal(changeText(124, 100, { language: 'fr' }), '+24 % par rapport à la période précédente');
assert.equal(changeText(4.2, 3.5, { points: true, language: 'fr' }), '+0,7 pts par rapport à la période précédente');
console.log('report tests passed');

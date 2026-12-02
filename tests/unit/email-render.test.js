// Emails: each platform gets its own unsubscribe code, unsafe content never reaches the HTML, and the
// checks stop an email that would break the rules (no address, no unsubscribe link).
const ROOT = require('node:path').resolve(__dirname, '../..');
const assert = require('node:assert');
const { cleanDoc, renderEmail, checkEmail, PLATFORMS } = require(ROOT + '/js/email-render.js');
const email = { subject: 'News', preheader: 'Inside', doc: { blocks: [
  { type: 'text', text: 'Hi {{first_name}}, **bold** [bad](javascript:alert(1)) [good](https://a.com/?a=1&b=2) <img src=x onerror=1>' },
  { type: 'button', label: 'Go', url: 'https://a.com' }, { type: 'nonsense' }, { type: 'image', image: 'http://plain.example/x.png' }
], footer: { company: 'Harbor', address: '1 Main St' }, theme: { accent: 'red;}' } } };
for (const [key, platform] of Object.entries(PLATFORMS)) {
  const html = renderEmail(email, key);
  if (platform.unsubscribe) assert.ok(html.includes(`href="${platform.unsubscribe}"`), `${key} has its unsubscribe code`);
  assert.ok(html.includes(`Hi ${platform.firstName || 'there'},`), `${key} fills in the first name`);
  assert.ok(!html.includes('{{first_name}}') && !/javascript:|<img src=x|red;}/.test(html), `${key} has nothing unsafe`);
  assert.ok(html.includes('1 Main St') && html.includes('https://a.com/?a=1&amp;b=2'));
}
assert.match(renderEmail(email), /<base target="_blank">/);
assert.ok(!renderEmail(email, 'mailchimp').includes('<base'), 'the preview’s extras aren’t exported');
assert.equal(cleanDoc(email.doc).blocks.length, 3, 'unknown blocks are dropped');
assert.equal(cleanDoc(email.doc).blocks[2].image, '', 'pictures must be https');
assert.equal(cleanDoc({ blocks: Array(100).fill({ type: 'divider' }) }).blocks.length, 60);
assert.ok(renderEmail({ doc: { footer: { address: 'x' }, unsubscribeCode: '"><script>1</script>', blocks: [] } }, 'other').includes('<script') === false, 'a custom code can’t add tags');

const pasted = (html) => ({ subject: 'Hi', preheader: 'p', doc: { mode: 'html', html } });
const cleaned = renderEmail(pasted('<html><body onload="x()"><script>1</script><meta http-equiv="refresh" content="0"><form>f</form><a href="javascript:x">j</a><a href="{{unsubscribe_url}}">u</a></body></html>'), 'mailchimp');
assert.ok(!/script|onload|refresh|<form|javascript/.test(cleaned) && cleaned.includes('href="*|UNSUB|*"'), cleaned);
assert.match(checkEmail(pasted('<p>hi</p>'), 'mailchimp').errors[0], /no unsubscribe link/);
assert.deepEqual(checkEmail(pasted('<a href="*|UNSUB|*">u</a>'), 'mailchimp').errors, [], 'a platform’s own code counts');
const errors = (change, platform = 'mailchimp') => checkEmail({ ...email, ...change }, platform).errors.join(' ');
assert.match(errors({ subject: '' }), /subject/);
assert.match(errors({ doc: { blocks: [{ type: 'text', text: 'x' }], footer: {} } }), /mailing address/);
assert.match(errors({ doc: { blocks: [{ type: 'button', label: 'Go', url: 'example.com' }], footer: { address: 'x' } } }), /full link/);
assert.match(errors({}, 'other'), /unsubscribe code/);
assert.ok(checkEmail({ ...email, doc: { blocks: Array(40).fill({ type: 'text', text: 'x'.repeat(4000) }), footer: { address: 'x' } } }, 'mailchimp').warnings.some((text) => /Gmail/.test(text)));
console.log('email render: ok');

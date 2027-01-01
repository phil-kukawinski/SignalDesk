// A short "New in SignalDesk" note on Home, shown once per device after an update, so people notice
// what changed without a tour. Bump WHATS_NEW.id when the list changes. Brand-new people skip it:
// they get the welcome tour instead.
const WHATS_NEW={id:'2026-12-ai-label',items:[
  'New: Made with AI (Studio → More options) adds Meta’s AI label to the post on Facebook and Instagram, so realistic AI images don’t lose reach. Spreadsheet imports have it too: tick it for every post, or add an ai column.',
  'A dot beside Settings means Setup & health has something to fix. Sign-in notifications and emails now open that account’s card, brand kits can copy from another client, and the Facebook account picker explains how to add a missing Page.',
  'Settings → Setup & health: select a status icon, or the button under a warning, to go straight to the fix. An account opens its card in Social Accounts.',
  'Social Inbox: every client’s tab now shows its own number of messages and comments waiting, so you can see where the rest are without clicking through.',
  'Settings → Brand kits lists every client’s kit, to edit or remove it. Remove brand kit is in the kit itself too, with Undo, and the kit can now rename the client.',
  'Need more room? The button at the top left (or the [ key) shrinks the sidebar to icons, so the calendar gets the space. It remembers your choice.',
  'Coming up on Home now counts only posts about each date, and the ✕ hides a date that isn’t a fit. It stays hidden, and its reminders stop.',
  'Instagram Reels with a PNG cover now publish: the cover is turned into the JPEG Instagram requires. A post that’s going out after Retry now says Publishing instead of Scheduled.',
  'New: Email. Design email campaigns, get the client’s approval on their review link, and export them to Mailchimp, Brevo, Resend, or another platform.',
  'Client pages and reports now come in French (Canadian) as well as Spanish: Brand kit → Language on client pages.',
  'Clients can now Finalize review on their review link, and admins get one email summing up everything they approved, changed, or commented on.',
  'Leave notes on a client’s review page (client card → Review link): pinned notes, dated or repeating reminders with an optional email, and post notes the client can see.',
  'Social Inbox now has direct messages from each client’s Facebook Page and Instagram, one client at a time. Mark a conversation done once it’s handled.'
]};
const WHATS_NEW_KEY='signaldesk-whats-new-seen';
function whatsNewSeen(){try{return localStorage.getItem(WHATS_NEW_KEY)===WHATS_NEW.id;}catch{return true;}}
function markWhatsNewSeen(){try{localStorage.setItem(WHATS_NEW_KEY,WHATS_NEW.id);}catch{/* private window: show it again next time */}}
function renderWhatsNew(){
  const existing=$('#whats-new');
  if(whatsNewSeen()||!cloudFeaturesAvailable()){existing?.remove();return;}
  if(!tourSeen()){markWhatsNewSeen();existing?.remove();return;}
  if(existing)return;
  const anchor=$('#view-overview .attention-strip')||$('#view-overview .stats-grid');if(!anchor)return;
  const note=document.createElement('section');note.id='whats-new';note.className='whats-new';note.setAttribute('aria-label','New in SignalDesk');
  note.innerHTML=`<div><b>New in SignalDesk</b><ul>${WHATS_NEW.items.map(item=>`<li>${escapeHtml(item)}</li>`).join('')}</ul></div><button type="button" class="text-button" data-whats-new-close>Got it</button>`;
  anchor.before(note);
}
document.addEventListener('click',event=>{if(!event.target.closest('[data-whats-new-close]'))return;markWhatsNewSeen();$('#whats-new')?.remove();});

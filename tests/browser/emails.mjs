// Email: make one from a template, edit blocks, see the checks, send it to the client, find it on the
// calendar, and export it. Then the client's review page shows it and approves the version it showed.
export default async ({ send, evaluate, wait, log, sampleData }) => {
  await send('Network.setBlockedURLs', { urls: ['*supabase.co*'] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: new URL('../../index.html', import.meta.url).href }); await wait(3000);
  await sampleData();
  const fail = (message) => log.push('[exception] ' + message);
  await evaluate(`document.querySelector('#auth-dialog')?.open&&document.querySelector('#auth-dialog').close();(()=>{
    cloudFeaturesAvailable=()=>true;activeUser={id:'u',email:'owner@pkworks.co'};activeWorkspace={id:'w',name:'PK Works'};currentRole='admin';
    serverPosts=[];serverPostsLoadedAt=Date.now();window.__calls=[];window.__row=null;window.__n=0;
    callSocialApi=async body=>{__calls.push(body);if(body.action==='posts')return{posts:[]};if(body.action==='autopilot')return{feeds:[],items:[]};if(body.action==='emails')return{emails:__row?[__row]:[]};if(body.action==='email-notes')return{notes:[]};
      if(body.action==='email-save'){__n+=1;__row={...(__row||{id:'e1',clientId:body.clientId,status:'draft',clientStatus:null}),title:body.title,subject:body.subject,preheader:body.preheader,doc:JSON.parse(JSON.stringify(body.doc)),platform:body.platform,scheduledFor:body.scheduledFor||null,updatedAt:'v'+__n};return{email:{...__row}};}
      if(body.action==='email-test')return{sent:body.to,failed:[]};if(body.action==='email-ask'){__n+=1;__row={...__row,status:'review',updatedAt:'v'+__n};return{email:{...__row},url:'https://x.test/review.html#t=abc',sent:body.to,failed:[]};}if(body.action==='email-status'){__n+=1;__row={...__row,status:body.status,updatedAt:'v'+__n};return{email:{...__row}};}return{};};
  })()`);
  await evaluate(`showView('emails')`); await wait(300);
  if (!/No emails yet/.test(await evaluate(`document.querySelector('#emails-body').textContent`))) fail('the empty page');
  await evaluate(`clients[0].brand={...clients[0].brand,colors:['#7a2e1f','#113355'],headingFont:'playfair-display',bodyFont:'lato',emailStyle:'bold'};clients[0].website='https://harbor.example'`);
  await evaluate(`openNewEmail();document.querySelector('[data-email-template="newsletter"]').click()`); await wait(500);
  const first = JSON.parse(await evaluate(`JSON.stringify({blocks:document.querySelectorAll('#email-blocks [data-block]').length,check:document.querySelector('#email-check').textContent,frame:document.querySelector('#email-frame').contentDocument.body.textContent.includes('Hi Alex')})`));
  if (first.blocks !== 9 || !/Add a subject line/.test(first.check) || !/mailing address/.test(first.check) || !first.frame) fail('a new newsletter: ' + JSON.stringify(first));
  const look = JSON.parse(await evaluate(`JSON.stringify({style:emailOpen.doc.theme.style,accent:emailOpen.doc.theme.accent,order:emailOpen.doc.blocks.slice(0,3).map(b=>b.type),url:emailOpen.doc.blocks.find(b=>b.type==='button').url,html:document.querySelector('#email-frame').srcdoc.includes('Playfair+Display')})`));
  if (look.style !== 'bold' || look.accent !== '#7a2e1f' || look.order.join() !== 'header,heading,image' || look.url !== 'https://harbor.example' || !look.html) fail('brand look: ' + JSON.stringify(look));
  await evaluate(`emailOpen.doc.theme.accent='#000000';clients[0].brand.emailStyle='friendly';document.querySelector('[data-email-brand]').click()`); await wait(200);
  if (await evaluate(`emailOpen.doc.theme.accent+emailOpen.doc.theme.style+emailOpen.doc.blocks[1].align`) !== '#7a2e1ffriendlycenter') fail('Match the brand kit');
  // Fill it in: blocks move and go, edits save on their own.
  await evaluate(`(()=>{const set=(selector,value)=>{const el=document.querySelector(selector);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));};set('[data-ef="subject"]','December news');set('[data-ef="preheader"]','Inside');set('[data-eo="address"]','1 Main St');set('[data-ef="scheduledFor"]','2027-01-07T10:00');
    emailOpen.doc.blocks=[emailOpen.doc.blocks[0],emailOpen.doc.blocks[1],emailOpen.doc.blocks.find(b=>b.type==='text')];renderEmailBlocks();while(document.querySelectorAll('#email-blocks [data-block]').length>3)document.querySelector('#email-blocks [data-block]:last-child [data-block-remove]').click();
    document.querySelector('[data-block-add="button"]').click();set('#email-blocks [data-block]:last-child [data-eb="label"]','Shop');set('#email-blocks [data-block]:last-child [data-eb="url"]','https://example.com');document.querySelector('#email-blocks [data-block]:last-child [data-block-move="-1"]').click();})()`); await wait(2200);
  const edited = JSON.parse(await evaluate(`JSON.stringify({types:__row.doc.blocks.map(b=>b.type),subject:__row.subject,check:document.querySelector('#email-check').textContent,state:document.querySelector('#email-save-state').textContent})`));
  if (edited.types.join() !== 'header,heading,button,text' || edited.subject !== 'December news' || !/Ready to export/.test(edited.check) || edited.state !== 'Saved') fail('editing: ' + JSON.stringify(edited));
  await evaluate(`document.querySelector('[data-email-test]').click()`); await wait(300);
  if (await evaluate(`document.querySelector('#email-test-to').value`) !== 'owner@pkworks.co') fail('a test starts with your address');
  await evaluate(`document.querySelector('#email-test-form').requestSubmit()`); await wait(300);
  if (!/Sent to owner@pkworks.co/.test(await evaluate(`document.querySelector('#email-test-message').textContent`))) fail('sends a test');
  await evaluate(`document.querySelector('[data-email-test-close]').click()`); await wait(100);
  // Send for approval, then the calendar shows it and opens it.
  await evaluate(`clients[0].reports={emails:'dana@client.com'};document.querySelector('[data-email-ask]').click()`); await wait(300);
  if (await evaluate(`document.querySelector('#email-ask-to').value`) !== 'dana@client.com') fail('the client’s address is filled in');
  await evaluate(`document.querySelector('#email-ask-to').value='oops';document.querySelector('#email-ask-form').requestSubmit()`); await wait(100);
  if (!/isn’t an email address/.test(await evaluate(`document.querySelector('#email-ask-message').textContent`))) fail('checks the address');
  await evaluate(`document.querySelector('#email-ask-to').value='dana@client.com';document.querySelector('#email-ask-form').requestSubmit()`); await wait(300);
  if (!/Emailed to dana@client.com/.test(await evaluate(`document.querySelector('#email-ask-dialog').textContent`))) fail('says who was emailed');
  await evaluate(`document.querySelector('[data-email-ask-close]').click()`); await wait(100);
  if (!/Waiting for/.test(await evaluate(`document.querySelector('.email-status-line').textContent`))) fail('sent to the client');
  await evaluate(`document.querySelector('[data-email-back]').click()`); await wait(300);
  await evaluate(`calCursor=new Date(2027,0,7);calView='month';showView('calendar')`); await wait(500);
  if (await evaluate(`document.querySelector('[data-email-event="e1"]')?.textContent.includes('Email:')`) !== true) fail('the calendar shows the email');
  await evaluate(`document.querySelector('[data-email-event="e1"]').click()`); await wait(400);
  if (await evaluate(`document.querySelector('#view-emails').classList.contains('active')&&emailOpen?.id`) !== 'e1') fail('the calendar opens the email');
  // Export uses the platform's code and records it.
  await evaluate(`window.__copied='';Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{__copied=t}},configurable:true});document.querySelector('[data-email-status="approved"]').click()`); await wait(400);
  await evaluate(`document.querySelector('[data-email-export]').click()`); await wait(300);
  await evaluate(`document.querySelector('[data-email-take="html"]').click()`); await wait(300);
  const out = JSON.parse(await evaluate(`JSON.stringify({unsub:__copied.includes('*|UNSUB|*'),address:__copied.includes('1 Main St'),recorded:__calls.some(c=>c.action==='email-exported')})`));
  if (!out.unsub || !out.address || !out.recorded) fail('export: ' + JSON.stringify(out));
  await evaluate(`document.querySelector('#email-export-dialog').close();emailDirty=false`);

  // Delete from the list, after a question.
  await evaluate(`document.querySelector('[data-email-back]').click()`); await wait(300);
  await evaluate(`document.querySelector('.email-row-delete').click()`); await wait(200);
  if (!/review link/.test(await evaluate(`document.querySelector('#confirm-dialog').textContent`))) fail('deleting asks first');
  await evaluate(`document.querySelector('#confirm-dialog [value=yes]').click()`); await wait(300);
  if (await evaluate(`emailRows.length+'|'+__calls.filter(c=>c.action==='email-delete').map(c=>c.id)`) !== '0|e1') fail('delete from the list');
  // The brand kit keeps the fonts and layout, and shows a sample.
  await evaluate(`openBrandKit(clients[0].id)`); await wait(400);
  await evaluate(`(()=>{const el=document.querySelector('#brand-email-style');el.value='editorial';el.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(300);
  if (await evaluate(`document.querySelector('#brand-sample').srcdoc.includes('What’s new')&&/magazine/.test(document.querySelector('#brand-email-about').textContent)`) !== true) fail('brand kit sample');
  await evaluate(`document.querySelector('#brand-form').requestSubmit()`); await wait(200);
  if (await evaluate(`[clients[0].brand.emailStyle,clients[0].brand.headingFont,clients[0].brand.bodyFont].join()`) !== 'editorial,playfair-display,lato') fail('brand kit saves the look');

  // The client's review page.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if(location.pathname.endsWith('review.html')){window.__sent=[];window.fetch=async(url,init)=>{const body=JSON.parse(init.body);__sent.push(body);const reply=p=>({ok:true,json:async()=>p});if(body.action==='load')return reply({client:{name:'Harbor',language:'fr',initials:'H',color:'#336699',logo:''},workspace:'PK Works',expiresAt:null,campaign:'',memos:{pinned:[],dated:[]},posts:[{kind:'email',id:'1'.repeat(36),title:'December',subject:'News',preheader:'Inside',html:'<!doctype html><html><head></head><body><script>parent.__ran=1</script><h1>Hello</h1></body></html>',version:'v9',scheduledFor:new Date(Date.now()+864e5).toISOString(),status:'waiting',clientStatus:null,campaign:'',versions:[],notes:[]}]});return reply({ok:true});};}` });
  await send('Page.navigate', { url: new URL('../../review.html', import.meta.url).href + '?email#t=' + 'c'.repeat(43) }); await wait(1000);
  for (let tries = 0; tries < 20 && !await evaluate(`document.querySelector('.review-email iframe')?.contentDocument?.querySelector('h1')?1:0`); tries += 1) await wait(250);
  const review = JSON.parse(await evaluate(`JSON.stringify({kind:document.querySelector('.review-kind')?.textContent,h1:document.querySelector('.review-email iframe')?.contentDocument?.querySelector('h1')?.textContent,ran:window.__ran||0,intro:document.querySelector('#review-intro').textContent,bulk:document.querySelector('#review-approve-all').hidden})`));
  if (review.kind !== 'Courriel' || review.h1 !== 'Hello' || review.ran || review.intro !== '0 publications à venir et 1 courriel dans les 60 prochains jours, 1 en attente de votre approbation.' || !review.bulk) fail('review page: ' + JSON.stringify(review));
  await evaluate(`document.querySelector('#review-name').value='Ana';document.querySelector('[data-decision="approved"]').click()`); await wait(700);
  const decided = await evaluate(`JSON.stringify(__sent.filter(b=>b.action==='decide').map(b=>[b.kind,b.version,b.decision]))`);
  if (decided !== '[["email","v9","approved"]]') fail('approving an email: ' + decided);
};

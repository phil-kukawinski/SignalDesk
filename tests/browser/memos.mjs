// Notes on the review page. In the app: a pinned note and a repeating dated note with a reminder are
// added from the client's review link dialog and saved on the client. On the client's review page: the
// pinned note sits above the posts, dated notes slot in among the posts by date, and a team note
// marked "Show to client" appears on its post.
export default async ({ send, evaluate, wait, log, sampleData }) => {
  await send('Network.setBlockedURLs', { urls: ['*supabase.co*'] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1300, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: new URL('../../index.html', import.meta.url).href }); await wait(3000);
  await sampleData();
  const fail = (message) => log.push('[exception] ' + message);
  await evaluate(`document.querySelector('#auth-dialog')?.open&&document.querySelector('#auth-dialog').close();(()=>{
    cloudFeaturesAvailable=()=>true;activeUser={id:'u',email:'owner@pkworks.co'};activeWorkspace={id:'w',name:'PK Works'};currentRole='admin';
    serverPosts=[];serverPostsLoadedAt=Date.now();scheduleDraftSave=()=>{};window.__saves=0;scheduleWorkspaceSave=()=>{__saves+=1;};
    clients[0].memos=[];clients[0].reports={...(clients[0].reports||{}),emails:'dana@client.com'};
    callSocialApi=async(body)=>body.action==='review-links'?{links:[]}:{};
  })()`);

  // The app: open the client's review link dialog and add two notes.
  await evaluate(`openReviewLinks(clients[0].id)`); await wait(300);
  const empty = await evaluate(`JSON.stringify({list:document.querySelector('#memo-list').textContent,dated:document.querySelector('[data-memo-dated]').hidden,remindOff:document.querySelector('#memo-remind').disabled})`);
  if (empty !== JSON.stringify({ list: 'No notes yet.', dated: true, remindOff: false })) fail('memo form at first: ' + empty);
  await evaluate(`document.querySelector('#memo-text').value='Voice: warm and plain, no emoji.';document.querySelector('#memo-form').requestSubmit()`); await wait(100);
  await evaluate(`(()=>{const set=(id,value)=>{const el=document.querySelector(id);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));};
    document.querySelector('#memo-text').value='Schedule the eblast in Mailchimp.';set('#memo-when','date');set('#memo-date','2026-12-03');set('#memo-repeat','every-other-week');
    const box=document.querySelector('#memo-remind');box.checked=true;box.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(50);
  const form = await evaluate(`JSON.stringify({options:[...document.querySelectorAll('#memo-repeat option')].map(o=>o.textContent),until:document.querySelector('[data-memo-until]').hidden,hint:document.querySelector('#memo-remind-hint').textContent})`);
  const f = JSON.parse(form);
  if (f.options.join('|') !== 'Doesn’t repeat|Every Thursday|Every other Thursday|Monthly on the 3rd|Monthly on the first Thursday' || f.until || !/dana@client\.com/.test(f.hint)) fail('dated memo form: ' + form);
  await evaluate(`document.querySelector('#memo-form').requestSubmit()`); await wait(100);
  const saved = await evaluate(`JSON.stringify({memos:clients[0].memos.map(m=>[m.text.slice(0,8),m.date,m.repeat,m.remind]),saves:__saves,rows:[...document.querySelectorAll('#memo-list .memo-row small')].map(s=>s.textContent.split(' · ')[0])})`);
  if (saved !== JSON.stringify({ memos: [['Voice: w', null, 'none', 'none'], ['Schedule', '2026-12-03', 'every-other-week', 'day-before']], saves: 2, rows: ['Pinned at the top', 'Every other Thursday'] })) fail('saved memos: ' + saved);
  // Editing keeps the note's place; deleting asks first.
  await evaluate(`document.querySelector('[data-memo-edit]').click()`); await wait(50);
  await evaluate(`document.querySelector('#memo-text').value='Voice: warm, plain, and local.';document.querySelector('#memo-form').requestSubmit()`); await wait(100);
  if (await evaluate(`clients[0].memos.map(m=>m.text).join('|')`) !== 'Voice: warm, plain, and local.|Schedule the eblast in Mailchimp.') fail('editing a memo');
  await evaluate(`document.querySelectorAll('[data-memo-delete]')[1].click()`); await wait(200);
  await evaluate(`document.querySelector('#confirm-dialog [value=yes]').click()`); await wait(200);
  if (await evaluate(`clients[0].memos.length`) !== 1) fail('deleting a memo');
  await evaluate(`document.querySelector('#review-dialog').close()`);

  // The client's review page.
  const day = (offset) => { const d = new Date(Date.now() + offset * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if(location.pathname.endsWith('review.html')){window.fetch=async(url,init)=>{const body=JSON.parse(init.body);const reply=p=>({ok:true,json:async()=>p});if(body.action==='load')return reply({client:{name:'Harbor Coffee',language:'en',initials:'HC',color:'#336699',logo:''},workspace:'PK Works',expiresAt:null,campaign:'',memos:{pinned:[{id:'v',text:'Voice: warm and plain.'}],dated:[{id:'e',text:'Schedule the eblast.',date:'${day(1)}'},{id:'e',text:'Schedule the eblast.',date:'${day(15)}'}]},posts:[{id:'0'.repeat(36),title:'Latte art',scheduledFor:new Date('${day(3)}T12:00:00').toISOString(),status:'waiting',clientStatus:null,campaign:'',versions:[{platform:'instagram',label:'Instagram',text:'Latte!',media:[]}],notes:[{author:'Phil',body:'Is noon OK?',team:true}]}]});return reply({ok:true});};}` });
  await send('Page.navigate', { url: new URL('../../review.html', import.meta.url).href + '?memos#t=' + 'b'.repeat(43) }); await wait(800);
  for (let tries = 0; tries < 20 && !await evaluate(`document.querySelectorAll('#review-list .review-card').length`); tries += 1) await wait(250);
  const page = await evaluate(`JSON.stringify({pinned:document.querySelector('#review-pinned').textContent,order:[...document.querySelector('#review-list').children].map(el=>el.classList.contains('review-memo')?'memo':'post'),team:document.querySelector('.team-note')?.textContent})`);
  if (page !== JSON.stringify({ pinned: 'Notes from the teamVoice: warm and plain.', order: ['memo', 'post', 'memo'], team: 'From the teamPhilIs noon OK?' })) fail('review page memos: ' + page);
  const intro = await evaluate(`document.querySelector('#review-intro').textContent`);
  if (intro !== '1 upcoming post in the next 60 days, 1 waiting for your approval.') fail('no end date in the intro: ' + intro);
  await evaluate(`reviewLanguage('fr')`); await wait(100);
  const introFr = await evaluate(`document.querySelector('#review-intro').textContent`);
  if (introFr !== '1 publication à venir dans les 60 prochains jours, 1 en attente de votre approbation.') fail('French intro without an end date: ' + introFr);
  // Waiting for you shows posts only.
  await evaluate(`document.querySelector('[data-filter="waiting"]').click()`); await wait(100);
  if (await evaluate(`document.querySelectorAll('#review-list .review-memo').length`) !== 0) fail('dated notes show under Upcoming only');
};

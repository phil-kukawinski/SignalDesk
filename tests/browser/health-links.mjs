// Setup & health: a status icon goes where the fix is. A connected account's icon opens that client's
// Social Accounts and points at the network's card; database problems link to the Supabase SQL editor.
export default async ({ send, evaluate, wait, log, sampleData }) => {
  await send('Network.setBlockedURLs', { urls: ['*supabase.co*'] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1300, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: new URL('../../index.html', import.meta.url).href }); await wait(3000);
  await sampleData();
  const fail = (message) => log.push('[exception] ' + message);
  await evaluate(`document.querySelector('#auth-dialog')?.open&&document.querySelector('#auth-dialog').close();(()=>{
    cloudFeaturesAvailable=()=>true;activeUser={id:'u',email:'owner@pkworks.co'};activeWorkspace={id:'w',name:'PK Works'};currentRole='admin';serverPosts=[];serverPostsLoadedAt=Date.now();scheduleWorkspaceSave=()=>{};window.__calls=[];
    const soon=new Date(Date.now()+86400000).toISOString();
    callSocialApi=async body=>{__calls.push(body);
      if(body.action==='system-status')return{checkedAt:new Date().toISOString(),counts:{ok:1,warn:1,error:1},problems:[],checks:[
        {group:'core',key:'database',label:'Database',status:'error',detail:'Missing: emails.',fix:'Copy the latest supabase/schema.sql into the Supabase SQL Editor and run it.'},
        {group:'accounts',key:'c1',label:clients[1].name+' · Instagram',status:'ok',detail:'Fine.',fix:'',clientId:clients[1].id,platform:'instagram'},
        {group:'accounts',key:'c2',label:clients[0].name+' · X',status:'warn',detail:'PK Works: sign-in expires Jan 1.',fix:'Reconnect it before then.',clientId:clients[0].id,platform:'twitter'}]};
      if(body.action==='accounts')return{accounts:[{platform:'twitter',provider:'direct',linked:true,status:'active',displayName:'PK Works',expiresAt:soon},{platform:'instagram',provider:'direct',linked:true,status:'active',displayName:'PK Works'}],integrations:{x:true,meta:true}};
      if(body.action==='posts')return{posts:[]};return{};};
  })();showView('settings')`); await wait(300);
  await evaluate(`document.querySelector('[data-settings-go="health"]').click()`); await wait(500);
  const rows = JSON.parse(await evaluate(`JSON.stringify({links:document.querySelectorAll('#health-body .health-icon-link').length,sql:document.querySelector('#health-body a.health-icon-link')?.href||'',fixes:[...document.querySelectorAll('#health-body .health-fix')].map(b=>b.textContent.trim())})`));
  if (rows.links !== 3 || !/supabase\.com\/dashboard\/project\/zuckwjjzhrcesrzbfdak\/sql\/new/.test(rows.sql) || rows.fixes.join('|') !== 'Open the Supabase SQL editor →|Reconnect in Social Accounts →') fail('health links: ' + JSON.stringify(rows));
  await evaluate(`[...document.querySelectorAll('#health-body [data-health-account]')].find(b=>b.dataset.platform==='twitter').click()`); await wait(1200);
  const went = JSON.parse(await evaluate(`JSON.stringify({view:document.querySelector('#view-social-accounts').classList.contains('active'),client:document.querySelector('#accounts-client-select').value,asked:__calls.filter(c=>c.action==='accounts').map(c=>c.clientId).pop(),flash:document.querySelector('[data-account-platform="twitter"]')?.classList.contains('is-flash')})`));
  if (!went.view || went.client !== await evaluate(`clients[0].name`) || went.asked !== await evaluate(`clients[0].id`) || !went.flash) fail('the X icon opens its card: ' + JSON.stringify(went));
  // The sidebar dot shows while something is broken or needs a look.
  if (await evaluate(`document.querySelector('.sidebar .nav-item[data-view="settings"] .nav-dot')?.dataset.level||''`) !== 'error') fail('Settings shows a dot for a broken check');
  await evaluate(`setHealthDot({counts:{ok:3}})`);
  if (await evaluate(`!!document.querySelector('.sidebar .nav-dot')`)) fail('the dot goes away when all is well');
  // A sign-in notification opens the account's card.
  await evaluate(`markNotificationsRead=async()=>{};showView('overview');notificationItems=[{id:'n1',type:'connection_expiring',category:'publishing',title:'Reconnect X',body:'',view:'social-accounts',data:{clientId:clients[0].id,platform:'twitter'},created_at:new Date().toISOString()}];renderNotifications();document.querySelector('[data-notification="n1"]').click()`); await wait(1200);
  if (!await evaluate(`document.querySelector('#view-social-accounts').classList.contains('active')&&document.querySelector('[data-account-platform="twitter"]')?.classList.contains('is-flash')`)) fail('the notification opens the X card');
  // Connecting Facebook: the chooser says how to add a missing Page.
  await evaluate(`openConnectChooser('s1',{clientId:clients[0].id,candidates:[{key:'facebook:1',platform:'facebook',displayName:'PK Works'}]})`); await wait(200);
  if (!/Edit previous settings/.test(await evaluate(`document.querySelector('#connect-options').textContent`))) fail('the chooser explains a missing Page');
  await evaluate(`document.querySelector('#connect-dialog').close();openConnectChooser('s2',{clientId:clients[0].id,candidates:[{key:'linkedin:1',platform:'linkedin',displayName:'PK'}]})`); await wait(100);
  if (/Edit previous settings/.test(await evaluate(`document.querySelector('#connect-options').textContent`))) fail('the Page tip is only for Facebook and Instagram');
  await evaluate(`document.querySelector('#connect-dialog').close()`);
  log.push('health links checked');
};

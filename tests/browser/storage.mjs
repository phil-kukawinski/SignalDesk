// Storage limits and the offers at a limit (docs/pricing-plan.md, steps 2 and 3): the admin banner at
// 95%, "Storage is full" before an upload, Free up space (kept files can't be picked; deleting asks
// first), the client-limit offer on Free, and client reports in Spanish.
export default async ({ send, evaluate, wait, log, sampleData }) => {
  await send('Network.setBlockedURLs', { urls: ['*supabase.co*'] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: new URL('../../index.html', import.meta.url).href }); await wait(3000);
  await sampleData();
  const fail = (message) => log.push('[exception] ' + message);
  const GB = 1073741824;
  await evaluate(`document.querySelector('#auth-dialog')?.open&&document.querySelector('#auth-dialog').close();(()=>{
    cloudFeaturesAvailable=()=>true;activeUser={id:'u',email:'owner@pkworks.co'};activeWorkspace={id:'w',name:'PK Works'};currentRole='admin';
    serverPosts=[];serverPostsLoadedAt=Date.now();scheduleDraftSave=()=>{};scheduleWorkspaceSave=()=>{};
    window.__used=${1.92 * GB};window.__calls=[];
    callSocialApi=async(body)=>{__calls.push(body);
      if(body.action==='billing')return{enabled:true,plan:'free',status:'active',prices:{pro:true,business:true},storageStep:25,limits:{clients:2,storageBytes:${2 * GB},postsPerDay:150,aiPerDay:30},usage:{storageBytes:__used,postsToday:0,postsThisMonth:0,aiToday:0},credits:{monthly:20,promotional:0,purchased:0}};
      if(body.action==='storage-files')return{used:__used,limit:${2 * GB},files:[
        {path:'u/big.mp4',size:${1.2 * GB},at:'2026-11-02T12:00:00Z',url:'https://example.test/big.mp4',uses:['Published post'],kept:false},
        {path:'u/draft.jpg',size:${0.5 * GB},at:'2026-11-20T12:00:00Z',url:'https://example.test/draft.jpg',uses:['Draft'],kept:true},
        {path:'u/old.jpg',size:${0.2 * GB},at:'2026-10-01T12:00:00Z',url:'https://example.test/old.jpg',uses:[],kept:false}]};
      if(body.action==='storage-delete')return{deleted:body.paths.length,kept:0,used:${0.7 * GB},limit:${2 * GB}};
      return{};};
  })()`);

  // 95%: the banner for admins, the stronger version.
  await evaluate(`billingInfo=null;loadBillingInfo().then(renderStorageNotice)`); await wait(200);
  const banner = await evaluate(`(()=>{const bar=document.querySelector('#storage-banner');return bar?{full:bar.classList.contains('full'),text:bar.textContent,free:!!bar.querySelector('[data-free-space]'),more:!!bar.querySelector('[data-billing-item="storage"]')}:null;})()`);
  if (!banner?.full || !/96% full/.test(banner.text) || !banner.free || !banner.more) fail('95% storage banner: ' + JSON.stringify(banner));
  if (await evaluate(`storageFull()`)) fail('storage under the limit should allow uploads');

  // 100%: uploads stop with the offer instead of an error.
  await evaluate(`__used=${2.05 * GB};billingInfo.usage.storageBytes=__used;storageFull()`); await wait(100);
  const full = await evaluate(`(()=>{const d=document.querySelector('#limit-dialog');return d?.open?{title:d.querySelector('h2').textContent,free:!!d.querySelector('[data-free-space]'),more:d.textContent.includes('Get 25 GB more')}:null;})()`);
  if (full?.title !== 'Storage is full' || !full.free || !full.more) fail('storage full offer: ' + JSON.stringify(full));

  // Free up space: from the offer; kept files can't be picked; the button shows the size; deleting confirms first.
  await evaluate(`document.querySelector('#limit-dialog [data-free-space]').click()`); await wait(300);
  const list = await evaluate(`(()=>[...document.querySelectorAll('#space-list .space-row')].map(row=>({size:row.querySelector('b').textContent,uses:row.querySelector('small').textContent,disabled:row.querySelector('input').disabled})))()`);
  if (list.length !== 3 || !list[1].disabled || list[0].disabled || list[0].size !== '1.2 GB' || !/Not used by anything/.test(list[2].uses)) fail('Free up space list: ' + JSON.stringify(list));
  if (await evaluate(`document.querySelector('#limit-dialog').open`)) fail('the offer closes when Free up space opens');
  await evaluate(`(()=>{const boxes=document.querySelectorAll('#space-list input');boxes[0].click();boxes[2].click();})()`); await wait(50);
  const label = await evaluate(`document.querySelector('[data-space-delete]').textContent`);
  if (label !== 'Delete 2 (1.4 GB)') fail('delete button label: ' + label);
  await evaluate(`document.querySelector('[data-space-delete]').click()`); await wait(200);
  if (!await evaluate(`document.querySelector('#confirm-dialog')?.open&&/can’t be restored/.test(document.querySelector('#confirm-dialog').textContent)`)) fail('deleting asks first');
  await evaluate(`document.querySelector('#confirm-dialog [value=yes]').click()`); await wait(300);
  const sent = await evaluate(`JSON.stringify(__calls.find(call=>call.action==='storage-delete')?.paths)`);
  if (sent !== JSON.stringify(['u/big.mp4', 'u/old.jpg'])) fail('deleted paths: ' + sent);
  if (await evaluate(`document.querySelectorAll('#space-list .space-row').length`) !== 1) fail('deleted files leave the list');
  if (await evaluate(`!!document.querySelector('#storage-banner')`)) fail('the banner goes once storage is back under 80%');
  await evaluate(`document.querySelector('[data-space-close]').click()`);

  // The client limit on Free offers Pro and Business instead of an error.
  await evaluate(`openClientDialog()`); await wait(300);
  const clientsOffer = await evaluate(`(()=>{const d=document.querySelector('#limit-dialog');return d?.open?{title:d.querySelector('h2').textContent,pro:!!d.querySelector('[data-billing-item="pro"]'),business:!!d.querySelector('[data-billing-item="business"]'),form:document.querySelector('#client-dialog').open}:null;})()`);
  if (clientsOffer?.title !== 'Your Free plan includes 2 clients' || !clientsOffer.pro || !clientsOffer.business || clientsOffer.form) fail('client limit offer: ' + JSON.stringify(clientsOffer));
  await evaluate(`document.querySelector('[data-limit-close]').click()`);

  // A client set to Spanish gets the report page and PDF in Spanish.
  const report = await evaluate(`(()=>{const client={...clients[0],language:'es'},period={label:'November 2026'},data={report:{postCount:2,totals:{views:900,reach:500,engagements:60,engagementRate:12,likes:40,comments:10,shares:5,clicks:5},rows:[{platform:'instagram',text:'Hola',publishedAt:'2026-11-03T12:00:00Z',metrics:{views:600,engagements:40}},{platform:'facebook',text:'',publishedAt:'2026-11-05T12:00:00Z',metrics:{views:300,engagements:20}}]},previous:{postCount:1,totals:{views:450,engagementRate:10}},highlights:[]};
    const html=reportHtml({client,period,campaign:'',data});return{es:['Mejores publicaciones','Por red','Vistas','Tasa de interacción','noviembre de 2026','+100% frente al periodo anterior','+2 pts frente al periodo anterior'].filter(word=>!html.includes(word)),en:['Top posts','By network','vs. before','Posts published'].filter(word=>html.includes(word)),pdf:reportPdfBlob({client,period,data}).size};})()`);
  if (report.es.length || report.en.length || !(report.pdf > 1000)) fail('Spanish report: ' + JSON.stringify(report));
  const french = await evaluate(`(()=>{const client={...clients[0],language:'fr'},period={label:'November 2026'},data={report:{postCount:2,totals:{views:900,reach:500,engagements:60,engagementRate:12,likes:40,comments:10,shares:5,clicks:5},rows:[{platform:'instagram',text:'Bonjour',publishedAt:'2026-11-03T12:00:00Z',metrics:{views:600,engagements:40}}]},previous:{postCount:1,totals:{views:450}},highlights:[]};
    const html=reportHtml({client,period,campaign:'',data});return{fr:['lang="fr-CA"','Meilleures publications','Par réseau','Taux d’interaction','novembre 2026','+100 % par rapport à la période précédente','Rapport sur les médias sociaux'].filter(word=>!html.includes(word)),en:['Top posts','By network','vs. before'].filter(word=>html.includes(word)),pdf:reportPdfBlob({client,period,data}).size};})()`);
  if (french.fr.length || french.en.length || !(french.pdf > 1000)) fail('French report: ' + JSON.stringify(french));
};

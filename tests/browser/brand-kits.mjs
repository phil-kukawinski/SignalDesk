// Brand kits: Settings lists every client's kit to edit or remove; the dialog removes one too, with Undo.
export default async ({ send, evaluate, wait, log, sampleData }) => {
  await send('Network.setBlockedURLs', { urls: ['*supabase.co*'] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: new URL('../../index.html', import.meta.url).href }); await wait(3000);
  await sampleData();
  const fail = (message) => log.push('[exception] ' + message);
  await evaluate(`document.querySelector('#auth-dialog')?.open&&document.querySelector('#auth-dialog').close();currentRole='admin';clients[1].brand={voice:'Warm',colors:['#aa3311','#112233']};confirmAction=async()=>true;showView('settings')`); await wait(400);
  await evaluate(`document.querySelector('[data-settings-go="brand"]').click()`); await wait(300);
  const list = JSON.parse(await evaluate(`JSON.stringify({rows:document.querySelectorAll('.brand-kit-row').length,remove:document.querySelectorAll('[data-kit-remove]').length,second:document.querySelectorAll('.brand-kit-row')[1].textContent,shown:document.querySelector('#brand-kits-panel').classList.contains('is-current')})`));
  if (list.rows !== 5 || list.remove !== 1 || !/Voice · Colors/.test(list.second) || !list.shown) fail('the Settings list: ' + JSON.stringify(list));
  // Edit from Settings: the description can be cleared, and untouched default colors aren't saved.
  await evaluate(`document.querySelector('[data-kit-edit]').click()`); await wait(300);
  if (!await evaluate(`document.querySelector('#brand-dialog').open&&document.querySelector('#brand-remove').hidden`)) fail('Edit opens the kit, with no Remove when empty');
  await evaluate(`document.querySelector('#brand-desc').value='';document.querySelector('#brand-form button[type=submit]').click()`); await wait(300);
  if (await evaluate(`clients[0].desc+'|'+clients[0].brand.colors.length+'|'+hasBrandKit(clients[0])`) !== '|0|false') fail('saving an empty kit');
  // Remove from the list, then Undo.
  await evaluate(`document.querySelector('[data-kit-remove]').click()`); await wait(300);
  if (await evaluate(`JSON.stringify(clients[1].brand)`) !== '{}' || await evaluate(`document.querySelectorAll('[data-kit-remove]').length`) !== 0) fail('Remove');
  await evaluate(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Undo')?.click()`); await wait(300);
  if (await evaluate(`clients[1].brand.voice`) !== 'Warm') fail('Undo');
  // Remove from the dialog; colors changed in the dialog do save.
  await evaluate(`openBrandKit(clients[1].id)`); await wait(300);
  if (await evaluate(`document.querySelector('#brand-remove').hidden`)) fail('Remove shows in the dialog');
  await evaluate(`document.querySelector('#brand-remove').click()`); await wait(300);
  if (await evaluate(`document.querySelector('#brand-dialog').open`) || await evaluate(`JSON.stringify(clients[1].brand)`) !== '{}') fail('Remove in the dialog');
  await evaluate(`openBrandKit(clients[2].id);const c=document.querySelector('#brand-color-1');c.value='#00ff00';c.dispatchEvent(new Event('input'));document.querySelector('#brand-form button[type=submit]').click()`); await wait(300);
  if (await evaluate(`clients[2].brand.colors[0]`) !== '#00ff00') fail('picked colors save');
  // Rename: duplicates are refused; posts and approvals follow the new name.
  await evaluate(`savedPosts.unshift({id:'p-r',title:'Rum post',client:clients[2].name,status:'Draft'});approvals.unshift({id:'a-r',title:'Rum post',client:clients[2].name,status:'In Review'});window.__old=clients[2].name;openBrandKit(clients[2].id);document.querySelector('#brand-name').value=clients[0].name.toUpperCase();document.querySelector('#brand-form button[type=submit]').click()`); await wait(300);
  if (!/already have a client/.test(await evaluate(`document.querySelector('#brand-message').textContent`)) || !await evaluate(`document.querySelector('#brand-dialog').open`)) fail('a duplicate name is refused');
  await evaluate(`document.querySelector('#brand-name').value='  Revere   American Rum ';document.querySelector('#brand-form button[type=submit]').click()`); await wait(500);
  const renamed = JSON.parse(await evaluate(`JSON.stringify({name:clients[2].name,initials:clients[2].initials,post:savedPosts.find(p=>p.id==='p-r').client,approval:approvals.find(a=>a.id==='a-r').client,old:savedPosts.some(p=>p.client===__old),card:document.querySelector('#client-grid')?.textContent.includes('Revere American Rum')||document.querySelector('#brand-kits-list').textContent.includes('Revere American Rum'),option:[...document.querySelector('#client-select').options].some(o=>o.value==='Revere American Rum')})`));
  if (renamed.name !== 'Revere American Rum' || renamed.initials !== 'RA' || renamed.post !== 'Revere American Rum' || renamed.approval !== 'Revere American Rum' || renamed.old || !renamed.card || !renamed.option) fail('rename: ' + JSON.stringify(renamed));
  // Copy from another client fills the fields for review, but keeps this client's logo and saves nothing yet.
  await evaluate(`clients[3].brand={voice:'Bold and bright',requiredHashtags:'#Sister',colors:['#123456','#abcdef'],headingFont:'lato',logo:'https://x.test/a.png',people:['partner']};clients[4].brand={logo:'https://x.test/mine.png'};openBrandKit(clients[4].id)`); await wait(300);
  if (await evaluate(`document.querySelector('#brand-copy-row').hidden`) || !await evaluate(`[...document.querySelector('#brand-copy').options].some(o=>o.value===clients[3].id)`)) fail('Copy from lists clients with a kit');
  await evaluate(`const s=document.querySelector('#brand-copy');s.value=clients[3].id;s.dispatchEvent(new Event('change'))`); await wait(200);
  const copied = JSON.parse(await evaluate(`JSON.stringify({voice:document.querySelector('#brand-voice').value,tags:document.querySelector('#brand-hashtags').value,color:document.querySelector('#brand-color-1').value,font:document.querySelector('#brand-heading-font').value,logo:document.querySelector('#brand-logo').value,people:document.querySelector('#brand-people').value,saved:clients[4].brand.voice||'',lit:document.querySelectorAll('#brand-form .ai-filled').length})`));
  if (copied.voice !== 'Bold and bright' || copied.tags !== '#Sister' || copied.color !== '#123456' || copied.font !== 'lato' || copied.logo !== 'https://x.test/mine.png' || copied.people !== 'partner' || copied.saved || copied.lit < 5) fail('Copy from: ' + JSON.stringify(copied));
  await evaluate(`document.querySelector('#brand-form button[type=submit]').click()`); await wait(300);
  if (await evaluate(`clients[4].brand.voice+'|'+clients[4].brand.logo+'|'+clients[4].brand.colors[0]`) !== 'Bold and bright|https://x.test/mine.png|#123456') fail('the copied kit saves with its own logo');
  log.push('brand kits checked');
};

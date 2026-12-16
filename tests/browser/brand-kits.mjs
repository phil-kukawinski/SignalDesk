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
  log.push('brand kits checked');
};

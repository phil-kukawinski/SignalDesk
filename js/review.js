// Client review page: loads a client's upcoming posts with the private token in the URL fragment.
(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const hash = new URLSearchParams(location.hash.slice(1)), token = hash.get('t') || '', campaign = hash.get('campaign') || '';
  const NAME_KEY = 'signaldesk-review-name';
  let posts = [], filter = 'upcoming', approveArmed = false;
  const approvable = () => posts.filter((post) => !post.clientStatus && post.kind !== 'email');
  const BATCH = 25;
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const toast = (message) => { const el = $('#review-toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('show'), 3200); };
  try { $('#review-name').value = localStorage.getItem(NAME_KEY) || ''; } catch { /* storage unavailable */ }
  $('#review-name').addEventListener('change', (event) => { try { localStorage.setItem(NAME_KEY, event.target.value.trim()); } catch { /* storage unavailable */ } });

  async function api(payload) {
    const response = await fetch('/api/review', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, ...payload }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Something went wrong. Try again.');
    return result;
  }

  // Notes from the team: pinned ones above the posts, dated ones (repeats included) among the posts on their date.
  let memos = { pinned: [], dated: [] };
  const localDay = (at) => { const date = new Date(at); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; };
  function memoCard(memo) {
    const when = new Date(`${memo.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    return `<aside class="review-memo"><div class="review-memo-head"><span class="review-memo-label">Note from the team</span><time>${escapeHtml(when)}</time></div><p>${escapeHtml(memo.text)}</p></aside>`;
  }
  function renderPinned() {
    const box = $('#review-pinned');
    box.hidden = !memos.pinned.length;
    box.innerHTML = memos.pinned.length ? `<h2>Notes from the team</h2>${memos.pinned.map((memo) => `<p>${escapeHtml(memo.text)}</p>`).join('')}` : '';
  }
  // Posts with the dated notes slotted in by day; a note comes before that day's posts.
  function withMemos(shown) {
    if (filter !== 'upcoming' || !memos.dated.length) return shown.map((post) => ({ post }));
    const items = [], pending = [...memos.dated];
    for (const post of shown) {
      const day = localDay(post.scheduledFor);
      while (pending.length && pending[0].date <= day) items.push({ memo: pending.shift() });
      items.push({ post });
    }
    return [...items, ...pending.map((memo) => ({ memo }))];
  }

  // Finalize review: after the first response, a bar reminds the client to send the team one summary email.
  let responses = 0;
  function noteResponse(count = 1) {
    responses += count;
    const bar = $('#finish-bar');
    bar.hidden = false;
    $('#finish-bar-text').textContent = `${responses} response${responses === 1 ? '' : 's'} so far. Finalize when you’re done.`;
    $('#finish-status').textContent = '';
  }
  async function finishReview() {
    const name = $('#review-name').value.trim();
    if (!name) { toast('Add your name at the top first.'); $('#review-name').focus(); return; }
    const buttons = document.querySelectorAll('[data-finish]');
    buttons.forEach((button) => { button.disabled = true; });
    try {
      await api({ action: 'finish', name, comment: $('#finish-note').value.trim() });
      responses = 0;
      $('#finish-bar').hidden = true;
      $('#finish-note').value = '';
      $('#finish-status').textContent = 'Sent. The team got one email with your review. Thank you!';
      toast('Review sent to the team. Thank you!');
    } catch (error) {
      toast(error.message);
    }
    buttons.forEach((button) => { button.disabled = false; });
  }

  function chip(post) {
    if (post.clientStatus === 'approved') return '<span class="review-chip approved">You approved</span>';
    if (post.clientStatus === 'changes_requested') return '<span class="review-chip changes">Changes requested</span>';
    return post.status === 'waiting' ? '<span class="review-chip waiting">Waiting for your approval</span>' : '<span class="review-chip">Scheduled</span>';
  }

  function versionHtml(version) {
    return `<p class="review-copy">${escapeHtml(version.text)}</p>${mediaThumbsHtml(version.media, { className: 'large' })}`;
  }

  function renderApproveAll() {
    const button = $('#review-approve-all'), count = approvable().length;
    button.hidden = count < 2;
    button.textContent = approveArmed ? `Yes, approve all ${count}` : `Approve all ${count}`;
    button.classList.toggle('armed', approveArmed);
  }

  async function approveAll(button) {
    const name = $('#review-name').value.trim();
    if (!name) { toast('Add your name at the top first.'); $('#review-name').focus(); return; }
    if (!approveArmed) { approveArmed = true; renderApproveAll(); return; }
    const items = approvable(), total = items.length;
    button.disabled = true;
    let released = 0;
    try {
      for (let index = 0; index < total; index += BATCH) {
        const chunk = items.slice(index, index + BATCH), last = index + BATCH >= total;
        button.textContent = `Approving… ${Math.min(index + BATCH, total)} of ${total}`;
        const result = await api({ action: 'approve-many', postIds: chunk.map((post) => post.id), name, comment: '', notify: last, total });
        released += result.released;
        chunk.forEach((post) => { post.clientStatus = 'approved'; post.notes.push({ author: name, body: '', decision: 'approved' }); });
        noteResponse(chunk.length);
      }
      toast(released ? `Approved ${total}. ${released === 1 ? 'One is' : `${released} are`} now scheduled.` : `Approved ${total}. Thank you!`);
    } catch (error) {
      toast(error.message);
    }
    approveArmed = false;
    button.disabled = false;
    render();
  }

  // Upcoming and Waiting leave out what the client approved; those move to the Approved tab.
  const isApproved = (post) => post.clientStatus === 'approved';
  const FILTERS = { upcoming: (post) => !isApproved(post), waiting: (post) => !isApproved(post) && post.status === 'waiting', approved: isApproved };
  function renderCounts() {
    Object.entries(FILTERS).forEach(([key, test]) => { const count = posts.filter(test).length, el = $(`#count-${key}`); if (el) el.textContent = count ? String(count) : ''; });
  }
  function emptyText() {
    if (!posts.length) return 'No upcoming posts right now. Check back later.';
    if (filter === 'approved') return 'Nothing approved yet. Posts you approve move here.';
    return posts.some(isApproved) && !posts.some((post) => !isApproved(post)) ? 'Everything is approved. Thank you! Approved posts are under Approved.' : 'Nothing is waiting for your approval.';
  }
  function render() {
    renderApproveAll();
    renderCounts();
    const list = $('#review-list');
    const shown = posts.filter(FILTERS[filter] || FILTERS.upcoming);
    const items = withMemos(shown);
    if (!shown.length) {
      list.innerHTML = `<div class="review-empty">${emptyText()}</div>${items.map((item) => memoCard(item.memo)).join('')}`;
      return;
    }
    list.innerHTML = items.map(({ post, memo }) => {
      if (memo) return memoCard(memo);
      const when = new Date(post.scheduledFor).toLocaleString(undefined, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      const notes = post.notes.map((note) => (note.team
        ? `<li class="team-note"><span class="team-label">From the team</span><b>${escapeHtml(note.author)}</b><span class="team-body">${escapeHtml(note.body)}</span></li>`
        : `<li><b>${escapeHtml(note.author)}</b> ${note.decision === 'approved' ? 'approved' : note.decision === 'changes_requested' ? 'asked for changes' : 'commented'}${note.body ? `: ${escapeHtml(note.body)}` : ''}</li>`)).join('');
      return `<article class="review-card" data-post="${escapeHtml(post.id)}">
        <div class="review-card-head"><div>${post.kind === 'email' ? '<span class="review-kind">Email</span>' : ''}<h2>${escapeHtml(post.title || 'Untitled post')}</h2><time>${escapeHtml(when)}${post.campaign ? ` · ${escapeHtml(post.campaign)}` : ''}</time></div>${chip(post)}</div>
        ${post.kind === 'email' ? emailHtml(post) : `<div class="review-tabs" role="tablist">${post.versions.map((version, index) => `<button type="button" role="tab" class="${index ? '' : 'active'}" data-version="${index}">${escapeHtml(version.label)}</button>`).join('')}</div>
        <div class="review-version">${post.versions[0] ? versionHtml(post.versions[0]) : ''}</div>`}
        ${notes ? `<ul class="review-notes">${notes}</ul>` : ''}
        <div class="review-actions"><textarea placeholder="Comments or requested changes (optional for approval)" maxlength="2000" aria-label="Comment"></textarea>
          <div class="review-buttons">${isApproved(post) ? '' : '<button type="button" class="approve" data-decision="approved">✓ Approve</button>'}<button type="button" data-decision="changes_requested">Request changes</button><button type="button" data-comment>Comment only</button></div></div>
      </article>`;
    }).join('');
    // Emails go in a sandboxed frame: no scripts or forms, and links open in a new tab.
    list.querySelectorAll('iframe[data-email]').forEach((frame) => {
      const item = posts.find((post) => post.id === frame.dataset.email);
      frame.addEventListener('load', () => { try { frame.style.height = `${Math.min(6000, frame.contentDocument.documentElement.scrollHeight + 4)}px`; } catch { /* keeps its default height */ } });
      frame.srcdoc = item.html;
    });
  }
  function emailHtml(post) {
    return `<div class="review-email"><p class="review-email-line"><b>Subject</b> <span>${escapeHtml(post.subject)}</span></p>${post.preheader ? `<p class="review-email-line"><b>Preview text</b> <span>${escapeHtml(post.preheader)}</span></p>` : ''}<iframe data-email="${escapeHtml(post.id)}" title="Email preview" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe></div>`;
  }

  document.addEventListener('click', async (event) => {
    if (event.target.closest('[data-finish]')) { finishReview(); return; }
    const approveButton = event.target.closest('#review-approve-all');
    if (approveButton) { approveAll(approveButton); return; }
    if (approveArmed) { approveArmed = false; renderApproveAll(); }
    const filterButton = event.target.closest('[data-filter]');
    if (filterButton) {
      filter = filterButton.dataset.filter;
      document.querySelectorAll('[data-filter]').forEach((button) => button.classList.toggle('active', button === filterButton));
      render();
      return;
    }
    const card = event.target.closest('[data-post]');
    if (!card) return;
    const post = posts.find((item) => item.id === card.dataset.post);
    const tab = event.target.closest('[data-version]');
    if (tab) {
      card.querySelectorAll('[data-version]').forEach((button) => button.classList.toggle('active', button === tab));
      $('.review-version', card).innerHTML = versionHtml(post.versions[Number(tab.dataset.version)]);
      return;
    }
    const button = event.target.closest('[data-decision],[data-comment]');
    if (!button) return;
    const name = $('#review-name').value.trim();
    if (!name) { toast('Add your name at the top first.'); $('#review-name').focus(); return; }
    const comment = $('textarea', card).value.trim();
    const buttons = card.querySelectorAll('.review-buttons button');
    buttons.forEach((item) => { item.disabled = true; });
    try {
      if (button.dataset.decision) {
        const result = await api({ action: 'decide', postId: post.id, decision: button.dataset.decision, name, comment, ...(post.kind ? { kind: post.kind, version: post.version } : {}) });
        post.clientStatus = button.dataset.decision;
        toast(button.dataset.decision === 'approved' ? (result.released ? 'Approved. It’s now scheduled.' : 'Approved. Thank you!') : 'Sent to the team. Thank you!');
      } else {
        await api({ action: 'comment', postId: post.id, name, comment, ...(post.kind ? { kind: post.kind } : {}) });
        toast('Comment sent.');
      }
      post.notes.push({ author: name, body: comment, decision: button.dataset.decision || null });
      noteResponse();
      // An approved post slides out of Upcoming and into the Approved tab.
      const leaving = button.dataset.decision === 'approved' && filter !== 'approved';
      if (leaving && !matchMedia('(prefers-reduced-motion: reduce)').matches) { card.classList.add('leaving'); renderCounts(); await new Promise((done) => setTimeout(done, 320)); }
      render();
    } catch (error) {
      toast(error.message);
      buttons.forEach((item) => { item.disabled = false; });
    }
  });

  // Client portal: Posts (above), Results for the last 30 days, and Send files.
  const number = (value) => (value === null || value === undefined ? '—' : value >= 10000 ? `${Math.round(value / 100) / 10}k` : value.toLocaleString('en-US'));
  let resultsLoaded = false;
  function showPortal(name) {
    document.querySelectorAll('[data-portal]').forEach((tab) => { const on = tab.dataset.portal === name; tab.classList.toggle('active', on); tab.setAttribute('aria-selected', String(on)); });
    ['posts', 'results', 'files'].forEach((key) => { $(`#portal-${key}`).hidden = key !== name; });
    if (name === 'results' && !resultsLoaded) loadResults();
  }
  async function loadResults() {
    resultsLoaded = true;
    try {
      const data = await api({ action: 'results' });
      $('#results-intro').textContent = data.posts ? `The last ${data.days} days on your connected accounts: ${data.posts} post${data.posts === 1 ? '' : 's'}.` : `No posts in the last ${data.days} days yet.`;
      $('#results-grid').innerHTML = data.posts ? [['Posts', data.posts], ['Views', data.views], ['Reached', data.reach], ['Engagements', data.engagements]].map(([label, value]) => `<div class="results-card"><b>${number(value)}</b><small>${label}</small></div>`).join('') + `<p class="results-networks">${data.networks.map((item) => `${escapeHtml(item.network)}: ${item.count}`).join(' · ')}</p>` : '';
      $('#results-top').innerHTML = data.top.length ? `<h2 class="results-heading">Top posts</h2>${data.top.map((post) => `<div class="results-post"><small>${escapeHtml(post.network)} · ${new Date(post.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} · ${number(post.engagements)} engagements</small><p>${escapeHtml(post.text) || '(no caption)'}</p>${post.url ? `<a href="${escapeHtml(post.url)}" target="_blank" rel="noopener noreferrer">View the post</a>` : ''}</div>`).join('')}` : '';
    } catch (error) { resultsLoaded = false; $('#results-intro').textContent = error.message; }
  }
  document.addEventListener('click', (event) => { const tab = event.target.closest('[data-portal]'); if (tab) showPortal(tab.dataset.portal); });
  $('#files-input').addEventListener('change', (event) => {
    const files = [...event.target.files];
    $('#files-label').textContent = files.length ? `${files.length} file${files.length === 1 ? '' : 's'} chosen: ${files.slice(0, 3).map((file) => file.name).join(', ')}${files.length > 3 ? '…' : ''}` : 'Choose photos or videos';
    $('#files-send').disabled = !files.length;
  });
  $('#files-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const files = [...$('#files-input').files], status = $('#files-status'), button = $('#files-send');
    const name = $('#review-name').value.trim();
    if (!name) { toast('Add your name at the top first.'); $('#review-name').focus(); return; }
    if (!files.length) return;
    if (files.length > 10) { status.textContent = 'Send up to 10 files at a time.'; return; }
    button.disabled = true;
    try {
      status.textContent = 'Getting ready…';
      const { uploads } = await api({ action: 'upload-start', name, note: $('#files-note').value.trim(), files: files.map((file) => ({ name: file.name, type: file.type, size: file.size })) });
      for (const [index, slot] of uploads.entries()) {
        status.textContent = `Sending ${index + 1} of ${uploads.length}…`;
        const response = await fetch(slot.uploadUrl, { method: 'PUT', headers: { 'content-type': files[index].type || 'application/octet-stream', 'x-upsert': 'false' }, body: files[index] });
        if (!response.ok) throw new Error(`${files[index].name} didn’t upload. Try again.`);
      }
      const done = await api({ action: 'upload-done', name, paths: uploads.map((slot) => slot.path) });
      status.textContent = `Sent ${done.arrived} file${done.arrived === 1 ? '' : 's'}. Thank you!`;
      $('#files-form').reset(); $('#files-label').textContent = 'Choose photos or videos';
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = !$('#files-input').files.length; }
  });

  (async () => {
    if (!token) {
      $('#review-client').textContent = 'Link incomplete';
      $('#review-intro').textContent = 'This review link is missing its code. Open the full link you were sent.';
      return;
    }
    try {
      const data = await api({ action: 'load', campaign });
      posts = data.posts;
      memos = { pinned: data.memos?.pinned || [], dated: data.memos?.dated || [] };
      if (data.client.language !== 'en' && window.reviewLanguage) window.reviewLanguage(data.client.language);
      document.title = `${data.client.name} · Content review`;
      $('#review-client').textContent = data.client.name;
      $('#review-workspace').textContent = `Content review from ${data.workspace}`;
      const logo = $('#review-logo');
      if (data.client.logo) logo.style.backgroundImage = `url("${data.client.logo.replace(/"/g, '%22')}")`;
      else logo.textContent = data.client.initials || data.client.name.slice(0, 2);
      if (/^#[0-9a-f]{6}$/i.test(data.client.color)) logo.style.backgroundColor = data.client.color;
      const mail = posts.filter((post) => post.kind === 'email').length, social = posts.length - mail;
      const waiting = posts.filter((post) => post.status === 'waiting' && post.clientStatus !== 'approved').length;
      $('#review-intro').textContent = `${data.campaign ? `${data.campaign}: ` : ''}${social} upcoming post${social === 1 ? '' : 's'}${mail ? ` and ${mail} email${mail === 1 ? '' : 's'}` : ''}${data.campaign ? '' : ' in the next 60 days'}${waiting ? `, ${waiting} waiting for your approval` : ''}.${data.expiresAt ? ` This link works until ${new Date(data.expiresAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}.` : ''}`;
      $('#review-filter').hidden = !posts.length;
      renderPinned();
      render();
      $('#portal-tabs').hidden = Boolean(data.campaign);
      const feed = `${location.origin}/api/review?format=ics&t=${encodeURIComponent(token)}`;
      $('#portal-calendar-link').href = feed.replace(/^https?:/, 'webcal:');
      $('#portal-calendar').hidden = !posts.length;
      $('#review-finish').hidden = !posts.length;
    } catch (error) {
      $('#review-client').textContent = 'Review unavailable';
      $('#review-intro').textContent = error.message;
    }
  })();
})();

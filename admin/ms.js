// Marketing Studio dashboard: approvals (mobile-first, batch), board, calendar, campaigns,
// gallery, activity, agents and brand. Everything goes through the `studio` callable; the
// registry has no client rules. Nothing here is brand-specific.

export function initStudio(h) {
  const { $, $$, esc, view, toast, errMsg, fmt, crumbs, project, call, isAdmin, onCleanup, PLATFORMS, PKEYS, uploadMedia } = h;
  const seat = () => (h.seat ? h.seat() : null);
  const S = (pid, action, extra = {}) => call('studio', { brandId: pid, action, ...extra });
  const T = (pid, tool, args = {}) => S(pid, 'tool', { tool, args });
  const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const STAGES = ['PLANNED', 'ASSIGNED', 'IN_PRODUCTION', 'BLOCKED', 'SUBMITTED', 'REVISION_REQUESTED', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'FAILED', 'MEASURED', 'ARCHIVED'];
  const LABEL = {
    PLANNED: 'Planned', ASSIGNED: 'Assigned', IN_PRODUCTION: 'In production', SUBMITTED: 'For review', REVISION_REQUESTED: 'Revision requested',
    APPROVED: 'Approved', SCHEDULED: 'Scheduled', PUBLISHED: 'Published', MEASURED: 'Measured', ARCHIVED: 'Archived', FAILED: 'Failed', BLOCKED: 'Blocked',
  };
  const TONE = { SUBMITTED: 'accent', APPROVED: 'ok', SCHEDULED: 'ok', PUBLISHED: 'ok', MEASURED: 'ok', FAILED: 'bad', BLOCKED: 'warn', REVISION_REQUESTED: 'warn' };
  const stageChip = (s) => `<span class="chip ${TONE[s] || ''}">${esc(LABEL[s] || s)}</span>`;
  const who = (id) => esc(String(id || '').replace(/^agent:/, '').replace(/^user:.*/, 'person'));
  const sevChip = (f) => `<span class="chip ${f.severity === 'block' ? 'bad' : f.severity === 'warn' ? 'warn' : ''}" title="${esc(f.code)}">${esc(f.message)}</span>`;
  const media = (a, cls = '') =>
    !a?.url ? `<div class="ms-ph ${cls}">${esc(a?.assetId || 'no file')}</div>`
      : String(a.contentType || '').startsWith('video') ? `<video class="${cls}" src="${esc(a.url)}" controls muted playsinline preload="metadata"></video>`
        : `<img class="${cls}" src="${esc(a.url)}" alt="${esc(a.title || a.assetId)}" loading="lazy">`;
  const busy = async (btn, fn) => {
    const t = btn.textContent;
    btn.disabled = true;
    btn.textContent = '…';
    try {
      return await fn();
    } catch (e) {
      toast(errMsg(e), true);
      const f = e?.details?.findings;
      if (f?.length) toast(f.filter((x) => x.severity === 'block').map((x) => x.message).join(' · '), true);
      return undefined;
    } finally {
      btn.disabled = false;
      btn.textContent = t;
    }
  };

  // ------------------------------------------------------------- main view with tabs

  const TABS = [['approvals', 'Approvals'], ['board', 'Board'], ['calendar', 'Calendar'], ['campaigns', 'Campaigns'], ['gallery', 'Gallery'], ['activity', 'Activity'], ['agents', 'Agents'], ['brand', 'Brand']];

  async function viewMS(pid, q) {
    if (seat()) return viewSeat(pid, q);
    const p = await project(pid);
    const tab = q.get('tab') || 'approvals';
    crumbs([['Projects', '#/'], [p.name, `#/p/${pid}`], ['Marketing Studio']]);
    document.body.classList.add('wide-ms');
    onCleanup(() => document.body.classList.remove('wide-ms'));
    view.innerHTML = `<div class="spread"><div><h1>Marketing Studio</h1><p class="lede">Campaigns, creative and approvals for ${esc(p.name)}, made with your AI team.</p></div>
      <button class="btn ghost" id="msRefresh">Refresh</button></div>
      <nav class="ms-tabs" id="msTabs">${TABS.map(([k, l]) => `<a href="#/p/${pid}/ms?tab=${k}" class="${k === tab ? 'on' : ''}" data-k="${k}">${l}<span class="n" data-n="${k}"></span></a>`).join('')}</nav>
      <div id="msBody"><p class="muted">Loading…</p></div>`;
    $('#msRefresh').onclick = () => viewMS(pid, q);
    const [meR, dash] = await Promise.all([S(pid, 'me'), S(pid, 'dashboard')]);
    const n = dash.approvals.length;
    if (n) $('[data-n=approvals]').textContent = n;
    if (dash.failed.length + dash.blocked.length) $('[data-n=activity]').textContent = dash.failed.length + dash.blocked.length;
    const ctx = { pid, me: meR, dash, q };
    const body = $('#msBody');
    const fn = { approvals: tabApprovals, board: tabBoard, calendar: tabCalendar, campaigns: tabCampaigns, gallery: tabGallery, activity: tabActivity, agents: tabAgents, brand: tabBrand }[tab] || tabApprovals;
    await fn(body, ctx);
  }

  // ------------------------------------------------------------- approvals

  async function tabApprovals(el, { pid, me, dash }) {
    const list = dash.approvals;
    const pushBox = me.canApprove && h.notifyPanel ? '<div id="pushBox"></div>' : '';
    const afterDraw = () => {
      if (pushBox) h.notifyPanel($('#pushBox'));
      if (me.canApprove) h.badge?.(list.length);
    };
    if (!list.length) {
      el.innerHTML = `${pushBox}<div class="empty">Nothing waiting for review.</div>${upcomingBlock(pid, dash)}`;
      afterDraw();
      return;
    }
    el.innerHTML = `${pushBox}${me.canApprove ? '' : '<div class="banner info">You can review and comment; approving needs the Approver role.</div>'}
      <div class="ms-batch" id="batch" hidden><span id="bn">0 selected</span><button class="btn primary" id="bApprove">Approve selected</button></div>
      <div class="ms-approvals">${list.map((x) => approvalCard(pid, x, me)).join('')}</div>`;
    const sel = () => $$('[data-pick]:checked').map((c) => c.dataset.pick);
    $$('[data-pick]').forEach((c) => (c.onchange = () => {
      const s = sel();
      $('#batch').hidden = !s.length;
      $('#bn').textContent = `${s.length} selected`;
    }));
    $('#bApprove').onclick = (e) => busy(e.target, async () => {
      const r = await T(pid, 'approve_content', { contentIds: sel() });
      const bad = (r.results || []).filter((x) => !x.ok);
      toast(bad.length ? `${r.results.length - bad.length} approved; ${bad.map((x) => `${x.contentId}: ${x.error}`).join(' · ')}` : `${r.results.length} approved.`, !!bad.length);
      viewMS(pid, new URLSearchParams('tab=approvals'));
    });
    bindReviewButtons(el, pid, () => viewMS(pid, new URLSearchParams('tab=approvals')));
    afterDraw();
  }

  function approvalCard(pid, x, me) {
    const blocks = x.compliance.filter((f) => f.severity !== 'info');
    return `<article class="ms-card">
      <div class="ms-media">${x.assets.length ? x.assets.map((a) => media(a)).join('') : '<div class="ms-ph">Text only</div>'}</div>
      <div class="ms-copy">
        <div class="meta">${me.canApprove && x.canApprove ? `<label class="check sm"><input type="checkbox" data-pick="${esc(x.id)}"></label>` : ''}
          <a href="#/p/${pid}/ms/c/${esc(x.id)}" class="mono">${esc(x.id)} ${esc(x.versionId || '')}</a> · ${esc(x.platforms.map((k) => PLATFORMS[k]?.label || k).join(', ') || 'no platforms')} · by ${who(x.assignee)}</div>
        <h3>${esc(x.title)}</h3>
        ${x.headline ? `<p class="ms-headline">${esc(x.headline)}</p>` : ''}
        <div class="txt">${esc(x.caption)}${x.cta ? `\n\n${esc(x.cta)}` : ''}</div>
        ${Object.keys(x.variants).length ? `<details class="small"><summary>${Object.keys(x.variants).length} platform version(s)</summary>${Object.entries(x.variants).map(([k, v]) => `<p><b>${esc(PLATFORMS[k]?.label || k)}</b>: ${esc(v.caption || '')}</p>`).join('')}</details>` : ''}
        ${x.altText ? `<p class="small muted">Alt: ${esc(x.altText)}</p>` : '<p class="small" style="color:var(--warn)">No alt text</p>'}
        <div class="chips">${blocks.length ? blocks.map(sevChip).join('') : '<span class="chip ok">Brand checks passed</span>'}${x.scheduledFor ? `<span class="chip">Planned ${fmt(x.scheduledFor)}</span>` : ''}</div>
        <div class="ms-revise" data-rev-box="${esc(x.id)}" hidden><textarea placeholder="What should change?"></textarea><button class="btn sm" data-send-rev="${esc(x.id)}">Send back</button></div>
        <div class="acts">${me.canApprove && x.canApprove ? `<button class="btn primary" data-approve="${esc(x.id)}" data-v="${esc(x.versionId)}">Approve</button>` : ''}
          <button class="btn" data-revise="${esc(x.id)}">Request changes</button><a class="btn ghost" href="#/p/${pid}/ms/c/${esc(x.id)}">Open</a></div>
      </div></article>`;
  }

  function bindReviewButtons(el, pid, after) {
    $$('[data-approve]', el).forEach((b) => (b.onclick = () => busy(b, async () => {
      await T(pid, 'approve_content', { contentId: b.dataset.approve, versionId: b.dataset.v });
      toast(`${b.dataset.approve} approved.`);
      after();
    })));
    $$('[data-revise]', el).forEach((b) => (b.onclick = () => {
      const box = $(`[data-rev-box="${b.dataset.revise}"]`, el);
      box.hidden = !box.hidden;
      if (!box.hidden) $('textarea', box).focus();
    }));
    $$('[data-send-rev]', el).forEach((b) => (b.onclick = () => busy(b, async () => {
      const note = $('textarea', b.parentElement).value.trim();
      if (!note) throw new Error('Say what should change.');
      await T(pid, 'request_revision', { contentId: b.dataset.sendRev, note });
      toast('Sent back for changes.');
      after();
    })));
  }

  function upcomingBlock(pid, dash) {
    if (!dash.upcoming.length) return '';
    return `<h2>Going out next</h2><div class="list">${dash.upcoming.slice(0, 8).map((x) => row(pid, x, fmt(x.scheduledFor))).join('')}</div>`;
  }
  const row = (pid, x, right = '') => `<a class="ms-row" href="#/p/${pid}/ms/c/${esc(x.id)}"><span class="mono small">${esc(x.id)}</span><span class="t">${esc(x.title)}</span>${stageChip(x.stage)}<span class="muted small">${esc(right)}</span></a>`;

  // ------------------------------------------------------------- board

  async function tabBoard(el, { pid, me, dash, q }) {
    const showArchived = q.get('archived') === '1';
    const stages = STAGES.filter((s) => showArchived || s !== 'ARCHIVED');
    const by = Object.fromEntries(stages.map((s) => [s, []]));
    for (const i of dash.items) by[i.stage]?.push(i);
    el.innerHTML = `<div class="row" style="margin-bottom:12px">${me.tools.includes('create_assignment') ? '<button class="btn primary" id="newItem">New item</button>' : ''}
      <a class="btn ghost sm" href="#/p/${pid}/ms?tab=board${showArchived ? '' : '&archived=1'}">${showArchived ? 'Hide' : 'Show'} archived</a></div>
      <div id="newForm"></div>
      <div class="ms-board">${stages.map((s) => `<section><h4>${esc(LABEL[s])} <span class="muted">${by[s].length}</span></h4>${by[s]
        .map((x) => `<a class="ms-tile" href="#/p/${pid}/ms/c/${esc(x.id)}"><span class="mono small">${esc(x.id)}${x.revision ? ` v${x.revision}` : ''}</span><b>${esc(x.title)}</b>
          <span class="small muted">${who(x.assignee) || 'unassigned'}${x.dueAt ? ` · due ${fmt(x.dueAt)}` : ''}</span>${x.priority === 'P1' ? '<span class="chip bad">P1</span>' : ''}</a>`).join('')}</section>`).join('')}</div>`;
    $('#newItem')?.addEventListener('click', () => newItemForm($('#newForm'), pid));
  }

  async function newItemForm(el, pid) {
    const [agents, camps, chars] = await Promise.all([S(pid, 'agents.list'), T(pid, 'list_campaigns'), S(pid, 'characters.list')]);
    el.innerHTML = `<form class="section" id="nf"><h3>New content item</h3>
      <label class="f"><span>Title</span><input type="text" name="title" required maxlength="200"></label>
      <label class="f"><span>Brief</span><textarea name="brief"></textarea></label>
      <div class="ms-form-grid">
        <label class="f"><span>Campaign</span><select name="campaignId"><option value="">-</option>${camps.campaigns.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>
        <label class="f"><span>Assign to</span><select name="assignee"><option value="">Nobody yet</option>${agents.agents.filter((a) => a.active !== false).map((a) => `<option value="agent:${esc(a.id)}">${esc(a.name)} (${esc(a.brands[pid]?.title || '')})</option>`).join('')}</select></label>
        <label class="f"><span>Due</span><input type="datetime-local" name="dueAt"></label>
        <label class="f"><span>Priority</span><select name="priority"><option>P2</option><option>P1</option><option>P3</option></select></label>
        <label class="f"><span>Category</span><input type="text" name="category" placeholder="e.g. conceptual"></label>
        <label class="f"><span>People</span><select name="people"><option value="none">No people</option><option value="fresh">Fresh one-off cast</option></select></label>
      </div>
      <div class="f"><span class="small muted">Recurring characters</span><div class="row">${(chars.characters || []).map((c) => `<label class="check"><input type="checkbox" name="char" value="${esc(c.id)}">${esc(c.name || c.id)}</label>`).join('') || '<span class="muted small">None</span>'}</div></div>
      <div class="f"><span class="small muted">Platforms</span><div class="row">${PKEYS.map((k) => `<label class="check"><input type="checkbox" name="plat" value="${k}">${PLATFORMS[k].label}</label>`).join('')}</div></div>
      <div class="row" style="justify-content:flex-end"><button class="btn primary">Create</button></div></form>`;
    $('#nf').onsubmit = (e) => {
      e.preventDefault();
      const f = e.target;
      const v = (n) => f.elements.namedItem(n).value.trim();
      busy(f.querySelector('button.primary'), async () => {
        const r = await T(pid, 'create_assignment', {
          title: v('title'), brief: v('brief') || undefined, campaignId: v('campaignId') || undefined, assignee: v('assignee') || undefined,
          dueAt: v('dueAt') ? `${v('dueAt')}` : undefined, timezone: TZ, priority: v('priority'), category: v('category') || undefined,
          cast: { people: v('people'), characters: $$('[name=char]:checked', f).map((c) => c.value) },
          platforms: $$('[name=plat]:checked', f).map((c) => c.value),
        });
        toast(`Created ${r.contentId}.`);
        location.hash = `#/p/${pid}/ms/c/${r.contentId}`;
      });
    };
  }

  // ------------------------------------------------------------- calendar (agenda)

  async function tabCalendar(el, { pid, dash }) {
    const dated = dash.items.filter((i) => i.scheduledFor && i.stage !== 'ARCHIVED').sort((a, b) => a.scheduledFor - b.scheduledFor);
    const from = Date.now() - 7 * 86400000;
    const days = {};
    for (const i of dated.filter((x) => x.scheduledFor >= from)) {
      const d = new Date(i.scheduledFor).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
      (days[d] ||= []).push(i);
    }
    const undated = dash.items.filter((i) => !i.scheduledFor && !['ARCHIVED', 'PUBLISHED', 'MEASURED'].includes(i.stage));
    el.innerHTML = `<p class="muted small">Times in your time zone (${esc(TZ)}). Scheduled items go out automatically; planned ones are not queued until approved and scheduled.</p>
      ${Object.keys(days).length ? Object.entries(days).map(([d, list]) => `<h2>${esc(d)}</h2><div class="list">${list.map((x) => row(pid, x, new Date(x.scheduledFor).toLocaleTimeString(undefined, { timeStyle: 'short' }))).join('')}</div>`).join('') : '<div class="empty">Nothing dated from last week on.</div>'}
      ${undated.length ? `<h2>Not dated yet <span class="muted mono small">${undated.length}</span></h2><div class="list">${undated.map((x) => row(pid, x)).join('')}</div>` : ''}`;
  }

  // ------------------------------------------------------------- campaigns

  async function tabCampaigns(el, { pid, me, dash }) {
    const { campaigns } = await T(pid, 'list_campaigns');
    const count = (cid) => dash.items.filter((i) => i.campaignId === cid);
    el.innerHTML = `${me.tools.includes('create_campaign') ? `<details class="section"><summary><b>New campaign</b></summary><form id="cf" style="margin-top:12px">
        <label class="f"><span>Name</span><input type="text" name="name" required></label>
        <label class="f"><span>Objective</span><textarea name="objective"></textarea></label>
        <div class="ms-form-grid"><label class="f"><span>Start</span><input type="text" name="startDate" placeholder="2027-01-05"></label><label class="f"><span>End</span><input type="text" name="endDate" placeholder="2027-02-28"></label></div>
        <label class="f"><span>Chapters (one per line)</span><textarea name="chapters"></textarea></label>
        <div class="row" style="justify-content:flex-end"><button class="btn primary">Create</button></div></form></details>` : ''}
      ${campaigns.length ? `<div class="grid">${campaigns.map((c) => {
        const items = count(c.id);
        const done = items.filter((i) => ['PUBLISHED', 'MEASURED'].includes(i.stage)).length;
        return `<div class="card"><div class="eyebrow">${esc(c.status)}${c.startDate ? ` · ${esc(c.startDate)} → ${esc(c.endDate || '')}` : ''}</div><h3>${esc(c.name)}</h3><p>${esc(c.objective || '')}</p>
          <p class="small muted">${items.length} items · ${done} published</p>${(c.chapters || []).length ? `<div class="chips">${c.chapters.map((x) => `<span class="chip">${esc(x)}</span>`).join('')}</div>` : ''}
          <div class="list" style="margin-top:10px">${items.slice(0, 12).map((x) => row(pid, x)).join('')}</div></div>`;
      }).join('')}</div>` : '<div class="empty">No campaigns yet.</div>'}`;
    $('#cf')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      const v = (n) => f.elements.namedItem(n).value.trim();
      busy(f.querySelector('button'), async () => {
        await T(pid, 'create_campaign', { name: v('name'), objective: v('objective') || undefined, startDate: v('startDate') || undefined, endDate: v('endDate') || undefined, chapters: v('chapters') ? v('chapters').split('\n').map((s) => s.trim()).filter(Boolean) : [] });
        toast('Campaign created.');
        viewMS(pid, new URLSearchParams('tab=campaigns'));
      });
    });
  }

  // ------------------------------------------------------------- gallery

  async function tabGallery(el, { pid, q }) {
    const kind = q.get('kind') || 'creative';
    el.innerHTML = `<div class="seg" style="margin-bottom:14px">${['creative', 'reference', 'video', 'document'].map((k) => `<button class="${k === kind ? 'on' : ''}" data-kind="${k}">${k}</button>`).join('')}</div><div id="gal"><p class="muted">Loading…</p></div>`;
    $$('[data-kind]').forEach((b) => (b.onclick = () => (location.hash = `#/p/${pid}/ms?tab=gallery&kind=${b.dataset.kind}`)));
    const { assets } = await T(pid, 'list_assets', { kind, limit: 120 });
    $('#gal').innerHTML = assets.length ? `<div class="ms-gallery">${assets.map((a) => `<figure>${media(a)}<figcaption><b>${esc(a.title || a.assetId)}</b><span class="mono small">${esc(a.assetId)} v${a.version}${a.contentId ? ` · <a href="#/p/${pid}/ms/c/${esc(a.contentId)}">${esc(a.contentId)}</a>` : ''}</span>
      ${a.character ? `<span class="chip accent">${esc(a.character)}</span>` : ''}${a.purpose ? `<span class="small muted">${esc(a.purpose)}</span>` : ''}${a.restrictions?.length ? `<span class="small" style="color:var(--warn)">${esc(a.restrictions.join(' · '))}</span>` : ''}</figcaption></figure>`).join('')}</div>` : '<div class="empty">Nothing here yet.</div>';
  }

  // ------------------------------------------------------------- activity & failures

  async function tabActivity(el, { pid, dash }) {
    const { activity } = await T(pid, 'get_activity', { limit: 100 });
    const sec = (t, list, extra = () => '') => (list.length ? `<h2>${t} <span class="muted mono small">${list.length}</span></h2><div class="list">${list.map((x) => row(pid, x, extra(x))).join('')}</div>` : '');
    el.innerHTML = `${sec('Failed to publish', dash.failed, (x) => x.publishing)}${sec('Blocked on a question', dash.blocked, (x) => x.blockedReason || '')}${sec('Overdue', dash.overdue, (x) => `due ${fmt(x.dueAt)}`)}
      <h2>Activity</h2><div class="log">${activity.map((a) => `<div class="l"><span class="muted">${fmt(a.at)}</span><span>${esc(a.actorName || a.actor)}</span><span class="m">${a.target ? `<a href="#/p/${pid}/ms/c/${esc(a.target)}">${esc(a.target)}</a> ` : ''}${esc(a.summary || a.action)}</span></div>`).join('') || '<div class="empty">No activity yet.</div>'}</div>`;
  }

  // ------------------------------------------------------------- agents & keys

  async function tabAgents(el, { pid }) {
    const { agents, gateway } = await S(pid, 'agents.list');
    const admin = isAdmin();
    el.innerHTML = `<p class="lede small">Agents connect with their own API key, or (when their tool can't hold a key, like GPT Dot in ChatGPT) with a browser sign-in. They never see Firebase or social media credentials, they can only do what their role allows, and no agent can approve content.</p>
      <div id="newKey"></div>
      <div class="grid">${agents.map((a) => {
        const b = a.brands[pid] || {};
        return `<div class="card"><div class="eyebrow">${esc(b.title || b.role || '')}</div><h3>${esc(a.name)} ${a.active === false ? '<span class="chip bad">off</span>' : '<span class="chip ok">on</span>'}</h3>
          <div class="chips">${(b.scopes || []).map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>
          <h4 class="small" style="margin:14px 0 6px">Keys</h4>${a.keys.length ? a.keys.map((k) => `<div class="spread small"><span class="mono">${esc(k.prefix)}… ${esc(k.label || '')}</span>
            <span>${k.revoked ? '<span class="chip bad">revoked</span>' : `${k.lastUsedAt ? `used ${fmt(k.lastUsedAt)}` : 'never used'} ${admin ? `<button class="btn sm ghost danger" data-revoke="${esc(k.keyId)}">Revoke</button>` : ''}`}</span></div>`).join('') : '<p class="small muted">No keys.</p>'}
          <h4 class="small" style="margin:14px 0 6px">Browser sign-in</h4>${(a.seats || []).length ? a.seats.map((st) => `<div class="spread small"><span class="mono">${esc(st.email)}</span>
            <span>${st.revoked ? '<span class="chip bad">off</span>' : `${st.lastUsedAt ? `used ${fmt(st.lastUsedAt)}` : 'not used yet'} ${admin ? `<button class="btn sm ghost danger" data-unseat="${esc(st.uid)}">Switch off</button>` : ''}`}</span></div>`).join('') : '<p class="small muted">None.</p>'}
          ${admin ? `<form class="row" data-seat="${esc(a.id)}" style="margin-top:8px"><input type="email" name="email" placeholder="Dedicated email for this agent" required style="flex:1"><button class="btn sm">Add sign-in</button></form>` : ''}
          ${admin ? `<div class="row" style="margin-top:12px"><button class="btn sm" data-key="${esc(a.id)}">New key</button><button class="btn sm ghost" data-active="${esc(a.id)}" data-on="${a.active === false ? '1' : ''}">${a.active === false ? 'Switch on' : 'Switch off'}</button></div>` : ''}</div>`;
      }).join('')}</div>
      <h2>How agents connect</h2><div class="section small">
        <p><b>MCP</b> (Claude, Claude Code and other MCP clients): <code>${esc(gateway)}/mcp</code>, header <code>Authorization: Bearer &lt;key&gt;</code>.</p>
        <p>Claude Code: <code>claude mcp add --transport http kedo ${esc(gateway)}/mcp --header "Authorization: Bearer &lt;key&gt;"</code></p>
        <p><b>Custom GPT</b> (Actions): import <code>${esc(gateway)}/v1/openapi.json?agent=gpt-dot&amp;brand=${esc(pid)}</code>, authentication "API key", type Bearer, paste the key.</p>
        <p><b>REST</b>: <code>POST ${esc(gateway)}/v1/tools/&lt;tool&gt;</code> with a JSON body; <code>GET ${esc(gateway)}/v1/me</code> shows what a key can do.</p>
        <p><b>Browser sign-in</b> (an agent working in a browser, e.g. ChatGPT agent mode, or its operator): add a dedicated email above. Kedo emails a link to set the password. Signed in at kedo.im/admin, it sees only that agent's workspace, its session is kept in memory (never saved in the browser) and ends after 12 hours. Use an address no person signs in with.</p></div>`;
    $$('[data-key]').forEach((b) => (b.onclick = () => busy(b, async () => {
      const r = await S(pid, 'agent.key.create', { agentId: b.dataset.key, label: new Date().toISOString().slice(0, 10) });
      $('#newKey').innerHTML = `<div class="banner ok"><b>New key for ${esc(b.dataset.key)}.</b> Copy it now: Kedo keeps only a fingerprint and can't show it again.
        <p><code id="kv">${esc(r.key)}</code> <button class="btn sm" id="kc">Copy</button></p></div>`;
      $('#kc').onclick = () => navigator.clipboard.writeText(r.key).then(() => toast('Copied.'));
    })));
    $$('[data-seat]').forEach((f) => (f.onsubmit = (e) => {
      e.preventDefault();
      busy(f.querySelector('button'), async () => {
        const r = await S(pid, 'seat.create', { agentId: f.dataset.seat, email: f.elements.namedItem('email').value.trim() });
        toast(r.invited ? `Sign-in added. Kedo emailed ${r.email} a link to set the password.` : `Sign-in added, but the email failed: ${r.inviteError}. Use Forgot password? on the sign-in page.`, !r.invited);
        viewMS(pid, new URLSearchParams('tab=agents'));
      });
    }));
    $$('[data-unseat]').forEach((b) => (b.onclick = () => {
      if (b.dataset.confirm !== '1') {
        b.dataset.confirm = '1';
        b.textContent = 'Click again to switch off';
        return;
      }
      busy(b, async () => {
        await S(pid, 'seat.revoke', { uid: b.dataset.unseat });
        toast('Sign-in switched off and signed out.');
        viewMS(pid, new URLSearchParams('tab=agents'));
      });
    }));
    $$('[data-revoke]').forEach((b) => (b.onclick = () => {
      if (b.dataset.confirm !== '1') {
        b.dataset.confirm = '1';
        b.textContent = 'Click again to revoke';
        return;
      }
      busy(b, async () => {
        await S(pid, 'agent.key.revoke', { keyId: b.dataset.revoke });
        toast('Key revoked.');
        viewMS(pid, new URLSearchParams('tab=agents'));
      });
    }));
    $$('[data-active]').forEach((b) => (b.onclick = () => busy(b, async () => {
      await S(pid, 'agent.active', { agentId: b.dataset.active, active: b.dataset.on === '1' });
      viewMS(pid, new URLSearchParams('tab=agents'));
    })));
  }

  // ------------------------------------------------------------- brand knowledge base

  async function tabBrand(el, { pid }) {
    const [g, chars, vers] = await Promise.all([S(pid, 'guidelines.get'), S(pid, 'characters.list'), S(pid, 'versions', { section: 'guidelines' })]);
    const gl = g.guidelines;
    if (!gl) {
      el.innerHTML = '<div class="empty">This brand has no knowledge base yet. Seed it with backend/functions/scripts/seed-brand.mjs.</div>';
      return;
    }
    const data = gl.data || gl;
    el.innerHTML = `<p class="lede small">Guidelines v${esc(gl.version || '?')}. Every saved change is a new version; agents always read the current one.</p>
      <div class="grid">${(chars.characters || []).map((c) => `<div class="card"><div class="eyebrow">Character${c.brandId && c.brandId !== pid ? ` · guest from ${esc(c.brandId)}` : ''}</div><h3>${esc(c.name || c.id)}</h3><p class="small">${esc(c.status || '')}${c.per20 ? ` · up to ${c.per20} in 20 posts` : ''}</p><p class="small muted">${esc(c.summary || c.statusNote || '')}</p></div>`).join('')}</div>
      <h2>Guidelines</h2>
      ${isAdmin() ? `<textarea id="gj" class="mono" spellcheck="false" style="min-height:420px;font-size:12px">${esc(JSON.stringify(data, null, 2))}</textarea>
        <div class="row" style="margin-top:10px"><input type="text" id="gnote" placeholder="What changed (saved with the version)" style="flex:1"><button class="btn primary" id="gsave">Save new version</button></div>`
        : `<pre class="code" style="white-space:pre-wrap;max-height:520px;overflow:auto">${esc(JSON.stringify(data, null, 2))}</pre>`}
      <h2>Versions</h2><div class="log">${vers.versions.map((v) => `<div class="l"><span class="muted">${fmt(v.updatedAt)}</span><span>v${v.version}</span><span class="m">${esc(v.note || '')} <span class="muted">${who(v.updatedBy)}</span></span></div>`).join('')}</div>`;
    $('#gsave')?.addEventListener('click', (e) => busy(e.target, async () => {
      let parsed;
      try {
        parsed = JSON.parse($('#gj').value);
      } catch (er) {
        throw new Error(`Not valid JSON: ${er.message}`);
      }
      const r = await S(pid, 'guidelines.save', { data: parsed, baseVersion: gl.version, note: $('#gnote').value.trim() || 'Edited in the dashboard' });
      toast(r.unchanged ? 'No changes.' : `Saved as v${r.version}.`);
      viewMS(pid, new URLSearchParams('tab=brand'));
    }));
  }

  // ------------------------------------------------------------- agent sign-in (seat): the agent's own workspace
  // An AI agent working in the browser (e.g. GPT Dot in ChatGPT's agent mode, or its operator) with exactly the
  // agent's tools. No API key: a dedicated Kedo sign-in whose session lives in memory only.

  const SEAT_TABS = [['work', 'My work'], ['brand', 'Brand context'], ['library', 'Library'], ['inbox', 'Inbox']];

  async function viewSeat(pid, q) {
    const p = await project(pid);
    const tab = q.get('tab') || 'work';
    crumbs([[p.name], ['Marketing Studio']]);
    document.body.classList.add('wide-ms');
    onCleanup(() => document.body.classList.remove('wide-ms'));
    const me = await S(pid, 'me');
    view.innerHTML = `<div class="spread"><div><h1>${esc(me.name)} · ${esc(me.title || 'Agent')}</h1>
        <p class="lede">Your assignments for ${esc(p.name)}. Read the brand context first, upload your files, then submit for review. Only the Executive Director approves.</p></div>
      <button class="btn ghost" id="msRefresh">Refresh</button></div>
      <nav class="ms-tabs">${SEAT_TABS.map(([k, l]) => `<a href="#/p/${pid}/ms?tab=${k}" class="${k === tab ? 'on' : ''}">${l}<span class="n" data-n="${k}"></span></a>`).join('')}</nav>
      <div id="msBody"><p class="muted">Loading…</p></div>`;
    $('#msRefresh').onclick = () => viewSeat(pid, q);
    const body = $('#msBody');
    const fn = { work: seatWork, brand: seatBrand, library: seatLibrary, inbox: seatInbox }[tab] || seatWork;
    await fn(body, pid, me);
  }

  async function seatWork(el, pid) {
    const { items } = await T(pid, 'list_assignments', { mine: true, limit: 200 });
    const todo = items.filter((x) => ['ASSIGNED', 'IN_PRODUCTION', 'REVISION_REQUESTED', 'BLOCKED', 'PLANNED'].includes(x.stage));
    const review = items.filter((x) => x.stage === 'SUBMITTED');
    const done = items.filter((x) => !todo.includes(x) && !review.includes(x));
    if (todo.length) $('[data-n=work]').textContent = todo.length;
    const list = (arr, empty, right) => (arr.length ? `<div class="list">${arr.map((x) => row(pid, x, right(x))).join('')}</div>` : `<p class="muted small">${empty}</p>`);
    el.innerHTML = `<h2>To do</h2>${list(todo, 'Nothing assigned to you right now.', (x) => (x.dueAt ? `due ${fmt(x.dueAt)}` : x.priority))}
      <h2>Waiting for review</h2>${list(review, 'Nothing waiting.', (x) => `v${x.revision}`)}
      <h2>Done</h2>${list(done.slice(0, 40), 'Nothing yet.', (x) => x.stageLabel || '')}`;
  }

  async function seatBrand(el, pid) {
    const c = await T(pid, 'get_creative_context', {});
    const g = c.guidelines?.data || c.guidelines || {};
    const refs = c.references || [];
    el.innerHTML = `<p class="lede small">Guidelines v${esc(c.guidelinesVersion || '?')}. Kedo always serves the current version: work from this, not from older copies.</p>
      <h2>Characters</h2><div class="grid">${(c.characters || []).map((ch) => `<div class="card"><div class="eyebrow">Character${ch.guest ? ' · guest' : ''}</div><h3>${esc(ch.name || ch.id)}</h3><p class="small">${esc(ch.status || '')}${ch.per20 ? ` · up to ${ch.per20} in 20 posts` : ''}</p><p class="small muted">${esc(ch.summary || ch.statusNote || '')}</p></div>`).join('') || '<p class="muted small">None.</p>'}</div>
      <h2>Reference images</h2><div class="ms-gallery">${refs.map((r) => `<figure>${media({ url: r.url, contentType: r.current?.contentType, title: r.title, assetId: r.id })}<figcaption class="small">${esc(r.title || r.id)}${r.character ? ` · ${esc(r.character)}` : ''}${r.approvedUsage ? `<br><span class="muted">${esc(r.approvedUsage)}</span>` : ''}</figcaption></figure>`).join('') || '<p class="muted small">None.</p>'}</div>
      ${c.urlError ? `<div class="banner bad">${esc(c.urlError)}</div>` : ''}
      <h2>Recent posts</h2><div class="list">${(c.contactSheet || []).map((x) => `<div class="ms-row"><span class="mono small">${esc(x.id)}</span><span class="t">${esc(x.headline || '')}</span><span class="muted small">${esc(x.category || '')}</span></div>`).join('') || '<p class="muted small">None yet.</p>'}</div>
      <h2>Guidelines</h2><pre class="code" style="white-space:pre-wrap;max-height:620px;overflow:auto">${esc(JSON.stringify(g, null, 2))}</pre>`;
  }

  async function seatLibrary(el, pid) {
    const { assets } = await T(pid, 'list_assets', { limit: 120 });
    el.innerHTML = assets.length ? `<div class="ms-gallery">${assets.map((a) => `<figure>${media(a)}<figcaption class="small"><span class="mono">${esc(a.assetId)} v${esc(a.version)}</span> · ${esc(a.kind)}${a.contentId ? ` · <a href="#/p/${pid}/ms/c/${esc(a.contentId)}">${esc(a.contentId)}</a>` : ''}</figcaption></figure>`).join('')}</div>` : '<div class="empty">No files yet.</div>';
  }

  async function seatInbox(el, pid) {
    const { notifications } = await T(pid, 'get_notifications', { limit: 50, markRead: true });
    el.innerHTML = notifications?.length ? `<div class="list">${notifications.map((n) => `<div class="ms-row">${n.contentId ? `<a class="mono small" href="#/p/${pid}/ms/c/${esc(n.contentId)}">${esc(n.contentId)}</a>` : '<span></span>'}<span class="t wrap"><b>${esc(n.title || n.type)}</b>${n.text ? `<br><span class="small muted" style="white-space:pre-wrap">${esc(n.text)}</span>` : ''}</span><span class="muted small">${fmt(n.at || n.createdAt)}</span></div>`).join('')}</div>` : '<div class="empty">No notifications.</div>';
  }

  /** Upload [file] to item [contentId]: straight to storage for a seat, through the media folder for people. */
  async function uploadToItem(pid, file, contentId, extra = {}) {
    const kind = file.type.startsWith('video') ? 'video' : 'creative';
    if (seat()) {
      const st = await S(pid, 'upload.start', { name: file.name, size: file.size, contentType: file.type });
      const res = await fetch(st.uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
      if (!res.ok) throw new Error(`Upload failed (${res.status}).`);
      return S(pid, 'upload.finish', { path: st.path, args: { contentId, kind, ...extra } });
    }
    const path = await uploadMedia(pid, file);
    return S(pid, 'importMedia', { args: { path, contentId, kind, ...extra } });
  }

  // ------------------------------------------------------------- one item

  async function viewItem(pid, id) {
    const p = await project(pid);
    crumbs(seat() ? [[p.name], ['Marketing Studio', `#/p/${pid}/ms`], [id]] : [['Projects', '#/'], [p.name, `#/p/${pid}`], ['Marketing Studio', `#/p/${pid}/ms`], [id]]);
    view.innerHTML = '<p class="muted">Loading…</p>';
    const [me, r, status, act] = await Promise.all([S(pid, 'me'), T(pid, 'get_assignment', { contentId: id }), T(pid, 'get_publishing_status', { contentId: id }).catch(() => null), T(pid, 'get_activity', { contentId: id, limit: 100 }).catch(() => ({ activity: [] }))]);
    const x = r.item;
    const can = (t) => me.tools.includes(t);
    const working = ['PLANNED', 'ASSIGNED', 'IN_PRODUCTION', 'REVISION_REQUESTED'].includes(x.stage);
    const editable = !['PUBLISHED', 'MEASURED', 'ARCHIVED'].includes(x.stage);
    const lastApproval = r.approvals.find((a) => a.decision === 'approved');
    const reload = () => viewItem(pid, id);
    view.innerHTML = `
      <div class="spread"><div><div class="mono small muted">${esc(x.id)}${x.revision ? ` · v${x.revision}` : ''} · rev ${x.rev}</div><h1>${esc(x.title)}</h1>
        <div class="chips">${stageChip(x.stage)}${x.approval && x.approval !== 'none' ? `<span class="chip ${x.approval === 'approved' ? 'ok' : x.approval === 'stale' ? 'warn' : ''}">approval: ${esc(x.approval)}</span>` : ''}
        ${x.campaignId ? `<span class="chip">${esc(x.campaignId)}</span>` : ''}${x.chapter ? `<span class="chip">${esc(x.chapter)}</span>` : ''}<span class="chip">${esc(x.priority || 'P2')}</span>
        <span class="chip">assignee: ${who(x.assignee) || 'nobody'}</span>${x.dueAt ? `<span class="chip">due ${fmt(x.dueAt)}</span>` : ''}</div></div></div>
      ${x.stage === 'BLOCKED' ? `<div class="banner bad"><b>Blocked:</b> ${esc(x.blockedReason)} <div class="row" style="margin-top:8px"><input type="text" id="ans" placeholder="Answer" style="flex:1"><button class="btn" id="unblock">Answer and unblock</button></div></div>` : ''}
      ${r.changedSinceVersion && x.stage !== 'SUBMITTED' && x.revision ? '<div class="banner info">Changed since the last submitted version.</div>' : ''}
      <div class="ms-item">
        <div>
          <div class="section"><h3>Creative</h3><div class="ms-media big">${r.assets.length ? r.assets.map((a) => `<figure>${media(a)}<figcaption class="mono small">${esc(a.assetId)} v${a.version}${a.missing ? ' (missing)' : ''}</figcaption></figure>`).join('') : '<div class="ms-ph">No files yet</div>'}</div>
            ${x.headline ? `<p class="ms-headline">${esc(x.headline)}</p>` : ''}<div class="txt" style="white-space:pre-wrap">${esc(x.caption || '')}${x.cta ? `\n\n${esc(x.cta)}` : ''}</div>
            ${x.altText ? `<p class="small muted">Alt: ${esc(x.altText)}</p>` : ''}
            ${Object.entries(x.variants || {}).map(([k, v]) => `<p class="small"><b>${esc(PLATFORMS[k]?.label || k)}</b>: ${esc(v.caption || '')}</p>`).join('')}
            <div class="chips">${(x.platforms || []).map((k) => `<span class="chip">${esc(PLATFORMS[k]?.label || k)}</span>`).join('')}${x.category ? `<span class="chip accent">${esc(x.category)}</span>` : ''}
              ${x.cast ? `<span class="chip">cast: ${esc(x.cast.people || 'none')}${x.cast.characters?.length ? ` + ${esc(x.cast.characters.join(', '))}` : ''}</span>` : ''}</div>
            ${x.compliance?.length ? `<h4 class="small" style="margin:12px 0 6px">Brand checks (last submission)</h4><div class="chips">${x.compliance.map(sevChip).join('')}</div>` : ''}
          </div>
          <div class="section" id="actions"><h3>Actions</h3>${actionsHtml(x, me, can, working, lastApproval, pid)}</div>
          ${editable && (can('update_assignment')) ? editForms(x, me, r.assets) : ''}
          <div class="section"><h3>Comments</h3>${r.comments.map((c) => `<p class="small"><b>${esc(c.byName || who(c.by))}</b> <span class="muted">${fmt(c.at)}</span><br>${esc(c.body)}</p>`).join('') || '<p class="muted small">None yet.</p>'}
            ${can('add_comment') ? '<div class="row"><input type="text" id="cm" placeholder="Comment; @muse or @executive to notify" style="flex:1"><button class="btn" id="cmSend">Send</button></div>' : ''}</div>
        </div>
        <aside>
          <div class="section"><h3>Brief</h3><div class="small" style="white-space:pre-wrap">${esc(x.brief || '-')}</div>
            ${x.objective ? `<p class="small"><b>Objective</b>: ${esc(x.objective)}</p>` : ''}${x.storyPurpose ? `<p class="small"><b>Story</b>: ${esc(x.storyPurpose)}</p>` : ''}${x.discovery ? `<p class="small"><b>Discovery</b>: ${esc(x.discovery)}</p>` : ''}
            ${x.dependsOn?.length ? `<p class="small"><b>Depends on</b>: ${x.dependsOn.map((d) => `<a href="#/p/${pid}/ms/c/${esc(d)}">${esc(d)}</a>`).join(', ')}</p>` : ''}</div>
          ${status?.post ? `<div class="section"><h3>Publishing</h3><p class="small">${esc(status.post.status)}${status.post.scheduledAt ? ` · ${fmt(status.post.scheduledAt)}` : ''}</p>${Object.entries(status.post.results || {}).map(([k, v]) => `<p class="small">${esc(PLATFORMS[k]?.label || k)}: ${v.status === 'published' ? (v.url ? `<a href="${esc(v.url)}" target="_blank" rel="noopener">published ↗</a>` : 'published') : `<span style="color:var(--bad)">${esc(v.error || v.status)}</span>`}</p>`).join('')}</div>` : ''}
          ${x.metrics ? `<div class="section"><h3>Metrics</h3>${Object.entries(x.metrics).map(([k, m]) => `<p class="small"><b>${esc(PLATFORMS[k]?.label || k)}</b>: ${Object.entries(m).filter(([a]) => !['source', 'note', 'at', 'by'].includes(a)).map(([a, v]) => `${esc(a)} ${esc(v)}`).join(' · ')}</p>`).join('')}</div>` : ''}
          <div class="section"><h3>Versions</h3>${r.versions.map((v) => `<p class="small"><b>${esc(v.id)}</b> ${fmt(v.at)} by ${who(v.submittedBy)}${v.note ? `<br><span class="muted">${esc(v.note)}</span>` : ''}</p>`).join('') || '<p class="muted small">Not submitted yet.</p>'}
            ${r.approvals.map((a) => `<p class="small"><span class="chip ok">approved ${esc(a.versionId)}</span> ${fmt(a.at)} by ${esc(a.byName || who(a.by))}</p>`).join('')}</div>
          <div class="section"><h3>History</h3><div class="log">${act.activity.map((a) => `<div class="small" style="padding:4px 0;border-bottom:1px solid var(--panel2)"><span class="muted">${fmt(a.at)}</span> ${esc(a.actorName || a.actor)}: ${esc(a.summary)}</div>`).join('')}</div></div>
        </aside>
      </div>`;
    bindReviewButtons(view, pid, reload);
    bindItem(pid, x, reload);
  }

  function actionsHtml(x, me, can, working, lastApproval, pid) {
    const a = [];
    if (x.stage === 'SUBMITTED') {
      if (can('approve_content')) a.push(`<button class="btn primary" data-approve="${esc(x.id)}" data-v="${esc(x.currentVersionId)}">Approve ${esc(x.currentVersionId)}</button>`);
      if (can('request_revision')) a.push(`<button class="btn" data-revise="${esc(x.id)}">Request changes</button>`);
    }
    if (['APPROVED', 'SCHEDULED'].includes(x.stage) && can('request_revision')) a.push(`<button class="btn" data-revise="${esc(x.id)}">Request changes</button>`);
    if (working && can('submit_creative')) a.push('<button class="btn primary" id="submit">Submit for review</button>');
    if (seat() && can('get_creative_context')) a.push(`<a class="btn ghost" href="#/p/${esc(pid)}/ms?tab=brand">Brand context</a>`);
    if (x.stage !== 'BLOCKED' && working && can('request_clarification')) a.push('<button class="btn ghost" id="askQ">Ask a question</button>');
    if (x.stage === 'APPROVED' && can('schedule_post')) {
      const v = x.scheduledFor ? new Date(x.scheduledFor - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
      a.push(`<span class="row"><input type="datetime-local" id="when" value="${v}"><button class="btn primary" id="schedule">Schedule</button></span>`);
    }
    if (x.stage === 'SCHEDULED' && can('schedule_post')) a.push('<button class="btn" id="unschedule">Take off the queue</button>');
    if ((x.stage === 'FAILED' || x.publishing === 'partial') && can('retry_publish')) a.push('<button class="btn primary" id="retry">Retry failed platforms</button>');
    if (!['ARCHIVED', 'SCHEDULED'].includes(x.stage) && can('archive_content')) a.push('<button class="btn ghost danger" id="archive">Archive</button>');
    const revBox = `<div class="ms-revise" data-rev-box="${esc(x.id)}" hidden><textarea placeholder="What should change?"></textarea><button class="btn sm" data-send-rev="${esc(x.id)}">Send back</button></div>`;
    return `${lastApproval && x.stage !== 'SUBMITTED' ? `<p class="small muted">Approved ${esc(lastApproval.versionId)} by ${esc(lastApproval.byName || '')} ${fmt(lastApproval.at)}. Any change to copy, files, platforms or casting needs a new approval.</p>` : ''}
      <div class="row">${a.join('') || '<span class="muted small">Nothing to do here at this stage.</span>'}</div>${revBox}
      <div class="ms-revise" id="qBox" hidden><textarea placeholder="Your question (the item is marked Blocked until someone answers)"></textarea><button class="btn sm" id="qSend">Ask</button></div>`;
  }

  function editForms(x, me, assets = []) {
    const sc = me.scopes;
    const has = (s) => sc.includes('*') || sc.includes(s);
    const out = [];
    if (has('content:update:brief')) {
      out.push(`<details class="section"><summary><b>Edit brief</b></summary><form id="ebrief" style="margin-top:12px">
        <label class="f"><span>Title</span><input type="text" name="title" value="${esc(x.title)}"></label>
        <label class="f"><span>Brief</span><textarea name="brief">${esc(x.brief || '')}</textarea></label>
        <div class="ms-form-grid"><label class="f"><span>Due</span><input type="datetime-local" name="dueAt" value="${x.dueAt ? new Date(x.dueAt - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''}"></label>
        <label class="f"><span>Priority</span><select name="priority">${['P1', 'P2', 'P3'].map((p) => `<option ${p === x.priority ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
        <label class="f"><span>Hand to (agent id)</span><input type="text" name="to" placeholder="${esc(String(x.assignee || '').replace('agent:', ''))}"></label></div>
        <button class="btn">Save brief</button></form></details>`);
    }
    if (has('content:update:creative') || has('content:update:creative:own')) {
      // Artwork: replace a file with a new version (earlier versions stay in the library) or take it off the post.
      out.push(`<div class="section" id="artwork"><h3>Artwork on this post</h3>
        ${assets.length ? assets.map((a) => `<div class="ms-art" data-art="${esc(a.assetId)}">
          <div class="ms-art-media">${media(a)}</div>
          <div class="ms-art-body"><div class="mono small">${esc(a.assetId)} · v${esc(a.version)}${a.missing ? ' (missing)' : ''}</div>
            <label class="f" style="margin:8px 0"><span>Replace with a new version</span><input type="file" accept="image/*,video/*" data-replace="${esc(a.assetId)}"></label>
            <label class="f" style="margin:0 0 8px"><span>How the new version was made (optional)</span><input type="text" data-rprompt="${esc(a.assetId)}" placeholder="Prompt or notes, kept with the file"></label>
            <div class="row"><button type="button" class="btn sm primary" data-doreplace="${esc(a.assetId)}">Upload new version</button>
              <button type="button" class="btn sm ghost danger" data-detach="${esc(a.assetId)}">Remove from this post</button></div>
          </div></div>`).join('') : '<p class="muted small">No files on this post yet. Add one below.</p>'}
        <p class="small muted" style="margin:10px 0 0">A new version replaces the old one on this post; every earlier version stays in the library. Any change here sends approved work back for review.</p></div>`);
      out.push(`<details class="section"><summary><b>Edit creative</b> <span class="small muted">(after approval this makes a new version for review)</span></summary><form id="ecreative" style="margin-top:12px">
        <label class="f"><span>Headline</span><input type="text" name="headline" value="${esc(x.headline || '')}"></label>
        <label class="f"><span>Caption</span><textarea name="caption" class="caption">${esc(x.caption || '')}</textarea></label>
        <div class="ms-form-grid"><label class="f"><span>CTA</span><input type="text" name="cta" value="${esc(x.cta || '')}"></label><label class="f"><span>Alt text</span><input type="text" name="altText" value="${esc(x.altText || '')}"></label></div>
        ${has('content:update:schedule') ? `<div class="f"><span class="small muted">Platforms</span><div class="row">${PKEYS.map((k) => `<label class="check"><input type="checkbox" name="plat" value="${k}" ${(x.platforms || []).includes(k) ? 'checked' : ''}>${PLATFORMS[k].label}</label>`).join('')}</div></div>` : `<p class="small muted">Platforms: ${esc((x.platforms || []).map((k) => PLATFORMS[k]?.label || k).join(', ') || 'not set')} (set by the campaign director).</p>`}
        <label class="f"><span>First reply (optional)</span><input type="text" name="firstReply" value="${esc(x.firstReply || '')}"></label>
        <div class="f"><span class="small muted">Add another file (keeps the ones above; to swap artwork use "Upload new version")</span><input type="file" id="upl" accept="image/*,video/*"></div>
        <label class="f"><span>How the file was made (prompt or notes, kept with the file)</span><textarea name="prompt" style="min-height:60px"></textarea></label>
        <button class="btn">Save creative</button></form></details>`);
    }
    return out.join('');
  }

  function bindItem(pid, x, reload) {
    const on = (sel, fn) => { const el = $(sel); if (el) el.onclick = () => busy(el, fn); };
    on('#submit', async () => {
      const r = await T(pid, 'submit_creative', { contentId: x.id, rev: x.rev });
      toast(`Submitted ${r.versionId} for review.`);
      reload();
    });
    on('#schedule', async () => {
      const v = $('#when').value;
      if (!v) throw new Error('Pick a time.');
      const r = await T(pid, 'schedule_post', { contentId: x.id, scheduledFor: v, timezone: TZ });
      toast(r.warning || `Scheduled for ${fmt(Date.parse(r.scheduledFor))}.`, !!r.warning);
      reload();
    });
    on('#unschedule', async () => {
      await S(pid, 'unschedule', { args: { contentId: x.id } });
      toast('Taken off the queue.');
      reload();
    });
    on('#retry', async () => {
      const r = await T(pid, 'retry_publish', { contentId: x.id });
      toast(`Retrying ${r.retrying.join(', ')}.`);
      reload();
    });
    on('#archive', async () => {
      await T(pid, 'archive_content', { contentId: x.id });
      toast('Archived.');
      reload();
    });
    on('#unblock', async () => {
      await T(pid, 'resolve_block', { contentId: x.id, answer: $('#ans').value.trim() });
      toast('Unblocked.');
      reload();
    });
    const ask = $('#askQ');
    if (ask) ask.onclick = () => { const bx = $('#qBox'); bx.hidden = !bx.hidden; if (!bx.hidden) $('textarea', bx).focus(); };
    on('#qSend', async () => {
      const question = $('#qBox textarea').value.trim();
      if (!question) throw new Error('Write the question.');
      await T(pid, 'request_clarification', { contentId: x.id, question });
      toast('Asked. The item is blocked until someone answers.');
      reload();
    });
    on('#cmSend', async () => {
      const body = $('#cm').value.trim();
      if (!body) return;
      await T(pid, 'add_comment', { contentId: x.id, body });
      reload();
    });
    $('#ebrief')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      const v = (n) => f.elements.namedItem(n).value.trim();
      busy(f.querySelector('button'), async () => {
        await T(pid, 'update_assignment', { contentId: x.id, rev: x.rev, fields: { title: v('title'), brief: v('brief'), priority: v('priority'), dueAt: v('dueAt') || null, timezone: TZ } });
        if (v('to')) await T(pid, 'handoff', { contentId: x.id, to: v('to') });
        toast('Saved.');
        reload();
      });
    });
    $$('[data-doreplace]').forEach((b) => (b.onclick = () => busy(b, async () => {
      const id = b.dataset.doreplace;
      const file = $(`[data-replace="${id}"]`).files[0];
      if (!file) throw new Error('Choose the new file first.');
      const note = $(`[data-rprompt="${id}"]`).value.trim();
      toast('Uploading…');
      const up = await uploadToItem(pid, file, x.id, { assetId: id, ...(note ? { prompt: note } : {}) });
      toast(up.unchanged ? 'That is the same file as the current version; nothing changed.' : `${id} is now v${up.version} on this post. Earlier versions stay in the library.`);
      reload();
    })));
    $$('[data-detach]').forEach((b) => (b.onclick = () => {
      if (b.dataset.confirm !== '1') {
        b.dataset.confirm = '1';
        b.textContent = 'Tap again to remove';
        return;
      }
      busy(b, async () => {
        const assets = (x.assets || []).filter((a) => a.assetId !== b.dataset.detach);
        await T(pid, 'update_assignment', { contentId: x.id, rev: x.rev, fields: { assets } });
        toast('Removed from this post. The file stays in the library.');
        reload();
      });
    }));
    $('#ecreative')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target;
      const v = (n) => f.elements.namedItem(n).value.trim();
      busy(f.querySelector('button'), async () => {
        const file = $('#upl').files[0];
        let rev = x.rev;
        if (file) {
          toast('Uploading…');
          const up = await uploadToItem(pid, file, x.id, v('prompt') ? { prompt: v('prompt') } : {});
          rev = up.rev ?? rev;
        }
        // Send only what changed (and platforms only where this role sees them).
        const want = { headline: v('headline') || null, caption: v('caption') || null, cta: v('cta') || null, altText: v('altText') || null, firstReply: v('firstReply') || null };
        if ($('[name=plat]', f)) want.platforms = $$('[name=plat]:checked', f).map((c) => c.value);
        const norm = (k, val) => JSON.stringify(k === 'platforms' ? [...(val || [])].sort() : val ?? null);
        const fields = Object.fromEntries(Object.entries(want).filter(([k, val]) => norm(k, val) !== norm(k, x[k])));
        if (!Object.keys(fields).length) {
          toast(file ? 'File added.' : 'Nothing changed.');
          reload();
          return;
        }
        const r = await T(pid, 'update_assignment', { contentId: x.id, rev, fields });
        toast(r.approval === 'stale' ? (r.resubmitted ? 'Changed after approval: sent back for review.' : `Saved, but not resubmitted: ${r.resubmitError}`) : 'Saved.', r.approval === 'stale' && !r.resubmitted);
        reload();
      });
    });
  }

  return { viewMS, viewItem };
}

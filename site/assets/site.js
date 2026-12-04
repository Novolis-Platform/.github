(function () {
  const repoSearch = document.getElementById('portfolioSearch');
  const repoGrid = document.getElementById('repoGrid');
  const circle = '<circle cx="8" cy="8" r="7" fill="currentColor"/>';
  const marks = {
    ok: circle + '<path d="M4.2 8.2 L6.8 10.8 L11.8 5.2" fill="none" stroke="var(--ngp-on-accent-fill)" stroke-width="1.6" stroke-linecap="square" stroke-linejoin="miter"/>',
    fail: circle + '<path d="M5 5 L11 11 M11 5 L5 11" fill="none" stroke="var(--ngp-on-accent-fill)" stroke-width="1.6" stroke-linecap="square"/>',
    cancel: circle + '<path d="M4.5 8 H11.5" fill="none" stroke="var(--ngp-on-accent-fill)" stroke-width="1.6" stroke-linecap="square"/>',
    package: '<path d="M8 1.8 L14 5 V11 L8 14.2 L2 11 V5 Z" fill="currentColor"/><path d="M2 5 L8 8.2 L14 5 M8 8.2 V14.2" fill="none" stroke="var(--ngp-on-accent-fill)" stroke-width="1.2"/>',
    ship: '<path d="M2.5 4.5 H8.8 L13 8 L8.8 11.5 H2.5 Z" fill="currentColor"/><circle cx="5.6" cy="8" r="1.1" fill="var(--ngp-on-accent-fill)"/>'
  };

  function normalize(value) {
    return (value || '').trim().toLowerCase();
  }

  function applyRepoFilters() {
    if (!repoGrid) return;
    const query = normalize(repoSearch && repoSearch.value);
    for (const card of repoGrid.querySelectorAll('.repo-card')) {
      card.hidden = query && !(card.dataset.search || '').includes(query);
    }
  }

  if (repoSearch) repoSearch.addEventListener('input', applyRepoFilters);
  applyRepoFilters();
  loadLandingStatus();

  async function loadLandingStatus() {
    const failed = document.getElementById('failed');
    if (!failed || !repoGrid) return;
    const org = failed.dataset.org || 'Novolis-Platform';
    const stamp = document.getElementById('status-stamp');
    if (stamp) stamp.textContent = 'Reading nuget.org, workflows, and GitHub Packages…';
    const cards = [...repoGrid.querySelectorAll('.repo-card')];
    const repos = cards.map((card) => repoName(card)).filter(Boolean);

    const [nuget, status] = await Promise.all([loadNuget(org), loadStatus()]);
    const workflows = await mapPool(repos, 6, (repo) => loadWorkflow(org, repo));
    const workflowByRepo = new Map(workflows.filter(Boolean).map((row) => [row.repo.toLowerCase(), row]));
    const nugetByRepo = nuget.versions;
    const statusByRepo = new Map(((status && status.repos) || []).map((row) => [String(row.name || '').toLowerCase(), row]));
    const failureByKey = new Map(((status && status.failures) || []).map((row) => [failureKey(row.repo, row.workflow), row]));

    for (const card of cards) {
      const repo = repoName(card);
      if (!repo) continue;
      const meta = card.querySelector('.repo-meta');
      if (!meta) continue;
      const key = repo.toLowerCase();
      const snap = statusByRepo.get(key);
      const nugetVersion = nugetByRepo.get(key) || (snap && snap.nugetVersion) || '';
      const gprVersion = (snap && snap.gprVersion) || '';
      setVersionChip(meta, 'package', 'Packages', gprVersion, 'https://github.com/orgs/' + org + '/packages?repo_name=' + encodeURIComponent(repo));
      setVersionChip(meta, 'nuget', 'nuget.org', nugetVersion, '');
      if (snap && snap.releaseTag) {
        setVersionChip(meta, 'ship', 'Release', snap.releaseTag, snap.releaseUrl || '');
      }
      const live = workflowByRepo.get(key);
      if (live) applyWorkflow(meta, org, repo, live);
      rememberSearch(card, repo, nugetVersion, gprVersion, snap && snap.releaseTag);
    }

    const liveFailures = workflows.filter((row) => row && (row.mergeFailure || row.releaseFailure));
    const workflowsComplete = workflows.length > 0 && workflows.every(badgesComplete);
    if (workflowsComplete) {
      renderFailures(failed, org, liveFailures, failureByKey);
      const count = document.getElementById('failed-count');
      if (count) count.textContent = String(liveFailures.length);
    }

    if (stamp) {
      const parts = ['Live ' + formatWhen(new Date().toISOString())];
      if (nuget.ok) parts.push('nuget.org');
      if (workflows.some((row) => row && row.mergeMessage !== null)) parts.push('workflows');
      if (status && status.generatedAt) parts.push('GitHub Packages ' + status.generatedAt);
      stamp.textContent = parts.join(' · ');
    }
  }

  async function loadNuget(org) {
    const versions = new Map();
    try {
      let skip = 0;
      let total = 0;
      do {
        const url = 'https://azuresearch-usnc.nuget.org/query?q=Novolis&prerelease=true&semVerLevel=2.0.0&take=1000&skip=' + skip;
        const response = await fetch(url, { cache: 'no-cache' });
        if (!response.ok) return { ok: false, versions: versions };
        const body = await response.json();
        const data = body.data || [];
        total = body.totalHits || data.length;
        for (const hit of data) {
          const id = String(hit.id || '');
          if (!id.toLowerCase().startsWith('novolis')) continue;
          const repo = repoFromProjectUrl(hit.projectUrl, org);
          if (!repo) continue;
          const version = String(hit.version || '');
          const prev = versions.get(repo.toLowerCase());
          if (version && (!prev || compareVersions(version, prev) > 0)) versions.set(repo.toLowerCase(), version);
        }
        skip += data.length;
        if (data.length === 0) break;
      } while (skip < total && skip < 5000);
      return { ok: true, versions: versions };
    } catch {
      return { ok: false, versions: versions };
    }
  }

  async function loadStatus() {
    try {
      const response = await fetch('https://raw.githubusercontent.com/Novolis-Platform/.github/main/site/status.json', { cache: 'no-cache' });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  }

  async function loadWorkflow(org, repo) {
    const mergeMessage = await badgeMessage(org, repo, 'merge.yml', true);
    const releaseMessage = repo.toLowerCase() === 'novolis-apps'
      ? await badgeMessage(org, repo, 'release.yml', false)
      : '';
    const merge = conclusionFromMessage(mergeMessage);
    const release = conclusionFromMessage(releaseMessage);
    return {
      repo: repo,
      mergeMessage: mergeMessage,
      releaseMessage: releaseMessage,
      merge: merge,
      release: release,
      mergeFailure: merge === 'failure' || merge === 'cancelled',
      releaseFailure: release === 'failure' || release === 'cancelled'
    };
  }

  function badgesComplete(row) {
    if (!row || row.mergeMessage === null) return false;
    if (row.repo.toLowerCase() === 'novolis-apps' && row.releaseMessage === null) return false;
    return true;
  }

  async function badgeMessage(org, repo, workflow, onMain) {
    try {
      let url = 'https://img.shields.io/github/actions/workflow/status/'
        + encodeURIComponent(org) + '/' + encodeURIComponent(repo) + '/'
        + encodeURIComponent(workflow) + '.json';
      if (onMain) url += '?branch=main';
      const response = await fetch(url, { cache: 'no-cache' });
      if (!response.ok) return null;
      const body = await response.json();
      return body && body.message ? String(body.message) : '';
    } catch {
      return null;
    }
  }

  function applyWorkflow(meta, org, repo, live) {
    if (live.merge) {
      replaceLabel(meta, 'Merge', workflowChip(org, repo, 'merge.yml', 'Merge', live.merge));
    }
    if (live.release) {
      const chip = live.release === 'success'
        ? null
        : workflowChip(org, repo, 'release.yml', 'Release', live.release);
      replaceLabel(meta, 'Release', chip);
    }
  }

  function replaceLabel(meta, title, chip) {
    for (const node of [...meta.querySelectorAll('a.status-label, span.status-label')]) {
      if ((node.textContent || '').includes(title)) node.remove();
    }
    if (chip) meta.appendChild(chip);
  }

  function workflowChip(org, repo, workflow, title, conclusion) {
    const cancelled = conclusion === 'cancelled';
    const kind = conclusion === 'success' ? 'ok' : (cancelled ? 'cancel' : 'fail');
    const word = conclusion === 'success' ? 'passed' : (cancelled ? 'cancelled' : 'failed');
    return statusLabel(kind, title + ' ' + word, workflowUrl(org, repo, workflow));
  }

  function renderFailures(failed, org, rows, failureByKey) {
    const flat = [];
    for (const row of rows) {
      if (row.mergeFailure) flat.push(failureRow(org, row.repo, 'merge.yml', row.merge, failureByKey));
      if (row.releaseFailure) flat.push(failureRow(org, row.repo, 'release.yml', row.release, failureByKey));
    }
    if (flat.length === 0) {
      showEmptyFailures(failed);
      return;
    }
    const tbody = ensureFailureTable(failed);
    tbody.replaceChildren();
    for (const row of flat) tbody.appendChild(fillFailureRow(document.createElement('tr'), org, row));
  }

  function failureRow(org, repo, workflow, conclusion, failureByKey) {
    const snap = failureByKey.get(failureKey(repo, workflow));
    const same = snap && (snap.conclusion === conclusion || (conclusion === 'failure' && snap.conclusion === 'failure'));
    return {
      repo: repo,
      workflow: workflow,
      conclusion: conclusion,
      when: same && snap.when ? snap.when : 'latest',
      url: workflowUrl(org, repo, workflow),
      error: same && snap.error ? snap.error : ('Latest ' + (workflow.indexOf('release') >= 0 ? 'release' : 'merge') + ' workflow is ' + conclusion + '.')
    };
  }

  function setVersionChip(meta, kind, label, version, href) {
    const chip = [...meta.querySelectorAll('.status-chip')].find((node) => node.classList.contains('mark-' + kind));
    if (!version) return;
    if (!chip) {
      meta.appendChild(versionChip(kind, label, version, href));
      return;
    }
    const mono = chip.querySelector('.status-mono');
    if (mono) mono.textContent = version;
    if (href && chip.tagName === 'A') chip.href = href;
  }

  function versionChip(kind, label, version, href) {
    const el = href ? document.createElement('a') : document.createElement('span');
    if (href) el.href = href;
    el.className = 'status-chip mark-' + kind;
    el.appendChild(icon(kind === 'nuget' ? 'package' : kind));
    const name = document.createElement('span');
    name.textContent = label;
    const mono = document.createElement('span');
    mono.className = 'status-mono';
    mono.textContent = version;
    el.append(name, mono);
    return el;
  }

  function statusLabel(kind, label, href) {
    const el = document.createElement('a');
    el.className = 'status-label live-merge mark-' + kind;
    el.href = href;
    el.appendChild(icon(kind));
    const span = document.createElement('span');
    span.textContent = label;
    el.appendChild(span);
    return el;
  }

  function icon(kind) {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<svg class="status-mark" viewBox="0 0 16 16" aria-hidden="true">' + (marks[kind] || marks.fail) + '</svg>';
    return wrap.firstChild;
  }

  function repoName(card) {
    const heading = card.querySelector('h3');
    return heading ? heading.textContent.trim() : '';
  }

  function repoFromProjectUrl(url, org) {
    if (!url) return '';
    let parsed;
    try { parsed = new URL(url); } catch { return ''; }
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parsed.hostname === 'novolis-platform.github.io') {
      const docs = parts.indexOf('.github');
      return docs >= 0 && parts[docs + 1] ? decodeURIComponent(parts[docs + 1]) : '';
    }
    if (parsed.hostname === 'github.com' && parts[0] && parts[0].toLowerCase() === org.toLowerCase() && parts[1]) {
      return decodeURIComponent(parts[1]);
    }
    return '';
  }

  function compareVersions(left, right) {
    const a = String(left).split('.');
    const b = String(right).split('.');
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const ai = i < a.length && /^-?\d+$/.test(a[i]) ? Number(a[i]) : 0;
      const bi = i < b.length && /^-?\d+$/.test(b[i]) ? Number(b[i]) : 0;
      if (ai !== bi) return ai > bi ? 1 : -1;
    }
    return 0;
  }

  function conclusionFromMessage(message) {
    if (message === null || message === undefined) return '';
    const text = String(message).toLowerCase();
    if (text === 'passing') return 'success';
    if (text === 'failing') return 'failure';
    if (text.indexOf('cancel') >= 0) return 'cancelled';
    return '';
  }

  function workflowUrl(org, repo, workflow) {
    return 'https://github.com/' + org + '/' + repo + '/actions/workflows/' + workflow;
  }

  function failureKey(repo, workflow) {
    return String(repo || '').toLowerCase() + '\n' + String(workflow || '').toLowerCase();
  }

  function rememberSearch(card, repo, nugetVersion, gprVersion, releaseTag) {
    const extra = [repo, nugetVersion, gprVersion, releaseTag].filter(Boolean).join(' ').toLowerCase();
    card.dataset.search = ((card.dataset.search || '') + ' ' + extra).trim();
  }

  async function mapPool(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    async function worker() {
      for (;;) {
        const index = next++;
        if (index >= items.length) return;
        out[index] = await fn(items[index]);
      }
    }
    const width = Math.min(limit, items.length);
    await Promise.all(Array.from({ length: width }, worker));
    return out;
  }

  function formatWhen(iso) {
    const date = new Date(iso);
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    const d = String(date.getUTCDate()).padStart(2, '0');
    const h = String(date.getUTCHours()).padStart(2, '0');
    const min = String(date.getUTCMinutes()).padStart(2, '0');
    return y + '-' + m + '-' + d + ' ' + h + ':' + min + ' UTC';
  }

  function ensureFailureTable(failed) {
    const empty = [...failed.querySelectorAll('p')].find((node) => /^(No failed|Checking)/.test(node.textContent));
    if (empty) empty.remove();
    let tbody = failed.querySelector('tbody');
    if (tbody) return tbody;
    const wrap = document.createElement('div');
    wrap.className = 'status-scroll';
    wrap.innerHTML = '<table class="status-table"><thead><tr><th>When</th><th>Repository</th><th>Workflow</th><th>Result</th><th>Error</th></tr></thead><tbody></tbody></table>';
    failed.appendChild(wrap);
    return wrap.querySelector('tbody');
  }

  function showEmptyFailures(failed) {
    const table = failed.querySelector('.status-scroll');
    if (table) table.remove();
    if ([...failed.querySelectorAll('p')].some((node) => node.textContent.startsWith('No failed'))) return;
    const empty = document.createElement('p');
    empty.textContent = 'No failed or cancelled merge runs.';
    failed.appendChild(empty);
  }

  function fillFailureRow(tr, org, row) {
    tr.dataset.repo = row.repo || '';
    tr.dataset.workflow = row.workflow || '';
    tr.dataset.run = row.url || '';
    tr.replaceChildren(
      textCell(row.when || '', 'status-mono'),
      linkCell('https://github.com/' + org + '/' + row.repo, row.repo || ''),
      textCell(row.workflow && row.workflow.indexOf('release') >= 0 ? 'release' : 'merge', ''),
      resultCell(row.conclusion, row.url),
      textCell(row.error || '', ''));
    return tr;
  }

  function textCell(text, className) {
    const td = document.createElement('td');
    if (className) td.className = className;
    td.textContent = text;
    return td;
  }

  function linkCell(href, text) {
    const td = document.createElement('td');
    const link = document.createElement('a');
    link.href = href;
    link.textContent = text;
    td.appendChild(link);
    return td;
  }

  function resultCell(conclusion, url) {
    const td = document.createElement('td');
    const link = document.createElement('a');
    link.href = url || '#';
    const cancelled = conclusion === 'cancelled';
    link.className = 'status-label ' + (cancelled ? 'mark-cancel' : 'mark-fail');
    link.appendChild(icon(cancelled ? 'cancel' : 'fail'));
    const span = document.createElement('span');
    span.textContent = cancelled ? 'cancelled' : 'failed';
    link.appendChild(span);
    td.appendChild(link);
    return td;
  }
})();

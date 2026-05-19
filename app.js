// ── Dashboard bootstrap ───────────────────────────────────────────────────────

async function initDashboard() {
  const session = await requireAuth();
  const user = session.user;

  document.getElementById('user-email').textContent = user.email;
  document.getElementById('logout-btn').addEventListener('click', signOut);

  await loadWorkflows();
  initWorkflowForm();
  initWorkflowDetail();
}

// ── Workflow list ─────────────────────────────────────────────────────────────

async function loadWorkflows() {
  const container = document.getElementById('workflows-list');
  container.innerHTML = '<p class="loading-text">Loading workflows…</p>';

  try {
    const workflows = await getOwnerWorkflows();

    if (workflows.length === 0) {
      container.innerHTML = '<p class="empty-state">No workflows yet. Create your first one above.</p>';
      return;
    }

    const cards = await Promise.all(workflows.map(buildWorkflowCard));
    container.innerHTML = '';
    cards.forEach(card => container.appendChild(card));
  } catch (err) {
    container.innerHTML = `<p class="error-text">Failed to load workflows: ${err.message}</p>`;
  }
}

async function buildWorkflowCard(wf) {
  const count = await getRequestCountByWorkflow(wf.id);
  const url = getPublicRequestUrl(wf.slug);

  const card = document.createElement('div');
  card.className = 'workflow-card';
  card.dataset.id = wf.id;
  card.innerHTML = `
    <div class="card-header">
      <div>
        <h3 class="card-title">${escHtml(wf.name)}</h3>
        <p class="card-meta">${escHtml(wf.description || '')}</p>
      </div>
      <span class="badge">${count} request${count !== 1 ? 's' : ''}</span>
    </div>
    <div class="card-tags">
      ${(wf.categories || []).map(c => `<span class="tag">${escHtml(c)}</span>`).join('')}
    </div>
    <div class="card-actions">
      <button class="btn btn-sm btn-outline copy-btn" data-url="${url}">Copy link</button>
      <button class="btn btn-sm btn-primary view-btn" data-id="${wf.id}">View requests</button>
      <button class="btn btn-sm btn-danger delete-wf-btn" data-id="${wf.id}">Delete</button>
    </div>
  `;

  card.querySelector('.copy-btn').addEventListener('click', (e) => {
    copyToClipboard(e.currentTarget, 'Copy link');
  });

  card.querySelector('.view-btn').addEventListener('click', () => {
    openWorkflowDetail(wf.id, wf.name);
  });

  card.querySelector('.delete-wf-btn').addEventListener('click', async (e) => {
    if (!confirm(`Delete workflow "${wf.name}" and all its requests? This cannot be undone.`)) return;
    e.currentTarget.disabled = true;
    try {
      await deleteWorkflow(wf.id);
      card.remove();
      const list = document.getElementById('workflows-list');
      if (!list.querySelector('.workflow-card')) {
        list.innerHTML = '<p class="empty-state">No workflows yet. Create your first one above.</p>';
      }
    } catch (err) {
      alert('Failed to delete: ' + err.message);
      e.currentTarget.disabled = false;
    }
  });

  return card;
}

// ── Create workflow form ──────────────────────────────────────────────────────

function initWorkflowForm() {
  const form = document.getElementById('create-workflow-form');
  const toggleBtn = document.getElementById('toggle-form-btn');
  const formWrap = document.getElementById('form-wrap');

  toggleBtn.addEventListener('click', () => {
    formWrap.classList.toggle('hidden');
    toggleBtn.textContent = formWrap.classList.contains('hidden')
      ? '+ New Workflow'
      : 'Cancel';
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('wf-name').value.trim();
    const description = document.getElementById('wf-desc').value.trim();
    const categoriesRaw = document.getElementById('wf-categories').value;
    const monthlyLimit = parseInt(document.getElementById('wf-limit').value, 10) || 100;
    const categories = categoriesRaw.split(',').map(c => c.trim()).filter(Boolean);

    const btn = form.querySelector('button[type=submit]');
    const err = document.getElementById('wf-error');
    err.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Creating…';

    try {
      await createWorkflow({ name, description, categories, monthlyLimit });
      form.reset();
      formWrap.classList.add('hidden');
      toggleBtn.textContent = '+ New Workflow';
      await loadWorkflows();
    } catch (ex) {
      err.textContent = ex.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create Workflow';
    }
  });
}

// ── Workflow detail / requests panel ─────────────────────────────────────────

function initWorkflowDetail() {
  document.getElementById('close-detail-btn').addEventListener('click', () => {
    document.getElementById('detail-panel').classList.add('hidden');
  });
}

async function openWorkflowDetail(workflowId, workflowName) {
  const panel = document.getElementById('detail-panel');
  const title = document.getElementById('detail-title');
  const list = document.getElementById('requests-list');

  title.textContent = workflowName;
  panel.classList.remove('hidden');
  list.innerHTML = '<p class="loading-text">Loading requests…</p>';

  try {
    const requests = await getRequestsForWorkflow(workflowId);

    if (requests.length === 0) {
      list.innerHTML = '<p class="empty-state">No requests yet for this workflow.</p>';
      return;
    }

    list.innerHTML = '';
    requests.forEach(req => {
      list.appendChild(buildRequestRow(req));
    });
  } catch (err) {
    list.innerHTML = `<p class="error-text">Failed to load: ${err.message}</p>`;
  }
}

function buildRequestRow(req) {
  const row = document.createElement('div');
  row.className = 'request-row';
  row.dataset.id = req.id;

  const statuses = ['New', 'In Progress', 'Waiting', 'Resolved', 'Closed'];
  const statusOptions = statuses
    .map(s => `<option value="${s}" ${s === req.status ? 'selected' : ''}>${s}</option>`)
    .join('');

  const trackingUrl = req.tracking_token ? getTrackingUrl(req.tracking_token) : null;

  row.innerHTML = `
    <div class="req-header">
      <div class="req-customer">
        <strong>${escHtml(req.customer_name)}</strong>
        <span class="req-email">${escHtml(req.customer_email)}</span>
      </div>
      <div class="req-meta">
        <span class="tag urgency-${req.urgency.toLowerCase()}">${escHtml(req.urgency)}</span>
        <span class="tag">${escHtml(req.category)}</span>
        <span class="req-date">${formatDate(req.created_at)}</span>
      </div>
    </div>
    <p class="req-message">${escHtml(req.message)}</p>
    <div class="req-actions">
      <select class="status-select" data-id="${req.id}">
        ${statusOptions}
      </select>
      <button class="btn btn-sm btn-outline copy-tracking-btn"
        ${trackingUrl ? `data-url="${trackingUrl}"` : 'disabled title="No tracking token — submitted before this feature was added"'}>
        Copy tracking link
      </button>
      <button class="btn btn-sm btn-danger delete-req-btn" data-id="${req.id}">Delete</button>
    </div>
    <div class="reply-section">
      <label class="reply-label">Reply to customer <span class="reply-label-hint">(shown on their tracking page)</span></label>
      <textarea class="reply-textarea" placeholder="Write a message visible to the customer…">${escHtml(req.owner_reply || '')}</textarea>
      <div class="reply-footer">
        <button class="btn btn-sm btn-primary save-reply-btn">Save reply</button>
        <span class="reply-saved-msg"></span>
      </div>
    </div>
  `;

  row.querySelector('.status-select').addEventListener('change', async (e) => {
    const sel = e.currentTarget;
    try {
      await updateRequestStatus(req.id, sel.value);
    } catch (err) {
      alert('Failed to update status: ' + err.message);
    }
  });

  if (trackingUrl) {
    row.querySelector('.copy-tracking-btn').addEventListener('click', (e) => {
      copyToClipboard(e.currentTarget, 'Copy tracking link');
    });
  }

  row.querySelector('.save-reply-btn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const textarea = row.querySelector('.reply-textarea');
    const savedMsg = row.querySelector('.reply-saved-msg');
    btn.disabled = true;
    btn.textContent = 'Saving…';
    savedMsg.textContent = '';
    try {
      await updateRequestReply(req.id, textarea.value.trim());
      savedMsg.textContent = 'Saved.';
      setTimeout(() => { savedMsg.textContent = ''; }, 3000);
    } catch (err) {
      savedMsg.textContent = 'Failed: ' + err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Save reply';
    }
  });

  row.querySelector('.delete-req-btn').addEventListener('click', async (e) => {
    if (!confirm('Delete this request?')) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await deleteRequest(req.id);
      row.remove();
    } catch (err) {
      alert('Failed to delete: ' + err.message);
      btn.disabled = false;
    }
  });

  return row;
}

// ── Request page bootstrap ────────────────────────────────────────────────────

async function initRequestPage() {
  const params = new URLSearchParams(window.location.search);
  const slug = params.get('workflow');

  const errorEl = document.getElementById('page-error');
  const formSection = document.getElementById('form-section');
  const confirmSection = document.getElementById('confirm-section');
  const wfName = document.getElementById('wf-display-name');
  const wfDesc = document.getElementById('wf-display-desc');
  const categorySelect = document.getElementById('req-category');

  if (!slug) {
    errorEl.textContent = 'No workflow specified in the URL.';
    errorEl.classList.remove('hidden');
    return;
  }

  try {
    const wf = await getWorkflowBySlug(slug);
    wfName.textContent = wf.name;
    wfDesc.textContent = wf.description || '';

    // Populate category dropdown
    (wf.categories || []).forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      categorySelect.appendChild(opt);
    });

    formSection.classList.remove('hidden');

    document.getElementById('request-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type=submit]');
      const errEl = document.getElementById('form-error');
      errEl.textContent = '';
      btn.disabled = true;
      btn.textContent = 'Submitting…';

      try {
        const submitted = await submitRequest({
          workflowId: wf.id,
          customerName: document.getElementById('req-name').value.trim(),
          customerEmail: document.getElementById('req-email').value.trim(),
          category: categorySelect.value,
          urgency: document.getElementById('req-urgency').value,
          message: document.getElementById('req-message').value.trim(),
        });

        // Populate tracking link in the confirmation card
        const trackingUrl = getTrackingUrl(submitted.tracking_token);
        const trackingLinkEl = document.getElementById('confirm-tracking-link');
        const copyTrackingBtn = document.getElementById('confirm-copy-btn');
        trackingLinkEl.href = trackingUrl;
        trackingLinkEl.textContent = trackingUrl;
        copyTrackingBtn.dataset.url = trackingUrl;

        formSection.classList.add('hidden');
        confirmSection.classList.remove('hidden');
      } catch (err) {
        errEl.textContent = 'Submission failed: ' + err.message;
        btn.disabled = false;
        btn.textContent = 'Submit Request';
      }
    });

  } catch (err) {
    errorEl.textContent = 'Workflow not found or no longer public.';
    errorEl.classList.remove('hidden');
  }
}

// ── Request status page bootstrap ────────────────────────────────────────────

async function initRequestStatusPage() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get('token');

  const errorSection  = document.getElementById('status-error');
  const contentSection = document.getElementById('status-content');

  if (!token) {
    document.getElementById('status-error-msg').textContent = 'No tracking token in the URL.';
    errorSection.classList.remove('hidden');
    return;
  }

  try {
    const req = await getRequestByTrackingToken(token);

    document.getElementById('status-customer-name').textContent = req.customer_name;
    document.getElementById('status-category').textContent = req.category;
    document.getElementById('status-urgency').textContent = req.urgency;
    document.getElementById('status-urgency').className = `tag urgency-${req.urgency.toLowerCase()}`;
    document.getElementById('status-message').textContent = req.message;
    document.getElementById('status-created').textContent = formatDate(req.created_at);
    document.getElementById('status-updated').textContent = req.updated_at ? formatDate(req.updated_at) : formatDate(req.created_at);

    buildTimeline(req.status);

    const replySection = document.getElementById('status-reply-section');
    const replyText = document.getElementById('status-reply-text');
    if (req.owner_reply && req.owner_reply.trim()) {
      replyText.textContent = req.owner_reply;
      replySection.classList.remove('hidden');
    }

    contentSection.classList.remove('hidden');
  } catch (err) {
    document.getElementById('status-error-msg').textContent = 'Request not found. The tracking link may be incorrect.';
    errorSection.classList.remove('hidden');
  }
}

function buildTimeline(currentStatus) {
  const steps = ['New', 'In Progress', 'Waiting', 'Resolved', 'Closed'];
  const currentIndex = steps.indexOf(currentStatus);
  const container = document.getElementById('status-timeline');

  steps.forEach((step, i) => {
    const item = document.createElement('div');
    item.className = 'timeline-step';
    if (i < currentIndex) item.classList.add('done');
    if (i === currentIndex) item.classList.add('active');

    item.innerHTML = `
      <div class="timeline-dot"></div>
      <span class="timeline-label">${step}</span>
    `;
    container.appendChild(item);

    if (i < steps.length - 1) {
      const connector = document.createElement('div');
      connector.className = 'timeline-connector' + (i < currentIndex ? ' done' : '');
      container.appendChild(connector);
    }
  });
}

// ── Shared utilities ──────────────────────────────────────────────────────────

function copyToClipboard(btn, originalLabel) {
  const url = btn.dataset.url;
  if (!url) return;

  navigator.clipboard.writeText(url).then(() => {
    btn.textContent = 'Copied!';
    btn.classList.add('btn-copied');
    btn.disabled = true;
    setTimeout(() => {
      btn.textContent = originalLabel;
      btn.classList.remove('btn-copied');
      btn.disabled = false;
    }, 2000);
  }).catch(() => {
    btn.textContent = 'Copy failed';
    setTimeout(() => {
      btn.textContent = originalLabel;
    }, 2000);
  });
}

function escHtml(str) {
  const div = document.createElement('div');
  div.appendChild(document.createTextNode(str || ''));
  return div.innerHTML;
}

function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

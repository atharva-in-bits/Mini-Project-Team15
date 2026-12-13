// E4: printable HTML audit report.

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

const STYLES = `body{font:14px/1.5 system-ui,sans-serif;max-width:1000px;margin:32px auto;padding:0 16px;color:#222}
h1{margin-bottom:0}.muted{color:#666}.ok{color:#0f7b6c}.bad{color:#e03e3e}table{border-collapse:collapse;width:100%;margin:12px 0}
td,th{border:1px solid #ddd;padding:4px 8px;text-align:left;vertical-align:top;font-size:12px}code{font-size:11px;word-break:break-all}
.badge{display:inline-block;padding:2px 10px;border-radius:12px;color:#fff;font-weight:600}`;

export function renderReport(report) {
  const verification = report.verification;
  const title = esc(report.document.title || 'Untitled');

  const checkItems = verification.checks
    .map((check) => `<li class="${check.ok ? 'ok' : 'bad'}">${check.ok ? '✔' : '✘'} ${esc(check.name)}</li>`)
    .join('');

  const issuesSection = verification.issues.length
    ? `<h3 class="bad">Issues</h3><ul>${verification.issues.map((issue) => `<li class="bad">${esc(issue.message)}</li>`).join('')}</ul>`
    : '';

  const memberRows = report.members
    .map((m) => `<tr><td>${esc(m.name)} (@${esc(m.username)})</td><td>${esc(m.role)}</td></tr>`)
    .join('');

  const contentRows = report.content
    .map((block, i) => `<tr><td>${i + 1}</td><td>${esc(block.type)}</td><td>${esc(block.review?.status)}</td><td>${esc(block.text)}</td></tr>`)
    .join('');

  const decisionRows = report.reviewDecisions
    .map((d) => `<tr><td>${esc(new Date(d.created_at).toISOString())}</td><td>${esc(d.actor)}</td><td>${esc(d.action)}</td>`
      + `<td><code>${esc(d.block_id.slice(0, 8))}</code></td><td><code>${esc(d.content_hash)}</code></td><td>${esc(d.comment)}</td></tr>`)
    .join('');

  const auditRows = report.auditLog
    .map((e) => `<tr><td>${e.seq}</td><td>${esc(e.recorded_at)}</td><td>${esc(e.actor)}</td><td>${esc(e.event_type)}</td>`
      + `<td><code>${esc(JSON.stringify(e.payload))}</code></td>`
      + `<td><code>${esc(e.entry_hash)}<br><span class="muted">${esc(e.prev_hash)}</span></code></td></tr>`)
    .join('');

  const badgeColor = verification.valid ? '#0f7b6c' : '#e03e3e';
  const badgeText = verification.valid ? 'INTEGRITY VERIFIED' : 'INTEGRITY FAILURE';

  return `<!doctype html><html><head><meta charset="utf-8"><title>Audit report — ${title}</title>
<style>${STYLES}</style></head><body>
<h1>Stratum Legal-Vault — Audit Report</h1>
<p class="muted">Document <b>${title}</b> (${esc(report.document.id)}) · revision ${report.document.revision}<br>
Exported ${esc(report.exportedAt)} by ${esc(report.exportedBy.name)} (@${esc(report.exportedBy.username)})</p>
<p><span class="badge" style="background:${badgeColor}">${badgeText}</span>
&nbsp;${verification.entries} signed entries · head <code>${esc(verification.headHash)}</code></p>
<h2>Verification checks</h2><ul>${checkItems}</ul>
${issuesSection}
<h2>Members</h2><table><tr><th>User</th><th>Role</th></tr>${memberRows}</table>
<h2>Current content</h2><table><tr><th>#</th><th>Type</th><th>Review</th><th>Text</th></tr>${contentRows}</table>
<h2>Review decisions</h2><table><tr><th>When</th><th>Who</th><th>Action</th><th>Block</th><th>Content SHA-256</th><th>Comment</th></tr>${decisionRows}</table>
<h2>Audit log (hash chain)</h2><table><tr><th>Seq</th><th>Recorded</th><th>Actor</th><th>Event</th><th>Details</th><th>Entry hash / prev hash</th></tr>
${auditRows}</table>
<h2>Signing key</h2><p>Ed25519 · key id <code>${esc(verification.keyId)}</code></p><pre>${esc(verification.publicKey)}</pre>
<p class="muted">Report SHA-256 <code>${esc(report.reportHash)}</code><br>Report signature <code>${esc(report.reportSignature)}</code></p>
<p class="muted">Academic prototype using demonstration keys — not a legally certified electronic signature.</p></body></html>`;
}

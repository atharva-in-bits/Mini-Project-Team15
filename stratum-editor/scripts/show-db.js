// Prints every document with decrypted text, review status and integrity result.
//   npm run db:show [-- <id>]
import { pool, loadDocument } from '../engines/e2-review-store/index.js';
import { verifyDocument } from '../engines/e4-crypto-audit/audit-chain.js';
import { visibleBlocks } from '../engines/e1-concurrent-edit/document-model.js';

const onlyDocId = process.argv[2];

const { rows: docs } = await pool.query(
  `SELECT d.id, d.title, d.revision, d.archived, d.created_at, u.username
     FROM documents d LEFT JOIN users u ON u.id = d.created_by
    ${onlyDocId ? 'WHERE d.id = $1' : ''} ORDER BY d.created_at`,
  onlyDocId ? [onlyDocId] : []);

if (!docs.length) console.log('No documents yet.');

const statusSymbol = { draft: ' ', under_review: '🔒', approved: '✓', rejected: '✕' };

for (const doc of docs) {
  const verification = await verifyDocument(pool, doc.id);
  const { rows: members } = await pool.query(
    'SELECT u.username, m.role FROM document_members m JOIN users u ON u.id = m.user_id WHERE m.document_id = $1',
    [doc.id]);

  const integrity = verification.valid
    ? 'VERIFIED'
    : 'FAILED — ' + verification.issues.map((issue) => issue.message).join('; ');

  console.log(`\n━━ ${doc.title || 'Untitled'}${doc.archived ? '  [archived]' : ''}`);
  console.log(`   id ${doc.id} · revision ${doc.revision} · created by @${doc.username} · ${doc.created_at.toISOString()}`);
  console.log(`   members: ${members.map((m) => `@${m.username} (${m.role})`).join(', ')}`);
  console.log(`   integrity: ${integrity} · ${verification.entries} signed audit entries`);

  const loaded = doc.archived ? null : await loadDocument(doc.id);
  if (loaded) {
    visibleBlocks(loaded.state).forEach((block, i) => {
      const number = String(i + 1).padStart(3);
      console.log(`   ${number} ${statusSymbol[block.review.status] || ' '} [${block.type}] ${block.text}`);
    });
  }
}

await pool.end();

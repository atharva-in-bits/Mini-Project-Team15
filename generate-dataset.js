// Generates the engine-wise datasets in dataset/ used by run-enginewise-tests.js.
// Run from the project root: node generate-dataset.js

import fs from 'node:fs';
import path from 'node:path';

import * as OT from './stratum-editor/engines/e1-concurrent-edit/ot.js';
import { encrypt, sha256, contentHash, sign } from './stratum-editor/engines/e4-crypto-audit/crypto.js';
import { hashEntry, GENESIS } from './stratum-editor/engines/e4-crypto-audit/audit-chain.js';

const DATASET_DIR = path.resolve('dataset');
if (!fs.existsSync(DATASET_DIR)) {
  fs.mkdirSync(DATASET_DIR, { recursive: true });
}

console.log('Generating Stratum Legal-Vault Engine-Wise Datasets...');

// ---------------------------------------------------------------- E1: concurrent edit resolution data
console.log('1. Generating E1 Concurrent Edit Resolution dataset...');

const sampleContracts = [
  {
    docId: 'doc-nda-001',
    title: 'Mutual Non-Disclosure Agreement (MNDA)',
    category: 'Commercial Confidentiality',
    blocks: [
      { id: 'b001-rec-1', type: 'recital', text: 'WHEREAS, the Parties wish to explore a potential business relationship of mutual interest;' },
      { id: 'b002-rec-2', type: 'recital', text: 'WHEREAS, in connection with such relationship, each Party may disclose proprietary confidential information to the other Party;' },
      { id: 'b003-art-1', type: 'heading_1', text: '1. Definition of Confidential Information' },
      { id: 'b004-cl-1', type: 'numbered_list', text: 'Confidential Information shall include all technical, financial, and business data disclosed by the Disclosing Party.' },
      { id: 'b005-sub-1', type: 'sub_clause', text: '(a) Source code, system architectures, and software specifications.' },
      { id: 'b006-sub-2', type: 'sub_clause', text: '(b) Customer lists, fee structures, and commercial marketing strategies.' },
      { id: 'b007-art-2', type: 'heading_1', text: '2. Obligations of Receiving Party' },
      { id: 'b008-cl-2', type: 'numbered_list', text: 'The Receiving Party agrees to protect the Confidential Information using the same degree of care as its own proprietary material, but no less than reasonable care.' },
      { id: 'b009-art-3', type: 'heading_1', text: '3. Term and Termination' },
      { id: 'b010-cl-3', type: 'numbered_list', text: 'This Agreement shall remain in effect for a period of five (5) years from the Effective Date unless terminated earlier by written mutual consent.' },
      { id: 'b011-sig-1', type: 'signature', text: 'IN WITNESS WHEREOF, the authorized representatives have executed this Agreement.' }
    ]
  },
  {
    docId: 'doc-msa-002',
    title: 'Master Professional Services Agreement (MSA)',
    category: 'Enterprise IT Services',
    blocks: [
      { id: 'b101-art-1', type: 'heading_1', text: '1. Provision of Professional Services' },
      { id: 'b102-cl-1', type: 'numbered_list', text: 'Service Provider shall deliver the cloud architecture and distributed ledger engineering services as set forth in Exhibit A.' },
      { id: 'b103-art-2', type: 'heading_1', text: '2. Payment Terms and Invoicing' },
      { id: 'b104-cl-2', type: 'numbered_list', text: 'Client agrees to pay all undisputed invoices within thirty (30) business days following receipt of statement.' },
      { id: 'b105-art-3', type: 'heading_1', text: '3. Warranties and SLAs' },
      { id: 'b106-cl-3', type: 'numbered_list', text: 'Provider warrants that all deliverables will conform to specified performance benchmarks with 99.9% uptime availability.' },
      { id: 'b107-sig-1', type: 'signature', text: 'Executed by both Parties as of the Effective Date.' }
    ]
  }
];

const concurrentOpPairs = [
  {
    scenarioId: 'sc-01-conflicting-inserts',
    description: 'Two users inserting different words at the exact same caret position in clause 1.1',
    initialText: 'The Receiving Party shall protect all Confidential Information.',
    userA: {
      userId: 'user-atharva',
      name: 'Atharva (Owner)',
      clientText: 'The Receiving Party shall diligently protect all Confidential Information.',
      op: OT.fromDiff('The Receiving Party shall protect all Confidential Information.', 'The Receiving Party shall diligently protect all Confidential Information.')
    },
    userB: {
      userId: 'user-varun',
      name: 'Varun (Editor)',
      clientText: 'The Receiving Party shall strictly protect all Confidential Information.',
      op: OT.fromDiff('The Receiving Party shall protect all Confidential Information.', 'The Receiving Party shall strictly protect all Confidential Information.')
    }
  },
  {
    scenarioId: 'sc-02-concurrent-insert-and-delete',
    description: 'User A inserts a warranty modifier while User B deletes the period at the end',
    initialText: 'Payment shall be made within thirty days.',
    userA: {
      userId: 'user-atharva',
      name: 'Atharva (Owner)',
      clientText: 'Payment shall be made strictly within thirty days.',
      op: OT.fromDiff('Payment shall be made within thirty days.', 'Payment shall be made strictly within thirty days.')
    },
    userB: {
      userId: 'user-varun',
      name: 'Varun (Editor)',
      clientText: 'Payment shall be made within thirty days without offset.',
      op: OT.fromDiff('Payment shall be made within thirty days.', 'Payment shall be made within thirty days without offset.')
    }
  },
  {
    scenarioId: 'sc-03-overlapping-deletions',
    description: 'Two users concurrently deleting overlapping portions of a clause',
    initialText: 'This clause may be amended by written consent of both parties.',
    userA: {
      userId: 'user-atharva',
      name: 'Atharva (Owner)',
      clientText: 'This clause may be amended by consent.',
      op: OT.fromDiff('This clause may be amended by written consent of both parties.', 'This clause may be amended by consent.')
    },
    userB: {
      userId: 'user-varun',
      name: 'Varun (Editor)',
      clientText: 'This clause may be amended of both parties.',
      op: OT.fromDiff('This clause may be amended by written consent of both parties.', 'This clause may be amended of both parties.')
    }
  },
  {
    scenarioId: 'sc-04-caret-boundary-surrogates',
    description: 'Insertions at emoji / UTF-16 surrogate boundaries to test safe index splitting',
    initialText: 'Approved legal clause status: 🔒 Verified.',
    userA: {
      userId: 'user-atharva',
      name: 'Atharva (Owner)',
      clientText: 'Approved legal clause status: 🔒 (Ed25519) Verified.',
      op: OT.fromDiff('Approved legal clause status: 🔒 Verified.', 'Approved legal clause status: 🔒 (Ed25519) Verified.')
    },
    userB: {
      userId: 'user-varun',
      name: 'Varun (Editor)',
      clientText: 'Approved legal clause status: 🔒 Verified and Signed.',
      op: OT.fromDiff('Approved legal clause status: 🔒 Verified.', 'Approved legal clause status: 🔒 Verified and Signed.')
    }
  }
];

const typingBursts = [
  {
    burstId: 'burst-01',
    blockId: 'b004-cl-1',
    initialText: '',
    targetText: 'Confidential Information includes trade secrets.',
    keystrokes: Array.from('Confidential Information includes trade secrets.')
  },
  {
    burstId: 'burst-02',
    blockId: 'b104-cl-2',
    initialText: 'Fees are due net 30.',
    targetText: 'Fees are due net 30. days from invoice date.',
    keystrokes: Array.from(' days from invoice date.')
  }
];

const wordDiffVectors = [
  {
    id: 'diff-01',
    textA: 'The Provider shall deliver services within 30 days.',
    textB: 'The Provider shall deliver enterprise services within 45 business days.',
    expectedAddedWords: 3,
    expectedRemovedWords: 1
  },
  {
    id: 'diff-02',
    textA: 'All disputes shall be governed by the laws of England and Wales.',
    textB: 'All disputes shall be settled by arbitration governed by the laws of the State of Delaware.',
    expectedAddedWords: 7,
    expectedRemovedWords: 3
  }
];

const e1Dataset = {
  engine: 'E1',
  name: 'Concurrent Edit Resolution Engine',
  course: 'DSA / DAA',
  owner: 'Atharva',
  sampleContracts,
  concurrentOpPairs,
  typingBursts,
  wordDiffVectors
};

fs.writeFileSync(path.join(DATASET_DIR, 'e1_concurrent_ops_dataset.json'), JSON.stringify(e1Dataset, null, 2));

// ---------------------------------------------------------------- E2: review workflow and version history data
console.log('2. Generating E2 Transactional Review & Version Store dataset...');

const reviewWorkflowCases = [
  {
    caseId: 'rev-01-full-lifecycle-approval',
    clauseId: 'cl-conf-101',
    title: 'Proprietary Remedies Clause',
    initialText: 'Injunctions and specific performance may be sought without posting bond.',
    contentHash: contentHash('Injunctions and specific performance may be sought without posting bond.'),
    transitions: [
      { action: 'submit', actor: 'user-varun', role: 'editor', fromStatus: 'draft', toStatus: 'under_review', isLocked: true },
      { action: 'approve', actor: 'user-sai', role: 'reviewer', fromStatus: 'under_review', toStatus: 'approved', isLocked: true },
      { action: 'reopen', actor: 'user-atharva', role: 'owner', fromStatus: 'approved', toStatus: 'draft', isLocked: false }
    ]
  },
  {
    caseId: 'rev-02-rejection-and-revision',
    clauseId: 'cl-indemn-102',
    title: 'Indemnity Cap Clause',
    initialText: 'The total liability of Supplier shall be limited to $5,000.',
    contentHash: contentHash('The total liability of Supplier shall be limited to $5,000.'),
    transitions: [
      { action: 'submit', actor: 'user-varun', role: 'editor', fromStatus: 'draft', toStatus: 'under_review', isLocked: true },
      { action: 'reject', actor: 'user-sai', role: 'reviewer', fromStatus: 'under_review', toStatus: 'rejected', comment: 'Liability cap is unreasonably low. Must equal 12 months fees ($120,000).', isLocked: false },
      { action: 'edit_and_resubmit', actor: 'user-varun', role: 'editor', newText: 'The total liability of Supplier shall be limited to fees paid in preceding 12 months.', newContentHash: contentHash('The total liability of Supplier shall be limited to fees paid in preceding 12 months.'), toStatus: 'under_review', isLocked: true }
    ]
  },
  {
    caseId: 'rev-03-stale-hash-rejection',
    clauseId: 'cl-term-103',
    title: 'Termination for Convenience',
    initialText: 'Either party may terminate this agreement upon 30 days notice.',
    tamperedHash: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    expectedOutcome: 'REJECT_CONTENT_HASH_MISMATCH'
  }
];

const milestoneReplayDataset = [
  {
    milestoneId: 'ms-01',
    author: 'user-atharva',
    authorName: 'Atharva (Owner)',
    revisions: [1, 2, 3, 4],
    startTime: '2026-11-23T10:00:00.000Z',
    endTime: '2026-11-23T10:06:30.000Z',
    namedVersion: 'Initial Draft v0.1',
    summary: 'Created NDA structure, Article 1 and Article 2 headings'
  },
  {
    milestoneId: 'ms-02',
    author: 'user-varun',
    authorName: 'Varun (Editor)',
    revisions: [5, 6, 7],
    startTime: '2026-11-23T10:25:00.000Z',
    endTime: '2026-11-23T10:31:00.000Z',
    namedVersion: 'Draft v1.0 (Ready for Review)',
    summary: 'Populated clauses 1.1, 1.2, and 2.1 definitions'
  },
  {
    milestoneId: 'ms-03',
    author: 'user-sai',
    authorName: 'Sai (Reviewer)',
    revisions: [8, 9],
    startTime: '2026-11-23T11:00:00.000Z',
    endTime: '2026-11-23T11:04:12.000Z',
    namedVersion: 'Execution Ready Copy',
    summary: 'Formal clause review approvals and audit sign-off'
  }
];

const acidCrashStages = [
  { stage: 'after_document', description: 'Simulated crash right after updating documents table' },
  { stage: 'after_operations', description: 'Simulated crash after inserting encrypted ops' },
  { stage: 'after_blocks', description: 'Simulated crash after block versions upsert' },
  { stage: 'before_commit', description: 'Simulated crash immediately prior to SQL COMMIT' }
];

const e2Dataset = {
  engine: 'E2',
  name: 'Transactional Review & Version Store Engine',
  course: 'DBMS',
  owner: 'Pruthvi',
  reviewWorkflowCases,
  milestoneReplayDataset,
  acidCrashStages
};

fs.writeFileSync(path.join(DATASET_DIR, 'e2_review_store_dataset.json'), JSON.stringify(e2Dataset, null, 2));

// ---------------------------------------------------------------- E3: accounts and WebSocket message traces
console.log('3. Generating E3 Real-Time Sync & Transport dataset...');

const userAccounts = [
  { userId: 'u-owner-01', username: 'atharva_admin', name: 'Atharva', role: 'owner', passwordRaw: 'SecretOwner#2026' },
  { userId: 'u-editor-02', username: 'varun_legal', name: 'Varun', role: 'editor', passwordRaw: 'SecretEditor#2026' },
  { userId: 'u-reviewer-03', username: 'sai_compliance', name: 'Sai', role: 'reviewer', passwordRaw: 'SecretReviewer#2026' },
  { userId: 'u-viewer-04', username: 'pruthvi_client', name: 'Pruthvi', role: 'viewer', passwordRaw: 'SecretViewer#2026' },
  { userId: 'u-outsider-05', username: 'mallory_attacker', name: 'Mallory', role: 'none', passwordRaw: 'MalloryPass#666' }
];

const rbacPermissionMatrix = {
  owner: { canEdit: true, canSubmitReview: true, canApproveReject: false, canReopen: true, canManageMembers: true, canAudit: true },
  editor: { canEdit: true, canSubmitReview: true, canApproveReject: false, canReopen: false, canManageMembers: false, canAudit: true },
  reviewer: { canEdit: false, canSubmitReview: false, canApproveReject: true, canReopen: false, canManageMembers: false, canAudit: true },
  viewer: { canEdit: false, canSubmitReview: false, canApproveReject: false, canReopen: false, canManageMembers: false, canAudit: false }
};

const wsMessageSequences = [
  {
    testCase: 'ws-01-handshake-and-snapshot',
    clientMessage: { type: 'hello', docId: 'doc-nda-001', clientId: 'c-ath-01', rev: null },
    expectedServerResponse: ['role', 'snapshot']
  },
  {
    testCase: 'ws-02-reconnect-gap-replay',
    description: 'Client lost connection at revision 2; reconnects with rev=2 and requests missing batches 3..5',
    clientMessage: { type: 'hello', docId: 'doc-nda-001', clientId: 'c-ath-01', rev: 2 },
    expectedReplayRevs: [3, 4, 5],
    expectedTerminalMessage: 'ready'
  },
  {
    testCase: 'ws-03-viewer-edit-rejection',
    description: 'Client with viewer role transmits an editing operation',
    clientMessage: {
      type: 'ops',
      baseRev: 5,
      seq: 1,
      ops: [{ t: 'text', id: 'b004-cl-1', op: [10, 'HACKED', 20] }]
    },
    expectedServerResponse: { type: 'error', code: 'FORBIDDEN', pattern: /cannot edit/i }
  },
  {
    testCase: 'ws-04-cross-origin-hijack-prevention',
    headers: { origin: 'http://malicious-external-site.com', cookie: 'stratum_session=dummy' },
    expectedStatus: 401
  }
];

const e3Dataset = {
  engine: 'E3',
  name: 'Real-Time Sync & Secure Transport Engine',
  course: 'Computer Networks',
  owner: 'Varun',
  userAccounts,
  rbacPermissionMatrix,
  wsMessageSequences
};

fs.writeFileSync(path.join(DATASET_DIR, 'e3_transport_sync_dataset.json'), JSON.stringify(e3Dataset, null, 2));

// ---------------------------------------------------------------- E4: encryption vectors, a signed audit chain and tampering cases
console.log('4. Generating E4 Concurrency-Controlled Crypto Audit dataset...');

const cryptoBenchmarkVectors = [
  {
    plaintext: 'Clause 1.1: All intellectual property rights shall vest solely in the Company.',
    aad: 'block:b004-cl-1',
    description: 'Block-level encryption bound to unique block ID'
  },
  {
    plaintext: JSON.stringify([{ t: 'text', id: 'b004-cl-1', op: [0, 'Confidential Information: ', 10] }]),
    aad: 'ops:doc-nda-001:rev-1',
    description: 'Operation-log batch encryption bound to document ID and revision'
  },
  {
    plaintext: 'This agreement shall be signed electronically under Ed25519 digital signatures.',
    aad: 'block:b011-sig-1',
    description: 'Signature block encryption at rest'
  }
].map((item) => {
  const ciphertext = encrypt(item.plaintext, item.aad);
  return {
    ...item,
    ciphertext,
    sha256Plaintext: sha256(item.plaintext)
  };
});

const docId = 'doc-nda-001';
const auditEvents = [
  { seq: 1, event_type: 'document_created', actor_id: 'u-owner-01', payload: { title: 'Mutual NDA', initial_state_hash: sha256('initial') } },
  { seq: 2, event_type: 'member_added', actor_id: 'u-owner-01', payload: { username: 'varun_legal', role: 'editor' } },
  { seq: 3, event_type: 'member_added', actor_id: 'u-owner-01', payload: { username: 'sai_compliance', role: 'reviewer' } },
  { seq: 4, event_type: 'member_added', actor_id: 'u-owner-01', payload: { username: 'pruthvi_client', role: 'viewer' } },
  { seq: 5, event_type: 'edit', actor_id: 'u-owner-01', payload: { revision: 1, ops_hash: sha256('ops1') } },
  { seq: 6, event_type: 'edit', actor_id: 'u-editor-02', payload: { revision: 2, ops_hash: sha256('ops2') } },
  { seq: 7, event_type: 'review_submitted', actor_id: 'u-editor-02', payload: { block_id: 'b004-cl-1', hash: contentHash('Confidential Data') } },
  { seq: 8, event_type: 'review_approved', actor_id: 'u-reviewer-03', payload: { block_id: 'b004-cl-1', hash: contentHash('Confidential Data') } },
  { seq: 9, event_type: 'version_named', actor_id: 'u-owner-01', payload: { revision: 2, name: 'Client Final v1' } },
  { seq: 10, event_type: 'edit', actor_id: 'u-editor-02', payload: { revision: 3, ops_hash: sha256('ops3') } },
  { seq: 11, event_type: 'review_submitted', actor_id: 'u-editor-02', payload: { block_id: 'b008-cl-2', hash: contentHash('Reasonable Care') } },
  { seq: 12, event_type: 'review_rejected', actor_id: 'u-reviewer-03', payload: { block_id: 'b008-cl-2', hash: contentHash('Reasonable Care'), comment: 'Need stricter standard' } },
  { seq: 13, event_type: 'edit', actor_id: 'u-editor-02', payload: { revision: 4, ops_hash: sha256('ops4') } },
  { seq: 14, event_type: 'review_submitted', actor_id: 'u-editor-02', payload: { block_id: 'b008-cl-2', hash: contentHash('Highest Degree of Care') } },
  { seq: 15, event_type: 'review_approved', actor_id: 'u-reviewer-03', payload: { block_id: 'b008-cl-2', hash: contentHash('Highest Degree of Care') } }
];

let prevHash = GENESIS;
const authenticAuditLog = [];

for (const evt of auditEvents) {
  const entry = {
    document_id: docId,
    seq: evt.seq,
    event_type: evt.event_type,
    actor_id: evt.actor_id,
    payload: evt.payload,
    recorded_at: new Date(Date.now() - (15 - evt.seq) * 60000).toISOString(),
    prev_hash: prevHash
  };
  const entryH = hashEntry(entry);
  const signature = sign(entryH);
  entry.entry_hash = entryH;
  entry.signature = signature;
  authenticAuditLog.push(entry);
  prevHash = entryH;
}

const tamperAttackVectors = [
  { id: 'tamper-01-modified-prev-hash', type: 'prev_hash', targetSeq: 5, expectedIssue: 'prev_hash mismatch' },
  { id: 'tamper-02-modified-payload', type: 'payload', targetSeq: 8, expectedIssue: 'entry_hash mismatch or signature invalid' },
  { id: 'tamper-03-forged-actor', type: 'actor', targetSeq: 3, expectedIssue: 'entry_hash mismatch or signature invalid' },
  { id: 'tamper-04-altered-seq-gap', type: 'seq', targetSeq: 7, expectedIssue: 'sequence gap or entry_hash mismatch' },
  { id: 'tamper-05-corrupted-signature-bit', type: 'signature', targetSeq: 9, expectedIssue: 'signature invalid' },
  { id: 'tamper-06-altered-event-type', type: 'event_type', targetSeq: 12, expectedIssue: 'entry_hash mismatch or signature invalid' },
  { id: 'tamper-07-altered-timestamp', type: 'timestamp', targetSeq: 10, expectedIssue: 'entry_hash mismatch or signature invalid' },
  { id: 'tamper-08-aes-gcm-flipped-bit', type: 'ciphertext', targetSeq: null, expectedIssue: 'tampered ciphertext or GCM tag failure' },
  { id: 'tamper-09-aes-gcm-wrong-aad', type: 'aad_swap', targetSeq: null, expectedIssue: 'associated data mismatch' }
];

const e4Dataset = {
  engine: 'E4',
  name: 'Concurrency-Controlled Cryptographic Audit Engine',
  course: 'Cryptography & Operating Systems',
  owner: 'Sai',
  cryptoBenchmarkVectors,
  authenticAuditLog,
  tamperAttackVectors
};

fs.writeFileSync(path.join(DATASET_DIR, 'e4_crypto_audit_dataset.json'), JSON.stringify(e4Dataset, null, 2));

// ---------------------------------------------------------------- Combined file and CSV catalogue
console.log('5. Generating Master Bundle and Dataset Catalog...');

const masterDataset = {
  metadata: {
    project: 'Stratum Legal Vault',
    team: 'Team 15',
    theme: 'Collaborative Real-Time Legal Document Editor',
    generatedAt: new Date().toISOString(),
    totalEngines: 4,
    recordsSummary: {
      e1_contracts: sampleContracts.length,
      e1_concurrent_scenarios: concurrentOpPairs.length,
      e1_typing_bursts: typingBursts.length,
      e2_review_cases: reviewWorkflowCases.length,
      e2_milestones: milestoneReplayDataset.length,
      e3_accounts: userAccounts.length,
      e3_ws_sequences: wsMessageSequences.length,
      e4_crypto_vectors: cryptoBenchmarkVectors.length,
      e4_audit_nodes: authenticAuditLog.length,
      e4_tamper_vectors: tamperAttackVectors.length
    }
  },
  e1_concurrent_edit: e1Dataset,
  e2_review_store: e2Dataset,
  e3_sync_transport: e3Dataset,
  e4_crypto_audit: e4Dataset
};

fs.writeFileSync('stratum_vault_dataset.json', JSON.stringify(masterDataset, null, 2));
fs.writeFileSync(path.join(DATASET_DIR, 'stratum_vault_dataset.json'), JSON.stringify(masterDataset, null, 2));

const csvRows = [
  'Engine_ID,Engine_Name,Academic_Course,Owner,Component_Tested,Record_Count,File_Location',
  'E1,Concurrent Edit Resolution Engine,DSA / DAA,Atharva,Legal Contracts & Blocks,2 contracts / 18 blocks,dataset/e1_concurrent_ops_dataset.json',
  'E1,Concurrent Edit Resolution Engine,DSA / DAA,Atharva,Concurrent OT Conflict Pairs,4 scenarios,dataset/e1_concurrent_ops_dataset.json',
  'E1,Concurrent Edit Resolution Engine,DSA / DAA,Atharva,Burst Typing Keystroke Streams,2 burst streams,dataset/e1_concurrent_ops_dataset.json',
  'E1,Concurrent Edit Resolution Engine,DSA / DAA,Atharva,Word Diff LCS Benchmarks,2 text pairs,dataset/e1_concurrent_ops_dataset.json',
  'E2,Transactional Review & Version Store,DBMS,Pruthvi,Clause Review Lifecycles,3 full workflows,dataset/e2_review_store_dataset.json',
  'E2,Transactional Review & Version Store,DBMS,Pruthvi,Milestone History Replay,3 milestones (9 revisions),dataset/e2_review_store_dataset.json',
  'E2,Transactional Review & Version Store,DBMS,Pruthvi,ACID Crash Stage Checkpoints,4 rollback points,dataset/e2_review_store_dataset.json',
  'E3,Real-Time Sync & Secure Transport,Computer Networks,Varun,RBAC Account Register,5 accounts (4 roles),dataset/e3_transport_sync_dataset.json',
  'E3,Real-Time Sync & Secure Transport,Computer Networks,Varun,WebSocket Message Traces,4 protocol sequences,dataset/e3_transport_sync_dataset.json',
  'E4,Concurrency-Controlled Cryptographic Audit,Cryptography & OS,Sai,AES-256-GCM + AAD Vectors,3 encrypted blocks/ops,dataset/e4_crypto_audit_dataset.json',
  'E4,Concurrency-Controlled Cryptographic Audit,Cryptography & OS,Sai,Signed Audit Hash Chain,15 chained Ed25519 blocks,dataset/e4_crypto_audit_dataset.json',
  'E4,Concurrency-Controlled Cryptographic Audit,Cryptography & OS,Sai,Tamper Attack Test Vectors,9 injected attacks,dataset/e4_crypto_audit_dataset.json'
];

fs.writeFileSync(path.join(DATASET_DIR, 'dataset_catalog.csv'), csvRows.join('\n'));

console.log('✓ Dataset generation complete!');
console.log('  - Master dataset: stratum_vault_dataset.json');
console.log('  - Modular directory: dataset/');
console.log('  - Catalog: dataset/dataset_catalog.csv');

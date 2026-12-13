# Mini-Project-Team15 — Stratum Legal-Vault

A block-based, real-time collaborative editor for legal documents with transactional review locking and cryptographic auditability, built by **Team 15**.

## Architecture Overview

- **E1 Concurrent Editing (`stratum-editor/engines/e1-concurrent-edit/`)**: Character-level Operational Transformation (OT) with a single server sequencer for deterministic convergence.
- **E2 Review Store (`stratum-editor/engines/e2-review-store/`)**: Transactional PostgreSQL persistence where blocks submitted for review are locked until a reviewer approves or rejects the exact SHA-256 content hash.
- **E3 Sync & Transport (`stratum-editor/engines/e3-sync-transport/`)**: Real-time WebSocket sync, REST API, role-based access control (Owner, Editor, Reviewer, Viewer), and TLS support.
- **E4 Cryptographic Audit (`stratum-editor/engines/e4-crypto-audit/`)**: Append-only, hash-chained, Ed25519-signed audit log with AES-256-GCM encryption at rest.

## Repository Structure

- [`stratum-editor/`](stratum-editor/README.md) — Core application, 4 engines, PostgreSQL schema, frontend UI, and test suites.
- [`dataset/`](dataset/) — Engine-wise synthetic datasets and catalog for automated verification.
- [`generate-dataset.js`](generate-dataset.js) & [`run-enginewise-tests.js`](run-enginewise-tests.js) — Dataset generator and engine-wise benchmark/test runner.
- `Stratum_Legal_Vault_*.docx` — Course project Gate 0, Sprint 1, and Sprint 2 deliverables.

## Quick Start

See [`stratum-editor/README.md`](stratum-editor/README.md) for setup, database initialization, running the server, and executing the test suites.

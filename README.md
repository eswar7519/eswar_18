# ClearDesk — AI Customer Support Agent with Human Approval Workflow

ClearDesk is a full-stack customer support platform powered by Gemini AI tool calling, Retrieval-Augmented Generation (RAG), Cloud SQL for PostgreSQL (Drizzle ORM), Firebase Authentication, and an atomic, auditable Human-in-the-Loop (HITL) approval system.

## Stack Notes

Built natively for this runtime using:
- **Frontend**: React 19, Vite, TypeScript, Tailwind CSS v4 (light/dark dual theme), TanStack React Query, Recharts, Lucide React.
- **Backend**: Express (`server.ts`), TypeScript, Zod validation, `express-rate-limit`, Multer file uploads.
- **Database**: Cloud SQL for PostgreSQL with **Drizzle ORM** (`src/db/schema.ts`), 15 normalized tables with foreign keys, unique constraints, and indexes.
- **AI & RAG**: Server-side `@google/genai` Interactions API (`gemini-helium`) for tool-calling + PDF extraction and `gemini-embedding-2` for semantic knowledge base embeddings.
- **Authentication & RBAC**: Firebase Authentication (Google Sign-In) with server-side ID token verification via `firebase-admin`. Roles: `admin`, `agent`, `customer`.

## Database Tables

- `users`, `customers`, `support_agents`
- `orders`, `order_items`
- `conversations`, `messages`
- `support_tickets`
- `approval_requests`, `approval_events`
- `knowledge_documents`, `knowledge_chunks`
- `notifications`, `audit_logs`, `app_settings`

## Core Human-in-the-Loop Architecture

Sensitive AI tools are strictly **proposal-only**:
- Read-only: `get_order_details`, `search_customer`, `check_shipping_status`, `search_knowledge_base`
- Tracking: `create_support_ticket`
- Approval-gated: `request_order_cancellation`, `request_refund`, `request_return`, `request_address_change`

When an agent or administrator clicks **Approve and Execute** or **Edit and Approve**:
1. The backend acquires a row-level PostgreSQL lock (`SELECT ... FOR UPDATE`) on the approval request and linked order inside a single transaction.
2. Duplicate decisions on already finalized requests return HTTP `409 Conflict` and log `approval.duplicate_blocked`.
3. Agent spending caps (`support_agents.max_approval_cents`), order ownership, and refundable balance limits are independently re-verified server-side.
4. Only after validation succeeds does the backend mutate order status/refund amounts, append the confirmation message to the customer thread, emit notifications, record `approval_events`, and append to `audit_logs`.

## REST API Reference

- `GET /api/health` — Public health check
- `GET /api/auth/me` — Current authenticated user profile & role
- `POST /api/chat` — Send customer message through Gemini tool-calling agent
- `GET /api/conversations`, `GET /api/conversations/:id`, `POST /api/conversations`
- `POST /api/conversations/:id/reply`, `POST /api/conversations/:id/escalate`, `POST /api/conversations/:id/status`
- `GET /api/tickets`, `POST /api/tickets`, `PATCH /api/tickets/:id`
- `GET /api/orders`, `GET /api/orders/:id`
- `GET /api/customers`, `GET /api/customers/:id`
- `GET /api/approvals`, `GET /api/approvals/:id`, `POST /api/approvals`
- `POST /api/approvals/:id/approve`, `/reject`, `/edit-and-approve`, `/request-info`
- `GET /api/knowledge`, `POST /api/knowledge` (JSON or multipart PDF/MD/TXT/CSV), `DELETE /api/knowledge/:id`, `POST /api/knowledge/search`
- `GET /api/agents`, `POST /api/agents`, `PATCH /api/agents/:id`
- `GET /api/analytics`
- `GET /api/audit-logs`
- `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`
- `GET /api/settings`, `PUT /api/settings`

## Commands

```bash
npm run dev      # Start full-stack Express + Vite server on port 3000
npm run build    # Build production frontend bundle into dist/
npm run start    # Serve production app via tsx server.ts
npm test         # Run automated unit tests (approval rules, RAG, prompt guardrails)
npx tsx src/db/seed.ts  # Idempotently seed realistic demo data
```

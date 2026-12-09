---
title: API routes
tier: guide
domains: [ops]
status: active
sources:
  - app/invoices.py
  - app/refunds.py
---

# API routes

GET /api/v1/invoices/{invoice_id} returns one invoice by its id and answers 404 when the invoice does not exist.

POST /api/v1/refunds/{refund_id}/approve approves a pending refund and notifies the customer by email.

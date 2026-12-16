# 19 – Risk Assessment & Future Enhancements

> §19 items 25–26. Likelihood/Impact: H/M/L.

## 25. Risk Register
| # | Risk | Type | L | I | Mitigation | Owner |
|---|---|---|---|---|---|---|
| R1 | Double booking due to engine bug | Tech | L | H | DB exclusion constraints + conditional updates; concurrency suite in CI; invariant monitoring query alerts | Backend lead |
| R2 | Vendors take customers offline (disintermediation) to avoid commission | Business | H | H | Contact masking until confirmation; booking guarantee & refund protection only on-platform; low commission; vendor value (calendar, payouts, leads); reviews only for on-platform bookings | Product |
| R3 | Low vendor supply / chicken-and-egg | Business | H | H | Ground onboarding team in Trivandrum/Kochi; free first 6 months for subscriptions; assisted listing creation; start with auditoriums + caterers (anchor categories) | Ops |
| R4 | Tax/regulatory misinterpretation (GST TCS, 194-O, payment aggregator rules) | Legal | M | H | CA + legal review before launch; configurable tax engine; collect GSTIN properly | Finance |
| R5 | Razorpay account/Route activation delay or holds on marketplace model | External | M | H | Apply in week 0; maintain manual payout fallback; clear refund policy pages | Finance |
| R6 | Fake/abusive booking requests | Business | M | M | SOFT holds don't block; per-user limits; phone verification; vendor reports | Product |
| R7 | Fraudulent vendors | Trust | M | H | KYC, penny-drop, payouts only after completion + dispute window, first-N bookings manual review | Vendor support |
| R8 | Category complexity explodes (special cases per category) | Tech | M | M | Booking models limited to 6; new needs → attributes/pricing rules first, code only if new model unavoidable | Architect |
| R9 | Hold/payment timing confusion → angry customers | UX | M | M | Clear countdowns, push + SMS on accept, late-payment auto-handling | Product |
| R10 | Seasonal peak load (wedding season Nov–Feb, auspicious dates) | Tech | M | M | Load test to 5× normal; hot-slot caching; scale VPS vertically before season | DevOps |
| R11 | Data breach (KYC, PII) | Security | L | H | Encryption, private bucket, least privilege, audit, pen test, DPDP runbook | Security |
| R12 | Single VPS failure | Tech | M | M | Managed DB (data safe); IaC/compose to rebuild in < 1 h; second VPS P2 | DevOps |
| R13 | SMS DLT/template rejection delays OTP | External | M | H | Register early; fallback email/Google login; WhatsApp OTP later | PM |
| R14 | Malayalam localization quality | UX | M | M | Native reviewer; golden tests; avoid string concatenation | Design |
| R15 | Scope creep delaying MVP | Delivery | H | H | Strict phase tagging (this doc set); change control; P3/P4 features frozen | PM |
| R16 | Vendor cancellations close to event | Business | M | H | Penalties, backup vendor suggestions, priority support, rating impact, suspension after repeat | Ops |
| R17 | Refund disputes/chargebacks | Finance | M | M | Policy snapshots, evidence trail (chat, history), dispute SLA | Ops/Finance |
| R18 | Team turnover / knowledge loss | Delivery | M | M | This documentation set, ADRs, code ownership, pairing | EM |
| R19 | Google Maps cost growth | Cost | M | L | Cache geocodes, Places autocomplete session tokens, static maps for previews, consider OSM tiles for vendor-side maps | Backend |
| R20 | App store review rejections (payments, account deletion) | External | M | M | In-app account deletion (done), services are physical (Razorpay allowed outside IAP), privacy labels | Mobile lead |

## 26. Future Enhancement Recommendations
1. **AI event planner**: conversational planner ("Wedding for 400 in Thrissur, ₹6L") producing a shortlist + budget split from live availability (LLM + tool calls to search/availability APIs).
2. **Smart recommendations**: collaborative filtering on views/bookings; "customers who booked this hall also booked…".
3. **Dynamic pricing suggestions** for vendors based on demand for dates (muhurtham calendar).
4. **Vendor web portal** (Next.js) for larger vendors needing bulk calendar/finance work.
5. **Hosted 360°/virtual tours** and video walkthrough capture in vendor app.
6. **Financing / EMI** for customers (Razorpay EMI, cardless EMI) and **vendor working-capital** partnerships.
7. **Event insurance** add-on (cancellation insurance) via partner.
8. **Live event day mode**: run-sheet with vendor check-ins, geo-verified arrival.
9. **Public event ticketing** (concerts, conferences) — separate booking model `TICKETED`.
10. **Expansion**: Tamil Nadu/Karnataka (add languages ta, kn), GCC NRI market (customers abroad booking Kerala weddings — multi-currency payments via Stripe/Razorpay international).
11. **Open marketplace APIs** for wedding planners to book on behalf of clients (B2B accounts with credit).
12. **Search engine** (Meilisearch/OpenSearch) and **read replicas** when catalogue > 50k or search p95 degrades.
13. **Sustainability badges** (zero-plastic catering, real flowers) as filterable attributes.

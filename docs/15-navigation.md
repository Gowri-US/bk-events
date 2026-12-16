# 15 – Navigation Flow Diagrams

> §19 item 20. Screen IDs refer to 14-ui-ux.md. GoRouter uses `StatefulShellRoute` for bottom tabs; deep links `bkevents://` + `https://bkevents.in/s/{slug}`, `/b/{code}`.

## 20.1 Customer app
```mermaid
flowchart TD
  C1[Splash] -->|first run| C2[Onboarding+Lang] --> C3[Login]
  C1 -->|no session| C3
  C1 -->|session| SHELL
  C3 -->|phone| C4[OTP] -->|new| C5[Profile setup] --> SHELL
  C4 -->|existing| SHELL
  C3 -->|Google| SHELL
  subgraph SHELL[Bottom tabs]
    H[C6 Home]
    S[C8 Search]
    E[C15 My Events]
    B[C18 Bookings]
    P[C23 Profile]
  end
  H --> C7[City selector]
  H -->|category| C9[Results]
  S --> C9
  C9 --> F[Filter sheet]
  C9 --> C12[Compare]
  C9 --> C10[Service detail]
  H -->|card| C10
  C10 --> C11[Availability & options]
  C12 --> C11
  C11 -->|new event| C17[Create event]
  C11 --> C13[Checkout] -->|request / pay| RZ[Razorpay] --> C14[Result]
  C14 --> C18a[Booking detail]
  C10 --> C26[Chat]
  E --> C16[Event dashboard]
  E --> C17
  C16 -->|find service| C9
  C16 --> C19[Budget planner]
  C16 --> C18a
  B --> C18a
  C18a -->|pay balance| RZ
  C18a --> CAN[Cancel preview] --> C18a
  C18a --> C20[Write review]
  C18a --> C24[Support]
  P --> C21[Favourites] & C24 & C28[Delete account]
  P --> ADDR[Addresses] & LANG[Language] & NP[Notification prefs]
  H --> C22[Notifications] -->|deep link| C18a
  H --> C25[Chat list] --> C26
  C26 -->|accept quote| C13
```

## 20.2 Vendor app
```mermaid
flowchart TD
  V1[Login/OTP] -->|no vendor| V2[Onboarding wizard] --> V3[Verification status]
  V1 -->|vendor not approved| V3
  V3 -->|rejected: fix| V2
  V1 -->|approved/active| SH
  subgraph SH[Bottom tabs]
    D[V4 Dashboard]
    BK[V5 Bookings]
    CAL[V7 Calendar]
    SV[V9 Services]
    MORE[More]
  end
  D -->|action card| V6[Booking detail]
  BK --> V6
  V6 -->|accept/reject/assign/complete/offline pay| V6
  V6 --> V18[Chat]
  CAL --> V6
  CAL --> BLK[Block sheet]
  CAL --> V8[Availability rules]
  SV --> V10[Service editor] --> V11[Package editor]
  V10 --> V12[Resources]
  MORE --> V13[Finance] --> V14[Payout history]
  MORE --> V15[Staff] & V16[Reviews] & V17[RFQs] & V18 & V19[Profile & bank]
  V17 --> V18
```

## 20.3 Admin web
```mermaid
flowchart LR
  A1[Login + TOTP] --> A2[Dashboard]
  A2 --> A3[Customers] --> A3d[Customer detail]
  A2 --> A4[Verification queue] --> A4r[Review vendor]
  A2 --> A5[Vendors] --> A5d[Vendor detail]
  A2 --> A6[Categories] --> A6e[Category editor + attributes]
  A2 --> A7[Service moderation]
  A2 --> A8[Bookings] --> A8d[Booking detail] --> A9[Disputes]
  A2 --> FIN{Finance}
  FIN --> A10[Payments/Recon] & A11[Refunds] & A12[Payouts] & A13[Reports]
  A2 --> MKT{Marketing} --> A14[Coupons/Banners] & A15[Templates]
  A2 --> A19[Support]
  A2 --> ADM{Admin} --> A16[Settings] & A17[Admins & roles] & A18[Audit logs]
  A3d --> A8d
  A5d --> A8d
```

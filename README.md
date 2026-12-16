# Context-Aware Role-Based Access Control System

A Django web application that controls who can access confidential documents. Users sign in through a single login page, and their role decides what they can see and do. On top of standard RBAC, the project adds context-aware rules, a tamper-evident audit log and anomaly detection.

> **Status:** In active development as a 45-day project. Progress is tracked in the [roadmap](#roadmap).

---

## Table of Contents

- [Problem](#problem)
- [Solution](#solution)
- [Features](#features)
- [Roles and Permissions](#roles-and-permissions)
- [How It Works](#how-it-works)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Security Notes](#security-notes)
- [Roadmap](#roadmap)
- [Limitations](#limitations)
- [Author](#author)

---

## Problem

- Employees are often given more access than their job needs, so one stolen account can expose a lot of data.
- A plain role check cannot tell a normal access from a risky one, such as the same user opening payroll at 3 AM from an unknown network.
- Ordinary logs can be edited or deleted by an insider, so there is no trustworthy record after an incident.
- Misuse is usually discovered late, during a manual review.

## Solution

| Problem | How this project addresses it |
|---|---|
| Over-privileged users | Roles with only the permissions each job needs (least privilege) |
| Static permissions | Context-aware rules: time, IP range and document sensitivity |
| Untrustworthy logs | Hash-chained audit log; any edit or deletion is detectable |
| Late detection | Isolation Forest model flags unusual access behavior |
| Weak system security | Argon2 password hashing, two-factor login for admins, rate limiting, encrypted file storage |

## Features

- Single login page with email and password; the user is sent to the dashboard for their role
- Role-based access to pages and documents, enforced on the server for every request
- Admin-managed accounts (no public sign-up)
- Document sensitivity levels: Public, Internal, Confidential, Restricted
- Context-aware access rules (working hours, allowed IP range)
- Read-only **External Viewer** role that can see only documents explicitly shared externally, with an optional expiry date
- Tamper-evident audit log using SHA-256 hash chaining, with an integrity check
- Alerts for repeated denied attempts and anomalous behavior
- Encrypted document storage
- Admin dashboard for users, roles, logs and alerts

## Roles and Permissions

| Permission | Admin | Manager | Employee | Auditor | External Viewer |
|---|:---:|:---:|:---:|:---:|:---:|
| Manage users and roles | Yes | No | No | No | No |
| Upload documents | Yes | Yes | No | No | No |
| View assigned documents | Yes | Yes | Yes | No | Shared only |
| Approve access requests | Yes | Yes | No | No | No |
| View audit logs | Yes | No | No | Yes | No |
| Verify log integrity | Yes | No | No | Yes | No |
| View alerts | Yes | No | No | Yes | No |

The Auditor is read-only on purpose: nobody who can change documents can also change the evidence.

## How It Works

1. The user signs in on the login page (password, plus a one-time code for admins).
2. The server finds the user's role and its permissions.
3. For each document request, the server checks the role, the permission and the context rules (time, IP, sensitivity).
4. If all checks pass, the document is decrypted and served. Otherwise the request is denied.
5. Every attempt, allowed or denied, is written to the audit log and chained to the previous entry.
6. A background analysis scores recent activity and raises alerts for unusual patterns.

**Audit log chain:** each entry stores `SHA-256(user, action, result, ip, timestamp, previous_hash)`. If any old entry is changed or removed, the chain breaks and the integrity check shows where.

## Tech Stack

| Layer | Technology |
|---|---|
| Language | Python 3 |
| Backend | Django |
| Database | SQL (SQLite for development; MySQL or PostgreSQL for deployment) |
| Frontend | HTML, CSS |
| Password hashing | Argon2 (`argon2-cffi`) |
| Two-factor login | TOTP (`pyotp`) |
| Encryption | `cryptography` (Fernet) |
| Anomaly detection | scikit-learn (Isolation Forest), pandas |
| Tools | Git, GitHub, VS Code, Kali Linux (security testing) |

## Project Structure

```
role-based-access-control/
├── README.md
├── requirements.txt
├── .gitignore
├── manage.py
├── rbac_project/        # Django settings and URLs
├── accounts/            # Users, roles, login
├── documents/           # Protected documents
├── audit/               # Hash-chained audit log
├── alerts/              # Anomaly and denied-attempt alerts
└── screenshots/
```

## Getting Started

### Prerequisites

- Python 3.10 or newer
- Git

### Installation

```bash
# 1. Clone the repository
git clone https://github.com/<your-username>/role-based-access-control.git
cd role-based-access-control

# 2. Create and activate a virtual environment
python -m venv venv
venv\Scripts\activate            # Windows
# source venv/bin/activate       # Linux / macOS

# 3. Install dependencies
pip install -r requirements.txt

# 4. Apply database migrations
python manage.py migrate

# 5. Create the first admin account
python manage.py createsuperuser

# 6. Start the server
python manage.py runserver
```

Open `http://127.0.0.1:8000` and sign in with the admin account. Create other users and assign roles from the admin dashboard.

### Configuration

Keep secrets out of the repository. Set these as environment variables (for example in a local `.env` file, which is git-ignored):

| Variable | Purpose |
|---|---|
| `SECRET_KEY` | Django secret key |
| `DEBUG` | `True` for development, `False` for production |
| `ENCRYPTION_KEY` | Key used to encrypt stored documents |

## Security Notes

- All permission checks run on the server; hiding a button is never treated as security.
- Object-level checks prevent opening another document by changing an ID in the URL.
- Database access goes through Django's ORM (parameterized queries); templates auto-escape output; CSRF tokens are enabled on forms.
- Passwords are stored only as Argon2 hashes.
- External users reach data only through the application, never directly through the database.
- If a check cannot be completed, access is denied.

## Roadmap

- [x] Project setup and repository
- [ ] Custom user model with email login and roles
- [ ] Single login page with role-based redirect
- [ ] Role and permission tables
- [ ] Login lockout and rate limiting
- [ ] Document upload, sensitivity levels and encrypted storage
- [ ] External Viewer role with shared-document flag and expiry
- [ ] Context-aware rules (time and IP)
- [ ] Hash-chained audit log with integrity check
- [ ] Alerts and anomaly detection
- [ ] Testing, screenshots and demo

## Limitations

- The hash chain proves tampering only if a recent hash is kept somewhere an attacker cannot change; storing external anchor hashes is planned future work.
- The anomaly model depends on data quality and can produce false positives; alerts are meant to be reviewed by a person.
- Encryption keys kept on the same server give limited protection if that server is fully compromised.

## Author

**K.Dheeraj**
B.Tech Computer Science and Engineering (Cyber Security)

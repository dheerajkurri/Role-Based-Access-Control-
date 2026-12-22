# Context-Aware Access Control System

A secure document portal that decides who can open, share and delete company documents. Built with Django and React for **Myth Solution Pvt Ltd**.

Normal role-based access control (RBAC) checks only a user's role. This project also checks department, clearance, time and network address. It adds two-factor login, a tamper-evident audit log, admin approval for deletions, and Duress Mode, which protects a user who is forced to log in.

## Contents

- [Features](#features)
- [Roles and permissions](#roles-and-permissions)
- [How it works](#how-it-works)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Setup](#setup)
- [Tests](#tests)
- [Security controls](#security-controls)
- [Limitations and future work](#limitations-and-future-work)
- [Author](#author)

## Features

**Access control**
- Five roles, each with its own dashboard
- Policies based on role, department, clearance, hours and IP address, with default deny
- Four document levels: Public, Internal, Confidential and Restricted
- Strict IP and hour limits: one failed limit refuses access, even if another policy allows it

**Login protection**
- Two-factor login with an authenticator app, required for Admin and Auditor
- Single-use recovery codes
- Account lockout and rate limiting

**Documents**
- Upload with file type, size and content checks
- Share links tied to one email, one IP address, a permission (Read only or Edit) and an expiry time
- Delete with approval: only an admin can delete, and other document users send a request

**Monitoring**
- Audit log linked with SHA-256 hashes, so edited entries are detected
- Alerts for repeated failures, heavy downloads, unusual login hours, locked accounts and forced logins

**Duress Mode**
- An optional second "safety password" for each user
- It opens a normal-looking session that shows only sample documents
- The admin and auditor see a warning, and every action is logged

## Roles and permissions

| Permission | Admin | Manager | Employee | Auditor | External Viewer |
|---|:---:|:---:|:---:|:---:|:---:|
| Manage users and policies | Yes | No | No | No | No |
| Upload documents | Yes | Yes | No | No | No |
| Highest document level | Restricted | Confidential | Internal | None | Public, shared only |
| Delete documents | Yes | Request | Request | No | Request |
| Approve or reject deletion | Yes | No | No | No | No |
| Create share links | Yes | No | No | No | No |
| View audit log and alerts | Yes | No | No | Yes | No |
| Two-factor login | Required | Optional | Optional | Required | Optional |

Document levels are for the default roles and policies. The server checks every permission on every request.

## How it works

### Opening a document

1. The user must be signed in, with two-factor login completed if the role requires it.
2. The role must be allowed to use documents.
3. An enabled policy must match the role, document level, clearance and department.
4. The hour and IP limits of every matching policy must be met.
5. The file is sent, or access is refused. Both results are logged.

### Deleting a document

1. A Manager, Employee or External Viewer sends a request, with an optional reason.
2. The document stays available while the request is pending.
3. An admin approves or rejects the request.
4. On approval, the record and its file are permanently removed.

### Duress Mode

1. The user sets a safety password on the **Security** page.
2. If someone forces them to log in, they use that password instead of the real one.
3. The server marks the session and answers every request with sample data. The real document code never runs.
4. Uploads, deletions and settings changes do nothing.
5. A red warning appears for the admin and auditor when they change page or return to the window.

### Audit log

Each entry stores a hash of its own details and of the previous entry:

```
entry_hash = SHA256(time | user | action | target | result | ip | previous_hash)
```

**Verify integrity** recalculates the whole chain and shows the first broken entry.

## Tech stack

| Part | Technology |
|---|---|
| Frontend | React 19, Vite 8, CSS |
| Backend | Python, Django 6.1 |
| Database | SQLite |
| Password hashing | Argon2 |
| Two-factor login | PyOTP, qrcode |
| Encryption of 2FA secrets | cryptography (Fernet) |

## Project structure

```
client/
  src/
    Login.jsx               Login and two-factor steps
    Dashboard.jsx           Layout and menu for each role
    DocumentsPage.jsx       Upload, search and download
    DeleteRequestsPage.jsx  Delete requests and approval
    SharePage.jsx           Share links
    PoliciesPage.jsx        Access policies
    SecurityPage.jsx        Two-factor setup
    SafetyPassword.jsx      Safety password for Duress Mode
    DuressBanner.jsx        Forced login warning
server/
  rbac_project/             Settings, main URLs and network IP handling
  accounts/
    models.py               Database tables
    access.py               Role and two-factor checks
    abac.py                 Policy engine
    mfa.py, mfa_api.py      Two-factor login
    doc_api.py              Upload and download
    delete_api.py           Delete and approval
    share_api.py            Share links
    policy_api.py           Policy management
    duress.py               Duress Mode
    audit.py                Hash-chained log
    alerts.py               Alert rules
    throttle.py             Rate limiting
    test*.py                Automated tests
```

## Setup

You need Python 3.12 or newer, Node.js 20.19 or newer, and Git. The commands are for Windows PowerShell.

### 1. Backend

```powershell
git clone https://github.com/dheerajkurri/Role-Based-Access-Control-.git
cd Role-Based-Access-Control-\server
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

Create two secret keys:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(64))"
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Create a file named `.env` in the `server` folder. Never commit this file.

```
DJANGO_SECRET_KEY=paste-the-first-key
TOTP_ENCRYPTION_KEY=paste-the-second-key
DJANGO_DEBUG=True
DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1
DJANGO_CSRF_TRUSTED_ORIGINS=http://localhost:5173
DJANGO_HTTPS=False
```

Create the database, an admin account and the default policies, then start the server:

```powershell
python manage.py migrate
python manage.py createsuperuser
python manage.py shell -c "from accounts.abac import seed_default_policies; seed_default_policies()"
python manage.py runserver
```

### 2. Frontend

In a second terminal, from the main project folder:

```powershell
cd client
npm install
npm run dev
```

Open `http://localhost:5173` and sign in with the admin account. Set up two-factor login, then add other users on the **Users** page.

### Notes on IP addresses

- When the app is opened with `localhost`, the server uses the computer's current network IP.
- The **Share Links** page shows this address as "yours is ...".
- The default policy for Restricted documents allows only `127.0.0.1`. Create it again with your network IP to open those documents.
- After changing networks, update the IP in your policies and create new share links.

## Tests

```powershell
cd server
python manage.py test accounts
```

There are 42 automated tests. They cover access rules, lockout, two-factor login, uploads, the audit chain, share links, deletion and Duress Mode. One test tries every API address, apart from login and logout, as every role during a forced login and checks that no real data is returned.

## Security controls

| Threat | Control |
|---|---|
| Password guessing | Account locks for 15 minutes after 5 failures, plus a limit per address |
| Stolen password | Two-factor code; a used code is refused |
| Forced login | Duress Mode with sample documents and an alert |
| Stolen database | Argon2 password hashes and encrypted 2FA secrets |
| Direct API calls | Role and policy checks on the server |
| Guessing document numbers | Missing and forbidden documents give the same answer |
| Disguised uploads | Allowed types only, 10 MB limit, content must match the extension |
| Edited logs | Hash chain with an integrity check |
| Forged requests | CSRF tokens and SameSite cookies |
| Unattended computer | Session ends after 30 minutes without activity |

## Limitations and future work

| Current limitation | Planned improvement |
|---|---|
| Uploaded files are not encrypted on disk | Encrypt files before saving |
| Removal of the newest log entries is not detected | Store a recent hash outside the database |
| Deleted documents cannot be recovered | Recycle bin with a waiting period |
| Share links follow policy IP limits, but not clearance, department or hour rules | Apply all policy rules to share links |
| Someone who knows the real documents may notice the samples in Duress Mode | Let the admin choose the sample documents |
| Alerts use fixed rules | Machine-learning detection of unusual behaviour |
| Runs on a local computer | Host with HTTPS and PostgreSQL |

## Author

**K.Dheeraj**
B.Tech Computer Science and Engineering (Cyber Security)

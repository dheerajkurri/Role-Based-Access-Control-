# Context-Aware Access Control System

A secure document portal that decides who can open, edit, share and delete company documents. Built with Django and React for **Myth Solution Pvt Ltd**.

Normal role-based access control (RBAC) checks only a user's role. This project also checks department, clearance, time and network address. It adds two-factor login, a tamper-evident audit log and admin approval for deletions. Files open and are edited inside the portal, without a download.

Two features deal with attackers who already have a password: **Ghost Mode** moves a suspected intruder into a fake portal, and **Duress Mode** protects a user who is forced to log in.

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
- Automatic logout when the last portal tab is closed, the server restarts, or after 30 minutes without activity

**Documents**
- Upload with file type, size and content checks
- Open PDF, Word, Excel, text and image files inside the portal, with no download button
- Edit Word, Excel and text files in the browser, and replace PDFs and images with a new version
- Warning if someone else saved the file while you were editing
- Share links tied to one email, one IP address, a permission (Read only or Edit) and an expiry time
- Delete with approval: only an admin can delete, and other document users send a request

**Monitoring**
- Audit log linked with SHA-256 hashes, so edited entries are detected
- Alerts for repeated failures, many opened files, unusual login hours, locked accounts, suspicious logins, trapped intruders and forced logins
- Warning banner that is shown for two logins and then stays on the Alerts page

**Ghost Mode**
- A risk score for each Manager, Employee and External Viewer login
- Trap files and fake accounts that no real user should open
- A trapped account sees a normal-looking portal with fake file contents
- The admin watches each step live and can release the account

**Duress Mode**
- An optional second "safety password" for each user
- It opens a normal-looking session that shows only sample documents
- The admin and auditor see a warning, and every action is logged

## Roles and permissions

| Permission | Admin | Manager | Employee | Auditor | External Viewer |
|---|:---:|:---:|:---:|:---:|:---:|
| Manage users and policies | Yes | No | No | No | No |
| Upload documents | Yes | Yes | No | No | No |
| Edit documents | All | Own uploads | Edit link only | Edit link only | Edit link only |
| Highest document level | Restricted | Confidential | Internal | None | Public, shared only |
| Delete documents | Yes | Request | Request | No | Request |
| Approve or reject deletion | Yes | No | No | No | No |
| Create share links | Yes | No | No | No | No |
| View audit log and alerts | Yes | No | No | Yes | No |
| Ghost Mode page | Manage | No | No | View | No |
| Two-factor login | Required | Optional | Optional | Required | Optional |

Document levels are for the default roles and policies. The server checks every permission on every request.

## How it works

### Opening a document

1. The user must be signed in, with two-factor login completed if the role requires it.
2. The role must be allowed to use documents.
3. An enabled policy must match the role, document level, clearance and department.
4. The hour and IP limits of every matching policy must be met.
5. The file opens inside the portal, or access is refused. Both results are logged.

Typing a file's address in the browser is refused, so it does not start a download.

### Editing a document

| File type | In the portal |
|---|---|
| TXT | View and edit |
| DOCX | View, and edit the text. Styles, pictures and tables are kept |
| XLSX | View, and edit the cells. Formula cells are locked, and supported formulas are recalculated |
| PDF, PNG, JPG | View, or replace with a new file |

The server checks the user's rights, the policies and the file content again on every save.

### Deleting a document

1. A Manager, Employee or External Viewer sends a request, with an optional reason.
2. The document stays available while the request is pending.
3. An admin approves or rejects the request.
4. On approval, the record and its file are permanently removed.

### Ghost Mode

Each login starts at 0 points, and suspicious signs add to it:

| Sign | Points |
|---|:---:|
| 3 or more wrong passwords or codes in the last hour | 30 |
| New browser or device | 30 |
| Login outside work hours | 20 |
| New IP address | 10 |
| Trying a page that the role cannot open | 20 each |
| Opening 10 different files in one minute | 40 |

| Score | Result |
|---|---|
| Below 40 | Normal login |
| 40 to 69 | The admin gets a warning and can choose **Move to Ghost** or **It is safe** |
| 70 or more | Ghost Mode starts automatically |

Opening a trap file, or logging in to a fake account, starts Ghost Mode at once.

While an account is trapped:

1. It still sees the file names it could see before. A fake account sees only invented names.
2. Files open with generated content. Images show a "server is busy" message.
3. Uploads and delete requests look successful, but nothing real changes. Editing a document shows the "server is busy" message.
4. The admin sees every step on the **Ghost Mode** page, about 3 seconds later.
5. **Release** returns the account to the real portal. After a real attack, change the password first.

Trap files and decoys are known as deception technology. This project combines them with role-based access control.

### Duress Mode

1. The user sets a safety password on the **Security** page.
2. If someone forces them to log in, they use that password instead of the real one.
3. The server marks the session and answers every request with sample data. The real document code never runs.
4. Uploads, deletions and settings changes do nothing.
5. A warning appears for the admin and auditor when they change page or return to the window.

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
| File viewer and editor | PDF.js, docx-preview, JSZip, fast-formula-parser |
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
    Overview.jsx            Summary cards and recent activity
    DocumentsPage.jsx       Upload, search and open
    FileViewer.jsx          Opens and edits files inside the portal
    PdfView.jsx             PDF viewer
    WordView.jsx, word.js   Word viewer and editor
    ExcelView.jsx, excel.js Excel viewer and editor
    DeleteRequestsPage.jsx  Delete requests and approval
    SharePage.jsx           Share links
    PoliciesPage.jsx        Access policies
    SecurityPage.jsx        Two-factor setup
    SafetyPassword.jsx      Safety password for Duress Mode
    GhostPage.jsx           Ghost Mode page for the admin and auditor
    DuressBanner.jsx        Warning banner
    tabs.js                 Logout when the last tab is closed
server/
  rbac_project/             Settings, main URLs and network IP handling
  accounts/
    models.py               Database tables
    access.py               Role and two-factor checks
    abac.py                 Policy engine
    mfa.py, mfa_api.py      Two-factor login
    doc_api.py              Upload and open
    edit_api.py             Save an edited file
    delete_api.py           Delete and approval
    share_api.py            Share links
    policy_api.py           Policy management
    ghost.py                Ghost Mode: the fake portal
    risk.py                 Risk score, work hours and fake accounts
    duress.py               Duress Mode
    audit.py                Hash-chained log
    alerts.py               Alert rules
    banner.py               Warning shown for two logins
    throttle.py             Rate limiting
    test*.py                Automated tests
```

## Setup

You need Python 3.12 or newer, Node.js 22.13 or newer, and Git. The commands are for Windows PowerShell.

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

To open the portal from another device on the same network, use the **Network** address shown by `npm run dev`. Anyone on that network can reach the login page while it is running.

### 3. Ghost Mode (optional)

1. Log in once as each user in their normal browser, so the portal remembers it.
2. On the **Ghost Mode** page, set the work hours, place a trap file and add a fake account.
3. Tell staff never to open the trap file.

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

There are 84 automated tests. They cover access rules, lockout, two-factor login, uploads, editing, the audit chain, share links, deletion, Duress Mode, Ghost Mode, the risk score and automatic logout. Two of them try every API address, apart from login and logout: one during a forced login and one from a trapped account. Both check that no real data is returned.

## Security controls

| Threat | Control |
|---|---|
| Password guessing | Account locks for 15 minutes after 5 failures, plus a limit per address |
| Stolen password | Two-factor code; a used code is refused. Risk score and Ghost Mode for the other roles |
| Curious or malicious insider | Trap files, alerts and the audit log |
| Forced login | Duress Mode with sample documents and an alert |
| Stolen database | Argon2 password hashes and encrypted 2FA secrets |
| Direct API calls | Role and policy checks on the server |
| Guessing document numbers | Missing and forbidden documents give the same answer |
| Disguised uploads | Allowed types only, 10 MB limit, content must match the extension |
| Files copied to other computers | Files open in the portal, and typed file addresses are refused |
| Two people editing one file | The second save is refused, so no work is overwritten |
| Edited logs | Hash chain with an integrity check |
| Forged requests | CSRF tokens and SameSite cookies |
| Unattended computer | Session ends after 30 minutes without activity, or when the last tab is closed |

## Limitations and future work

| Current limitation | Planned improvement |
|---|---|
| Uploaded files are not encrypted on disk | Encrypt files before saving |
| Removal of the newest log entries is not detected | Store a recent hash outside the database |
| Screenshots, and copying with browser tools, are still possible | Add a watermark with the user's email |
| Word editing covers text only, and Excel does not show colours or charts | Connect a full online editor |
| Earlier versions stay on disk but cannot be restored in the portal | Version history with a restore button |
| Admin and auditor accounts are not scored or trapped | Separate monitoring for these roles |
| Trapping covers the whole account, so the real user is affected until release | Trap only the suspicious session |
| Someone with the right password, device, network and hours looks like the real user | Learn each user's normal behaviour |
| Deleted documents cannot be recovered | Recycle bin with a waiting period |
| Share links follow policy IP limits, but not clearance, department or hour rules | Apply all policy rules to share links |
| Someone who knows the real documents may notice the samples in Duress Mode | Let the admin choose the sample documents |
| Alerts use fixed rules | Machine-learning detection of unusual behaviour |
| Runs on a local computer | Host with HTTPS and PostgreSQL |

## Author

**K.Dheeraj**
B.Tech Computer Science and Engineering (Cyber Security)

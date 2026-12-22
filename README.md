# RythmRealm

RythmRealm is a dark, responsive learning platform for music, dance, and cultural arts. Administrators organize categories and publish YouTube lessons. Learners browse published lessons, watch them in an embedded player, and track recent and completed work.

## Features

- Public landing, sign-in, and registration pages.
- Flask session authentication with hashed passwords, CSRF checks, and role-based administrator access.
- Dynamic Music, Dance, and Cultural Arts categories stored in SQLite.
- Administrator dashboard for category and video creation, editing, preview, publishing, filtering, and deletion; user account activation controls.
- YouTube URL validation on the server and browser, generated thumbnails, and privacy-enhanced embedded lesson player.
- Published lesson search and filters, recently watched lessons, completed and pending lessons, progress percentage, and editable user profiles.
- Responsive user and administrator dashboards.

## Technology stack

- Python 3.10+ (Flask, Flask-SQLAlchemy, Flask-Login, Werkzeug)
- SQLite
- HTML5, CSS3, and vanilla JavaScript (`fetch`)
- YouTube IFrame Player API for embedded playback

## Project structure

```text
RythmRealm/
├── README.md
├── requirements.txt
├── backend/
│   ├── app.py
│   ├── auth.py
│   ├── config.py
│   ├── database.py
│   ├── models.py
│   └── requirements.txt
├── frontend/
│   ├── index.html
│   ├── login.html
│   ├── register.html
│   ├── user-dashboard.html
│   ├── admin-dashboard.html
│   ├── video-player.html
│   ├── css/styles.css
│   └── js/app.js
└── instance/
    └── rythmrealm.sqlite3  (created on first startup)
```

## Installation (Windows PowerShell)

From the project root:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
$env:RHYTHMREALM_SECRET_KEY = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
```

The secret is required each time a new development shell starts. For a persistent local setting, store a long random value in your user environment rather than committing it to the project.

## Database initialization and categories

The default database path is `instance/rythmrealm.sqlite3`. The app creates tables on startup; the CLI command can also initialize them explicitly:

```powershell
Set-Location backend
python -m flask --app app init-db
python -m flask --app app seed-categories
```

`seed-categories` is safe to rerun and adds missing starter categories without creating duplicates.

## Create an administrator

There is no public administrator registration. Run the interactive CLI command from `backend`:

```powershell
python -m flask --app app create-admin
```

It prompts for the administrator's name, username, email, and password. Keep administrator credentials private.

## Start the application

From `backend` with the virtual environment active and `RHYTHMREALM_SECRET_KEY` set:

```powershell
python -m flask --app app run --host 127.0.0.1 --port 5000
```

Open [http://127.0.0.1:5000](http://127.0.0.1:5000). Stop the development server with Ctrl+C. Flask's built-in server is for local development; deploy behind a production WSGI server and HTTPS in production. Set `RHYTHMREALM_SECURE_COOKIE=true` when HTTPS is active.

## API overview

All API requests use JSON. Authenticated mutating requests require `X-CSRF-Token`; obtain the token from `GET /api/auth/csrf`. Session cookies are HTTP-only and same-site.

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/api/health` | Public | Health check |
| GET | `/api/auth/csrf` | Public | Issue/read CSRF token |
| POST | `/api/auth/register` | Public | Register a normal user |
| POST | `/api/auth/login` | Public | Sign in with email or username |
| POST | `/api/auth/logout` | Signed in | Sign out |
| GET | `/api/auth/me` | Signed in | Current account |
| GET | `/api/categories?main_category=Music` | Signed in | Browse categories |
| GET | `/api/categories/<id>/videos` | Signed in | Published lessons in one category |
| GET | `/api/videos/<id>` | Signed in | Published lesson detail |
| GET | `/api/search?q=&main_category=&category_id=&difficulty=` | Signed in | Search/filter published lessons |
| GET | `/api/dashboard` | Signed in | Dashboard, categories, recent and continue-learning summary |
| POST | `/api/progress/<video_id>/watch` | Signed in | Upsert last-watched timestamp |
| GET | `/api/learning/recent` | Signed in | Recently watched lessons |
| GET | `/api/learning/progress` | Signed in | Completion stats, completed and pending lessons |
| POST | `/api/learning/complete` | Signed in | Mark `{ "video_id": 1 }` completed |
| GET / PUT | `/api/profile` | Signed in | Read or update name, username, and email |
| GET | `/api/admin/dashboard` | Admin | Dashboard statistics |
| GET / POST | `/api/admin/categories` | Admin | List or create categories |
| PUT / DELETE | `/api/admin/categories/<id>` | Admin | Edit or delete an empty category |
| GET / POST | `/api/admin/videos` | Admin | List or create YouTube lessons |
| PUT / DELETE | `/api/admin/videos/<id>` | Admin | Edit or delete a lesson |
| PATCH | `/api/admin/videos/<id>/publish` | Admin | Publish/unpublish with `{ "is_published": true }` |
| GET | `/api/admin/users` | Admin | Search/list accounts |
| PATCH | `/api/admin/users/<id>/status` | Admin | Activate/deactivate an account |

Administrator routes return 403 to a normal signed-in user. Protected dashboard/player pages redirect unauthenticated visitors to sign-in; a normal user receives 403 for the admin page.

## Testing

Run syntax checks from the project root:

```powershell
node --check frontend/js/app.js
python -m compileall -q backend
```

For a manual end-to-end check, create an admin, sign in at `/login.html`, create a category and YouTube lesson in the admin dashboard, publish it, then sign in as a normal user and check category browsing, search, playback, completion, recent history, profile updates, and logout. An invalid or embedding-disabled YouTube video is rejected or reported in the embedded player; actual playback depends on YouTube availability and the video's embedding permissions.

Automated integration checks should use a temporary SQLite database and test sessions. Do not run destructive test data against the default `instance/rythmrealm.sqlite3` database.

## Limitations

- YouTube controls availability, playback restrictions, and some end-screen/branding behavior. RythmRealm embeds only the selected lesson and does not bypass YouTube restrictions.
- The app does not upload or store video files.
- No automated real-browser responsive or live YouTube playback test is included; the backend and API workflows can be tested independently of external YouTube playback.

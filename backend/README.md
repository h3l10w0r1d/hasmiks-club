# Hasmik's Club — Backend

FastAPI + PostgreSQL backend.

## Setup

```bash
cd backend
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt

cp .env.example .env
# Edit .env with your actual DB credentials and secret key
```

## Database

Create the database in PostgreSQL:
```sql
CREATE DATABASE hasmiks_club;
```

Run migrations:
```bash
alembic upgrade head
```

## Run

```bash
uvicorn app.main:app --reload
```

API docs available at: http://localhost:8000/docs

## Docs

- [Blog & scheduling](docs/blog.md) — how posts publish themselves, bulk-seeding a run of posts, and the SEO wiring.
- [Ameriabank vPOS integration](docs/ameriabank-vpos.md) — payment architecture, the bugs we hit and the rules that prevent them, and how to verify a change to a payment path.

## Endpoints

| Method | Path | Description |
|---|---|---|
| POST | /auth/register | Register new user |
| POST | /auth/login | Login (returns JWT) |
| GET | /members/me | Get own profile |
| PATCH | /members/me | Update profile |
| GET | /events/ | List all events |
| POST | /events/ | Create event |
| POST | /events/{id}/rsvp | RSVP to event |
| DELETE | /events/{id}/rsvp | Cancel RSVP |
| GET | /content/ | List all content |
| GET | /content/my/library | My unlocked content |
| POST | /content/ | Create content item |
| POST | /content/{id}/unlock/{user_id} | Unlock content for member |

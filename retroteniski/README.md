# Retro Teniski v7 (DB + Admin + Upload + Inventory + Email + Stripe)

## Start (Windows / Docker Desktop)
1) Open PowerShell in this folder
2) Run:
   docker compose up -d --build
3) Open:
   http://localhost:8080
4) MailHog inbox:
   http://localhost:8025

## Admin
- admin@retro.bg / admin123

Hidden admin entry (opens the existing admin panel UI):
- http://localhost:8080/control-9x7p

You can change the secret path via .env:
- ADMIN_ENTRY_PATH=/control-your-secret

## Card payments (Stripe test)
Set in docker-compose.yml:
- STRIPE_SECRET_KEY
- STRIPE_PUBLISHABLE_KEY
- BASE_URL (must match how users open the site)

Then restart:
docker compose up -d --build

Use test card: 4242 4242 4242 4242, any future date, any CVC.

## Notes
- Images uploaded go to ./uploads and served at /uploads/...
- Orders decrement stock (transactional) when created.
- Email confirmation is sent via SMTP; default goes to MailHog.

/**
 * Stops anything that goes live while the author's details are missing, so a
 * forgotten `.env` can't quietly take the name off the site.
 */
const missing = ["AUTHOR_NAME", "AUTHOR_TWITTER", "AUTHOR_LINKEDIN"].filter((key) => !process.env[key]);
if (missing.length > 0) {
  console.error(`Not set: ${missing.join(", ")}. Copy .env.example to .env and fill it in.`);
  process.exit(1);
}

export {};

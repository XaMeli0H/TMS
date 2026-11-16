import "@testing-library/jest-dom/vitest";

// No unit test may send real email, even from a shell that has a Resend key:
// the sender sees "not configured" unless a test passes its own env and fetch.
delete process.env.RESEND_API_KEY;
delete process.env.EMAIL_FROM;

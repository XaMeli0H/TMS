import { handleDriverStart } from "@/lib/documents/driver-http";

// The driver upload link, step 1 (Phase 4, task 5): no session; the token in
// the path is the credential. The limiter, the token check and the body check
// are in src/lib/documents/driver-upload.ts.
export const POST = handleDriverStart;

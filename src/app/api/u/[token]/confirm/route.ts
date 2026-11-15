import { handleDriverConfirm } from "@/lib/documents/driver-http";

// The driver upload link, step 2 (Phase 4, task 5): no session; the token in
// the path is the credential. The limiter, the token check, the stored object's
// check and the filing are in src/lib/documents/driver-upload.ts.
export const POST = handleDriverConfirm;

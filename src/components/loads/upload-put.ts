// The browser's own PUT of a file to a signed storage upload URL (Phase 4),
// with progress. fetch() has no upload progress, so this is XMLHttpRequest.
// The type sent is the one the server planned (storage records it, and
// document_object_problem requires it); x-upsert false: a signed URL takes one
// upload and never overwrites.

/** Resolves true when storage took the file (2xx); false on any refusal, network error or abort. */
export function putFile(signedUrl: string, file: Blob, contentType: string, onProgress: (percent: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl);
    xhr.setRequestHeader("content-type", contentType);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
    xhr.onerror = () => resolve(false);
    xhr.onabort = () => resolve(false);
    xhr.ontimeout = () => resolve(false);
    xhr.send(file);
  });
}

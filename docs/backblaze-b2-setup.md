# Backblaze B2 Cloud Storage Configuration Guide

AIdeo uses **Backblaze B2** via its S3-compatible API (`boto3`) with a **private bucket** and short-lived presigned URLs.

---

## 1. Create a Private Bucket

1. Sign in to Backblaze B2 Cloud Storage.
2. Create a **Private** bucket (do **not** set the bucket to Public).
3. Note your bucket's **Endpoint** (for example `https://s3.us-west-004.backblazeb2.com`) and **Region** (`us-west-004`).

## 2. Create a Scoped Application Key

1. Go to **Account -> Application Keys -> Add a New Application Key**.
2. Restrict access to **only** the AIdeo bucket.
3. Grant capabilities: `listBuckets`, `listFiles`, `readFiles`, `writeFiles`, `deleteFiles`.
4. Copy:
   - `keyID` -> `B2_ACCESS_KEY_ID`
   - `applicationKey` -> `B2_SECRET_ACCESS_KEY`

> Never expose these keys in `frontend/.env` or commit them to Git.

## 3. Configure Bucket CORS Rules for Direct Browser & Multipart Uploads

Because the React frontend uploads videos directly to Backblaze B2 via presigned `PUT` URLs (`axios.put`) — including S3-compatible **multipart uploads up to 1 GB (`1,073,741,824` bytes)** in 16 MiB chunks — configure **B2 CORS Rules** on your bucket so browser `PUT`, `UploadPart`, and `<video>` playback `GET`/`HEAD` requests succeed.

**Critical for Multipart Uploads:** `exposeHeaders` **must** include `ETag`. Without `ETag` exposed in the CORS response headers, the browser cannot read part ETags to finalize `/api/uploads/multipart/complete`.

> **Troubleshooting `OPTIONS 403` / Immediate `multipart/abort`:**
> If your backend logs show `/api/uploads/multipart/init` and `/api/uploads/multipart/presign-part` returning `200`, immediately followed by `/api/uploads/multipart/abort`, verify your B2 bucket CORS rules exist (Backblaze returns `NoSuchCorsConfiguration` / HTTP `403` on browser `OPTIONS` preflight when CORS is unconfigured) and allow `"s3_put"` from `http://localhost:5173`.

In the Backblaze B2 Bucket Settings -> **CORS Rules** (S3-compatible API rules):

```json
[
  {
    "corsRuleName": "aideo-direct-uploads-and-playback",
    "allowedOrigins": [
      "http://localhost:5173",
      "https://your-vercel-domain.vercel.app"
    ],
    "allowedOperations": [
      "s3_put",
      "s3_get",
      "s3_head"
    ],
    "allowedHeaders": [
      "content-type",
      "range",
      "x-amz-*"
    ],
    "exposeHeaders": [
      "ETag",
      "Content-Length",
      "Content-Range",
      "Accept-Ranges"
    ],
    "maxAgeSeconds": 3600
  }
]
```

## 4. Bucket Prefix Structure

All objects are organized strictly under backend-controlled prefixes:

- `uploads/{video_id}/original.{ext}` — Original uploaded user videos
- `uploads/backgrounds/{bg_id}/background.{ext}` — Custom background images
- `processed/{job_id}/output.mp4` — Processed & B-roll rendered outputs
- `thumbnails/` — Reserved for thumbnail artifacts
- `temporary/` — Short-lived scratch objects

## 5. Versioning & Automatic Lifecycle Cleanup

Backblaze B2 buckets retain prior file versions by default unless lifecycle rules are configured. Simply calling a non-versioned `delete_object` creates a hide marker while older versions remain stored.

- In application workspace deletes (`DELETE /api/videos/{video_id}` via **Clear Video**), `VideoService.delete_video_workspace` resolves the video lineage (original uploaded file, derived processed/B-roll outputs, and custom background images not referenced by other videos' jobs) and deletes them through `B2StorageService.delete_objects_batch(..., purge_all_versions=True)`:
  - `delete_object(..., purge_all_versions=True)` paginates `list_object_versions` and removes both `Versions` and `DeleteMarkers` matching each exact key when B2 list/version permissions allow.
  - If version listing falls back to single `delete_object`, Backblaze B2 hides the current object version until bucket lifecycle rules permanently remove historical versions.
  - Deletion returns `404` for unknown video IDs, succeeds idempotently (`200`) on repeated deletes or missing B2 objects (`not_found_keys`), blocks with HTTP `409` while an active job or concurrent delete is running, returns `403` when B2 denies permission, and reports per-key partial failures with HTTP `502` (`deleted_keys` / `failed_keys`) while retaining failed records so retry succeeds cleanly.
- Configure **Lifecycle Rules** in Backblaze B2 (**Bucket Settings -> Lifecycle Settings -> Use custom lifecycle rules**) to automatically expire temporary and old files even if a job or client disconnects unexpectedly:

| Prefix | Days Before Hiding (`daysFromUploadingToHiding`) | Days After Hiding Before Deleting (`daysFromHidingToDeleting`) | Purpose |
|---|---|---|---|
| `temporary/` | `1` | `1` | Purge orphaned scratch objects within 48 hours |
| `uploads/` | `7` | `1` | Expire uploaded source inputs after 7 days |
| `processed/` | `7` | `1` | Expire rendered outputs after 7 days |
| `thumbnails/` | `7` | `1` | Expire preview thumbnails after 7 days |

You can also apply equivalent S3 lifecycle rules via the S3-compatible `put_bucket_lifecycle_configuration` API.

---

## 6. Processed Output Upload Workflow & Troubleshooting

After OpenCV/MediaPipe/FFmpeg renders a processed or B-roll video locally inside `backend/temp/jobs/{job_id}/`, the backend uploads the finished MP4 directly to `processed/{job_id}/output.mp4` using `B2StorageService.upload_file_verified`:

1. **Local Output Validation:** Confirms the file exists, is a regular non-empty file (`> 0` bytes), and opens cleanly for reading (`PermissionError` / closed-handle verification).
2. **Transfer Tuning:** Uses a dedicated boto3 transfer client (`connect_timeout=15`, `read_timeout=120`, `retries.max_attempts=4`) with bounded `TransferConfig(max_concurrency=4)` aligned with `MULTIPART_THRESHOLD_MB` and `MULTIPART_PART_SIZE_MB`, preventing uplink saturation and premature 6-second health-probe `ReadTimeoutError` failures.
3. **Bounded Retries & Multipart Cleanup:** Retries transient network/timeout/5xx errors with exponential backoff and calls `list_multipart_uploads` + `abort_multipart_upload` to clean incomplete uploads for that key before retrying. Authentication (`InvalidAccessKeyId`), permission (`AccessDenied`), and missing-bucket (`NoSuchBucket`) failures fail immediately without pointless retries.
4. **Post-Upload Verification:** Issues `head_object` on `processed/{job_id}/output.mp4` to confirm the object exists and its stored `ContentLength` matches the local output file size before marking the job `completed`.
5. **Safe Output Retention on Failure:** If encoding succeeded and only the B2 upload failed, temporary input files are deleted while the rendered output file stays on disk (`upload_retryable: true`) so the user can trigger **Retry Cloud Upload** (`POST /api/processing/{job_id}/retry-upload` or `POST /api/broll/{job_id}/retry-upload`) without re-processing the video.

### Common Output Upload Errors

- **Timed out while uploading output video:** Verify backend outbound network stability and `B2_ENDPOINT_URL`; use **Retry Cloud Upload** in the UI to resume uploading the retained output.
- **Authentication failed / Access denied:** Verify `B2_ACCESS_KEY_ID`, `B2_SECRET_ACCESS_KEY`, and that the scoped Backblaze Application Key includes `writeFiles`, `readFiles`, `listFiles`, and `deleteFiles` for the target bucket.
- **Bucket not found:** Confirm `B2_BUCKET_NAME` and `B2_REGION` match the configured `B2_ENDPOINT_URL`.

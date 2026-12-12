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

- In application deletes (`DELETE /api/videos/{video_id}`), `B2StorageService.delete_object(..., purge_all_versions=True)` queries `list_object_versions` and removes both `Versions` and `DeleteMarkers`.
- Configure **Lifecycle Rules** in Backblaze B2 (**Bucket Settings -> Lifecycle Settings -> Use custom lifecycle rules**) to automatically expire temporary and old files even if a job or client disconnects unexpectedly:

| Prefix | Days Before Hiding (`daysFromUploadingToHiding`) | Days After Hiding Before Deleting (`daysFromHidingToDeleting`) | Purpose |
|---|---|---|---|
| `temporary/` | `1` | `1` | Purge orphaned scratch objects within 48 hours |
| `uploads/` | `7` | `1` | Expire uploaded source inputs after 7 days |
| `processed/` | `7` | `1` | Expire rendered outputs after 7 days |
| `thumbnails/` | `7` | `1` | Expire preview thumbnails after 7 days |

You can also apply equivalent S3 lifecycle rules via the S3-compatible `put_bucket_lifecycle_configuration` API.

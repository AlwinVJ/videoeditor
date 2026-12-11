# Deployment & Reliability Guide (Vercel + Render)

AIdeo separates the static React SPA (**Vercel**) from the FastAPI + MediaPipe + FFmpeg compute backend (**Render**) and **Backblaze B2** object storage.

---

## 1. Frontend Deployment on Vercel

1. Import the GitHub repository in Vercel.
2. Set **Root Directory** to `frontend`.
3. Framework Preset: **Vite** (configured automatically via `frontend/vercel.json` with SPA fallback rewrites).
4. Set Environment Variable in **Project Settings -> Environment Variables**:
   - `VITE_API_BASE_URL` = `https://<your-render-service>.onrender.com` (no trailing slash).
5. Redeploy Vercel after updating `VITE_API_BASE_URL` (Vite injects `VITE_*` variables at build time).

## 2. Backend Deployment on Render

1. Connect the repository using `render.yaml` (Blueprint) or create a **Web Service**:
   - **Root Directory:** `backend`
   - **Runtime:** Docker (`backend/Dockerfile`) — installs system `ffmpeg` alongside Python OpenCV shared libraries (`libgl1`, `libglib2.0-0`, `libsm6`, `libxext6`, `libxrender1`).
   - **Health Check Path:** `/api/health`
2. Configure Environment Variables on Render:
   - `APP_ENV=production`
   - `FRONTEND_ORIGIN=https://<your-vercel-domain>.vercel.app`
   - `B2_ENDPOINT_URL`, `B2_REGION`, `B2_BUCKET_NAME`, `B2_ACCESS_KEY_ID`, `B2_SECRET_ACCESS_KEY`
   - `GROQ_API_KEY`, `PIXABAY_API_KEY`
   - `MAX_UPLOAD_SIZE_MB=1024` (1 GB = `1,073,741,824` bytes)
   - `MULTIPART_THRESHOLD_MB=16`
   - `MULTIPART_PART_SIZE_MB=16`
   - `MAX_CONCURRENT_JOBS=1` (essential on Render Free tier 512 MB RAM)
   - `PRESIGNED_URL_EXPIRY_SECONDS=900`
   - `MAX_VIDEO_DURATION_SECONDS=600`

## 3. Reliability, 1 GB Upload & Processing Limitations (Render Free Tier)

Direct browser-to-B2 multipart uploads reliably support **1 GB uploads** without streaming video bytes through Render or Vercel. However, **backend video processing** on Render Free tier is subject to host resource limits:

- **Memory Limit (512 MB RAM on Render Free):** Frame segmentation (MediaPipe + OpenCV) and multi-clip FFmpeg overlay rendering run as streaming file-to-FFmpeg-pipe pipelines to minimize memory, but large high-resolution (`1080p`/`4K`) 1 GB inputs can hit container OOM kills on a 512 MB instance.
- **Ephemeral Scratch Disk:** Processing jobs download the input video into `backend/temp/` and remove temporary files in `finally:` blocks after completion or failure. Render Free containers have limited ephemeral storage; storing a 1 GB input plus rendered output simultaneously requires ~2 GB temporary space.
- **Cold Starts & Restarts:** Render Free web services spin down after ~15 minutes of inactivity (30–60s wake-up) and may restart mid-job. In-process background job state in `ProcessingService` / `VideoService` is not durable across restarts.
- **Recommended Infrastructure Upgrade for Heavy 1 GB Workloads:** Upgrade the Render backend service to a paid tier with >= 2 GB RAM (e.g., Render Standard) and sufficient ephemeral disk, or move job state and long-running workers to PostgreSQL + Redis + dedicated Render Background Workers without changing the REST API contract.

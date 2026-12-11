# Deployment & Reliability Guide (Vercel + Render)

AIdeo separates the static React SPA (**Vercel**) from the FastAPI + MediaPipe + FFmpeg compute backend (**Render**) and **Backblaze B2** object storage.

---

## 1. Frontend Deployment on Vercel

1. Import the GitHub repository in Vercel.
2. Set **Root Directory** to `frontend`.
3. Framework Preset: **Vite** (configured automatically via `frontend/vercel.json` with SPA fallback rewrites).
4. Set Environment Variable:
   - `VITE_API_BASE_URL` = `https://<your-render-service>.onrender.com` (no trailing slash).
5. Deploy.

## 2. Backend Deployment on Render

1. Connect the repository using `render.yaml` (Blueprint) or create a **Web Service**:
   - **Root Directory:** `backend`
   - **Runtime:** Python 3.11 (or Docker using `backend/Dockerfile`)
   - **Build Command:** `pip install -r requirements.txt && python -c "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"`
   - **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT --limit-concurrency 20`
   - **Health Check Path:** `/api/health`
2. Configure Environment Variables on Render:
   - `APP_ENV=production`
   - `FRONTEND_ORIGIN=https://<your-vercel-domain>.vercel.app`
   - `B2_ENDPOINT_URL`, `B2_REGION`, `B2_BUCKET_NAME`, `B2_ACCESS_KEY_ID`, `B2_SECRET_ACCESS_KEY`
   - `GROQ_API_KEY`, `PIXABAY_API_KEY`
   - `MAX_UPLOAD_SIZE_MB=250`
   - `MAX_CONCURRENT_JOBS=1` (recommended on Render Free tier 512 MB RAM)
   - `PRESIGNED_URL_EXPIRY_SECONDS=900`

## 3. Reliability & Resource Limitations (Render Free Tier)

- **Cold Starts:** Render free web services spin down after inactivity (~15 minutes). The first API request can take 30–60 seconds; the frontend uses an extended `45s` Axios timeout and displays actionable messages if the backend is waking up.
- **Non-Durable In-Memory Job State:** On initial deployment, `ProcessingService` and `VideoService` track active job statuses and video IDs in process memory using a bounded `ThreadPoolExecutor` (`MAX_CONCURRENT_JOBS`). If Render restarts or scales down mid-job, in-flight job metadata is lost.
- **No Persistent Disk Reliance:** Local files inside `backend/temp/` are strictly ephemeral scratch files deleted immediately in `finally:` blocks after processing finishes or fails. All durable media resides in Backblaze B2.
- **Future Scaling Path:** Replace the in-memory `VideoService` / `ProcessingService` stores with PostgreSQL + Redis + Celery/RQ workers on dedicated Render Background Worker instances without changing the REST API contract.

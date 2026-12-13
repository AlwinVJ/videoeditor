# AIdeo – AI-Powered Video Editing Application

**AIdeo** is a modern AI-powered video editing and B-roll curation platform featuring a **React + TypeScript + Vite** frontend (deployable on Vercel), an independently deployable **FastAPI** compute backend (deployable on Render), and **Backblaze B2** private cloud object storage.

---

## 1. Project Overview

AIdeo combines real-time human background segmentation with automated AI B-roll transcription, keyword extraction, stock footage curation, and timeline rendering—preserving original video audio and resolution while offloading heavy media processing to a stateless Python backend backed by Backblaze B2.

## 2. Application Features

### Background Effects Editor (`/editor`)
- **AI Person Segmentation:** MediaPipe Selfie Segmenter (`selfie_segmenter.tflite`) with OpenCV frame processing and adaptive temporal mask reuse (`frame_stride`).
- **Effects:**
  - **Blur Background:** Light (`21`), Medium (`51`), and Strong (`101`) Gaussian background blur.
  - **Replace Background:** Swap video background using a custom uploaded `.jpg` / `.jpeg` / `.png` image.
  - **White Background:** Clean solid white studio backdrop.
  - **None:** Pass-through encoding without segmentation.
- **Single-Pass FFmpeg Streaming:** Streams processed raw BGR frames directly into FFmpeg `stdin` via zero-copy `memoryview`, preserving original AAC audio and scaling oversized 4K inputs safely (`max_dimension=1920`).
- **Comparison & Export:** Side-by-side Original vs. Processed preview and direct transfer into the AI B-roll Workspace.

### AI B-roll & Mixed-Media Workspace (`/broll`)
- **Input Video Selection:** Automatically detects the processed video from the Editor or accepts a newly uploaded video (`.mp4`, `.mov`, `.avi`).
- **Step 1 – Video Transcription:** Extracts 16 kHz mono MP3 audio via FFmpeg and generates timestamped segments with **Groq Whisper** (`whisper-large-v3`).
- **Step 2 – AI Keyword Generation:** Analyzes transcript speech via **Groq LLM** (`openai/gpt-oss-20b`) to extract concrete visual search queries.
- **Step 3 – Stock Video & Stock Image Search:** Searches the **Pixabay Video & Image APIs** with `All` / `Videos` / `Images` filters, dimensions/orientation badges, creator attribution, inline video/image preview, and pagination.
- **Introductory & Thank-You Cards:** Optional Intro Title Card (placed first) and customizable Thank-You Outro Card (always placed last), supporting either selected stock background images or solid studio cards with configurable titles, subtitles, fit modes (`cover`/`contain`), and durations.
- **Mixed-Media Sequence Timeline & FFmpeg Composition:** Unified sequence model supporting `intro_card`, `original_video` slices, `stock_video`, `stock_image`, and `thank_you_card` in any user-defined order. Backend FFmpeg converts images/cards into timed video segments, preserves aspect ratios without distortion (`cover`/`contain`), normalizes resolution/FPS/`yuv420p`, synchronizes original audio cleanly (`anullsrc` for image/card/stock-video segments), uploads the verified MP4 to Backblaze B2, and cleans all temporary job directories.
  - *Render Free Resource Note:* Sequential FFmpeg mixed-media composition is bounded by `MAX_CONCURRENT_JOBS` and `MAX_VIDEO_DURATION_SECONDS` (default `600s`) with per-job temporary workspaces under `backend/temp/jobs/{job_id}/`.

### Preview & Settings Workspaces (`/preview`, `/settings`)
- Side-by-side Original vs. Processed comparison or single-player focus over short-lived presigned B2 stream URLs (with automatic URL refresh support).
- Video metadata breakdown (resolution, duration, FPS, file size, H.264/AAC codec) and clean download filenames (e.g., `processed_Module_24.mp4`).
- Settings & Diagnostics page (`/settings`) displaying live backend service readiness, processing limits, studio contrast toggle, and workspace reset.

---

## 3. Technology Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui patterns, Lucide React, Axios, React Router, Zustand |
| **Backend API** | Python 3.11, FastAPI, Pydantic v2, Pydantic Settings, Uvicorn |
| **Video & AI Processing** | OpenCV (`opencv-python-headless`), MediaPipe Tasks (`selfie_segmenter.tflite`), NumPy, FFmpeg (`imageio-ffmpeg`) |
| **External AI & Media APIs** | Groq Whisper & Chat Completions (`groq`), Pixabay Video API |
| **Cloud Storage** | Backblaze B2 S3-compatible API (`boto3`) |
| **Testing** | Pytest + FastAPI `TestClient` (Backend), Vitest + React Testing Library (Frontend) |
| **Deployment** | Vercel (Frontend SPA), Render (Backend Web Service) |

---

## 4. Architecture

```mermaid
flowchart LR
    User["Browser (React + Vite SPA on Vercel)"]
    API["FastAPI Backend (Render)"]
    Worker["Processing / Transcription Workers (ThreadPoolExecutor + FFmpeg + MediaPipe)"]
    B2["Backblaze B2 Private Bucket (S3-Compatible API)"]
    Groq["Groq API (Whisper & LLM)"]
    Pixabay["Pixabay Video API"]

    User -- "1. POST /api/uploads/presign" --> API
    API -- "2. Presigned PUT URL (uploads/{id}/original.mp4)" --> User
    User -- "3. Direct PUT upload" --> B2
    User -- "4. POST /api/uploads/complete & /api/processing/start" --> API
    API -- "5. Queue bounded job" --> Worker
    Worker -- "6. Download input & upload processed/{job_id}/output.mp4" --> B2
    Worker -- "Audio transcription & keyword extraction" --> Groq
    API -- "Stock video search" --> Pixabay
    User -- "7. Poll job status & fetch short-lived presigned GET URL" --> API
    B2 -- "8. Byte-range streaming preview & download" --> User
```

### Backblaze B2 Upload & Download Workflow

1. **Presign (`POST /api/uploads/presign`):** The frontend sends `{ filename, content_type, size_bytes, asset_kind }`. The backend validates extension, MIME type, and `MAX_UPLOAD_SIZE_MB`, then generates a unique safe key under `uploads/` and returns a short-lived presigned `PUT` URL.
2. **Direct Browser Upload:** The browser uploads the binary file directly to Backblaze B2 via `PUT`—the video payload never passes through the FastAPI web server during upload, and B2 credentials are never exposed to the browser.
3. **Completion Confirmation (`POST /api/uploads/complete`):** The backend executes `head_object` against Backblaze B2 to verify existence, non-zero byte length, and size policy compliance, then registers video metadata.
4. **Processing & Output Upload:** Background workers stream the source from B2 into an isolated temporary job directory under `backend/temp/jobs/{job_id}`, run MediaPipe/OpenCV/FFmpeg or B-roll composition, upload the final output to `processed/{job_id}/output.mp4`, and immediately delete all local temporary files in a `finally` block.
5. **Streaming Preview & Download:** `GET /api/videos/{video_id}` and `GET /api/videos/{video_id}/download` issue short-lived presigned `GET` URLs against the private bucket (supporting browser HTTP byte-range seeking and clean `Content-Disposition` download filenames).

---

## 5. Repository Structure

```text
videoeditor/
├── backend/
│   ├── api/
│   │   ├── routes/
│   │   │   ├── health.py
│   │   │   ├── uploads.py
│   │   │   ├── processing.py
│   │   │   ├── videos.py
│   │   │   └── broll.py
│   │   └── dependencies.py
│   ├── config/
│   │   ├── logging_config.py
│   │   └── settings.py
│   ├── core/
│   │   ├── models/selfie_segmenter.tflite
│   │   ├── audio.py
│   │   ├── config.py
│   │   ├── effects.py
│   │   ├── keywords.py
│   │   ├── pipeline.py
│   │   ├── stock.py
│   │   ├── transcription.py
│   │   ├── utils.py
│   │   ├── video_io.py
│   │   └── worker.py
│   ├── schemas/
│   ├── services/
│   │   ├── processing_service.py
│   │   ├── storage_service.py
│   │   ├── transcription_service.py
│   │   └── video_service.py
│   ├── temp/
│   ├── tests/
│   ├── .dockerignore
│   ├── .env.example
│   ├── Dockerfile
│   ├── main.py
│   ├── pytest.ini
│   └── requirements.txt
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── assets/
│   │   ├── components/
│   │   │   ├── broll/
│   │   │   ├── common/
│   │   │   ├── editor/
│   │   │   ├── preview/
│   │   │   └── upload/
│   │   ├── hooks/
│   │   ├── layouts/
│   │   ├── pages/
│   │   ├── services/
│   │   ├── store/
│   │   ├── test/
│   │   ├── types/
│   │   ├── utils/
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── .dockerignore
│   ├── .env.example
│   ├── Dockerfile
│   ├── index.html
│   ├── nginx.conf
│   ├── package.json
│   ├── tsconfig.json
│   ├── vercel.json
│   ├── vite.config.ts
│   └── vitest.config.ts
├── docs/
│   ├── backblaze-b2-setup.md
│   └── deployment.md
├── .dockerignore
├── .gitignore
├── docker-compose.yml
├── README.md
└── render.yaml
```

---

## 6. Local Setup Instructions

### Prerequisites
- Python **3.11+**
- Node.js **20+** and npm **10+**
- FFmpeg (bundled automatically via `imageio-ffmpeg`; see Section 9 for system installation)
- Backblaze B2 private bucket + Application Key
- Groq API key & Pixabay API key

---

## 7. Frontend Setup

```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```

The Vite development server starts on `http://localhost:5173`. Set `VITE_API_BASE_URL=http://localhost:8000` in `frontend/.env`. If you create or edit `frontend/.env` while Vite is already running, restart `npm run dev` so Vite injects the updated `VITE_*` variables.

---

## 8. Backend Setup

```bash
cd backend
python -m venv .venv
# Windows PowerShell (inside backend/): .venv\Scripts\Activate.ps1
# (Or if using a shared repo-root venv: ..\.venv\Scripts\Activate.ps1)
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Populate B2_*, GROQ_API_KEY, PIXABAY_API_KEY in backend/.env
uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

- **Backblaze B2 Key Format:** Set `B2_ACCESS_KEY_ID` to your Backblaze **Application Key `keyID`** (12-char Master keyID or 25-char `004...`/`005...` Scoped keyID) — not the 24-char **Bucket ID** — and `B2_SECRET_ACCESS_KEY` to its `applicationKey`.
- Both `localhost:5173` and `127.0.0.1:5173` are allowed automatically in non-production CORS when `FRONTEND_ORIGIN=http://localhost:5173`.
- Interactive OpenAPI / Swagger documentation is available at `http://localhost:8000/docs`.

---

## 9. FFmpeg Installation

`imageio-ffmpeg` bundles a working FFmpeg binary for Windows, macOS, and Linux inside Python dependencies. For Docker or custom Linux servers, install FFmpeg and OpenCV shared libraries explicitly:

```bash
sudo apt-get update && sudo apt-get install -y ffmpeg libgl1 libglib2.0-0
```

---

## 10. Backblaze B2 Configuration

See [docs/backblaze-b2-setup.md](docs/backblaze-b2-setup.md) for step-by-step instructions covering:
- Private bucket creation and scoped application key permissions
- Required S3-compatible **CORS Rules** for direct browser `PUT` uploads and `<video>` byte-range playback
- Object prefix isolation (`uploads/`, `processed/`, `thumbnails/`, `temporary/`)
- Bucket versioning behavior and automatic **Lifecycle Rules**

---

## 11. Groq Configuration

1. Create an API key in the Groq Console.
2. Add `GROQ_API_KEY=...` to `backend/.env` (or Render Environment Variables).
3. Ensure `PIXABAY_API_KEY=...` is also set for stock footage suggestions and manual search.

---

## 12. Environment Variables

### Frontend (`frontend/.env`)
| Variable | Description | Example |
|---|---|---|
| `VITE_API_BASE_URL` | Base URL of the FastAPI backend (no trailing slash) | `http://localhost:8000` |

### Backend (`backend/.env`)
| Variable | Description | Default / Example |
|---|---|---|
| `APP_ENV` | Runtime environment (`development`, `staging`, `production`, `test`) | `development` |
| `FRONTEND_ORIGIN` | Comma-separated allowed CORS origins (wildcard `*` blocked in production) | `http://localhost:5173` |
| `B2_ENDPOINT_URL` | Backblaze B2 S3-compatible endpoint URL | `https://s3.us-west-004.backblazeb2.com` |
| `B2_REGION` | Backblaze B2 bucket region | `us-west-004` |
| `B2_BUCKET_NAME` | Private B2 bucket name | `your-private-bucket` |
| `B2_ACCESS_KEY_ID` | Scoped B2 Key ID | `your_b2_access_key_id` |
| `B2_SECRET_ACCESS_KEY` | Scoped B2 Application Key | `your_b2_secret_access_key` |
| `GROQ_API_KEY` | Groq API key for Whisper & LLM | `your_groq_api_key` |
| `PIXABAY_API_KEY` | Pixabay API key for stock video search | `your_pixabay_api_key` |
| `MAX_UPLOAD_SIZE_MB` | Maximum allowed upload size in MB (`1024` = 1 GB) | `1024` |
| `MULTIPART_THRESHOLD_MB` | File size threshold for B2 multipart uploads in MB | `16` |
| `MULTIPART_PART_SIZE_MB` | Chunk size per B2 multipart `UploadPart` in MB | `16` |
| `MAX_CONCURRENT_JOBS` | Maximum concurrent background processing workers | `2` (use `1` on Render Free) |
| `PRESIGNED_URL_EXPIRY_SECONDS` | Expiration window for presigned PUT/GET URLs | `900` |
| `MAX_VIDEO_DURATION_SECONDS` | Maximum allowed input video duration | `600` |

---

## 13. API Documentation

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Service health, dependency diagnostics, FFmpeg version, and limits |
| `GET` | `/api/config/limits` | Authoritative upload size, duration, and multipart configuration |
| `POST` | `/api/uploads/presign` | Generate short-lived B2 presigned PUT URL (small files / images) |
| `POST` | `/api/uploads/complete` | Verify uploaded object via B2 `head_object` & register metadata |
| `POST` | `/api/uploads/multipart/init` | Initialize S3-compatible B2 multipart upload (videos > 16 MB, up to 1 GB) |
| `POST` | `/api/uploads/multipart/presign-part` | Generate short-lived presigned `upload_part` URL for retryable chunk upload |
| `POST` | `/api/uploads/multipart/complete` | Complete multipart upload & validate assembled object size/container/duration |
| `POST` | `/api/uploads/multipart/abort` | Abort cancelled or failed multipart upload session in Backblaze B2 |
| `POST` | `/api/processing/start` | Queue asynchronous background segmentation/effect job (`409` if job active or video deleting) |
| `GET` | `/api/processing/{job_id}` | Poll background processing status and real frame progress |
| `GET` | `/api/videos/{video_id}` | Fetch video metadata and short-lived presigned preview URL |
| `GET` | `/api/videos/{video_id}/download` | Generate presigned GET URL with clean attachment filename |
| `DELETE` | `/api/videos/{video_id}` | Idempotently purge video workspace (source, processed outputs, exclusive backgrounds, temp files) from B2 |
| `POST` | `/api/broll/transcribe` | Queue asynchronous audio extraction + Groq Whisper transcription |
| `POST` | `/api/broll/keywords` | Generate visual stock keywords from transcript via Groq LLM |
| `POST` | `/api/broll/stock/suggested` | Search Pixabay videos from AI keywords with placement previews |
| `POST` | `/api/broll/stock/manual` | Search Pixabay videos from user query terms |
| `POST` | `/api/broll/placements/calculate` | Compute non-overlapping cutaway timeline intervals |
| `POST` | `/api/broll/compose` | Queue asynchronous multi-clip FFmpeg B-roll composition job |
| `GET` | `/api/broll/{job_id}` | Poll transcription or B-roll composition job status |

### Video Processing Lifecycle & Cloud Workspace Cleanup

- **`Process Video` Button Lifecycle (Editor):** Disabled when no video is uploaded (`Upload a video to get started.`), while an upload is in progress, while a processing/upload job or deletion is active, and after processing completes. Modifying effect settings (`effect`, `blurLevel`, or custom `backgroundImage`) after completion resets the completed state so you can reprocess using the existing B2 source video without re-uploading.
- **`Clear Video` Action (Sidebar & Preview):** Prompts with `"Clear Current Video?"` before calling `DELETE /api/videos/{video_id}` (with trusted metadata resolution; never accepts raw B2 object keys from clients) to remove the original video, any derived processed/B-roll outputs, exclusively linked custom background images, and temporary backend job files while leaving unrelated B2 objects untouched. Returns `404` on unknown IDs, `200` idempotently on repeated deletes or missing B2 objects, `403` on permission failure, `409` on active jobs, and `502` on partial failure while keeping failed records retryable.

---

## 14. Testing Instructions

### Backend Tests (mocked B2/Groq/Pixabay + real video processing on `sample.mp4`)
```bash
cd backend
pytest tests -v
```

### Frontend Tests & Production Build
```bash
cd frontend
npm test
npm run build
```

---

## 15. Dockerized Local Development (Docker Compose)

Run both the Nginx-served React frontend and the FastAPI + MediaPipe + FFmpeg backend locally using Docker Compose while keeping `render.yaml` and `frontend/vercel.json` production workflows intact.

### Prerequisites
- **Docker Desktop** (or Docker Engine + Docker Compose v2) running on Windows, macOS, or Linux.
- A configured `backend/.env` file with your Backblaze B2, Groq, and Pixabay credentials (never baked into Docker images).

### Configure Environment Variables (`backend/.env`)
In Windows PowerShell from the repository root:

```powershell
Copy-Item backend\.env.example backend\.env
```

Edit `backend/.env` and set real values for:
- `B2_ENDPOINT_URL`, `B2_REGION`, `B2_BUCKET_NAME`, `B2_ACCESS_KEY_ID`, `B2_SECRET_ACCESS_KEY`
- `GROQ_API_KEY`, `PIXABAY_API_KEY`
- `FRONTEND_ORIGIN=http://localhost:5173` (or comma-separated origins if testing custom ports)

Optional build/host overrides in your shell:
- `VITE_API_BASE_URL` (build-time arg for `frontend`, defaults to `http://localhost:8000`)
- `FRONTEND_PORT` (host port mapped to Nginx port `80`, defaults to `5173`)

### Common PowerShell Commands

```powershell
# Start both containers (build images and wait until healthy)
docker compose up --build

# Or start in the background
docker compose up --build -d

# Stop and remove containers + compose network
docker compose down

# View live logs (all services, backend only, or frontend only)
docker compose logs -f
docker compose logs -f backend
docker compose logs -f frontend

# Rebuild a single service without rebuilding both
docker compose up -d --build backend
docker compose up -d --build frontend

# Restart an individual service
docker compose restart backend
docker compose restart frontend

# Enter the running backend container shell (runs as non-root user "aideo")
docker compose exec backend sh

# Check container status, health checks, and API readiness
docker compose ps
Invoke-RestMethod -Uri "http://localhost:8000/api/health"

# Safely remove this project's Compose containers and project-built images only
docker compose down --rmi local
```

### Browser-to-Container Networking vs. Container Networking
- **Browser -> Frontend (`http://localhost:5173`):** Nginx serves the compiled Vite SPA on port `80` inside the `aideo-frontend` container, mapped to host port `5173`, with fallback routing to `/index.html` for React Router paths.
- **Browser -> Backend (`http://localhost:8000`):** Because the React app runs in your host browser rather than inside Docker, it cannot resolve the internal Docker DNS hostname `backend`. `VITE_API_BASE_URL` must remain a host-reachable URL (`http://localhost:8000`) embedded during the frontend Docker build.
- **Browser -> Backblaze B2:** Large video uploads and playback still stream directly between the browser and Backblaze B2 using short-lived presigned URLs. Temporary backend job files live ephemerally inside `/app/temp` and are cleaned automatically after each job and on container shutdown.
- **Docker Compose vs. Render / Vercel Production:** Docker Compose is strictly for unified local containerized testing. In production, Render builds `backend/Dockerfile` directly via `render.yaml` (injecting dynamic `PORT` and running `/api/health`), while Vercel builds `frontend/` natively via `frontend/vercel.json` with `VITE_API_BASE_URL` pointing to Render.

### Troubleshooting
- **Port `5173` or `8000` already in use:** Stop local `uvicorn` / `vite` processes before running `docker compose up`, or override the host port (`$env:FRONTEND_PORT=5174; docker compose up --build`).
- **Frontend connects to the wrong API URL:** `VITE_API_BASE_URL` is compiled into static assets at build time. Rebuild the frontend image after changing it (`docker compose up -d --build frontend`).
- **B2 / Groq / Pixabay reported unconfigured in `/api/health`:** Confirm `backend/.env` exists, contains real non-placeholder values, and restart the backend (`docker compose restart backend`).
- **Browser direct uploads fail in B2:** Ensure Backblaze B2 bucket CORS allows `http://localhost:5173` (and exposes `ETag`).

---

## 16. Vercel Deployment

1. Create a Vercel project connected to this repository with **Root Directory** set to `frontend`.
2. `frontend/vercel.json` automatically configures Vite builds and SPA route rewrites.
3. Set `VITE_API_BASE_URL` in Vercel Project Settings -> Environment Variables to your deployed Render backend URL.

---

## 17. Render Deployment

1. Deploy via Blueprint (`render.yaml`) or create a Render Web Service with **Root Directory** set to `backend`.
2. Set `APP_ENV=production`, `FRONTEND_ORIGIN` (your Vercel origin), and all `B2_*`, `GROQ_API_KEY`, `PIXABAY_API_KEY` environment variables in Render.
3. Health checks automatically target `/api/health`.
4. Full details are documented in [docs/deployment.md](docs/deployment.md).

---

## 18. Known Limitations

- **Render Free Tier Ephemerality & Spin-Down:** Render free web services spin down after inactivity (causing 30–60s cold starts) and lose in-memory `VideoService` / `ProcessingService` dictionaries upon restart or redeploy.
- **No Persistent Job Queue Yet:** Background jobs execute via a bounded in-process `ThreadPoolExecutor` (`MAX_CONCURRENT_JOBS`) rather than a durable external worker queue.
- **Presigned URL Expiry:** Video preview URLs expire after `PRESIGNED_URL_EXPIRY_SECONDS` (default 15 minutes); the frontend includes a manual stream URL refresh control.
- **Memory Constraints:** Large 4K videos are automatically downscaled to a max dimension of 1920px during processing, and `MAX_CONCURRENT_JOBS=1` is recommended on 512 MB RAM Render instances.

---

## 19. Future Improvements

- Persist video metadata and job history in PostgreSQL (e.g., Neon / Supabase / Render Postgres).
- Offload long-running FFmpeg and MediaPipe jobs to Redis + Celery/RQ background workers for durable retries across restarts.
- Support WebSocket or Server-Sent Events (SSE) for push-based progress updates instead of HTTP polling.
- Add automated thumbnail extraction stored under the `thumbnails/` B2 prefix.

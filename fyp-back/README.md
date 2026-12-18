# TriFlow Backend

FastAPI backend for TriFlow. It supports JWT authentication, conversation history, file uploads, document processing, RAG document Q&A, Ollama/OpenAI/Gemini/DeepSeek chat, blog generation, social post generation, and learning plan generation.

## Features

- JWT authentication with register, login, and current-user APIs
- Conversation and message history
- Supabase PostgreSQL database integration
- Supabase Storage file uploads
- PDF, DOCX, TXT, and CSV document text extraction
- Document chunking and chunk storage
- RAG document chat with semantic embeddings
- Ollama support for local chat and local embeddings
- Optional OpenAI, Gemini, and DeepSeek support for chat, plus OpenAI embeddings
- Blog, social post, and learning assistant generation APIs
- Consent-based meeting audio recording with local speaker-separated transcription

## Tech Stack

- Python
- FastAPI
- Uvicorn
- Pydantic
- SQLAlchemy async
- Supabase PostgreSQL
- Supabase Storage
- faster-whisper for local meeting transcription
- Ollama
- OpenAI SDK
- scikit-learn
- pypdf
- python-docx

## Project Structure

```text
Backend/
├── app/
│   ├── ai/
│   ├── api/
│   │   └── routes/
│   ├── auth/
│   ├── core/
│   ├── repositories/
│   ├── schemas/
│   ├── services/
│   └── main.py
├── database/
│   ├── schema.sql
│   ├── file_chunks.sql
│   └── file_chunk_embeddings.sql
├── .env.example
├── requirements.txt
└── README.md
```

## Requirements

- Python 3.11 or newer
- Supabase project
- Supabase Storage bucket
- Ollama installed locally, if using local AI
- Git

## Installation

### 1. Clone Repository

```powershell
git clone https://github.com/finalyearpjt2025-bit/Chat-Board-Backend
cd Backend
```

### 2. Create Virtual Environment

```powershell
python -m venv .venv
```

Activate it:

```powershell
.\.venv\Scripts\Activate.ps1
```

If PowerShell blocks activation, run:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

Then activate again:

```powershell
.\.venv\Scripts\Activate.ps1
```

### 3. Install Dependencies

```powershell
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

### 4. Create Environment File

Copy the example file:

```powershell
copy .env.example .env
```

Open `.env` and fill in your real values.

## Environment Variables
### first create the .env file in the app folder

Example:

```env
DEVNEXUS_APP_NAME="TriFlow API"
DEVNEXUS_APP_VERSION="0.1.0"
DEVNEXUS_API_PREFIX="/api/v1"
DEVNEXUS_ENVIRONMENT="development"
DEVNEXUS_DEBUG=true

DEVNEXUS_SUPABASE_URL="https://your-project-ref.supabase.co"
DEVNEXUS_SUPABASE_ANON_KEY="your-supabase-anon-or-publishable-key"
DEVNEXUS_SUPABASE_SERVICE_ROLE_KEY="your-supabase-service-role-or-secret-key"
DEVNEXUS_DATABASE_URL="postgresql+asyncpg://postgres.your-project-ref:your-password@your-pooler-host.supabase.com:6543/postgres?pgbouncer=true"

DEVNEXUS_JWT_SECRET_KEY="replace-this-with-a-long-random-secret-minimum-32-characters"
DEVNEXUS_JWT_ALGORITHM="HS256"
DEVNEXUS_ACCESS_TOKEN_EXPIRE_MINUTES=60

DEVNEXUS_OPENAI_API_KEY="your-openai-api-key"
DEVNEXUS_OPENAI_MODEL="gpt-6-astra"
DEVNEXUS_GEMINI_API_KEY="your-gemini-api-key"
DEVNEXUS_GEMINI_MODEL="gemini-4-argon"
DEVNEXUS_DEEPSEEK_API_KEY="your-deepseek-api-key"
DEVNEXUS_DEEPSEEK_BASE_URL="https://api.deepseek.com"
DEVNEXUS_DEEPSEEK_MODEL="deepseek-flash"
DEVNEXUS_EMBEDDING_PROVIDER="ollama"
DEVNEXUS_OPENAI_EMBEDDING_MODEL="text-embedding-3-small"

DEVNEXUS_OLLAMA_HOST="http://localhost:11434"
DEVNEXUS_OLLAMA_API_KEY=""
DEVNEXUS_OLLAMA_MODEL="tinyllama:latest"
DEVNEXUS_OLLAMA_EMBEDDING_MODEL="nomic-embed-text"

DEVNEXUS_SUPABASE_STORAGE_BUCKET="devnexus-files"
DEVNEXUS_MAX_UPLOAD_SIZE_MB=20
```

### AI providers

Chat supports Ollama, OpenAI, Gemini, and DeepSeek. DeepSeek uses its OpenAI-compatible
Chat Completions endpoint at `https://api.deepseek.com`; override it with
`DEVNEXUS_DEEPSEEK_BASE_URL` if needed. OpenAI, Gemini, and DeepSeek model IDs are
selected in the chat UI and sent to their respective provider APIs. Make sure your provider
account supports the selected model ID.

The chat selector includes GPT-6 Astra (`gpt-6-astra`), GPT-5.6 Sol (`gpt-5.6-sol`),
`gpt-6-luna`; Gemini 4 Argon (`gemini-4-argon`), Gemini 3.1 Pro
(`gemini-3.1-pro`), Gemini 3.8 Flash (`gemini-3.8-flash`), Gemini 3.5 Flash
(`gemini-3.5-flash`), Gemini 3.1 Flash-Lite (`gemini-3.1-flash-lite`); and DeepSeek
Flash (`deepseek-flash`) and V4 Pro (`deepseek-v4-pro`).

Keys entered in the browser chat and document Q&A forms are kept in that browser tab's
session storage, are sent only with requests to the selected provider, and are cleared on
logout or when the tab is closed. Server-side keys can instead be configured through the
environment variables above. `GET /api/v1/ai/providers` reports server configuration
without revealing keys.

Do not commit your real `.env` file to GitHub.

## Supabase Setup

### 1. Create Project

1. Go to Supabase.
2. Create a new project.
3. Save your database password.
4. Wait for the project to finish provisioning.

### 2. Get Project Values

In Supabase dashboard:

- Get project URL from project settings.
- Get anon/publishable key.
- Get service role/secret key.
- Open **Connect** and copy the **Session pooler** database URL.

For SQLAlchemy async, the database URL must start with:

```text
postgresql+asyncpg://
```

### 3. Run Database Schema

Open Supabase SQL Editor and run:

```sql
-- database/schema.sql
```

The full SQL is available in `database/schema.sql`.

It creates:

- `users`
- `conversations`
- `messages`
- `files`
- `usage_logs`
- `meeting_summaries`
- `meeting_recordings`
- `meeting_recording_tracks`
- `meeting_recording_chunks`
- `file_chunks`
- `file_chunk_embeddings`

### 4. Create Storage Bucket

In Supabase dashboard:

1. Go to **Storage**.
2. Create a bucket named:

```text
devnexus-files
```

3. Keep it private.

### Storage key compatibility

The backend uses the server-only `DEVNEXUS_SUPABASE_SERVICE_ROLE_KEY` to upload,
download, and delete private files. If Storage returns **`Invalid Compact JWS`**,
the configured `sb_secret_...` key is not compatible with that project's Storage
endpoint. In **Supabase Dashboard > Project Settings > API > Legacy API Keys**,
copy the `service_role` JWT (it starts with `eyJ`) into
`DEVNEXUS_SUPABASE_SERVICE_ROLE_KEY`, then restart the backend. Do not expose
this key to the frontend or commit it to source control.

## Ollama Setup

Install Ollama from:

```text
https://ollama.com/download
```

Check installation:

```powershell
ollama --version
```

Start Ollama:

```powershell
ollama serve
```

In another terminal, pull the chat model:

```powershell
ollama pull tinyllama:latest
```

Pull the embedding model:

```powershell
ollama pull nomic-embed-text
```

Check installed models:

```powershell
ollama list
```

Test Ollama server:

```powershell
Invoke-RestMethod http://localhost:11434/api/tags
```

## Run Backend

From the backend root folder:

```powershell
python -m uvicorn app.main:app --reload
```

Open Swagger docs:

```text
http://127.0.0.1:8000/docs
```

### Run the mediasoup meeting service

Meetings use a separate Node.js SFU process. In another terminal, from `fyp-back\sfu`:

```powershell
npm install
npm run dev
```

The development command reads `DEVNEXUS_JWT_SECRET_KEY` from `fyp-back\.env`.
Run the React app as usual; it connects to `ws://localhost:8001` by default.
For another host, set `VITE_SFU_WS_URL` in the frontend environment. The SFU media
ports are UDP/TCP `40000-49999`; configure a reachable announced IP and open that
port range before connecting clients from outside the development machine. See
[`sfu/README.md`](./sfu/README.md) for network and deployment notes.

### Meeting recordings and AI summaries

The host can end a meeting for everyone; if the host disconnects, the SFU also
ends the room. Each guest sees the recording notice and must consent before their
audio is captured. New participants pause recording until they consent. The
host browser uploads separate participant tracks in chunks to the private
`devnexus-files` bucket. At meeting end, the backend transcribes those tracks
with faster-whisper and builds a meeting-specific RAG context from timestamped
dialogue segments. Ollama Qwen generates the summary locally; the default model
is `qwen3.5:9b` and can be changed with `DEVNEXUS_MEETING_SUMMARY_MODEL`.

The host and each registered participant get their own editable summary in
Meetings. Editing one participant's summary does not change anyone else's copy.
The history shows meeting ID, start date/time, and host; audio tracks are not
listed on that page. Deleting a meeting removes only that user's summary and
hides the meeting from their dashboard; it does not delete the shared recording
or other participants' summaries. While processing, the page shows the audio
size and, when supported by the browser, a network-transfer estimate. This is
not a transcription or Qwen processing-time estimate.

Use the in-meeting **End meeting** button so the host can flush pending audio
uploads before ending the room. A browser crash or forced tab close can interrupt
the final upload and prevent automatic processing.
If the backend restarts after uploads finish, it resumes incomplete recording
transcription and summary jobs from their saved database and Storage state.

Run the updated `database/schema.sql` in Supabase SQL Editor to add meeting
sessions, participants, recording metadata, dismissal state, and audio-size
columns. Install the updated requirements
with `python -m pip install -r requirements.txt`. Keep the `devnexus-files`
Storage bucket private, ensure Ollama is running with the Qwen model installed,
and install faster-whisper dependencies. The first transcription downloads its
configured model and the first Qwen summary can take longer while the local
model loads.

Health check:

```text
http://127.0.0.1:8000/api/v1/health
```

## API Overview

### Auth

```text
POST /api/v1/auth/register
POST /api/v1/auth/login
GET  /api/v1/auth/me
```

### Conversations

```text
GET    /api/v1/conversations
POST   /api/v1/conversations
GET    /api/v1/conversations/{conversation_id}
PATCH  /api/v1/conversations/{conversation_id}
DELETE /api/v1/conversations/{conversation_id}
```

### Messages

```text
GET  /api/v1/messages/{conversation_id}
POST /api/v1/messages
```

### AI

```text
POST /api/v1/ai/chat
POST /api/v1/ai/generate-blog
POST /api/v1/ai/generate-post
POST /api/v1/ai/learn
```

### Files

```text
POST   /api/v1/files/upload
GET    /api/v1/files
DELETE /api/v1/files/{file_id}
```

### Documents

```text
POST /api/v1/documents/{file_id}/process
GET  /api/v1/documents/{file_id}/chunks
```

### RAG

```text
POST /api/v1/rag/files/{file_id}/embeddings
POST /api/v1/rag/chat
```

## Testing Flow

### 1. Register

```json
{
  "name": "user",
  "email": "user@example.com",
  "password": "password123"
}
```

### 2. Login

```json
{
  "email": "user@example.com",
  "password": "password123"
}
```

Copy the returned `access_token`.

### 3. Authorize Swagger

Click **Authorize** in Swagger and enter:

```text
Bearer your_access_token_here
```

### 4. Create Conversation

```json
{
  "title": "My First Chat",
  "model": "tinyllama:latest"
}
```

### 5. Chat With AI

```json
{
  "conversation_id": "paste-conversation-id-here",
  "provider": "ollama",
  "model": "tinyllama:latest",
  "message": "Explain FastAPI in simple words."
}
```

### 6. Upload File

Use Swagger `POST /api/v1/files/upload` and select a supported file:

- PDF
- DOCX
- TXT
- CSV
- PNG
- JPG
- JPEG

### 7. Process Document

```text
POST /api/v1/documents/{file_id}/process
```

### 8. Build Embeddings

```text
POST /api/v1/rag/files/{file_id}/embeddings
```

This creates semantic vectors for document chunks using Ollama model `nomic-embed-text`.

### 9. Ask Document Question

```json
{
  "file_id": "paste-file-id-here",
  "question": "What is this document about?",
  "provider": "ollama",
  "model": "tinyllama:latest",
  "top_k": 5
}
```

`top_k` means how many relevant document chunks are sent to the AI model as context.

## Content Generation Examples

### Blog

```json
{
  "topic": "AI tools for developers",
  "audience": "developers",
  "tone": "clear and practical",
  "word_count": 700,
  "provider": "ollama",
  "model": "tinyllama:latest"
}
```

### Social Post

```json
{
  "topic": "AI tools for developers",
  "platform": "linkedin",
  "tone": "professional",
  "provider": "ollama",
  "model": "tinyllama:latest"
}
```

### Learning Plan

```json
{
  "topic": "FastAPI",
  "level": "beginner",
  "duration": "2 weeks",
  "provider": "ollama",
  "model": "tinyllama:latest"
}
```

## Common Issues

### `ModuleNotFoundError: No module named 'app'`

Run Uvicorn from the backend root folder:

```powershell
cd enter-the-path-of-your-cloned-repo
python -m uvicorn app.main:app --reload
```

Do not run it from inside the `app` folder.

### Supabase Database Connection Error

Use the Supabase **Session pooler** connection string and make sure it starts with:

```text
postgresql+asyncpg://
```

### Ollama Connection Error

Make sure Ollama is running:

```powershell
ollama serve
```

Check:

```powershell
Invoke-RestMethod http://localhost:11434/api/tags
```

### Embeddings Error

Make sure the embedding model is installed:

```powershell
ollama pull nomic-embed-text
```

### Weak RAG Answers

Try:

- Better answer model than `tinyllama:latest`
- Lower `top_k` for small models, such as `2` or `3`
- Cleaner source documents
- Re-process document and rebuild embeddings

## Development Checks

Compile Python files:

```powershell
python -m compileall app
```

Run server:

```powershell
python -m uvicorn app.main:app --reload
py -m uvicorn app.main:app --reload
```

## Notes

- `.env` contains secrets and should not be committed.
- `.env.example` should contain placeholders only.
- Local Ollama does not require an API key.
- OpenAI is optional unless you choose `provider: "openai"` or `DEVNEXUS_EMBEDDING_PROVIDER="openai"`.

create extension if not exists "pgcrypto";

create table if not exists public.users (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    email text not null unique,
    password_hash text not null,
    created_at timestamptz not null default now()
);

create table if not exists public.conversations (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users(id) on delete cascade,
    title text not null,
    model text not null,
    created_at timestamptz not null default now()
);

create table if not exists public.messages (
    id uuid primary key default gen_random_uuid(),
    conversation_id uuid not null references public.conversations(id) on delete cascade,
    role text not null check (role in ('user', 'assistant', 'system')),
    content text not null,
    created_at timestamptz not null default now()
);

create table if not exists public.files (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users(id) on delete cascade,
    file_name text not null,
    file_type text not null,
    storage_url text not null,
    uploaded_at timestamptz not null default now()
);

create table if not exists public.usage_logs (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users(id) on delete cascade,
    model text not null,
    tokens_used integer not null default 0,
    cost numeric(12, 6) not null default 0,
    created_at timestamptz not null default now()
);

create table if not exists public.meeting_summaries (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.users(id) on delete cascade,
    meeting_id text not null,
    summary text not null,
    transcript text,
    created_at timestamptz not null default now()
);

create table if not exists public.meeting_sessions (
    meeting_id text primary key,
    host_user_id uuid not null references public.users(id) on delete cascade,
    host_name text not null,
    started_at timestamptz not null default now(),
    ended_at timestamptz,
    status text not null default 'active'
);

create table if not exists public.meeting_participants (
    meeting_id text not null references public.meeting_sessions(meeting_id) on delete cascade,
    user_id uuid not null references public.users(id) on delete cascade,
    display_name text not null,
    is_dismissed boolean not null default false,
    joined_at timestamptz not null default now(),
    primary key (meeting_id, user_id)
);
alter table public.meeting_participants
    add column if not exists is_dismissed boolean not null default false;

create table if not exists public.meeting_recordings (
    id uuid primary key default gen_random_uuid(),
    owner_user_id uuid not null references public.users(id) on delete cascade,
    meeting_id text not null,
    status text not null default 'recording',
    upload_complete boolean not null default false,
    dialogue jsonb not null default '[]'::jsonb,
    processing_error text,
    created_at timestamptz not null default now(),
    completed_at timestamptz
);
alter table public.meeting_recordings
    add column if not exists processing_error text;

create table if not exists public.meeting_recording_tracks (
    id uuid primary key default gen_random_uuid(),
    recording_id uuid not null references public.meeting_recordings(id) on delete cascade,
    participant_peer_id text not null,
    participant_name text not null,
    segment_number integer not null,
    started_at_seconds double precision not null default 0,
    mime_type text not null default 'audio/webm',
    storage_path text,
    transcript jsonb not null default '[]'::jsonb,
    status text not null default 'uploading',
    error text,
    created_at timestamptz not null default now(),
    unique (recording_id, participant_peer_id, segment_number)
);
alter table public.meeting_recording_tracks
    add column if not exists size_bytes bigint not null default 0;

create table if not exists public.meeting_recording_chunks (
    id uuid primary key default gen_random_uuid(),
    track_id uuid not null references public.meeting_recording_tracks(id) on delete cascade,
    chunk_index integer not null,
    storage_path text not null,
    size_bytes bigint not null default 0,
    created_at timestamptz not null default now(),
    unique (track_id, chunk_index)
);
alter table public.meeting_recording_chunks
    add column if not exists size_bytes bigint not null default 0;

create index if not exists idx_meeting_recordings_owner_created
    on public.meeting_recordings(owner_user_id, created_at desc);
create index if not exists idx_meeting_recording_tracks_recording
    on public.meeting_recording_tracks(recording_id, participant_name);
create index if not exists idx_meeting_participants_user
    on public.meeting_participants(user_id, meeting_id);
create index if not exists idx_meeting_summaries_user_meeting
    on public.meeting_summaries(user_id, meeting_id);

create table if not exists public.file_chunks (
    id uuid primary key default gen_random_uuid(),
    file_id uuid not null references public.files(id) on delete cascade,
    chunk_index integer not null,
    content text not null,
    created_at timestamptz not null default now(),
    unique (file_id, chunk_index)
);

create table if not exists public.file_chunk_embeddings (
    id uuid primary key default gen_random_uuid(),
    chunk_id uuid not null references public.file_chunks(id) on delete cascade,
    embedding_model text not null,
    embedding double precision[] not null,
    created_at timestamptz not null default now(),
    unique (chunk_id, embedding_model)
);

create index if not exists idx_conversations_user_id on public.conversations(user_id);
create index if not exists idx_messages_conversation_id on public.messages(conversation_id);
create index if not exists idx_files_user_id on public.files(user_id);
create index if not exists idx_usage_logs_user_id on public.usage_logs(user_id);
create index if not exists idx_meeting_summaries_user_id on public.meeting_summaries(user_id);
create index if not exists idx_file_chunks_file_id on public.file_chunks(file_id);
create index if not exists idx_file_chunk_embeddings_chunk_id on public.file_chunk_embeddings(chunk_id);

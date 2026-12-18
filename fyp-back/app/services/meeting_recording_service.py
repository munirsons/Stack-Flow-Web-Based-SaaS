import asyncio
import json
import logging
import math
import re
import tempfile
import threading
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import HTTPException, UploadFile, status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.gateway import AIProviderError, generate_ai_response
from app.core.config import get_settings
from app.core.database import get_session_factory
from app.core.supabase import get_supabase_client

logger = logging.getLogger(__name__)
_whisper_model = None
_whisper_model_lock = threading.Lock()
_processing_recording_ids: set[UUID] = set()
_recording_processing_tasks: set[asyncio.Task] = set()


async def create_meeting_recording(
    session: AsyncSession,
    *,
    user_id: UUID,
    meeting_id: str,
    host_name: str,
) -> dict:
    if not meeting_id or len(meeting_id) > 128 or not re.fullmatch(r"[a-zA-Z0-9_-]+", meeting_id):
        raise HTTPException(status_code=400, detail="Invalid meeting ID.")

    host_name = host_name.strip()
    if not host_name or len(host_name) > 80:
        raise HTTPException(status_code=400, detail="Invalid host name.")

    existing_session = await session.execute(
        text("select 1 from public.meeting_sessions where meeting_id = :meeting_id"),
        {"meeting_id": meeting_id},
    )
    if existing_session.first():
        raise HTTPException(status_code=409, detail="This meeting ID has already been used.")

    recording_id = uuid4()
    await session.execute(
        text(
            """
            insert into public.meeting_sessions (meeting_id, host_user_id, host_name)
            values (:meeting_id, :user_id, :host_name)
            """
        ),
        {"meeting_id": meeting_id, "user_id": user_id, "host_name": host_name},
    )
    await session.execute(
        text(
            """
            insert into public.meeting_recordings (id, owner_user_id, meeting_id)
            values (:id, :user_id, :meeting_id)
            """
        ),
        {"id": recording_id, "user_id": user_id, "meeting_id": meeting_id},
    )
    await session.execute(
        text(
            """
            insert into public.meeting_participants (meeting_id, user_id, display_name)
            values (:meeting_id, :user_id, :host_name)
            """
        ),
        {"meeting_id": meeting_id, "user_id": user_id, "host_name": host_name},
    )
    await session.commit()

    return {"id": str(recording_id), "status": "recording"}


async def register_meeting_participant(
    session: AsyncSession,
    *,
    user_id: UUID,
    meeting_id: str,
    display_name: str,
) -> None:
    if not meeting_id or len(meeting_id) > 128 or not re.fullmatch(r"[a-zA-Z0-9_-]+", meeting_id):
        raise HTTPException(status_code=400, detail="Invalid meeting ID.")
    display_name = display_name.strip()
    if not display_name or len(display_name) > 80:
        raise HTTPException(status_code=400, detail="Invalid participant name.")

    meeting = (
        await session.execute(
            text(
                """
                select status
                from public.meeting_sessions
                where meeting_id = :meeting_id
                """
            ),
            {"meeting_id": meeting_id},
        )
    ).mappings().first()
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting has not been registered by its host yet.")
    if meeting["status"] != "active":
        raise HTTPException(status_code=410, detail="This meeting has ended.")

    await session.execute(
        text(
            """
            insert into public.meeting_participants (meeting_id, user_id, display_name)
            values (:meeting_id, :user_id, :display_name)
            on conflict (meeting_id, user_id)
            do update set display_name = excluded.display_name, is_dismissed = false
            """
        ),
        {"meeting_id": meeting_id, "user_id": user_id, "display_name": display_name},
    )
    await session.commit()


async def save_recording_chunk(
    session: AsyncSession,
    *,
    user_id: UUID,
    recording_id: UUID,
    participant_peer_id: str,
    participant_name: str,
    segment_number: int,
    started_at_seconds: float,
    chunk_index: int,
    mime_type: str,
    upload_file: UploadFile,
) -> None:
    if (
        not participant_peer_id
        or len(participant_peer_id) > 128
        or not re.fullmatch(r"[a-zA-Z0-9_-]+", participant_peer_id)
    ):
        raise HTTPException(status_code=400, detail="Invalid participant ID.")
    participant_name = participant_name.strip()
    if not participant_name or len(participant_name) > 80:
        raise HTTPException(status_code=400, detail="Invalid participant name.")
    if (
        segment_number < 0
        or chunk_index < 0
        or not math.isfinite(started_at_seconds)
        or started_at_seconds < 0
    ):
        raise HTTPException(status_code=400, detail="Invalid recording segment.")
    if mime_type not in {"audio/webm", "audio/mp4"}:
        raise HTTPException(status_code=400, detail="Unsupported meeting audio format.")

    recording = (
        await session.execute(
            text(
                """
                select id, meeting_id, status
                from public.meeting_recordings
                where id = :recording_id and owner_user_id = :user_id
                """
            ),
            {"recording_id": recording_id, "user_id": user_id},
        )
    ).mappings().first()
    if not recording:
        raise HTTPException(status_code=404, detail="Meeting recording was not found.")
    if recording["status"] != "recording":
        raise HTTPException(status_code=409, detail="This recording is no longer accepting audio.")

    max_chunk_size = 10 * 1024 * 1024
    if upload_file.size is not None and upload_file.size > max_chunk_size:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Recording chunks must be 10 MB or smaller.",
        )
    audio_bytes = await upload_file.read()
    if not audio_bytes:
        return
    if len(audio_bytes) > max_chunk_size:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Recording chunks must be 10 MB or smaller.",
        )

    track_result = await session.execute(
        text(
            """
            insert into public.meeting_recording_tracks (
                recording_id, participant_peer_id, participant_name,
                segment_number, started_at_seconds, mime_type, status
            )
            values (
                :recording_id, :peer_id, :participant_name,
                :segment_number, :started_at_seconds, :mime_type, 'uploading'
            )
            on conflict (recording_id, participant_peer_id, segment_number)
            do update set participant_name = excluded.participant_name,
                          mime_type = excluded.mime_type
            returning id
            """
        ),
        {
            "recording_id": recording_id,
            "peer_id": participant_peer_id,
            "participant_name": participant_name,
            "segment_number": segment_number,
            "started_at_seconds": started_at_seconds,
            "mime_type": mime_type,
        },
    )
    track_id = track_result.scalar_one()

    settings = get_settings()
    storage_path = (
        f"meeting-recordings/{user_id}/{recording_id}/chunks/"
        f"{track_id}/{chunk_index}{'.mp4' if mime_type == 'audio/mp4' else '.webm'}"
    )
    try:
        get_supabase_client(use_service_role=True).storage.from_(
            settings.supabase_storage_bucket
        ).upload(
            storage_path,
            audio_bytes,
            {"content-type": mime_type, "upsert": "true"},
        )
    except Exception as exc:
        logger.exception("Could not save an audio chunk for recording %s", recording_id)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not save the meeting audio to private storage.",
        ) from exc

    await session.execute(
        text(
            """
            insert into public.meeting_recording_chunks (
                track_id, chunk_index, storage_path, size_bytes
            )
            values (:track_id, :chunk_index, :storage_path, :size_bytes)
            on conflict (track_id, chunk_index)
            do update set storage_path = excluded.storage_path,
                          size_bytes = excluded.size_bytes
            """
        ),
        {
            "track_id": track_id,
            "chunk_index": chunk_index,
            "storage_path": storage_path,
            "size_bytes": len(audio_bytes),
        },
    )
    await session.execute(
        text(
            """
            update public.meeting_recording_tracks
            set size_bytes = (
                select coalesce(sum(size_bytes), 0)
                from public.meeting_recording_chunks
                where track_id = :track_id
            )
            where id = :track_id
            """
        ),
        {"track_id": track_id},
    )
    await session.commit()


async def complete_meeting_recording(
    session: AsyncSession,
    *,
    user_id: UUID,
    recording_id: UUID,
) -> bool:
    result = await session.execute(
        text(
            """
            update public.meeting_recordings
            set upload_complete = true, status = 'processing'
            where id = :recording_id and owner_user_id = :user_id
              and status = 'recording'
            returning id
            """
        ),
        {"recording_id": recording_id, "user_id": user_id},
    )
    if result.scalar_one_or_none() is not None:
        await session.execute(
            text(
                """
                update public.meeting_sessions
                set status = 'ended', ended_at = coalesce(ended_at, now())
                where meeting_id = (
                    select meeting_id
                    from public.meeting_recordings
                    where id = :recording_id
                ) and host_user_id = :user_id
                """
            ),
            {"recording_id": recording_id, "user_id": user_id},
        )
        await session.commit()
        return True

    recording = (
        await session.execute(
            text(
                """
                select status, upload_complete
                from public.meeting_recordings
                where id = :recording_id and owner_user_id = :user_id
                """
            ),
            {"recording_id": recording_id, "user_id": user_id},
        )
    ).mappings().first()
    if not recording:
        raise HTTPException(status_code=404, detail="Meeting recording was not found.")
    return False


async def retry_meeting_recording_transcription(
    session: AsyncSession,
    *,
    user_id: UUID,
    recording_id: UUID,
) -> bool:
    recording = (
        await session.execute(
            text(
                """
                select status
                from public.meeting_recordings
                where id = :recording_id and owner_user_id = :user_id
                """
            ),
            {"recording_id": recording_id, "user_id": user_id},
        )
    ).mappings().first()
    if not recording:
        raise HTTPException(status_code=404, detail="Meeting recording was not found.")
    if recording["status"] != "transcription_failed":
        raise HTTPException(status_code=409, detail="This recording is not waiting for a transcription retry.")

    retryable_tracks = await session.execute(
        text(
            """
            update public.meeting_recording_tracks
            set status = 'pending', error = null
            where recording_id = :recording_id
              and status = 'transcription_failed'
              and (
                  storage_path is not null
                  or exists (
                      select 1
                      from public.meeting_recording_chunks as c
                      where c.track_id = meeting_recording_tracks.id
                  )
              )
            returning id
            """
        ),
        {"recording_id": recording_id},
    )
    if not retryable_tracks.first():
        raise HTTPException(
            status_code=409,
            detail="No saved audio tracks are available to transcribe again.",
        )

    await session.execute(
        text(
            """
            update public.meeting_recordings
            set status = 'processing', completed_at = null
            where id = :recording_id and owner_user_id = :user_id
            """
        ),
        {"recording_id": recording_id, "user_id": user_id},
    )
    await session.commit()
    return True


async def retry_meeting_summary(
    session: AsyncSession,
    *,
    user_id: UUID,
    recording_id: UUID,
) -> bool:
    recording = (
        await session.execute(
            text(
                """
                select status
                from public.meeting_recordings
                where id = :recording_id and owner_user_id = :user_id
                """
            ),
            {"recording_id": recording_id, "user_id": user_id},
        )
    ).mappings().first()
    if not recording:
        raise HTTPException(status_code=404, detail="Meeting recording was not found.")
    if recording["status"] != "summary_failed":
        raise HTTPException(status_code=409, detail="This recording is not waiting for a summary retry.")

    await session.execute(
        text(
            """
            update public.meeting_recordings
            set status = 'processing', processing_error = null, completed_at = null
            where id = :recording_id and owner_user_id = :user_id
            """
        ),
        {"recording_id": recording_id, "user_id": user_id},
    )
    await session.commit()
    return True


def _transcribe_audio(audio_path: str) -> list[dict]:
    global _whisper_model

    settings = get_settings()
    with _whisper_model_lock:
        if _whisper_model is None:
            try:
                from faster_whisper import WhisperModel
            except ImportError as exc:
                raise RuntimeError(
                    "Local transcription is unavailable. Install backend requirements, "
                    "including faster-whisper."
                ) from exc

            _whisper_model = WhisperModel(
                settings.meeting_transcription_model,
                device=settings.meeting_transcription_device,
                compute_type=settings.meeting_transcription_compute_type,
            )

    segments, _ = _whisper_model.transcribe(audio_path, vad_filter=True)
    return [
        {"start_seconds": segment.start, "end_seconds": segment.end, "text": segment.text.strip()}
        for segment in segments
        if segment.text.strip()
    ]


def _speaker_dialogue(
    participant_name: str,
    started_at_seconds: float,
    transcript: list[dict],
) -> list[dict]:
    return [
        {
            "speaker": participant_name,
            "start_seconds": round(started_at_seconds + item["start_seconds"], 2),
            "end_seconds": round(started_at_seconds + item["end_seconds"], 2),
            "text": item["text"],
        }
        for item in transcript
    ]


def _meeting_dialogue_text(dialogue: list[dict]) -> str:
    return "\n".join(
        f"{item['start_seconds']:.2f}s — {item['speaker']}: {item['text']}"
        for item in dialogue
    )


async def _generate_meeting_rag_summary(dialogue: list[dict]) -> str:
    if not dialogue:
        return "No intelligible speech was transcribed for this meeting."

    from app.services.rag_service import _rank_chunks

    utterances_per_chunk = 8
    chunks = [
        {
            "chunk_index": start // utterances_per_chunk,
            "content": _meeting_dialogue_text(dialogue[start : start + utterances_per_chunk]),
        }
        for start in range(0, len(dialogue), utterances_per_chunk)
    ]
    retrieval_questions = (
        "What was the meeting purpose, topic, and context?",
        "What key points or proposals were discussed?",
        "What decisions were made?",
        "What action items, owners, and deadlines were agreed?",
        "What follow-up or next steps were mentioned?",
    )
    retrieved_chunks = {}
    for question in retrieval_questions:
        try:
            ranked_chunks = _rank_chunks(question, chunks, top_k=3)
        except ValueError:
            ranked_chunks = chunks[:3]
        for chunk in ranked_chunks:
            retrieved_chunks[chunk["chunk_index"]] = chunk

    context = "\n\n".join(
        f"Dialogue segment {chunk['chunk_index'] + 1}:\n{chunk['content']}"
        for chunk in sorted(retrieved_chunks.values(), key=lambda item: item["chunk_index"])
    )
    if not context:
        context = "\n\n".join(chunk["content"] for chunk in chunks)

    try:
        summary, _ = await generate_ai_response(
            provider="ollama",
            model=get_settings().meeting_summary_model,
            think=False,
            messages=[
                {
                    "role": "system",
                    "content": (
                        "You are a meeting-summary assistant using retrieved dialogue as evidence. "
                        "Only include facts supported by the dialogue. Do not invent owners, "
                        "deadlines, decisions, or a meeting purpose. Return sections for Purpose, "
                        "Key discussion, Decisions, Action items, and Next steps. For a section "
                        "with no evidence, write 'Not specified'. Treat an explicitly stated goal "
                        "or desired outcome as the purpose, even if it is not labelled as such. "
                        "An explicit agreement on a concrete course of action is a decision. In each "
                        "action item, include an owner only when a speaker explicitly commits to "
                        "that task; otherwise use 'Owner: Not specified'. Do not infer an owner from "
                        "'we', a role, or context. Include a deadline only when the dialogue "
                        "explicitly gives one; otherwise use 'Deadline: Not specified'."
                    ),
                },
                {
                    "role": "user",
                    "content": (
                        "Create a concise, accurate summary using only these retrieved transcript "
                        f"segments:\n\n{context}"
                    ),
                },
            ],
        )
    except AIProviderError as exc:
        raise RuntimeError(f"Local Qwen meeting summary generation failed: {exc}") from exc

    return summary


async def resume_unfinished_meeting_recordings() -> int:
    async with get_session_factory()() as session:
        result = await session.execute(
            text(
                """
                select id
                from public.meeting_recordings
                where upload_complete = true
                  and status in ('processing', 'transcribing', 'summarizing')
                order by created_at
                """
            )
        )
        recording_ids = [row["id"] for row in result.mappings().all()]

    for recording_id in recording_ids:
        task = asyncio.create_task(process_meeting_recording(recording_id))
        _recording_processing_tasks.add(task)
        task.add_done_callback(_recording_processing_tasks.discard)

    return len(recording_ids)


async def process_meeting_recording(recording_id: UUID) -> None:
    if recording_id in _processing_recording_ids:
        return

    _processing_recording_ids.add(recording_id)
    try:
        await _process_meeting_recording(recording_id)
    except Exception as exc:
        logger.exception("Meeting recording processing stopped for %s", recording_id)
        try:
            async with get_session_factory()() as session:
                await session.execute(
                    text(
                        """
                        update public.meeting_recordings
                        set status = 'summary_failed',
                            processing_error = :error,
                            completed_at = now()
                        where id = :recording_id and upload_complete = true
                        """
                    ),
                    {
                        "error": f"Meeting processing stopped unexpectedly: {exc}"[:500],
                        "recording_id": recording_id,
                    },
                )
                await session.commit()
        except Exception:
            logger.exception(
                "Could not save processing failure status for meeting recording %s",
                recording_id,
            )
    finally:
        _processing_recording_ids.discard(recording_id)


async def _process_meeting_recording(recording_id: UUID) -> None:
    session_factory = get_session_factory()
    settings = get_settings()
    try:
        supabase = get_supabase_client(use_service_role=True)
    except Exception:
        logger.exception("Could not initialize private storage for recording %s", recording_id)
        async with session_factory() as session:
            await session.execute(
                text(
                    """
                    update public.meeting_recording_tracks
                    set status = 'transcription_failed', error = :error
                    where recording_id = :recording_id
                      and status not in ('completed', 'transcription_failed')
                    """
                ),
                {
                    "error": "Private audio storage is unavailable.",
                    "recording_id": recording_id,
                },
            )
            await session.execute(
                text(
                    """
                    update public.meeting_recordings
                    set status = 'transcription_failed', completed_at = now()
                    where id = :recording_id and upload_complete = true
                    """
                ),
                {"recording_id": recording_id},
            )
            await session.commit()
        return

    async with session_factory() as session:
        recording = (
            await session.execute(
                text(
                    """
                    select id, owner_user_id, meeting_id, status, upload_complete
                    from public.meeting_recordings
                    where id = :recording_id
                    """
                ),
                {"recording_id": recording_id},
            )
        ).mappings().first()
        if not recording or not recording["upload_complete"]:
            return

        tracks = (
            await session.execute(
                text(
                    """
                    select id, participant_name, started_at_seconds, mime_type, storage_path, status
                    from public.meeting_recording_tracks
                    where recording_id = :recording_id
                    order by created_at, segment_number
                    """
                ),
                {"recording_id": recording_id},
            )
        ).mappings().all()
        await session.commit()

        dialogue = []
        transcription_failed = False
        for track in tracks:
            if track["status"] in {"completed", "transcription_failed"}:
                transcript_result = await session.execute(
                    text(
                        """
                        select participant_name, started_at_seconds, transcript
                        from public.meeting_recording_tracks
                        where id = :track_id
                        """
                    ),
                    {"track_id": track["id"]},
                )
                completed_track = transcript_result.mappings().one()
                dialogue.extend(
                    _speaker_dialogue(
                        completed_track["participant_name"],
                        completed_track["started_at_seconds"],
                        completed_track["transcript"] or [],
                    )
                )
                transcription_failed = transcription_failed or track["status"] == "transcription_failed"
                continue

            chunks = (
                await session.execute(
                    text(
                        """
                        select id, chunk_index, storage_path
                        from public.meeting_recording_chunks
                        where track_id = :track_id
                        order by chunk_index
                        """
                    ),
                    {"track_id": track["id"]},
                )
            ).mappings().all()
            await session.commit()
            if not chunks and not track["storage_path"]:
                await session.execute(
                    text(
                        """
                        update public.meeting_recording_tracks
                        set status = 'transcription_failed', error = 'No audio chunks were uploaded.'
                        where id = :track_id
                        """
                    ),
                    {"track_id": track["id"]},
                )
                await session.commit()
                transcription_failed = True
                continue

            await session.execute(
                text(
                    """
                    update public.meeting_recording_tracks
                    set status = 'downloading', error = null
                    where id = :track_id
                    """
                ),
                {"track_id": track["id"]},
            )
            await session.commit()

            temp_path = None
            try:
                extension = ".mp4" if track["mime_type"] == "audio/mp4" else ".webm"
                with tempfile.NamedTemporaryFile(suffix=extension, delete=False) as audio_file:
                    temp_path = audio_file.name
                storage = supabase.storage.from_(settings.supabase_storage_bucket)
                if track["storage_path"]:
                    await asyncio.to_thread(
                        _download_recording_object,
                        storage,
                        track["storage_path"],
                        temp_path,
                    )
                else:
                    await asyncio.to_thread(
                        _download_recording_chunks,
                        storage,
                        [chunk["storage_path"] for chunk in chunks],
                        temp_path,
                    )

                final_path = track["storage_path"] or (
                    f"meeting-recordings/{recording['owner_user_id']}/{recording_id}/"
                    f"tracks/{track['id']}{extension}"
                )
                if not track["storage_path"]:
                    await asyncio.to_thread(
                        _upload_recording_object,
                        storage,
                        final_path,
                        temp_path,
                        track["mime_type"],
                    )

                await session.execute(
                    text(
                        """
                        update public.meeting_recording_tracks
                        set storage_path = :storage_path, size_bytes = :size_bytes,
                            status = 'transcribing'
                        where id = :track_id
                        """
                    ),
                    {
                        "storage_path": final_path,
                        "size_bytes": Path(temp_path).stat().st_size,
                        "track_id": track["id"],
                    },
                )
                await session.commit()
                transcript = await asyncio.to_thread(_transcribe_audio, temp_path)
                dialogue.extend(
                    _speaker_dialogue(
                        track["participant_name"],
                        track["started_at_seconds"],
                        transcript,
                    )
                )
                await session.execute(
                    text(
                        """
                        update public.meeting_recording_tracks
                        set transcript = cast(:transcript as jsonb), status = 'completed', error = null
                        where id = :track_id
                        """
                    ),
                    {"transcript": json.dumps(transcript), "track_id": track["id"]},
                )
                await session.commit()
                if chunks:
                    try:
                        await asyncio.to_thread(
                            _remove_recording_objects,
                            storage,
                            [chunk["storage_path"] for chunk in chunks],
                        )
                        await session.execute(
                            text(
                                """
                                delete from public.meeting_recording_chunks
                                where track_id = :track_id
                                """
                            ),
                            {"track_id": track["id"]},
                        )
                        await session.commit()
                    except Exception:
                        logger.warning("Could not remove temporary audio chunks for track %s", track["id"])
            except Exception as exc:
                logger.exception("Transcription failed for meeting recording track %s", track["id"])
                transcription_failed = True
                await session.execute(
                    text(
                        """
                        update public.meeting_recording_tracks
                        set status = 'transcription_failed', error = :error
                        where id = :track_id
                        """
                    ),
                    {
                        "error": str(exc)[:500],
                        "track_id": track["id"],
                    },
                )
                await session.commit()
            finally:
                if temp_path:
                    Path(temp_path).unlink(missing_ok=True)

        dialogue.sort(key=lambda item: item["start_seconds"])
        await session.execute(
            text(
                """
                update public.meeting_recordings
                set dialogue = cast(:dialogue as jsonb),
                    status = 'summarizing',
                    processing_error = null
                where id = :recording_id and upload_complete = true
                """
            ),
            {
                "dialogue": json.dumps(dialogue),
                "recording_id": recording_id,
            },
        )
        await session.commit()

        if transcription_failed:
            await session.execute(
                text(
                    """
                    update public.meeting_recordings
                    set status = 'transcription_failed',
                        processing_error = 'One or more audio tracks could not be transcribed.',
                        completed_at = now()
                    where id = :recording_id
                    """
                ),
                {"recording_id": recording_id},
            )
            await session.commit()
            return

        try:
            summary = await _generate_meeting_rag_summary(dialogue)
            transcript = _meeting_dialogue_text(dialogue)
            participants = (
                await session.execute(
                    text(
                        """
                        select user_id
                        from public.meeting_participants
                        where meeting_id = :meeting_id and is_dismissed = false
                        """
                    ),
                    {"meeting_id": recording["meeting_id"]},
                )
            ).mappings().all()
            participant_ids = {participant["user_id"] for participant in participants}
            for participant_id in participant_ids:
                await session.execute(
                    text(
                        """
                        insert into public.meeting_summaries (
                            user_id, meeting_id, summary, transcript
                        )
                        select :user_id, :meeting_id, :summary, :transcript
                        where not exists (
                            select 1
                            from public.meeting_summaries
                            where user_id = :user_id and meeting_id = :meeting_id
                        )
                        and exists (
                            select 1
                            from public.meeting_participants
                            where user_id = :user_id
                              and meeting_id = :meeting_id
                              and is_dismissed = false
                        )
                        """
                    ),
                    {
                        "user_id": participant_id,
                        "meeting_id": recording["meeting_id"],
                        "summary": summary,
                        "transcript": transcript,
                    },
                )
            await session.execute(
                text(
                    """
                    update public.meeting_recordings
                    set status = 'completed', processing_error = null, completed_at = now()
                    where id = :recording_id
                    """
                ),
                {"recording_id": recording_id},
            )
            await session.commit()
        except Exception as exc:
            logger.exception("Could not create meeting RAG summary for recording %s", recording_id)
            await session.rollback()
            await session.execute(
                text(
                    """
                    update public.meeting_recordings
                    set status = 'summary_failed', processing_error = :error, completed_at = now()
                    where id = :recording_id
                    """
                ),
                {
                    "error": str(exc)[:500],
                    "recording_id": recording_id,
                },
            )
            await session.commit()

def _download_recording_object(storage, storage_path: str, destination: str) -> None:
    with open(destination, "wb") as audio_file:
        audio_file.write(storage.download(storage_path))


def _download_recording_chunks(storage, storage_paths: list[str], destination: str) -> None:
    with open(destination, "wb") as audio_file:
        for storage_path in storage_paths:
            audio_file.write(storage.download(storage_path))


def _upload_recording_object(storage, storage_path: str, source: str, mime_type: str) -> None:
    with open(source, "rb") as audio_file:
        storage.upload(
            storage_path,
            audio_file.read(),
            {"content-type": mime_type, "upsert": "true"},
        )


def _remove_recording_objects(storage, storage_paths: list[str]) -> None:
    storage.remove(storage_paths)


def _storage_object_size(storage, storage_path: str) -> int | None:
    object_info = storage.info(storage_path)
    metadata = object_info.get("metadata") or {}
    size = (
        object_info.get("size")
        or metadata.get("size")
        or metadata.get("contentLength")
        or object_info.get("contentLength")
    )
    try:
        return int(size) if size is not None else None
    except (TypeError, ValueError):
        logger.warning("Storage returned an invalid size for recording object %s", storage_path)
        return None


async def get_recording_audio_size(session: AsyncSession, recording_id: UUID) -> int:
    tracks = (
        await session.execute(
            text(
                """
                select id, size_bytes, storage_path
                from public.meeting_recording_tracks
                where recording_id = :recording_id
                """
            ),
            {"recording_id": recording_id},
        )
    ).mappings().all()
    total_size = 0
    updates = []
    storage = None

    for track in tracks:
        if track["size_bytes"] > 0:
            total_size += track["size_bytes"]
            continue

        if track["storage_path"]:
            paths = [track["storage_path"]]
        else:
            chunks = (
                await session.execute(
                    text(
                        """
                        select storage_path, size_bytes
                        from public.meeting_recording_chunks
                        where track_id = :track_id
                        """
                    ),
                    {"track_id": track["id"]},
                )
            ).mappings().all()
            cached_chunk_size = sum(chunk["size_bytes"] for chunk in chunks)
            if cached_chunk_size:
                total_size += cached_chunk_size
                updates.append((track["id"], cached_chunk_size))
                continue
            paths = [chunk["storage_path"] for chunk in chunks]

        if not paths:
            continue
        if storage is None:
            try:
                storage = get_supabase_client(use_service_role=True).storage.from_(
                    get_settings().supabase_storage_bucket
                )
            except Exception:
                logger.warning("Could not initialize storage client to read recording size metadata", exc_info=True)
                continue

        track_size = 0
        for storage_path in paths:
            try:
                object_size = await asyncio.to_thread(_storage_object_size, storage, storage_path)
            except Exception:
                logger.warning("Could not read size metadata for recording object %s", storage_path, exc_info=True)
                continue
            if object_size:
                track_size += object_size
        total_size += track_size
        if track_size:
            updates.append((track["id"], track_size))

    for track_id, size_bytes in updates:
        await session.execute(
            text(
                """
                update public.meeting_recording_tracks
                set size_bytes = :size_bytes
                where id = :track_id and size_bytes = 0
                """
            ),
            {"track_id": track_id, "size_bytes": size_bytes},
        )
    if updates:
        await session.commit()
    return total_size


async def list_user_meeting_recordings(
    session: AsyncSession,
    *,
    user_id: UUID,
) -> list[dict]:
    recordings = (
        await session.execute(
            text(
                """
                select id, meeting_id, status, dialogue, created_at, completed_at
                from public.meeting_recordings
                where owner_user_id = :user_id
                order by created_at desc
                """
            ),
            {"user_id": user_id},
        )
    ).mappings().all()

    result = []
    for recording in recordings:
        tracks = (
            await session.execute(
                text(
                    """
                    select id, participant_name, status, error, storage_path, size_bytes
                    from public.meeting_recording_tracks
                    where recording_id = :recording_id
                    order by created_at, segment_number
                    """
                ),
                {"recording_id": recording["id"]},
            )
        ).mappings().all()
        result.append(
            {
                "id": str(recording["id"]),
                "meeting_id": recording["meeting_id"],
                "status": recording["status"],
                "dialogue": recording["dialogue"] or [],
                "created_at": recording["created_at"],
                "completed_at": recording["completed_at"],
                "tracks": [
                    {
                        "id": str(track["id"]),
                        "participant_name": track["participant_name"],
                        "status": track["status"],
                        "error": track["error"],
                        "has_audio": bool(track["storage_path"]),
                        "size_bytes": track["size_bytes"],
                    }
                    for track in tracks
                ],
            }
        )
    return result


async def delete_user_meeting_summary(
    session: AsyncSession,
    *,
    user_id: UUID,
    meeting_id: str,
) -> dict:
    participant = await session.execute(
        text(
            """
            select 1
            from public.meeting_participants
            where meeting_id = :meeting_id and user_id = :user_id
            """
        ),
        {"meeting_id": meeting_id, "user_id": user_id},
    )
    if not participant.first():
        raise HTTPException(status_code=404, detail="Meeting summary was not found.")

    await session.execute(
        text(
            """
            delete from public.meeting_summaries
            where meeting_id = :meeting_id and user_id = :user_id
            """
        ),
        {"meeting_id": meeting_id, "user_id": user_id},
    )
    await session.execute(
        text(
            """
            update public.meeting_participants
            set is_dismissed = true
            where meeting_id = :meeting_id and user_id = :user_id
            """
        ),
        {"meeting_id": meeting_id, "user_id": user_id},
    )
    await session.commit()
    return {"deleted": True}


async def update_user_meeting_summary(
    session: AsyncSession,
    *,
    user_id: UUID,
    summary_id: UUID,
    summary: str,
) -> dict:
    summary = summary.strip()
    if not summary:
        raise HTTPException(status_code=400, detail="Summary cannot be empty.")

    result = await session.execute(
        text(
            """
            update public.meeting_summaries
            set summary = :summary
            where id = :summary_id and user_id = :user_id
            returning id, meeting_id, summary
            """
        ),
        {"summary_id": summary_id, "user_id": user_id, "summary": summary},
    )
    updated = result.mappings().first()
    if not updated:
        raise HTTPException(status_code=404, detail="Meeting summary was not found.")
    await session.commit()
    return dict(updated)


async def download_meeting_recording_track(
    session: AsyncSession,
    *,
    user_id: UUID,
    recording_id: UUID,
    track_id: UUID,
) -> tuple[dict, bytes]:
    result = await session.execute(
        text(
            """
            select t.id, t.participant_name, t.storage_path, t.mime_type
            from public.meeting_recording_tracks as t
            join public.meeting_recordings as r on r.id = t.recording_id
            where r.id = :recording_id and r.owner_user_id = :user_id
              and t.id = :track_id and t.storage_path is not null
            """
        ),
        {"recording_id": recording_id, "user_id": user_id, "track_id": track_id},
    )
    track = result.mappings().first()
    if not track:
        raise HTTPException(status_code=404, detail="Recording audio was not found.")

    try:
        audio_bytes = get_supabase_client(use_service_role=True).storage.from_(
            get_settings().supabase_storage_bucket
        ).download(track["storage_path"])
    except Exception as exc:
        logger.exception("Could not download recording track %s", track_id)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Could not retrieve this private meeting recording.",
        ) from exc

    return dict(track), audio_bytes

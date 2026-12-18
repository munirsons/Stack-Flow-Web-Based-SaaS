from uuid import UUID
from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user_id
from app.core.database import get_db_session
from app.schemas.ai import MeetingSummaryRequest, MeetingSummaryResponse, MeetingSummaryUpdate
from app.services.meeting_service import generate_meeting_summary
from app.services.meeting_recording_service import (
    complete_meeting_recording,
    create_meeting_recording,
    delete_user_meeting_summary,
    download_meeting_recording_track,
    get_recording_audio_size,
    list_user_meeting_recordings,
    process_meeting_recording,
    register_meeting_participant,
    retry_meeting_summary,
    retry_meeting_recording_transcription,
    save_recording_chunk,
    update_user_meeting_summary,
)

router = APIRouter(prefix="/meetings", tags=["Meetings"])


@router.post("/recordings", status_code=status.HTTP_201_CREATED)
async def start_meeting_recording(
    meeting_id: str = Form(...),
    host_name: str = Form(...),
    user_id: UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db_session),
):
    return await create_meeting_recording(
        session,
        user_id=user_id,
        meeting_id=meeting_id,
        host_name=host_name,
    )


@router.post("/{meeting_id}/participants", status_code=status.HTTP_204_NO_CONTENT)
async def join_meeting_record(
    meeting_id: str,
    display_name: str = Form(...),
    user_id: UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db_session),
):
    await register_meeting_participant(
        session,
        user_id=user_id,
        meeting_id=meeting_id,
        display_name=display_name,
    )
    return None


@router.post("/recordings/{recording_id}/tracks/{peer_id}/{segment_number}/chunks")
async def upload_meeting_recording_chunk(
    recording_id: UUID,
    peer_id: str,
    segment_number: int,
    participant_name: str = Form(...),
    started_at_seconds: float = Form(...),
    chunk_index: int = Form(...),
    mime_type: str = Form(...),
    file: UploadFile = File(...),
    user_id: UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db_session),
):
    await save_recording_chunk(
        session,
        user_id=user_id,
        recording_id=recording_id,
        participant_peer_id=peer_id,
        participant_name=participant_name,
        segment_number=segment_number,
        started_at_seconds=started_at_seconds,
        chunk_index=chunk_index,
        mime_type=mime_type,
        upload_file=file,
    )
    return {"status": "saved"}


@router.post("/recordings/{recording_id}/complete", status_code=status.HTTP_202_ACCEPTED)
async def finish_meeting_recording(
    recording_id: UUID,
    background_tasks: BackgroundTasks,
    user_id: UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db_session),
):
    should_process = await complete_meeting_recording(
        session,
        user_id=user_id,
        recording_id=recording_id,
    )
    if should_process:
        background_tasks.add_task(process_meeting_recording, recording_id)
    return {"status": "processing" if should_process else "already_processing"}


@router.post("/recordings/{recording_id}/retry-transcription", status_code=status.HTTP_202_ACCEPTED)
async def retry_meeting_recording(
    recording_id: UUID,
    background_tasks: BackgroundTasks,
    user_id: UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db_session),
):
    await retry_meeting_recording_transcription(
        session,
        user_id=user_id,
        recording_id=recording_id,
    )
    background_tasks.add_task(process_meeting_recording, recording_id)
    return {"status": "processing"}


@router.post("/recordings/{recording_id}/retry-summary", status_code=status.HTTP_202_ACCEPTED)
async def retry_meeting_recording_summary(
    recording_id: UUID,
    background_tasks: BackgroundTasks,
    user_id: UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db_session),
):
    await retry_meeting_summary(
        session,
        user_id=user_id,
        recording_id=recording_id,
    )
    background_tasks.add_task(process_meeting_recording, recording_id)
    return {"status": "processing"}


@router.get("/recordings")
async def get_meeting_recordings(
    user_id: UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db_session),
):
    return await list_user_meeting_recordings(session, user_id=user_id)


@router.get("/recordings/{recording_id}/tracks/{track_id}/audio")
async def get_meeting_recording_audio(
    recording_id: UUID,
    track_id: UUID,
    user_id: UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db_session),
):
    track, audio_bytes = await download_meeting_recording_track(
        session,
        user_id=user_id,
        recording_id=recording_id,
        track_id=track_id,
    )
    extension = "mp4" if track["mime_type"] == "audio/mp4" else "webm"
    filename = quote(f"{track['participant_name']}-meeting-audio.{extension}", safe="")
    return StreamingResponse(
        iter([audio_bytes]),
        media_type=track["mime_type"],
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{filename}"},
    )


@router.get("/summaries")
async def list_meeting_summaries(
    user_id: UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db_session),
):
    result = await session.execute(
        text(
            """
            select s.id, m.meeting_id, s.summary, s.transcript,
                   coalesce(s.created_at, m.started_at) as created_at,
                   m.host_name, m.host_user_id = :user_id as is_host,
                   m.started_at, m.ended_at, r.id as recording_id,
                   r.status as recording_status, r.processing_error,
                   coalesce((
                       select sum(t.size_bytes)
                       from public.meeting_recording_tracks as t
                       where t.recording_id = r.id
                   ), 0) as recording_size_bytes
            from public.meeting_participants as p
            join public.meeting_sessions as m on m.meeting_id = p.meeting_id
            left join public.meeting_summaries as s
              on s.meeting_id = m.meeting_id and s.user_id = p.user_id
            left join public.meeting_recordings as r
              on r.meeting_id = m.meeting_id and r.owner_user_id = m.host_user_id
            where p.user_id = :user_id and p.is_dismissed = false
            order by m.started_at desc
            """
        ),
        {"user_id": user_id},
    )
    summaries = [dict(item) for item in result.mappings().all()]
    for item in summaries:
        if item["recording_id"] and not item["recording_size_bytes"]:
            item["recording_size_bytes"] = await get_recording_audio_size(
                session,
                item["recording_id"],
            )
    return summaries


@router.delete("/summaries/{meeting_id}")
async def delete_meeting_summary(
    meeting_id: str,
    user_id: UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db_session),
):
    return await delete_user_meeting_summary(
        session,
        user_id=user_id,
        meeting_id=meeting_id,
    )


@router.patch("/summaries/{summary_id}")
async def edit_meeting_summary(
    summary_id: UUID,
    request: MeetingSummaryUpdate,
    user_id: UUID = Depends(get_current_user_id),
    session: AsyncSession = Depends(get_db_session),
):
    return await update_user_meeting_summary(
        session,
        user_id=user_id,
        summary_id=summary_id,
        summary=request.summary,
    )


@router.post("/summarize", response_model=MeetingSummaryResponse)
async def summarize_meeting(
    request: MeetingSummaryRequest,
    user_id: UUID = Depends(get_current_user_id),
):
    """Generate a summary from a meeting transcript."""
    summary, selected_model = await generate_meeting_summary(
        transcript=request.transcript,
        provider=request.provider,
        model=request.model,
        openai_api_key=request.openai_api_key,
        gemini_api_key=request.gemini_api_key,
        deepseek_api_key=request.deepseek_api_key,
    )
    return MeetingSummaryResponse(
        summary=summary,
        provider=request.provider,
        model=selected_model,
    )

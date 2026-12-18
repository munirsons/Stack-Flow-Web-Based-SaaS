import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import AsyncMock, Mock, patch

from fastapi import HTTPException
from faster_whisper.audio import decode_audio
from app.services.meeting_recording_service import (
    _storage_object_size,
    delete_user_meeting_summary,
    _generate_meeting_rag_summary,
    _speaker_dialogue,
    get_recording_audio_size,
)


class MeetingRecordingTests(unittest.IsolatedAsyncioTestCase):
    def test_storage_object_size_reads_supabase_metadata(self):
        storage = Mock()
        storage.info.return_value = {"metadata": {"size": "1234"}}

        self.assertEqual(_storage_object_size(storage, "recordings/audio.webm"), 1234)
        storage.info.assert_called_once_with("recordings/audio.webm")

    def test_storage_object_size_reports_unavailable_size(self):
        storage = Mock()
        storage.info.return_value = {"metadata": {}}

        self.assertIsNone(_storage_object_size(storage, "recordings/audio.webm"))

    @patch("app.services.meeting_recording_service.get_settings")
    @patch("app.services.meeting_recording_service.get_supabase_client")
    async def test_recording_size_backfills_existing_audio_metadata(
        self,
        get_supabase_client,
        get_settings,
    ):
        session = Mock()
        track_result = Mock()
        track_result.mappings.return_value.all.return_value = [
            {"id": "track-id", "size_bytes": 0, "storage_path": "recordings/audio.webm"}
        ]
        session.execute = AsyncMock(side_effect=[track_result, Mock()])
        session.commit = AsyncMock()
        get_settings.return_value.supabase_storage_bucket = "private-recordings"
        storage = get_supabase_client.return_value.storage.from_.return_value
        storage.info.return_value = {"metadata": {"size": "4321"}}

        size = await get_recording_audio_size(session, "recording-id")

        self.assertEqual(size, 4321)
        self.assertEqual(
            session.execute.await_args_list[1].args[1],
            {"track_id": "track-id", "size_bytes": 4321},
        )
        session.commit.assert_awaited_once()

    async def test_delete_summary_removes_only_the_requesting_users_meeting_rows(self):
        session = Mock()
        participant_result = Mock()
        participant_result.first.return_value = (1,)
        session.execute = AsyncMock(side_effect=[participant_result, Mock(), Mock()])
        session.commit = AsyncMock()

        result = await delete_user_meeting_summary(
            session,
            user_id="user-id",
            meeting_id="meeting-id",
        )

        self.assertEqual(result, {"deleted": True})
        self.assertEqual(session.execute.await_count, 3)
        self.assertEqual(
            session.execute.await_args_list[1].args[1],
            {"meeting_id": "meeting-id", "user_id": "user-id"},
        )
        self.assertEqual(
            session.execute.await_args_list[2].args[1],
            {"meeting_id": "meeting-id", "user_id": "user-id"},
        )
        self.assertIn("delete from public.meeting_summaries", str(session.execute.await_args_list[1].args[0]))
        self.assertIn("set is_dismissed = true", str(session.execute.await_args_list[2].args[0]))
        session.commit.assert_awaited_once()

    async def test_delete_summary_rejects_meetings_the_user_does_not_belong_to(self):
        session = Mock()
        participant_result = Mock()
        participant_result.first.return_value = None
        session.execute = AsyncMock(return_value=participant_result)

        with self.assertRaises(HTTPException) as raised:
            await delete_user_meeting_summary(
                session,
                user_id="other-user",
                meeting_id="meeting-id",
            )

        self.assertEqual(raised.exception.status_code, 404)
        session.execute.assert_awaited_once()

    def test_faster_whisper_decodes_audio_with_installed_pyav(self):
        with tempfile.TemporaryDirectory() as directory:
            audio_path = Path(directory) / "silence.wav"
            with wave.open(str(audio_path), "wb") as audio_file:
                audio_file.setnchannels(1)
                audio_file.setsampwidth(2)
                audio_file.setframerate(16000)
                audio_file.writeframes(b"\x00\x00" * 1600)

            decoded = decode_audio(str(audio_path))

        self.assertEqual(len(decoded), 1600)

    def test_speaker_dialogue_applies_meeting_offset_and_keeps_speaker_label(self):
        dialogue = _speaker_dialogue(
            "Guest",
            12.5,
            [{"start_seconds": 0.25, "end_seconds": 1.75, "text": "Hello."}],
        )

        self.assertEqual(
            dialogue,
            [
                {
                    "speaker": "Guest",
                    "start_seconds": 12.75,
                    "end_seconds": 14.25,
                    "text": "Hello.",
                }
            ],
        )

    @patch("app.services.meeting_recording_service.get_settings")
    @patch(
        "app.services.meeting_recording_service.generate_ai_response",
        new_callable=AsyncMock,
    )
    async def test_rag_summary_uses_configured_ollama_model_without_thinking(
        self,
        generate_ai_response,
        get_settings,
    ):
        get_settings.return_value.meeting_summary_model = "qwen3.5:9b"
        generate_ai_response.return_value = ("Meeting summary", "qwen3.5:9b")

        summary = await _generate_meeting_rag_summary(
            [
                {
                    "speaker": "Host",
                    "start_seconds": 2.0,
                    "end_seconds": 4.0,
                    "text": "We will ship the feature next week.",
                }
            ]
        )

        self.assertEqual(summary, "Meeting summary")
        request = generate_ai_response.await_args.kwargs
        self.assertEqual(request["provider"], "ollama")
        self.assertEqual(request["model"], "qwen3.5:9b")
        self.assertFalse(request["think"])
        self.assertIn("Host: We will ship the feature next week.", request["messages"][1]["content"])

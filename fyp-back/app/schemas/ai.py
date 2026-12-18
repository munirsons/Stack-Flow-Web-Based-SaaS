from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.messages import MessageResponse


class AIChatRequest(BaseModel):
    conversation_id: UUID
    message: str = Field(min_length=1)
    message_id: UUID | None = None
    provider: str = Field(default="ollama", pattern="^(openai|gemini|ollama|deepseek)$")
    model: str | None = Field(default=None, max_length=100)
    openai_api_key: str | None = Field(default=None, min_length=1, max_length=500)
    gemini_api_key: str | None = Field(default=None, min_length=1, max_length=500)
    deepseek_api_key: str | None = Field(default=None, min_length=1, max_length=500)


class AIChatResponse(BaseModel):
    conversation_id: UUID
    provider: str
    model: str
    user_message: MessageResponse
    assistant_message: MessageResponse


class MeetingSummaryRequest(BaseModel):
    transcript: str = Field(min_length=10)
    provider: str = Field(default="ollama", pattern="^(openai|gemini|ollama|deepseek)$")
    model: str | None = Field(default=None, max_length=100)
    openai_api_key: str | None = Field(default=None, min_length=1, max_length=500)
    gemini_api_key: str | None = Field(default=None, min_length=1, max_length=500)
    deepseek_api_key: str | None = Field(default=None, min_length=1, max_length=500)


class MeetingSummaryResponse(BaseModel):
    summary: str
    provider: str
    model: str


class MeetingSummaryUpdate(BaseModel):
    summary: str = Field(min_length=1, max_length=20000)

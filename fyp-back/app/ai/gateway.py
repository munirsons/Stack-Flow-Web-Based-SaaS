from app.core.config import get_settings


class AIProviderError(RuntimeError):
    pass


async def generate_gemini_response(
    *,
    messages: list[dict[str, str]],
    model: str | None = None,
    api_key: str | None = None,
) -> tuple[str, str]:
    settings = get_settings()
    selected_api_key = api_key or settings.gemini_api_key

    if not selected_api_key:
        raise AIProviderError("Provide your Gemini API key or configure DEVNEXUS_GEMINI_API_KEY.")

    try:
        from google import genai
        from google.genai import types
    except ImportError as exc:
        raise AIProviderError("Install Gemini dependency with: python -m pip install google-genai") from exc

    system_instruction = "\n\n".join(
        message["content"] for message in messages if message["role"] == "system"
    ) or None
    contents = [
        {
            "role": "model" if message["role"] == "assistant" else "user",
            "parts": [{"text": message["content"]}],
        }
        for message in messages
        if message["role"] != "system"
    ]
    selected_model = model or settings.gemini_model
    client = genai.Client(api_key=selected_api_key)

    try:
        response = await client.aio.models.generate_content(
            model=selected_model,
            contents=contents,
            config=types.GenerateContentConfig(system_instruction=system_instruction),
        )
    except Exception as exc:
        raise AIProviderError("Gemini request failed. Check the API key, model, and network connection.") from exc

    assistant_content = response.text
    if not assistant_content:
        raise AIProviderError("Gemini returned an empty response.")

    return assistant_content, selected_model


async def generate_openai_response(
    *,
    messages: list[dict[str, str]],
    model: str | None = None,
    api_key: str | None = None,
) -> tuple[str, str]:
    settings = get_settings()

    selected_api_key = api_key or settings.openai_api_key
    if not selected_api_key:
        raise AIProviderError("Provide your OpenAI API key or configure DEVNEXUS_OPENAI_API_KEY.")

    try:
        from openai import AsyncOpenAI
    except ImportError as exc:
        raise AIProviderError("Install OpenAI dependency with: python -m pip install openai") from exc

    selected_model = model or settings.openai_model
    client = AsyncOpenAI(api_key=selected_api_key)
    try:
        response = await client.chat.completions.create(
            model=selected_model,
            messages=messages,
        )
    except Exception as exc:
        raise AIProviderError("OpenAI request failed. Check the API key, model, and network connection.") from exc

    assistant_content = response.choices[0].message.content
    if not assistant_content:
        raise AIProviderError("AI provider returned an empty response.")

    return assistant_content, selected_model


async def generate_deepseek_response(
    *,
    messages: list[dict[str, str]],
    model: str | None = None,
    api_key: str | None = None,
) -> tuple[str, str]:
    settings = get_settings()
    selected_api_key = api_key or settings.deepseek_api_key
    if not selected_api_key:
        raise AIProviderError("Provide your DeepSeek API key or configure DEVNEXUS_DEEPSEEK_API_KEY.")

    try:
        from openai import AsyncOpenAI
    except ImportError as exc:
        raise AIProviderError("Install OpenAI dependency with: python -m pip install openai") from exc

    selected_model = model or settings.deepseek_model
    client = AsyncOpenAI(base_url=settings.deepseek_base_url, api_key=selected_api_key)
    try:
        response = await client.chat.completions.create(
            model=selected_model,
            messages=messages,
        )
    except Exception as exc:
        raise AIProviderError("DeepSeek request failed. Check the API key, model, and network connection.") from exc

    assistant_content = response.choices[0].message.content
    if not assistant_content:
        raise AIProviderError("DeepSeek returned an empty response.")

    return assistant_content, selected_model


async def generate_ollama_response(
    *,
    messages: list[dict[str, str]],
    model: str | None = None,
    think: bool | None = None,
) -> tuple[str, str]:
    settings = get_settings()

    try:
        from ollama import AsyncClient
    except ImportError as exc:
        raise AIProviderError("Install Ollama dependency with: python -m pip install ollama") from exc

    selected_model = model or settings.ollama_model
    headers = {}
    if settings.ollama_api_key:
        headers["Authorization"] = f"Bearer {settings.ollama_api_key}"

    client = AsyncClient(host=settings.ollama_host, headers=headers or None)
    try:
        response = await client.chat(
            model=selected_model,
            messages=messages,
            think=think,
        )
    except Exception as exc:
        raise AIProviderError(
            "Ollama request failed. Make sure Ollama is running and the model is available."
        ) from exc

    assistant_content = response.message.content
    if not assistant_content:
        raise AIProviderError("Ollama returned an empty response.")

    return assistant_content, selected_model


async def generate_ai_response(
    *,
    provider: str,
    messages: list[dict[str, str]],
    model: str | None = None,
    openai_api_key: str | None = None,
    gemini_api_key: str | None = None,
    deepseek_api_key: str | None = None,
    think: bool | None = None,
) -> tuple[str, str]:
    if provider == "gemini":
        return await generate_gemini_response(
            messages=messages,
            model=model,
            api_key=gemini_api_key,
        )

    if provider == "openai":
        return await generate_openai_response(messages=messages, model=model, api_key=openai_api_key)

    if provider == "deepseek":
        return await generate_deepseek_response(
            messages=messages,
            model=model,
            api_key=deepseek_api_key,
        )

    if provider == "ollama":
        return await generate_ollama_response(messages=messages, model=model, think=think)

    raise AIProviderError(f"Unsupported AI provider: {provider}")

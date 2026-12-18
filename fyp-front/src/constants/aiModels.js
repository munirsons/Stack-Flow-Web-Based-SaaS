export const aiModelOptions = {
  ollama: [
    { id: 'tinyllama:latest', label: 'tinyllama:latest' },
    { id: 'deepseek-r1:1.5b', label: 'deepseek-r1:1.5b' },
  ],
  openai: [
    { id: 'gpt-6-astra', label: 'GPT-6 Astra' },
    { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
    { id: 'gpt-6-luna', label: 'gpt-6-luna' },
  ],
  gemini: [
    { id: 'gemini-4-argon', label: 'Gemini 4 Argon' },
    { id: 'gemini-3.1-pro', label: 'Gemini 3.1 Pro' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
    { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
    { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite' },
  ],
  deepseek: [
    { id: 'deepseek-flash', label: 'deepseek-flash' },
    { id: 'deepseek-v4-pro', label: 'deepseek-v4-pro' },
  ],
}

export const defaultAiModels = {
  ollama: 'tinyllama:latest',
  openai: 'gpt-6-astra',
  gemini: 'gemini-4-argon',
  deepseek: 'deepseek-flash',
}

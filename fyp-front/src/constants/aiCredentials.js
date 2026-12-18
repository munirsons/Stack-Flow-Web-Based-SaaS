const STORAGE_KEY = 'devnexus_ai_credentials'

export function readAiCredentials() {
  const storedCredentials = sessionStorage.getItem(STORAGE_KEY)
  if (!storedCredentials) {
    return { openai: '', gemini: '', deepseek: '' }
  }

  try {
    const credentials = JSON.parse(storedCredentials)
    return {
      openai: credentials.openai || '',
      gemini: credentials.gemini || '',
      deepseek: credentials.deepseek || '',
    }
  } catch {
    sessionStorage.removeItem(STORAGE_KEY)
    return { openai: '', gemini: '', deepseek: '' }
  }
}

export function saveAiCredentials(credentials) {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(credentials))
}

export function clearAiCredentials() {
  sessionStorage.removeItem(STORAGE_KEY)
}

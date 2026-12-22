/** 한국어 TTS 콤보 콜아웃 (expo-speech) */

import * as Speech from 'expo-speech';

export function speakKo(text: string): void {
  const clean = text.trim();
  if (!clean) return;
  try {
    void Speech.stop();
    Speech.speak(clean, {
      language: 'ko-KR',
      rate: 1.18,
      pitch: 1.02,
    });
  } catch (err) {
    console.warn('[tts] speak failed', err);
  }
}

export function stopSpeaking(): void {
  try {
    void Speech.stop();
  } catch {
    // 웹/미지원 기기 무시
  }
}

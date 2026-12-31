/** TTS 콤보 콜아웃 (expo-speech) — 로케일에 따라 ko-KR / en-US 발화 */

import * as Speech from 'expo-speech';
import { getActiveLocale } from '../i18n';

/** 한국어 TTS (기존 호환 — 항상 ko-KR) */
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

/** 현재 활성 로케일의 TTS — 'en' 이면 en-US, 아니면 speakKo 와 동일 */
export function speakCallout(text: string): void {
  const clean = text.trim();
  if (!clean) return;
  if (getActiveLocale() !== 'en') {
    speakKo(clean);
    return;
  }
  try {
    void Speech.stop();
    Speech.speak(clean, {
      language: 'en-US',
      rate: 1.12,
      pitch: 1.0,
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

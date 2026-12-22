import { beforeEach, describe, expect, it, vi } from 'vitest';

const { speakMock, stopMock } = vi.hoisted(() => ({
  speakMock: vi.fn(),
  stopMock: vi.fn(),
}));

vi.mock('expo-speech', () => ({
  speak: speakMock,
  stop: stopMock,
}));

import { speakKo, stopSpeaking } from '../src/audio/tts';

describe('tts — 한국어 콤보 TTS 래퍼', () => {
  beforeEach(() => {
    speakMock.mockReset();
    stopMock.mockReset();
  });

  it('공백만 있는 문구는 읽지 않는다', () => {
    speakKo('   ');
    expect(stopMock).not.toHaveBeenCalled();
    expect(speakMock).not.toHaveBeenCalled();
  });

  it('ko-KR · 경쾌한 rate · 자연스러운 pitch 로 앞의 발화를 멈추고 읽는다', () => {
    speakKo('  원원투!  ');
    expect(stopMock).toHaveBeenCalledTimes(1);
    expect(speakMock).toHaveBeenCalledTimes(1);
    expect(speakMock).toHaveBeenCalledWith('원원투!', {
      language: 'ko-KR',
      rate: 1.18,
      pitch: 1.02,
    });
  });

  it('stopSpeaking 은 Speech.stop 을 호출한다', () => {
    stopSpeaking();
    expect(stopMock).toHaveBeenCalledTimes(1);
  });

  it('Speech 예외가 나도 밖으로 던지지 않는다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    stopMock.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    expect(() => speakKo('원투!')).not.toThrow();
    expect(() => stopSpeaking()).not.toThrow();
    warn.mockRestore();
  });
});

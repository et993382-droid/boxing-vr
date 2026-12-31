import { defineConfig } from 'vitest/config';

export default defineConfig({
  // 테스트 서버는 루프백 IP 로 고정합니다(일부 CI·샌드박스에 /etc/hosts 가 없음).
  server: { host: '127.0.0.1' },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    api: false,
    reporters: ['default'],
    testTimeout: 20000,
  },
});

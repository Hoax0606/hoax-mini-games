import { defineConfig } from 'vitest/config';

// 순수 로직만 테스트한다 — DOM 이 필요 없어서 node 환경으로 둔다.
// 게임 화면·네트워크는 브라우저에서 직접 켜서 확인한다 (이 프로젝트의 기존 방식).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});

/**
 * 방마다 플랫 아이콘 하나 (40×40). render.ts 가 방 위쪽 가운데에 놓는다.
 * 색은 cl-f1~f4 클래스로 빼 두었다. 그래서 테마(라이트 · 다크)를 따라간다.
 * 그림은 직접 그린 단순 도형이다. 다른 게임 그림이나 원작 그림을 가져온 것이 아니다.
 */
export const ROOM_ICON: readonly string[] = [
  // 주방: 냉장고
  '<rect class="cl-f2" x="9" y="4" width="22" height="32" rx="4"/>'
    + '<rect class="cl-f4" x="11" y="6" width="18" height="11" rx="2"/>'
    + '<rect class="cl-f4" x="11" y="19" width="18" height="15" rx="2"/>'
    + '<rect class="cl-f1" x="25" y="9" width="2" height="5" rx="1"/>'
    + '<rect class="cl-f1" x="25" y="22" width="2" height="8" rx="1"/>',
  // 식당: 접시 · 포크 · 나이프
  '<circle class="cl-f2" cx="20" cy="22" r="13"/>'
    + '<circle class="cl-f4" cx="20" cy="22" r="8"/>'
    + '<rect class="cl-f1" x="4" y="8" width="3" height="26" rx="1.5"/>'
    + '<rect class="cl-f1" x="33" y="8" width="3" height="26" rx="1.5"/>'
    + '<rect class="cl-f1" x="31" y="8" width="2" height="8" rx="1"/>'
    + '<rect class="cl-f1" x="36" y="8" width="2" height="8" rx="1"/>',
  // 거실: 소파
  '<rect class="cl-f1" x="6" y="13" width="28" height="12" rx="5"/>'
    + '<rect class="cl-f2" x="3" y="20" width="34" height="10" rx="4"/>'
    + '<rect class="cl-f2" x="9" y="20" width="22" height="8" rx="2"/>'
    + '<rect class="cl-f1" x="4" y="18" width="6" height="14" rx="3"/>'
    + '<rect class="cl-f1" x="30" y="18" width="6" height="14" rx="3"/>'
    + '<rect class="cl-f1" x="6" y="32" width="3" height="4" rx="1"/>'
    + '<rect class="cl-f1" x="31" y="32" width="3" height="4" rx="1"/>',
  // 온실: 화분
  '<path class="cl-f1" d="M20 27C12 23 9 16 10 7c7 1 10 8 10 20z"/>'
    + '<path class="cl-f2" d="M20 27c8-4 11-11 10-20-7 1-10 8-10 20z"/>'
    + '<path class="cl-f3" d="M12 27h16l-2 10H14z"/>',
  // 음악실: 피아노
  '<rect class="cl-f1" x="4" y="9" width="32" height="23" rx="3"/>'
    + '<rect class="cl-f2" x="4" y="9" width="32" height="5" rx="2"/>'
    + '<rect class="cl-f4" x="7" y="24" width="26" height="6" rx="1"/>'
    + '<rect class="cl-f1" x="11" y="24" width="2" height="4"/>'
    + '<rect class="cl-f1" x="16" y="24" width="2" height="4"/>'
    + '<rect class="cl-f1" x="22" y="24" width="2" height="4"/>'
    + '<rect class="cl-f1" x="27" y="24" width="2" height="4"/>',
  // 서재: 책 네 권
  '<rect class="cl-f1" x="6" y="8" width="6" height="26" rx="1"/>'
    + '<rect class="cl-f3" x="13" y="10" width="6" height="24" rx="1"/>'
    + '<rect class="cl-f2" x="20" y="8" width="6" height="26" rx="1"/>'
    + '<path class="cl-f1" d="M28 12l6-2 6 26-6 2z"/>',
  // 욕실: 욕조 · 수도꼭지
  '<path class="cl-f2" d="M6 20h30v5a8 8 0 0 1-8 8H14a8 8 0 0 1-8-8z"/>'
    + '<rect class="cl-f1" x="5" y="18" width="32" height="4" rx="2"/>'
    + '<rect class="cl-f4" x="9" y="24" width="24" height="3" rx="1.5"/>'
    + '<rect class="cl-f1" x="9" y="31" width="2" height="5" rx="1"/>'
    + '<rect class="cl-f1" x="29" y="31" width="2" height="5" rx="1"/>'
    + '<rect class="cl-f1" x="10" y="6" width="2" height="12" rx="1"/>'
    + '<rect class="cl-f1" x="10" y="6" width="10" height="2" rx="1"/>',
  // 침실: 침대
  '<rect class="cl-f1" x="4" y="10" width="3" height="24" rx="1"/>'
    + '<rect class="cl-f1" x="4" y="26" width="32" height="5" rx="1"/>'
    + '<rect class="cl-f2" x="7" y="18" width="29" height="8" rx="2"/>'
    + '<rect class="cl-f3" x="18" y="18" width="18" height="8" rx="2"/>'
    + '<rect class="cl-f4" x="8" y="15" width="8" height="5" rx="2"/>',
  // 차고: 자동차
  '<path class="cl-f1" d="M4 27v-5c0-2 1-3 3-4l5-4c1-1 2-1 4-1h9c2 0 3 0 4 1l5 4c2 1 3 2 3 4v5z"/>'
    + '<path class="cl-f4" d="M13 17l3-3h4v3zM22 14h5l4 3H22z"/>'
    + '<circle class="cl-f2" cx="11" cy="28" r="4"/>'
    + '<circle class="cl-f2" cx="29" cy="28" r="4"/>',
];

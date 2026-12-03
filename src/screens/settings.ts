import type { Screen } from '../core/screen';
import { router } from '../core/screen';
import { storage } from '../core/storage';
import { sound } from '../core/sound';
import { getLang, setLang, t, LANGS, LANG_LABEL } from '../core/i18n';
import { showConfirm } from '../ui/confirm';
import { icon } from '../ui/icons';

/**
 * 설정 화면
 * - 언어
 * - 마스터 볼륨
 * - BGM on/off
 * - 효과음 on/off
 * - (닉네임은 메인 메뉴에서 바로 변경)
 */
export function createSettingsScreen(): Screen {
  return {
    render() {
      const settings = storage.getSettings();
      const lang = getLang();

      const el = document.createElement('div');
      el.className = 'screen';
      el.innerHTML = `
        <button class="back-btn" id="back-btn" title="${t('뒤로')}">←</button>

        <div class="card pop-in">
          <div class="card-title">${icon('settings', { size: 24, hue: '#9a86c0' })} ${t('설정')}</div>

          <div class="toggle-row">
            <span class="toggle-label">${icon('globe', { size: 18, hue: '#3fb3a2' })} ${t('언어')}</span>
            <div class="lang-pick">
              ${LANGS.map((l) => `
                <button class="btn btn-sm ${l === lang ? 'btn-primary' : 'btn-secondary'}"
                        data-lang="${l}"${l === lang ? ' disabled' : ''}>${LANG_LABEL[l]}</button>
              `).join('')}
            </div>
          </div>

          <div class="slider-row">
            <span class="slider-label">${icon('volume', { size: 18, hue: '#5b9dff' })} ${t('마스터 볼륨')}</span>
            <input type="range" class="slider" id="vol" min="0" max="100" value="${settings.masterVolume}" />
            <span class="slider-value" id="vol-val">${settings.masterVolume}</span>
          </div>

          <div class="toggle-row">
            <span class="toggle-label">${icon('music', { size: 18, hue: '#a06bff' })} ${t('배경음악 (BGM)')}</span>
            <div class="toggle ${settings.bgmEnabled ? 'on' : ''}" id="bgm-toggle"></div>
          </div>

          <div class="toggle-row">
            <span class="toggle-label">${icon('bell', { size: 18, hue: '#ff9838' })} ${t('효과음 (SFX)')}</span>
            <div class="toggle ${settings.sfxEnabled ? 'on' : ''}" id="sfx-toggle"></div>
          </div>

          <div class="tool-row">
            <div class="tool-head">
              ${icon('eye', { size: 18, hue: '#5b9dff' })}
              <span class="tool-title">${t('화면 투명하게')}</span>
              <span class="tool-tag">${t('Windows 전용')}</span>
            </div>
            <p class="tool-desc">
              ${t('브라우저 창 자체를 반투명하게 만들어, 뒤에 띄워둔 창이 비쳐 보이게 합니다. 설치 없이 실행만 하면 화면 구석에 작은 슬라이더가 떠요.')}
            </p>
            <a class="btn btn-secondary btn-sm" href="${import.meta.env.BASE_URL}hoax-fade.bat" download>
              ${t('내려받기')}
            </a>
            <p class="tool-note">
              ${t('처음 실행하면 「Windows의 PC 보호」 경고가 뜰 수 있어요 →')}
              <b>${t('추가 정보')}</b> → <b>${t('실행')}</b>
            </p>
          </div>
        </div>
      `;

      // 뒤로가기
      el.querySelector('#back-btn')!.addEventListener('click', () => router.back());

      // 언어 — 바꾸면 화면을 새로 불러온다. 방에 있던 사람은 튕기니까 먼저 물어본다
      for (const btn of el.querySelectorAll<HTMLButtonElement>('[data-lang]')) {
        btn.addEventListener('click', async () => {
          const next = btn.dataset['lang'] as 'ko' | 'ja';
          const ok = await showConfirm({
            title: t('언어를 바꿀까요?'),
            message: t('화면을 새로 불러와요. 방에 들어가 있었다면 나가게 돼요.'),
            confirmLabel: t('바꾸기'),
            cancelLabel: t('취소'),
          });
          if (ok) setLang(next);
        });
      }

      // 볼륨
      const volInput = el.querySelector<HTMLInputElement>('#vol')!;
      const volVal = el.querySelector<HTMLSpanElement>('#vol-val')!;
      volInput.addEventListener('input', () => {
        const v = Number(volInput.value);
        volVal.textContent = String(v);
        storage.setSettings({ masterVolume: v });
        // 즉시 반영: BGM masterGain 갱신 (재생 중이면 즉시 볼륨 변경됨).
        // SFX 는 매 play() 마다 storage 다시 읽으니 자동 반영.
        sound.refreshBgmSettings();
      });

      // BGM 토글
      const bgmToggle = el.querySelector<HTMLDivElement>('#bgm-toggle')!;
      bgmToggle.addEventListener('click', () => {
        const on = bgmToggle.classList.toggle('on');
        storage.setSettings({ bgmEnabled: on });
        sound.play('button_click');
        // 즉시 반영: OFF 면 현재 BGM 정지
        sound.refreshBgmSettings();
      });

      // SFX 토글
      const sfxToggle = el.querySelector<HTMLDivElement>('#sfx-toggle')!;
      sfxToggle.addEventListener('click', () => {
        const on = sfxToggle.classList.toggle('on');
        storage.setSettings({ sfxEnabled: on });
        // 켜는 순간 바로 피드백(끄는 순간에는 applySettings가 차단하므로 안 울림)
        if (on) sound.play('pop');
      });

      return el;
    },
  };
}
